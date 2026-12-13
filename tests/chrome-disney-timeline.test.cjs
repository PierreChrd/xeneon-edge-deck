const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { randomUUID } = require('node:crypto');
const { join } = require('node:path');
const { test } = require('node:test');
const { setImmediate: settle } = require('node:timers/promises');
const { runInNewContext } = require('node:vm');

const content = readFileSync(join(__dirname, '../chrome-extension/content.js'), 'utf8');

function makeVideo(time, duration, nativeTimeline = false) {
  const events = new Map();
  return {
    currentTime: time,
    duration,
    currentSrc: 'blob:mock-player',
    readyState: 2,
    videoWidth: 1920,
    paused: false,
    ended: false,
    seekable: nativeTimeline ? { length: 1, start: () => 0, end: () => duration } : { length: 0 },
    getAttribute: () => null,
    getBoundingClientRect: () => ({ x: 0, y: 0, width: 1920, height: 1080 }),
    addEventListener: (name, handler) => events.set(name, handler),
    fire: name => events.get(name)?.(),
    dispatched: [],
    dispatchEvent(event) { this.dispatched.push(event.type); }
  };
}

const posterUrl = id => 'https://disney.images.edge.bamgrid.com/ripcut-delivery/v2/variant/disney/00000000-0000-4000-8000-00000000000' + id + '/compose';

function playerFixture(video) {
  let report;
  let tick;
  let onMessage;
  const player = {
    video,
    range: null,
    episodeLabel: null,
    closedControls: false,
    location: { hostname: 'www.disneyplus.com', pathname: '/video/mock', href: 'https://www.disneyplus.com/video/mock' },
    metadata: {},
    mediaSession: {},
    catalog: {},
    requests: []
  };
  const rangeElement = {
    checkVisibility: () => player.range.visible,
    getBoundingClientRect: () => ({ width: player.range.visible ? 200 : 0 }),
    getAttribute: name => String(name === 'aria-valuenow' ? player.range.position : player.range.duration)
  };
  const titleBug = {
    localName: 'title-bug',
    querySelectorAll: selector => selector === '*' && player.episodeLabel
      ? [{ childElementCount: 0, textContent: player.episodeLabel }]
      : []
  };
  const playerHost = { localName: 'disney-web-player', querySelectorAll: () => [] };
  const closedRoot = {
    querySelectorAll(selector) {
      if (selector === 'title-bug' || selector === '*') return player.episodeLabel ? [titleBug] : [];
      if (selector.startsWith('[role="slider"')) return player.range ? [rangeElement] : [];
      return [];
    }
  };
  const document = {
    title: 'Series | Disney+',
    referrer: '',
    querySelectorAll(selector) {
      if (selector === 'video') return [player.video];
      if (selector.startsWith('[role="slider"')) return player.range && !player.closedControls ? [rangeElement] : [];
      if (selector.startsWith('disney-web-player')) {
        return player.closedControls ? [playerHost] : player.episodeLabel ? [titleBug] : [];
      }
      return [];
    },
    querySelector: selector => player.metadata[selector] ? { content: player.metadata[selector] } : null,
    createElement() {
      return { set innerHTML(markup) {
        this.content = { querySelector: selector => {
          const value = JSON.parse(markup)[selector];
          return value ? { content: value } : null;
        }};
      }};
    },
    addEventListener() {}
  };
  class InputEvent {
    constructor(type) { this.type = type; }
  }
  const window = {};
  window.top = window;
  const storage = new Map();
  runInNewContext(content, {
    location: player.location, navigator: { mediaSession: player.mediaSession }, document, crypto: { randomUUID }, setTimeout, URL,
    AbortSignal, TextDecoder, fetch: async (url, options) => {
      player.requests.push({ url, options });
      return new Response(JSON.stringify(player.catalog), { headers: { 'Content-Type': 'text/html' } });
    },
    window, sessionStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
    PointerEvent: InputEvent, MouseEvent: InputEvent,
    setInterval: handler => { tick = handler; },
    chrome: {
      dom: { openOrClosedShadowRoot: element => element === playerHost ? closedRoot : null },
      runtime: {
        sendMessage: async message => { report = message.payload; },
        onMessage: { addListener: handler => { onMessage = handler; } }
      }
    }
  });
  player.sample = () => { tick(); return report; };
  player.page = (path, title, metadata = {}) => {
    player.location.pathname = path;
    player.location.href = 'https://www.disneyplus.com' + path;
    document.title = title;
    player.metadata = metadata;
  };
  player.setReferrer = url => { document.referrer = url; };
  player.seek = (report, seconds) => new Promise(resolve => {
    onMessage({ type: 'edge-deck-seek', nextTarget: report.nextTarget, positionSeconds: seconds }, {}, resolve);
  });
  return player;
}

