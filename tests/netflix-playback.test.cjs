const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');
const { setImmediate } = require('node:timers/promises');
const { sanitizeMediaArtwork } = require('../media-bridge-auth.cjs');
const { createNetflixCatalog } = require('../netflix-catalog.cjs');

const source = readFileSync(path.join(__dirname, '../chrome-extension/netflix.js'), 'utf8');
const cover = 'https://occ-0-55-56.1.nflxso.net/dnm/api/v6/collection-123/abcdefghijklmnop.jpg';
const fixture = () => {
  const location = { hostname: 'www.netflix.com', pathname: '/watch/12345678' };
  const window = {};
  window.top = window;
  let lines = [];
  const document = {
    title: 'Netflix',
    documentElement: { lang: 'fr' },
    querySelectorAll(selector) {
      return selector.includes('aria-labelledby') && lines.length
        ? [{ querySelectorAll: () => lines.map(textContent => ({ textContent })) }]
        : [];
    }
  };
  const context = { location, window, document };
  runInNewContext(source, context);
  return {
    location, read: () => JSON.parse(JSON.stringify(context.EdgeDeckNetflix.read())),
    overlay: (...contents) => { lines = contents; }
  };
};

test('reads the French Netflix overlay', () => {
  const netflix = fixture();
  netflix.overlay('La série', 'Saison 1', 'Un départ et des amis : Ép. 1');
  assert.deepEqual(netflix.read().episode, { season:1, episode:1, title:'Un départ et des amis' });
  assert.equal(netflix.read().title, 'La série');
});

test('drops the previous episode immediately when the Netflix video ID changes', () => {
  const netflix = fixture();
  netflix.overlay('La série', 'S2:E8 La fin');
  assert.deepEqual(netflix.read().episode, { season:2, episode:8, title:'La fin' });
  netflix.location.pathname = '/watch/87654321';
  assert.equal(netflix.read().episode, null);
  netflix.overlay('La série', 'Un nouveau départ : Ép. 9');
  assert.deepEqual(netflix.read().episode, { season:null, episode:9, title:'Un nouveau départ' });
});

test('the app accepts only the public Netflix cover path and drops query parameters', () => {
  assert.equal(sanitizeMediaArtwork(cover + '?r=8fe&token=example'), cover);
  assert.equal(sanitizeMediaArtwork(cover.replace('/dnm/api/v6/', '/account/')), null);
  assert.equal(sanitizeMediaArtwork(cover.replace('.nflxso.net', '.nflxso.net.invalid')), null);
});
test('the Netflix catalog follows the official episode to series redirects without tracing parameters', async () => {
  const requests = [];
  const read = createNetflixCatalog({ request: async (url, options) => {
    requests.push(url);
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'manual');
    assert.equal(options.referrerPolicy, 'no-referrer');
    if (requests.length === 1) return new Response(null, {
      status: 301, headers: { location: 'https://www.netflix.com/title/87654321?track=ignored' }
    });
    if (requests.length === 2) return new Response(null, { status: 301, headers: { location: '/fr/title/87654321' } });
    return new Response('<head><meta content="Regarder Un titre &amp; des amis | Netflix" property="og:title">' +
      '<meta content="' + cover + '?r=secret" property="og:image"></head><body></body>',
      { headers: { 'content-type': 'text/html; charset=utf-8' } });
  }});
  assert.equal(read('12345678', 'fr'), null);
  await setImmediate();
  assert.deepEqual(read('12345678', 'fr'), { title: 'Un titre & des amis', artworks: [cover] });
  assert.deepEqual(requests, [
    'https://www.netflix.com/fr/title/12345678',
    'https://www.netflix.com/title/87654321',
    'https://www.netflix.com/fr/title/87654321'
  ]);
});

test('the Netflix catalog makes no request to an external redirect', async () => {
  const requests = [];
  const read = createNetflixCatalog({ request: async url => {
    requests.push(url);
    return new Response(null, { status: 302, headers: { location: 'https://outside.invalid/title/87654321' } });
  }});
  assert.equal(read('12345678', 'fr'), null);
  await setImmediate();
  assert.equal(read('12345678', 'fr'), null);
  assert.equal(requests.length, 1);
});
