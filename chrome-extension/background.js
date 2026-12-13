const endpoint = 'http://127.0.0.1:43821';
const privateStorage = chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' }).then(() => true, () => false);
let focusedWindowId;
let currentPlayback = null;
const playbackLifetime = 8000;

function sameDocument(left, right) {
  return left.tab.id === right.tab.id && left.frameId === right.frameId &&
    left.documentId === right.documentId;
}

function usePlayback(media, sender) {
  // An active tab belongs to its window. A settings window coming to the
  // foreground must not hide an active player in another window.
  if (!sender.tab?.active) return false;
  const now = Date.now();
  const previous = currentPlayback;
  const playing = media.status === 'Playing';
  if (previous && !sameDocument(previous.sender, sender) && now - previous.updatedAt < playbackLifetime) {
    const sameTab = previous.sender.tab.id === sender.tab.id;
    if (sameTab && previous.streaming && sender.frameId !== 0) return false;
    if (!sameTab && previous.playing && (!playing || sender.tab.windowId !== focusedWindowId)) return false;
    if (!sameTab && !previous.playing && !playing && sender.tab.windowId !== focusedWindowId) return false;
  }
  currentPlayback = {
    sender, playing, updatedAt: now,
    streaming: sender.frameId === 0 && (isDisneyFrame(sender) || netflixVideoId(sender))
  };
  return true;
}

function clearPlayback(tabId) {
  if (currentPlayback?.sender.tab.id === tabId) currentPlayback = null;
}

function post(route, body, token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  return fetch(endpoint + route, {
    method: 'POST', headers, body: JSON.stringify(body), credentials: 'omit',
    redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(4000)
  });
}

function cleanLabel(text, limit) {
  return typeof text === 'string'
    ? text.replace(/(?:https?:\/\/|blob:|file:)[^\s]+/gi, '')
      .replace(/\bBearer\s+[\w.-]+/gi, '')
      .replace(/\b(?:token|api[_-]?key|password|session(?:_id)?|authorization)\s*[:=]\s*[^\s&,]+/gi, '')
      .replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, limit)
    : '';
}

function safeArtwork(raw) {
  if (typeof raw !== 'string' || raw.length > 1400000) return null;
  if (/^data:image\/(png|jpeg|webp);base64,[a-z0-9+/]+={0,2}$/i.test(raw)) return raw;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
    const disney = url.hostname === 'disney.images.edge.bamgrid.com' &&
      /^\/ripcut-delivery\/v2\/variant\/disney\/[a-f0-9-]{36}\/compose$/i.test(url.pathname);
    const youtube = url.hostname === 'i.ytimg.com' &&
      /^\/vi(?:_webp)?\/[\w-]{11}\/[\w-]+\.(?:jpg|webp)$/i.test(url.pathname);
    const netflix = /^(?:occ-[\d-]+(?:\.\d+)?\.nflxso\.net|dnm\.nflximg\.net)$/i.test(url.hostname) &&
      /^\/dnm\/api\/v[0-9]+\/[a-z0-9_-]{8,160}\/[a-z0-9_-]{12,800}\.(?:jpg|jpeg|webp|png)$/i.test(url.pathname);
    if (!disney && !youtube && !netflix) return null;
    const safe = new URL(url.origin + url.pathname);
    if (disney) {
      for (const [key, value] of url.searchParams) {
        if ((key === 'format' && /^(?:webp|jpeg|jpg|png)$/.test(value)) ||
            (['width', 'height'].includes(key) && /^\d{1,4}$/.test(value)) ||
            (key === 'aspectRatio' && /^\d{1,2}(?:\.\d{1,3})?$/.test(value))) safe.searchParams.set(key, value);
      }
    }
    return safe.href;
  } catch {
    return null;
  }
}

function isDisneyFrame(sender) {
  try {
    const url = new URL(sender.url);
    return url.protocol === 'https:' &&
      (url.hostname === 'disneyplus.com' || url.hostname.endsWith('.disneyplus.com'));
  } catch {
    return false;
  }
}

function netflixVideoId(sender) {
  try {
    const url = new URL(sender.url);
    if (url.protocol !== 'https:' || !/(^|\.)netflix\.com$/i.test(url.hostname) || sender.frameId !== 0) return null;
    return url.pathname.match(/^\/watch\/(\d{6,10})\/?$/)?.[1] || null;
  } catch {
    return false;
  }
}

