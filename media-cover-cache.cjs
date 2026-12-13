const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { sanitizeMediaArtwork } = require('./media-bridge-auth.cjs');

const maxImageBytes = 1040000;
const maxCachedCovers = 24;
const retryDelayMs = 60000;
const hash = value => createHash('sha256').update(value).digest('hex');

function titleKey(title) {
  return String(title || '').split('|')[0].normalize('NFKC').toLowerCase().replace(/[\s:]+/g, ' ').trim();
}

function plexSeriesTitle({ title, album, artist }) {
  const season = String(album || '').trim().match(/^(?:(.+?)\s+[·–—-]\s*)?(?:saison|season)\s+\d+$/i);
  if (!season) return '';
  const series = String(season[1] || artist || '').trim().slice(0, 200);
  const key = titleKey(series);
  return key && key !== titleKey(title) && key !== 'plex' &&
    !/^(?:plex\.tv|(?:saison|season)\s+\d+)$|(?:https?:\/\/|blob:|file:)/i.test(series) ? series : '';
}

function validWebp(artwork) {
  const bytes = Buffer.from(artwork.slice(artwork.indexOf(',') + 1), 'base64');
  if (bytes.length < 20 || bytes.readUInt32LE(4) !== bytes.length - 8) return false;
  const firstChunk = bytes.toString('ascii', 12, 16);
  return ['VP8 ', 'VP8L', 'VP8X'].includes(firstChunk) && bytes.readUInt32LE(16) <= bytes.length - 20;
}

function readCover(file, decode = false) {
  try {
    const size = fs.statSync(file).size;
    if (size <= 12 || size > (decode ? 1400000 : 1100000)) return null;
    const bytes = fs.readFileSync(file);
    const artwork = sanitizeMediaArtwork(decode ? bytes.toString('ascii') : 'data:image/webp;base64,' + bytes.toString('base64'));
    return artwork && (!/^data:image\/webp;/i.test(artwork) || validWebp(artwork)) ? artwork : null;
  } catch {
    return null;
  }
}

async function downloadCover(url, request) {
  const response = await request(url, {
    redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(3500)
  });
  try {
    const type = response.headers.get('content-type')?.split(';')[0].toLowerCase();
    if (!response.ok || !['image/png', 'image/jpeg', 'image/webp'].includes(type) ||
        Number(response.headers.get('content-length')) > maxImageBytes) return null;
    let size = 0;
    const chunks = [];
    for await (const chunk of response.body) {
      size += chunk.byteLength;
      if (size > maxImageBytes) return null;
      chunks.push(chunk);
    }
    return sanitizeMediaArtwork('data:' + type + ';base64,' + Buffer.concat(chunks).toString('base64'));
  } finally {
    if (response.body && !response.body.locked) await response.body.cancel().catch(() => {});
  }
}

function createMediaCoverCache(directory, { request = fetch, isDecodable = () => true, now = Date.now } = {}) {
  const folder = path.join(directory, 'media-artwork-cache');
  const entries = new Map();
  let inFlight = 0;

  function persist(key, artwork) {
    try {
      fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
      const file = path.join(folder, key + '.cover');
      const temporary = file + '.tmp';
      fs.writeFileSync(temporary, artwork, { mode: 0o600 });
      fs.renameSync(temporary, file);
      const covers = fs.readdirSync(folder).filter(name => /^[a-f0-9]{64}\.cover$/.test(name))
        .map(name => path.join(folder, name)).filter(item => item !== file);
      if (covers.length >= maxCachedCovers) {
        covers.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
        covers.slice(maxCachedCovers - 1).forEach(item => fs.rmSync(item, { force: true }));
      }
    } catch { /* The current session still has the image. */ }
  }

  function remember(key, entry, artwork) {
    if (!artwork || !(/^data:image\/webp;/i.test(artwork) ? validWebp(artwork) : isDecodable(artwork))) return false;
    if (entry.artwork !== artwork) {
      entry.artwork = artwork;
      persist(key, artwork);
    }
    if (entry.seriesKey && !readCover(path.join(folder, entry.seriesKey + '.cover'), true)) {
      persist(entry.seriesKey, artwork);
    }
    return true;
  }

  async function refresh(key, entry, sources, signature) {
    entry.pending = true;
    inFlight++;
    try {
      for (const source of sources) {
        const artwork = await downloadCover(source, request).catch(() => null);
        if (entry.desired !== signature) break;
        if (remember(key, entry, artwork)) {
          entry.resolved = signature;
          break;
        }
      }
    } finally {
      entry.pending = false;
      inFlight--;
    }
  }

  function resolve(media, alternatives = []) {
    const title = media?.available && titleKey(media.title);
    if (!title) return media;
    const manual = readCover(path.join(directory, 'cinema-covers', hash(title) + '.webp'));
    if (manual) return { ...media, artwork: manual };

    const series = media.artist === 'Plex' && titleKey(media.seriesTitle);
    const key = series ? hash(JSON.stringify(['plex-episode', series, title])) : hash(title.replace(/^(?:watch|regarder)\s+/i, ''));
    const seriesKey = series ? hash(JSON.stringify(['plex-series', series])) : null;
    const entry = entries.get(key) || { seriesKey, artwork: readCover(path.join(folder, key + '.cover'), true) };
    entries.delete(key);
    entries.set(key, entry);
    if (entries.size > maxCachedCovers) entries.delete(entries.keys().next().value);

    const first = sanitizeMediaArtwork(media.artwork);
    if (first?.startsWith('data:')) {
      if (entry.artwork === first || remember(key, entry, first)) {
        entry.desired = null;
        entry.resolved = null;
        return { ...media, artwork: first };
      }
    }
    const sources = [...new Set([first, ...alternatives.slice(0, 3).map(sanitizeMediaArtwork)]
      .filter(source => source?.startsWith('https:')))];
    if (sources.length) {
      const signature = sources.join('\n');
      entry.desired = signature;
      if (!entry.pending && inFlight < 2 && entry.resolved !== signature &&
          (entry.attempted !== signature || now() - entry.attemptedAt >= retryDelayMs)) {
        entry.attempted = signature;
        entry.attemptedAt = now();
        void refresh(key, entry, sources, signature);
      }
    }
    const seriesArtwork = !entry.artwork && seriesKey && (
      readCover(path.join(directory, 'cinema-covers', hash(series) + '.webp')) ||
      readCover(path.join(folder, seriesKey + '.cover'), true)
    );
    return { ...media, artwork: entry.artwork || seriesArtwork || null };
  }

  return { resolve };
}

module.exports = { createMediaCoverCache, titleKey, plexSeriesTitle };
