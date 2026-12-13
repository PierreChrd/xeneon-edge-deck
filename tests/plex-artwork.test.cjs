const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { setImmediate: settle } = require('node:timers/promises');
const { runInNewContext } = require('node:vm');

const source = readFileSync(join(__dirname, '../chrome-extension/plex-artwork.js'), 'utf8');
const origin = 'http://plex.test:32400';
const bitmap = 'data:image/jpeg;base64,/9j/2Q==';

function fixture(images = []) {
  const requests = [];
  const canvases = [];
  const location = new URL(origin + '/web/index.html#!/server/example/details?key=fixture');
  const document = {
    images,
    querySelectorAll: () => [],
    createElement() {
      const canvas = {
        getContext: () => ({ drawImage() {} }),
        toDataURL: () => bitmap
      };
      canvases.push(canvas);
      return canvas;
    }
  };
  const plex = runInNewContext(source + '\nEdgeDeckPlexArtwork;', {
    location, document, URL, AbortSignal, Blob,
    createImageBitmap: async () => ({ width: 1400, height: 2100, close() {} }),
    fetch: async (url, options) => {
      requests.push({ url, options });
      return new Response(new Uint8Array([255, 216, 255]), { headers: { 'Content-Type': 'image/jpeg' } });
    }
  });
  return { plex, requests, canvases };
}

test('Plex converts a same-origin authenticated poster to pixels before handing it to the connector', async () => {
  const { plex, requests, canvases } = fixture();
  const video = { currentSrc: 'blob:film' };
  const query = new URLSearchParams({ url: '/library/metadata/1/thumb/2', 'X-Plex-Token': 'fixture-not-a-secret' });
  const url = origin + '/photo/:/transcode?' + query;
  const metadata = { title: 'Film de test', artwork: [{ src: url }] };
  assert.equal(plex.isPlexWeb(), true);
  assert.equal(plex.cover(video, metadata), null);
  await settle();
  assert.equal(plex.cover(video, metadata), bitmap);
  assert.equal(requests[0].url, url);
  assert.equal(requests[0].options.redirect, 'error');
  assert.equal(requests[0].options.referrerPolicy, 'no-referrer');
  assert.equal(canvases[0].height, 960);
  assert.equal(canvases[0].width, 640);
  assert.equal(plex.cover({ currentSrc: 'blob:other' }, { title: 'Autre film' }), null);
});

test('Plex rejects external images and external nested transcode targets', async () => {
  const { plex, requests } = fixture();
  const poster = '/library/metadata/1/thumb/2';
  const metadata = { title: 'Film de test', artwork: [
    { src: 'https://outside.invalid' + poster },
    { src: origin + '/photo/:/transcode?url=' + encodeURIComponent('https://outside.invalid' + poster) },
    { src: origin + '/account' }
  ] };
  assert.equal(plex.cover({ currentSrc: 'blob:film' }, metadata), null);
  await settle();
  assert.equal(requests.length, 0);
});

test('Plex keeps a loopback library source inside the same-origin transcode request', async () => {
  const { plex, requests } = fixture();
  const url = origin + '/photo/:/transcode?url=' +
    encodeURIComponent('http://127.0.0.1:32400/library/metadata/1/thumb/2');
  const video = { currentSrc: 'blob:film' };
  const metadata = { title: 'Film de test', artwork: [{ src: url }] };
  assert.equal(plex.cover(video, metadata), null);
  await settle();
  assert.equal(plex.cover(video, metadata), bitmap);
  assert.deepEqual(requests.map(request => request.url), [url]);
});

test('Plex can use an already loaded poster of the actual series without requesting it again', () => {
  const images = [{
    src: origin + '/library/metadata/1/thumb/2',
    alt: 'Série de test',
    complete: true, naturalWidth: 400, naturalHeight: 600
  }];
  const { plex, requests } = fixture(images);
  assert.equal(plex.cover({ currentSrc: 'blob:episode' }, { title: 'Épisode', album: 'Saison 1', artist: 'Série de test' }), bitmap);
  assert.equal(requests.length, 0);
  assert.equal(plex.cover({ currentSrc: 'blob:other' }, { title: 'Série différente' }), null);
});