function isPlexFrame(sender) {
  if (sender.frameId !== 0) return false;
  try {
    const url = new URL(sender.url);
    return /^https?:$/.test(url.protocol) && /^(?:\/web\/?|\/web\/index\.html)$/i.test(url.pathname) &&
      (url.hostname === 'app.plex.tv' || url.hostname.endsWith('.plex.direct') ||
        /^#!\/(?:server|home|media|playqueue)(?:\/|\?|$)/i.test(url.hash));
  } catch {
    return false;
  }
}

function limitSeconds(seconds) {
  return Number.isFinite(seconds) ? Math.max(0, Math.min(86400, seconds)) : 0;
}

async function sendToEdgeDeck(media, sender) {
  if (!await privateStorage) return;
  const { mediaBridgeToken } = await chrome.storage.local.get('mediaBridgeToken');
  if (!mediaBridgeToken || !usePlayback(media, sender)) return;
  const disney = sender.frameId === 0 && isDisneyFrame(sender);
  const netflixId = netflixVideoId(sender);
  const nextTarget = disney && /^[a-f0-9-]{36}$/i.test(media.nextTarget || '') ? media.nextTarget : '';
  const alternatives = Array.isArray(media.artworkAlternatives) ? media.artworkAlternatives.slice(0, 12) : [];
  const [artwork, ...artworkAlternatives] = [...new Set([media.artwork, ...alternatives].map(safeArtwork).filter(Boolean))];
  const payload = {
    available: true,
    title: cleanLabel(media.title, 300),
    artist: cleanLabel(media.artist, 200),
    album: cleanLabel(media.album, 200),
    seriesTitle: media.artist === 'Plex' && isPlexFrame(sender) ? cleanLabel(media.seriesTitle, 200) : '',
    status: ['Playing', 'Paused', 'Stopped'].includes(media.status) ? media.status : 'Paused',
    positionSeconds: limitSeconds(media.positionSeconds),
    durationSeconds: limitSeconds(media.durationSeconds),
    artwork: artwork || null,
    artworkAlternatives: artworkAlternatives.filter(url => url.startsWith('https:')).slice(0, 3),
    netflixId,
    episode: (disney || netflixId) &&
      Number.isInteger(media.episode?.episode) ? {
      season: Number.isInteger(media.episode.season) ? media.episode.season : null, episode: media.episode.episode, title: cleanLabel(media.episode.title, 240)
    } : null,
    nextTarget,
    canSkipNext: Boolean(nextTarget && media.canSkipNext === true),
    canSeek: Boolean(nextTarget && media.canSeek === true)
  };
  const response = await post('/media', payload, mediaBridgeToken);
  if (response.status !== 200 || !nextTarget) return;
  const { nextId, seekSeconds } = await response.json();
  if (!/^[a-f0-9-]{36}$/i.test(nextId || '')) return;
  const seek = Number.isFinite(seekSeconds);
  let acknowledgement = { ok: false };
  if (currentPlayback && sameDocument(currentPlayback.sender, sender) && (seek ? payload.canSeek && seekSeconds >= 0 && seekSeconds <= payload.durationSeconds : payload.canSkipNext)) {
    try {
      const target = sender.documentId ? { documentId: sender.documentId } : { frameId: sender.frameId };
      const result = await chrome.tabs.sendMessage(sender.tab.id, {
        type: seek ? 'edge-deck-seek' : 'edge-deck-next-episode',
        nextTarget,
        positionSeconds: seekSeconds
      }, target);
      acknowledgement = { ok: result?.ok === true, positionSeconds: result?.positionSeconds };
    } catch { /* The playback document may have been closed. */ }
  }
  await post('/media/next-result', { id: nextId, nextTarget, ...acknowledgement }, mediaBridgeToken);
}

async function pairWithEdgeDeck(code, browser) {
  if (!await privateStorage || typeof code !== 'string' || !/^[\w-]{22}$/.test(code)) return { ok: false };
  const response = await post('/pair', { code, browser });
  if (!response.ok) return { ok: false };
  const { token } = await response.json();
  if (!/^[\w-]{43}$/.test(token || '')) return { ok: false };
  await chrome.storage.local.set({ mediaBridgeToken: token });
  return { ok: true };
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || (sender.documentLifecycle && sender.documentLifecycle !== 'active')) return;
  if (message?.type === 'edge-deck-pair' && sender.url === chrome.runtime.getURL('pair.html')) {
    pairWithEdgeDeck(message.code, message.browser).then(reply, () => reply({ ok: false }));
    return true;
  }
  if (message?.type !== 'edge-deck-media' || !sender.tab?.active || message.payload?.available !== true) return;
  sendToEdgeDeck(message.payload, sender).catch(() => {});
});

chrome.tabs.onActivated.addListener(({ tabId, windowId }) => {
  const current = currentPlayback?.sender.tab;
  if (current?.windowId === windowId && current.id !== tabId) clearPlayback(current.id);
});
chrome.tabs.onRemoved.addListener(clearPlayback);
chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (change.status === 'loading') clearPlayback(tabId);
});
chrome.windows.onFocusChanged.addListener(windowId => {
  if (windowId !== chrome.windows.WINDOW_ID_NONE) focusedWindowId = windowId;
});
chrome.windows.getLastFocused().then(window => { focusedWindowId ??= window.id; }).catch(() => {});
