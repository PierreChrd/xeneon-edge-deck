const fs = require('node:fs');
const { createHash, randomBytes, timingSafeEqual } = require('node:crypto');

const isExtensionOrigin = origin => /^chrome-extension:\/\/[a-p]{32}$/.test(origin);
const supportedBrowsers = ['Chrome', 'Brave'];
const digest = value => createHash('sha256').update(value).digest();

function createMediaBridgeAuth(file, now = Date.now) {
  let pairing = null;
  let grants = [];
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    const stored = Array.isArray(saved.grants) ? saved.grants : [{ ...saved, browser: 'Chrome' }];
    grants = stored.filter(grant => grant && supportedBrowsers.includes(grant.browser) &&
      isExtensionOrigin(grant.origin) && /^[a-f0-9]{64}$/.test(grant.hash));
  } catch { /* No valid pairing has been saved yet. */ }

  function openPairing() {
    const code = randomBytes(16).toString('base64url');
    pairing = { hash: digest(code), expiresAt: now() + 120000, remaining: 5 };
    return code;
  }

  function canPair() {
    return Boolean(pairing && now() < pairing.expiresAt && pairing.remaining > 0);
  }

  function acceptPair(origin, code, browser = 'Chrome') {
    if (!isExtensionOrigin(origin) || !supportedBrowsers.includes(browser) || !canPair()) return null;
    pairing.remaining--;
    if (typeof code !== 'string' || !/^[\w-]{22}$/.test(code) || !timingSafeEqual(pairing.hash, digest(code))) return null;

    pairing = null;
    const token = randomBytes(32).toString('base64url');
    const nextGrants = [...grants.filter(grant => grant.browser !== browser), { browser, origin, hash: digest(token).toString('hex') }];
    const temporary = file + '.tmp';
    fs.writeFileSync(temporary, JSON.stringify({ grants: nextGrants }), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(temporary, file);
    grants = nextGrants;
    return token;
  }

  function isPaired(origin) {
    return grants.some(grant => grant.origin === origin);
  }

  function authorizedBrowser(origin, authorization) {
    if (typeof authorization !== 'string') return null;
    const match = authorization.match(/^Bearer ([\w-]{43})$/);
    if (!match) return null;
    const hash = digest(match[1]);
    return grants.find(grant => grant.origin === origin &&
      timingSafeEqual(Buffer.from(grant.hash, 'hex'), hash))?.browser ?? null;
  }

  function revoke() {
    fs.rmSync(file, { force: true });
    grants = [];
    pairing = null;
  }

  return { openPairing, canPair, acceptPair, isPaired, authorizedBrowser, revoke };
}

function sanitizeMediaArtwork(source) {
  if (typeof source !== 'string' || source.length > 1400000) return null;
  const inline = source.match(/^data:image\/(png|jpeg|webp);base64,([a-z0-9+/]+={0,2})$/i);
  if (inline) {
    const bytes = Buffer.from(inline[2], 'base64');
    const mime = inline[1].toLowerCase();
    const valid = mime === 'png' ? bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) :
      mime === 'jpeg' ? bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 :
      bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
    return valid ? source : null;
  }

  try {
    const original = new URL(source);
    if (original.protocol !== 'https:' || original.username || original.password || original.port) return null;
    const disney = original.hostname === 'disney.images.edge.bamgrid.com' &&
      /^\/ripcut-delivery\/v2\/variant\/disney\/[a-f0-9-]{36}\/compose$/i.test(original.pathname);
    const youtube = original.hostname === 'i.ytimg.com' &&
      /^\/vi(?:_webp)?\/[\w-]{11}\/[\w-]+\.(?:jpg|webp)$/i.test(original.pathname);
    const netflix = /^(?:occ-[\d-]+(?:\.\d+)?\.nflxso\.net|dnm\.nflximg\.net)$/i.test(original.hostname) &&
      /^\/dnm\/api\/v[0-9]+\/[a-z0-9_-]{8,160}\/[a-z0-9_-]{12,800}\.(?:jpg|jpeg|webp|png)$/i.test(original.pathname);
    if (!disney && !youtube && !netflix) return null;
    const clean = new URL(original.origin + original.pathname);
    if (disney) {
      for (const [key, value] of original.searchParams) {
        if ((key === 'format' && /^(?:webp|jpeg|jpg|png)$/.test(value)) ||
            (['width', 'height'].includes(key) && /^\d{1,4}$/.test(value)) ||
            (key === 'aspectRatio' && /^\d{1,2}(?:\.\d{1,3})?$/.test(value))) clean.searchParams.set(key, value);
      }
    }
    return clean.href;
  } catch {
    return null;
  }
}

module.exports = { createMediaBridgeAuth, isExtensionOrigin, sanitizeMediaArtwork };