test('autoplay resets a reused video on the same route and recovers a hidden timeline', () => {
  const video = makeVideo(2295, 2400);
  const player = playerFixture(video);
  player.range = { position: 2295, duration: 2400, visible: true };
  const old = player.sample();
  assert.equal(old.positionSeconds, 2295);
  video.dispatched.length = 0;

  player.range.visible = false;
  video.currentTime = 1;
  const starting = player.sample();
  assert.notEqual(starting.nextTarget, old.nextTarget);
  assert.equal(starting.positionSeconds, 0);
  assert.equal(starting.durationSeconds, 0);
  assert.equal(starting.canSeek, false);
  player.sample();
  assert.deepEqual(video.dispatched, ['pointermove', 'mousemove']);

  player.range.position = 4;
  player.range.duration = 2520;
  video.currentTime = 4;
  const next = player.sample();
  assert.equal(next.positionSeconds, 4);
  assert.equal(next.durationSeconds, 2520);
  assert.equal(next.canSeek, true);

  video.currentTime = 6;
  assert.equal(player.sample().positionSeconds, 6);
});

test('a new episode can use the native timeline while Disney still exposes the previous slider', () => {
  const player = playerFixture(makeVideo(2350, 2400));
  player.range = { position: 2350, duration: 2400, visible: true };
  const old = player.sample();

  player.location.pathname = '/video/next';
  player.video = makeVideo(2, 2600, true);
  const next = player.sample();
  assert.notEqual(next.nextTarget, old.nextTarget);
  assert.equal(next.positionSeconds, 2);
  assert.equal(next.durationSeconds, 2600);
  assert.equal(next.canSeek, true);
});

test('a new media load resets the timeline without a route or element change', () => {
  const video = makeVideo(1820, 2400);
  const player = playerFixture(video);
  player.range = { position: 1820, duration: 2400, visible: true };
  const old = player.sample();

  player.range = { position: 1, duration: 2400, visible: false };
  video.currentTime = 1;
  video.fire('loadedmetadata');
  const next = player.sample();
  assert.notEqual(next.nextTarget, old.nextTarget);
  assert.equal(next.positionSeconds, 1);
  assert.equal(next.durationSeconds, 2400);
});

test('seeking from the credits to the start keeps the current episode', async () => {
  const video = makeVideo(2350, 2400, true);
  const player = playerFixture(video);
  const old = player.sample();
  const result = player.seek(old, 0);
  const seeking = player.sample();
  assert.equal(seeking.nextTarget, old.nextTarget);
  assert.equal(seeking.positionSeconds, 0);
  assert.equal((await result).ok, true);
});

test('autoplay clears the old episode label until Disney exposes the new one', () => {
  const video = makeVideo(2320, 2400);
  const player = playerFixture(video);
  player.episodeLabel = 'Saison 2 Épisode 5 Ancien titre';
  player.range = { position: 2320, duration: 2400, visible: true };
  assert.equal(player.sample().episode.title, 'Ancien titre');

  video.currentTime = 2;
  player.range.position = 2;
  assert.equal(player.sample().episode, null);
  assert.equal(player.sample().episode, null);

  player.episodeLabel = 'Saison 2 Épisode 6 Nouveau titre';
  const next = player.sample();
  assert.deepEqual({ ...next.episode }, { season: 2, episode: 6, title: 'Nouveau titre' });
  assert.equal(next.positionSeconds, 2);
});

test('the connector reads the episode and timeline inside closed player controls', () => {
  const player = playerFixture(makeVideo(120, 2400));
  player.closedControls = true;
  player.episodeLabel = 'Saison 6 Épisode 4 Un épisode';
  player.range = { position: 120, duration: 2400, visible: true };
  const report = player.sample();
  assert.deepEqual({ ...report.episode }, { season: 6, episode: 4, title: 'Un épisode' });
  assert.equal(report.positionSeconds, 120);
  assert.equal(report.durationSeconds, 2400);
});

