const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');
const { setImmediate } = require('node:timers/promises');

const source = readFileSync(join(__dirname, '../chrome-extension/background.js'), 'utf8');

function connectorFixture() {
  const handlers = {};
  const reports = [];
  const event = name => ({ addListener: listener => { handlers[name] = listener; } });
  const chrome = {
    runtime: { id: 'connector', onMessage: event('message') },
    storage: { local: { setAccessLevel: async () => {}, get: async () => ({ mediaBridgeToken: 'mock-token' }) } },
    tabs: { onActivated: event('activate'), onRemoved: event('remove'), onUpdated: event('update') },
    windows: { WINDOW_ID_NONE: -1, onFocusChanged: event('focus'), getLastFocused: async () => ({ id: 2 }) }
  };
  runInNewContext(source, {
    chrome, URL, AbortSignal,
    fetch: async (_url, request) => { reports.push(JSON.parse(request.body)); return { status: 204 }; }
  });
  return {
    handlers, reports,
    async play(tab, title, status = 'Playing', frameId = 0, details = {}, url = 'https://www.disneyplus.com/play/mock') {
      handlers.message({ type: 'edge-deck-media', payload: { available: true, title, status, ...details } },
        { id: chrome.runtime.id, tab, frameId, url });
      await setImmediate();
    }
  };
}

test('the active Disney tab can report while a different Brave window is focused', async () => {
  const bridge = connectorFixture();
  const disney = { id: 3, windowId: 1, active: true };
  bridge.handlers.focus(2);
  await bridge.play(disney, 'Disney episode');
  assert.equal(bridge.reports.at(-1).title, 'Disney episode');

  await bridge.play({ id: 4, windowId: 2, active: true }, 'Paused video', 'Paused');
  await bridge.play(disney, 'Embedded frame', 'Playing', 1);
  await bridge.play({ id: 5, windowId: 2, active: false }, 'Inactive tab');
  assert.equal(bridge.reports.length, 1);

  await bridge.play({ id: 4, windowId: 2, active: true }, 'New focused video');
  assert.equal(bridge.reports.at(-1).title, 'New focused video');
  bridge.handlers.activate({ tabId: 6, windowId: 2 });
  await bridge.play(disney, 'Disney episode resumed');
  assert.equal(bridge.reports.at(-1).title, 'Disney episode resumed');
});

test('the connector rejects a poster from an unapproved host and forwards only clean alternatives', async () => {
  const bridge = connectorFixture();
  const art = 'https://disney.images.edge.bamgrid.com/ripcut-delivery/v2/variant/disney/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee/compose';
  const youtube = 'https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg';
  await bridge.play({ id: 3, windowId: 1, active: true }, 'Disney episode', 'Playing', 0, {
    artwork: 'https://outside.invalid/poster.webp',
    artworkAlternatives: [art + '?width=720&session=example', youtube + '?token=example', 'file:///tmp/picture.jpg']
  });
  assert.equal(bridge.reports[0].artwork, art + '?width=720');
  assert.deepEqual(bridge.reports[0].artworkAlternatives, [youtube]);
});

test('only the Netflix playback document can send Netflix episode details', async () => {
  const bridge = connectorFixture();
  const tab = { id: 5, windowId: 1, active: true };
  const episode = { season: null, episode: 3, title: 'Episode three' };
  const cover = 'https://occ-0-55-56.1.nflxso.net/dnm/api/v6/collection_123/abcdefghijklmnop.jpg';
  await bridge.play(tab, 'Series', 'Playing', 0, { episode, netflixId: '99000000', artwork: cover + '?track=ignored' }, 'https://www.netflix.com/watch/12345678?track=ignored');
  assert.deepEqual(bridge.reports.at(-1).episode, episode);
  assert.equal(bridge.reports.at(-1).netflixId, '12345678');
  assert.equal(bridge.reports.at(-1).artwork, cover);
  await bridge.play(tab, 'Another page', 'Playing', 0, { episode, artwork: cover.replace('nflxso.net', 'nflxso.net.invalid') }, 'https://netflix.com.invalid/watch/12345678');
  assert.equal(bridge.reports.at(-1).episode, null);
  assert.equal(bridge.reports.at(-1).netflixId, null);
  assert.equal(bridge.reports.at(-1).artwork, null);
});

test('the Plex connector forwards a sanitized series title only from the Plex player document', async () => {
  const bridge = connectorFixture();
  const tab = { id: 8, windowId: 1, active: true };
  const plex = 'http://plex.test:32400/web/index.html#!/server/fixture';
  const details = { artist: 'Plex', album: 'Saison 1', seriesTitle: 'Série de test token=fixture https://plex.test/private' };
  await bridge.play(tab, 'Épisode 1', 'Playing', 0, details, plex);
  assert.equal(bridge.reports.at(-1).seriesTitle, 'Série de test');
  await bridge.play(tab, 'Épisode 2', 'Playing', 0, details, plex);
  assert.equal(bridge.reports.at(-1).title, 'Épisode 2');
  assert.equal(bridge.reports.at(-1).seriesTitle, 'Série de test');
  await bridge.play(tab, 'Autre vidéo', 'Playing', 0, details, 'https://other.invalid/web/index.html');
  assert.equal(bridge.reports.at(-1).seriesTitle, '');
});
