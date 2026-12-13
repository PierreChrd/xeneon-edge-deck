const { sanitizeMediaArtwork } = require('./media-bridge-auth.cjs');

const origin = 'https://www.netflix.com';
const titlePath = /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?title\/\d{6,10}\/?$/i;
const retryDelay = 60000;
const namedEntities = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' };

function decodeAttribute(text) {
  return text.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (entity, key) => {
    if (key[0] !== '#') {
      const name = key.toLowerCase();
      return Object.hasOwn(namedEntities, name) ? namedEntities[name] : entity;
    }
    const hex = key[1].toLowerCase() === 'x';
    const value = parseInt(key.slice(hex ? 2 : 1), hex ? 16 : 10);
    return value <= 0x10ffff ? String.fromCodePoint(value) : entity;
  });
}

function parseCatalog(html) {
  const values = new Map();
  for (const tag of html.matchAll(/<meta\b[^>]{1,4096}>/gi)) {
    const attrs = new Map(Array.from(tag[0].matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g),
      ([, name, double, single]) => [name.toLowerCase(), decodeAttribute(double ?? single)]));
    if (attrs.has('content')) values.set(attrs.get('property') || attrs.get('name'), attrs.get('content'));
  }
  const title = String(values.get('og:title') || '').replace(/^(?:regarder|watch)\s+/i, '')
    .replace(/\s*\|\s*netflix\s*$/i, '').trim().slice(0, 300);
  if (!title || /^netflix$/i.test(title)) return null;
  const artworks = ['og:image', 'og:image:secure_url', 'twitter:image']
    .map(key => sanitizeMediaArtwork(values.get(key))).filter(Boolean);
  return { title, artworks: [...new Set(artworks)] };
}

async function readNetflixCatalog(id, language, request) {
  const locale = language === 'fr' ? '/fr' : '';
  let url = new URL(locale + '/title/' + id, origin);
  const signal = AbortSignal.timeout(6500);
  const headers = language === 'fr' ? { 'Accept-Language': 'fr-FR,fr;q=0.9' } : {};
  for (let hop = 0; hop < 5; hop++) {
    const response = await request(url.href, {
      redirect: 'manual', credentials: 'omit', referrerPolicy: 'no-referrer', signal, headers
    });
    try {
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const target = response.headers.get('location');
        if (!target) return null;
        const next = new URL(target, url);
        if (next.origin !== origin || next.username || next.password || !titlePath.test(next.pathname)) return null;
        url = new URL(next.pathname, origin);
        continue;
      }
      if (!response.ok || !response.headers.get('content-type')?.startsWith('text/html') || !response.body) return null;
      const decoder = new TextDecoder();
      let html = '';
      for await (const chunk of response.body) {
        html += decoder.decode(chunk, { stream: true });
        const end = html.indexOf('</head>');
        if (end >= 0) return parseCatalog(html.slice(0, end));
        if (html.length >= 250000) return parseCatalog(html.slice(0, 250000));
      }
      return parseCatalog(html + decoder.decode());
    } finally {
      if (response.body && !response.body.locked) await response.body.cancel().catch(() => {});
    }
  }
  return null;
}

function createNetflixCatalog({ request = fetch, now = Date.now } = {}) {
  const entries = new Map();
  let pending = 0;
  return (id, language) => {
    if (typeof id !== 'string' || !/^\d{6,10}$/.test(id)) return null;
    const locale = language === 'fr' ? 'fr' : 'default';
    const key = locale + ':' + id;
    const entry = entries.get(key) || {};
    entries.delete(key);
    entries.set(key, entry);
    if (entries.size > 24) entries.delete(entries.keys().next().value);
    if (entry.value) return entry.value;
    if (!entry.pending && pending < 2 && (entry.requestedAt == null || now() - entry.requestedAt >= retryDelay)) {
      entry.pending = true;
      entry.requestedAt = now();
      pending++;
      readNetflixCatalog(id, locale, request)
        .then(result => { entry.value = result; }, () => {})
        .finally(() => { entry.pending = false; pending--; });
    }
    return null;
  };
}

module.exports = { createNetflixCatalog };