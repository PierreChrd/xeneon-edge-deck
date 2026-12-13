const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { setImmediate } = require('node:timers/promises');
const { test } = require('node:test');
const { createMediaCoverCache } = require('../media-cover-cache.cjs');

const cdn = 'https://disney.images.edge.bamgrid.com/ripcut-delivery/v2/variant/disney/';
const first = cdn + '11111111-1111-1111-1111-111111111111/compose';
const second = cdn + '22222222-2222-2222-2222-222222222222/compose';
const encoded = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2r8AAAAASUVORK5CYII=';
const artwork = 'data:image/png;base64,' + encoded;
const media = { available: true, title: 'Série | Disney+' };

test('cover resolution tries the next valid source and keeps the image across episodes and restarts', async t => {
  const folder = mkdtempSync(path.join(tmpdir(), 'edge-cover-test-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const calls = [];
  const cache = createMediaCoverCache(folder, { request: async (url, options) => {
    calls.push(url);
    assert.equal(options.redirect, 'error');
    assert.equal(options.credentials, 'omit');
    if (url === first) return new Response(null, { status: 404 });
    return new Response(Buffer.from(encoded, 'base64'), { headers: { 'content-type': 'image/png' } });
  }});
  assert.equal(cache.resolve({ ...media, artwork: first }, ['https://other.invalid/test.png', second]).artwork, null);
  await setImmediate();
  assert.deepEqual(calls, [first, second]);
  assert.equal(cache.resolve({ ...media, episode: { season: 2, episode: 3 } }).artwork, artwork);
  assert.equal(createMediaCoverCache(folder).resolve({ ...media, title: 'série' }).artwork, artwork);
  assert.equal(cache.resolve({ ...media, title: 'Autre série' }).artwork, null);
  cache.resolve({ ...media, artwork: first }, [second]);
  assert.deepEqual(calls, [first, second]);
});

test('temporary image failures preserve a known cover and are rate-limited', async t => {
  const folder = mkdtempSync(path.join(tmpdir(), 'edge-cover-test-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  let requests = 0;
  const cache = createMediaCoverCache(folder, { request: async () => {
    requests++;
    return new Response('not a picture', { headers: { 'content-type': 'image/webp' } });
  }});
  assert.equal(cache.resolve({ ...media, artwork }).artwork, artwork);
  assert.equal(cache.resolve({ ...media, artwork: first }).artwork, artwork);
  await setImmediate();
  assert.equal(cache.resolve({ ...media, artwork: first }).artwork, artwork);
  assert.equal(requests, 1);
});