test('the timeline advances while a mounted Disney slider repeats its old value', () => {
  const video = makeVideo(2, 2400);
  const player = playerFixture(video);
  player.range = { position: 2, duration: 2400, visible: true };
  assert.equal(player.sample().positionSeconds, 2);
  video.currentTime = 5;
  assert.equal(player.sample().positionSeconds, 5);
  player.range.position = 8;
  video.currentTime = 8;
  assert.equal(player.sample().positionSeconds, 8);
});

test('two Disney series keep their own cover when playback begins from a different page', () => {
  const player = playerFixture(makeVideo(20, 1200, true));
  const poster = posterUrl('1');
  const backup = posterUrl('2');
  player.page('/fr-fr/browse/entity-series', 'Series | Disney+', {
    'meta[property="og:title"]': 'Regarder Series | Épisodes complets | Disney+',
    'meta[property="og:image"]': poster,
    'meta[property="twitter:image"]': backup
  });
  player.sample();
  player.page('/fr-fr/browse/entity-another', 'Autre série | Disney+', {
    'meta[property="og:title"]': 'Autre série | Disney+',
    'meta[property="og:image"]': posterUrl('3')
  });
  player.sample();
  player.page('/video/mock-back', 'Series | Disney+');
  const report = player.sample();
  assert.equal(report.artwork, poster);
  assert.equal(report.artworkAlternatives[0], backup);
  player.page('/video/mock-unknown', 'Inconnue | Disney+');
  assert.equal(player.sample().artwork, undefined);
});

test('a cold Disney episode can retrieve its series cover from a matching public fiche', async () => {
  const player = playerFixture(makeVideo(25, 1800, true));
  player.page('/play/example', 'Disney+');
  player.mediaSession.metadata = { title: 'Premier épisode', album: 'Série de test · Saison 1' };
  player.episodeLabel = 'S1 E1 Premier épisode';
  const catalog = 'https://www.disneyplus.com/fr-fr/browse/entity-00000000-0000-4000-8000-000000000001';
  player.setReferrer(catalog + '?tracking=fixture');
  player.catalog = {
    'meta[property="og:title"]': 'Regarder Série de test | Épisodes complets | Disney+',
    'meta[property="og:image"]': posterUrl('1') + '?width=1200&token=fixture'
  };
  assert.equal(player.sample().artwork, undefined);
  await settle();
  const report = player.sample();
  assert.equal(report.title, 'Série de test');
  assert.equal(report.episode.title, 'Premier épisode');
  assert.equal(report.artwork, posterUrl('1') + '?width=1200');
  assert.equal(player.requests[0].url, catalog);
  assert.equal(player.requests[0].options.credentials, 'omit');
  assert.equal(player.requests[0].options.redirect, 'error');
  player.mediaSession.metadata = { title: 'Deuxième épisode', album: 'Série de test · Saison 1' };
  player.episodeLabel = 'S1 E2 Deuxième épisode';
  assert.equal(player.sample().artwork, report.artwork);
  player.mediaSession.metadata = { title: 'Autre film' };
  player.episodeLabel = null;
  player.page('/play/another-example', 'Autre film | Disney+');
  assert.equal(player.sample().artwork, undefined);
  assert.equal(player.requests.length, 1);
});

test('Disney does not send arbitrary catalog URLs or use metadata belonging to another title', async () => {
  const player = playerFixture(makeVideo(25, 1800, true));
  const id = '00000000-0000-4000-8000-000000000001';
  player.page('/play/example', 'Film de test | Disney+', {
    'meta[property="og:url"]': 'https://www.disneyplus.com.invalid/browse/entity-' + id
  });
  player.setReferrer('https://www.disneyplus.com/account?asset=' + id);
  assert.equal(player.sample().artwork, undefined);
  assert.equal(player.requests.length, 0);
  player.setReferrer('https://www.disneyplus.com/browse/entity-' + id);
  player.catalog = {
    'meta[property="og:title"]': 'Autre film | Disney+',
    'meta[property="og:image"]': posterUrl('1')
  };
  player.sample();
  await settle();
  assert.equal(player.sample().artwork, undefined);
  assert.equal(player.requests.length, 1);
});
