(() => {
  let lastSignature = '';
  let lastReportAt = 0;
  const disneyPlayer = location.hostname === 'disneyplus.com' || location.hostname.endsWith('.disneyplus.com');
  const plexArtwork = globalThis.EdgeDeckPlexArtwork;
  const plexPlayer = plexArtwork?.isPlexWeb();
  let nextTarget = '';
  const nextEpisodeLabel = /(?:\b(?:next episode|play next)\b|\bepisode suivant\b|^nextepisode(?:button)?$)/;

  function playerShadowRoot(element) {
    return element.shadowRoot ||
      (element.localName?.includes('-') ? chrome.dom?.openOrClosedShadowRoot?.(element) : null);
  }

  function openRoots(root) {
    const shadow = playerShadowRoot(root);
    const roots = shadow ? [root, shadow] : [root];
    for (const parent of roots) {
      for (const element of parent.querySelectorAll('*')) {
        const shadow = playerShadowRoot(element);
        if (shadow) roots.push(shadow);
      }
    }
    return roots;
  }

  function playerRoots() {
    return [...document.querySelectorAll('disney-web-player, disney-web-player-ui, main-app-controls-overlay, title-bug, up-next-lite-v1')]
      .flatMap(openRoots);
  }

  function readDisneyEpisode(roots) {
    let partial = null;
    const previous = disneyPlayback?.previousEpisode;
    const titleBugs = new Set();
    for (const root of roots) {
      if (root.localName === 'title-bug') titleBugs.add(root);
      root.querySelectorAll('title-bug').forEach(node => titleBugs.add(node));
    }
    for (const host of titleBugs) {
      const nodes = openRoots(host).flatMap(root => [...root.querySelectorAll('*')]);
      const candidates = nodes.filter(node => node.childElementCount === 0).map(node => node.textContent);
      // Some player builds put the number and title in separate elements.
      for (const node of nodes) {
        if (node.childElementCount > 1 && node.textContent.length < 260) candidates.push(node.textContent);
      }
      for (const candidate of candidates) {
        const text = candidate.trim().replace(/\s+/g, ' ');
        const match = text.match(/\b(?:saison|season|s)\s*(\d{1,3})\s*[:·.,–-]?\s*(?:[eé]pisode|episode|[eéo])\s*(\d{1,4})(?:\s*[:·.–-]?\s*(.*))?$/i);
        if (!match) continue;
        const episode = { season: Number(match[1]), episode: Number(match[2]), title: (match[3] || '').trim() };
        if (sameEpisode(episode, previous)) continue;
        if (episode.title) return episode;
        partial ??= episode;
      }
    }
    return partial;
  }

  function sameEpisode(left, right) {
    return Boolean(left && right && left.season === right.season && left.episode === right.episode);
  }

  let disneyPlayback = null;
  let seekingDisneyEpisode = false;
  const metadataLoads = new WeakMap();

  function trackDisneyPlayback(video, episode) {
    if (!metadataLoads.has(video)) {
      metadataLoads.set(video, 0);
      video.addEventListener('loadedmetadata', () => {
        metadataLoads.set(video, metadataLoads.get(video) + 1);
        send();
      });
      video.addEventListener('ended', send);
    }

    const path = location.pathname;
    const source = video.currentSrc;
    const load = metadataLoads.get(video);
    const previous = disneyPlayback;
    const progress = previous?.progress;
    const episodeChanged = previous?.episode && episode && !sameEpisode(episode, previous.episode);
    const nearEnd = previous?.ended || (progress && progress.duration - progress.position <= 120);
    const restarted = !seekingDisneyEpisode && nearEnd && video.currentTime < 30 &&
      previous.time - video.currentTime > 30;
    const mediaChanged = previous && (video !== previous.video || source !== previous.source || load !== previous.load);
    const newEpisode = previous && (path !== previous.path || episodeChanged || restarted || (mediaChanged && nearEnd));

    if (!previous || newEpisode || mediaChanged) {
      nextTarget = crypto.randomUUID();
      disneyPlayback = {
        path, video, source, load, progress: null,
        episode: newEpisode ? null : previous?.episode ?? null,
        previousEpisode: newEpisode ? previous.episode ?? previous.previousEpisode : previous?.previousEpisode,
        previousProgress: previous?.progress || previous?.previousProgress,
        refreshControls: true
      };
    }

    if (episode && !sameEpisode(episode, disneyPlayback.previousEpisode) &&
        (episode.title || !sameEpisode(episode, disneyPlayback.episode))) {
      disneyPlayback.episode = episode;
    }
    disneyPlayback.time = video.currentTime;
    disneyPlayback.ended = video.ended;
    return disneyPlayback;
  }

  function playbackVideo(roots) {
    const videos = new Set([document, ...roots].flatMap(root => [...root.querySelectorAll('video')]));
    const ready = [...videos].filter(video => video.readyState > 0 && video.videoWidth > 0);
    return ready.find(video => !video.paused && !video.ended) ||
      ready.sort((a, b) => b.currentTime - a.currentTime)[0];
  }

  function disneySlider(roots, visibleOnly = false) {
    const sliders = new Set([document, ...roots].flatMap(root => [...root.querySelectorAll('[role="slider"][aria-valuenow][aria-valuemax]')]));
    let hidden = null;
    for (const element of sliders) {
      const duration = Number(element.getAttribute('aria-valuemax'));
      const position = Number(element.getAttribute('aria-valuenow'));
      // The volume slider is also exposed, on a 0-100 scale.
      if (!(duration > 100 && duration <= 86400 && position >= 0 && position <= duration) ||
          belongsToPreviousEpisode(disneyPlayback, position, duration)) continue;
      const visible = element.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && element.getBoundingClientRect().width > 80;
      const slider = { element, position, duration, visible };
      if (visible) return slider;
      hidden ??= slider;
    }
    return visibleOnly ? null : hidden;
  }

  function hasEpisodeTimeline(video, duration = video.duration) {
    return Number.isFinite(video.duration) && video.duration > 0 &&
      Number.isFinite(duration) && Math.abs(video.duration - duration) < 3 &&
      video.seekable.length > 0 && video.seekable.start(0) < 3 &&
      video.seekable.end(video.seekable.length - 1) >= duration - 3;
  }

  function belongsToPreviousEpisode(playback, position, duration) {
    const previous = playback?.previousProgress;
    return Boolean(previous?.position >= 30 && Math.abs(previous.duration - duration) < 3 &&
      (Math.abs(previous.position - position) < 8 || previous.sliderPosition === position));
  }

  function revealDisneyControls(video) {
    const rect = video.getBoundingClientRect();
    const coordinates = { bubbles: true, composed: true, clientX: rect.x + rect.width / 2, clientY: rect.y + rect.height / 2 };
    video.dispatchEvent(new PointerEvent('pointermove', { ...coordinates, pointerType: 'mouse' }));
    video.dispatchEvent(new MouseEvent('mousemove', coordinates));
  }

  function readDisneyProgress(playback, roots) {
    const { video, progress } = playback;
    const slider = disneySlider(roots);

    if (slider && (!progress || slider.position !== progress.sliderPosition ||
        slider.duration !== progress.duration)) {
      playback.progress = { position: slider.position, duration: slider.duration, videoTime: video.currentTime, sliderPosition: slider.position };
      playback.previousProgress = null;
    } else if (hasEpisodeTimeline(video, progress?.duration) &&
        !belongsToPreviousEpisode(playback, video.currentTime, video.duration)) {
      playback.progress = {
        position: video.currentTime, duration: video.duration, videoTime: video.currentTime,
        sliderPosition: progress?.sliderPosition
      };
    } else if (progress) {
      const delta = video.currentTime - progress.videoTime;
      if (delta > 0 && delta < 8) progress.position = Math.min(progress.duration, progress.position + delta);
      progress.videoTime = video.currentTime;
    }

    return playback.progress;
  }

  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

  async function seekDisneyEpisode(seconds) {
    const playback = disneyPlayback;
    let roots = playerRoots();
    const video = playbackVideo(roots);
    const stillCurrent = () => playback === disneyPlayback && playback?.path === location.pathname &&
      playback.video === video && video.currentSrc === playback.source;
    if (!video || !stillCurrent() || !Number.isFinite(seconds) || seconds < 0) return { ok: false };

    let slider = disneySlider(roots, true);
    const duration = playback.progress?.duration || video.duration;
    if (!Number.isFinite(duration) || duration <= 0) return { ok: false };
    const position = Math.max(0, Math.min(duration - 0.25, seconds));
    if (hasEpisodeTimeline(video, duration)) {
      video.currentTime = position;
      for (let attempt = 0; attempt < 8; attempt++) {
        await pause(150);
        if (!stillCurrent()) return { ok: false };
        if (!video.seeking && Math.abs(video.currentTime - position) <= 3) {
          return { ok: true, positionSeconds: video.currentTime };
        }
      }
      return { ok: false };
    }

    if (!slider) {
      revealDisneyControls(video);
      await pause(160);
      roots = playerRoots();
      slider = disneySlider(roots, true);
    }
    if (!slider || !stillCurrent() || Math.abs(slider.duration - duration) >= 3) return { ok: false };

    const box = slider.element.getBoundingClientRect();
    const x = box.left + Math.max(1, Math.min(box.width - 1, (position / slider.duration) * box.width));
    const y = box.top + box.height / 2;
    const target = slider.element.getRootNode().elementFromPoint?.(x, y) || slider.element;
    const element = slider.element.contains(target) ? target : slider.element;
    const event = { bubbles: true, composed: true, clientX: x, clientY: y, button: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true };
    element.dispatchEvent(new PointerEvent('pointerdown', { ...event, buttons: 1 }));
    element.dispatchEvent(new PointerEvent('pointerup', event));
    element.dispatchEvent(new MouseEvent('click', event));

    // Read back the player's value instead of assuming the gesture succeeded.
    for (let attempt = 0; attempt < 8; attempt++) {
      await pause(150);
      if (!stillCurrent()) return { ok: false };
      const updated = disneySlider(playerRoots(), true);
      if (updated && Math.abs(updated.position - position) <= 4) {
        playback.progress = { position: updated.position, duration: updated.duration, videoTime: video.currentTime, sliderPosition: updated.position };
        return { ok: true, positionSeconds: updated.position };
      }
    }
    return { ok: false };
  }

  function nextEpisodeButton(roots = playerRoots()) {
    if (!disneyPlayer || !playbackVideo(roots)) return null;
    const controls = [document, ...roots].flatMap(root => [...root.querySelectorAll('button, [role="button"]')]);
    return [...controls].find(control => {
      if (control.matches(':disabled, [aria-disabled="true"]') || !control.checkVisibility({ visibilityProperty: true })) return false;
      const labels = [control.getAttribute('aria-label'), control.title, control.getAttribute('data-testid'), control.textContent];
      return labels.some(label => {
        const text = (label || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[-_\s]+/g, ' ').trim();
        return nextEpisodeLabel.test(text);
      });
    });
  }

  if (disneyPlayer) {
    chrome.runtime.onMessage.addListener((message, _sender, reply) => {
      if (message?.nextTarget !== nextTarget || disneyPlayback?.path !== location.pathname) return;
      if (message.type === 'edge-deck-seek') {
        if (seekingDisneyEpisode) return;
        seekingDisneyEpisode = true;
        seekDisneyEpisode(message.positionSeconds)
          .finally(() => { seekingDisneyEpisode = false; })
          .then(reply, () => reply({ ok: false }));
        return true;
      }
      if (message.type !== 'edge-deck-next-episode') return;
      const button = nextEpisodeButton();
      if (button) button.click();
      reply({ ok: Boolean(button) });
    });
  }
  const disneyCoverKey = 'edge-deck.disney-cover';
  const disneyCatalogPages = new Map();
  const disneySeasonSuffix = /(?:\s+[·|–—-]\s*|\s*\()\b(?:saison|season)\s+\d{1,3}\)?\s*$/i;
  let disneyCovers;

  function artworkUrl(candidate) {
    if (typeof candidate !== 'string' || !candidate.trim()) return '';
    if (/^data:image\/(png|jpeg|webp);base64,/i.test(candidate)) return candidate;
    try {
      const url = new URL(candidate, location.href);
      return url.protocol === 'https:' ? url.href : '';
    } catch {
      return '';
    }
  }

  function disneyTitleKey(title) {
    return String(title || '').split('|')[0].trim().normalize('NFKC')
      .replace(/^(?:regarder|watch)\s+/i, '')
      .toLocaleLowerCase().replace(/[\s:]+/g, ' ').trim();
  }

  function pageArtwork(document = globalThis.document) {
    const selectors = [
      'meta[property="og:image"]', 'meta[property="og:image:secure_url"]',
      'meta[property="twitter:image"]', 'meta[name="twitter:image"]'
    ];
    return selectors.map(selector => document.querySelector(selector)?.content);
  }

  function disneyArtworkUrls(candidates) {
    const images = candidates.map(artworkUrl).filter(source => {
      if (!source.startsWith('https:')) return false;
      const url = new URL(source);
      return url.origin === 'https://disney.images.edge.bamgrid.com' && !url.username && !url.password &&
        /^\/ripcut-delivery\/v2\/variant\/disney\/[a-f0-9-]{36}\/compose$/i.test(url.pathname);
    }).map(source => {
      const url = new URL(source);
      const clean = new URL(url.origin + url.pathname);
      for (const [key, value] of url.searchParams) {
        if ((key === 'format' && /^(?:webp|jpeg|jpg|png)$/.test(value)) ||
            (['width', 'height'].includes(key) && /^\d{1,4}$/.test(value)) ||
            (key === 'aspectRatio' && /^\d{1,2}(?:\.\d{1,3})?$/.test(value))) clean.searchParams.set(key, value);
      }
      return clean.href;
    });
    return [...new Set(images)].slice(0, 4);
  }

  function disneyCoverEntries() {
    if (disneyCovers) return disneyCovers;
    disneyCovers = [];
    try {
      const saved = JSON.parse(sessionStorage.getItem(disneyCoverKey));
      const entries = Array.isArray(saved) ? saved : saved ? [saved] : [];
      disneyCovers = entries.slice(0, 12).filter(entry => typeof entry?.title === 'string');
    } catch { /* Storage can be disabled. */ }
    return disneyCovers;
  }

  function cacheDisneyCover(title, images) {
    if (!title || title === 'disney+' || !images.length) return;
    const entries = disneyCoverEntries();
    if (entries[0]?.title === title && entries[0]?.images?.join() === images.join()) return;
    disneyCovers = [{ title, images }, ...entries.filter(entry => entry.title !== title)].slice(0, 12);
    try { sessionStorage.setItem(disneyCoverKey, JSON.stringify(disneyCovers)); } catch { /* Storage can be disabled. */ }
  }

  function rememberDisneyCover() {
    if (window.top !== window || !/\/(?:browse\/entity-|series\/|movies\/)/i.test(location.pathname)) return;
    const title = disneyTitleKey(document.querySelector('meta[property="og:title"]')?.content || document.title);
    cacheDisneyCover(title, disneyArtworkUrls(pageArtwork()));
  }

  function disneyCatalogLink(candidate) {
    if (!candidate) return null;
    try {
      const origin = new URL(location.href).origin;
      const url = new URL(candidate, origin);
      if (!origin.startsWith('https:') || url.origin !== origin || url.username || url.password ||
          !/^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?browse\/entity-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\/?$/i.test(url.pathname)) return null;
      return origin + url.pathname;
    } catch { return null; }
  }

  async function readDisneyCatalog(url) {
    const response = await fetch(url, {
      credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(6000)
    });
    if (!response.ok || !response.body || !response.headers.get('content-type')?.startsWith('text/html')) {
      await response.body?.cancel();
      return null;
    }
    let head = '';
    const decoder = new TextDecoder();
    for await (const chunk of response.body) {
      head += decoder.decode(chunk, { stream: true });
      if (/<\/head>/i.test(head) || head.length >= 200000) break;
    }
    const end = head.search(/<\/head>/i);
    const template = document.createElement('template');
    template.innerHTML = head.slice(0, end === -1 ? 200000 : Math.min(end, 200000));
    const title = disneyTitleKey(template.content.querySelector('meta[property="og:title"]')?.content);
    return { title, images: disneyArtworkUrls(pageArtwork(template.content)) };
  }

  function findDisneyCatalogArtwork(title, roots) {
    if (!title || window.top !== window) return [];
    const candidates = [
      document.querySelector('meta[property="og:url"]')?.content,
      document.querySelector('link[rel="canonical"]')?.href,
      document.referrer
    ];
    for (const root of roots) {
      const selector = (root.host?.localName || root.localName) === 'title-bug' ? 'a[href]' : 'title-bug a[href]';
      for (const link of root.querySelectorAll(selector)) candidates.push(link.href);
    }
    for (const link of new Set(candidates.map(disneyCatalogLink).filter(Boolean))) {
      const entry = disneyCatalogPages.get(link);
      if (entry?.value?.title === title && entry.value.images.length) return entry.value.images;
      if (entry && (entry.value || Date.now() - entry.attemptedAt < 60000)) continue;
      if (disneyCatalogPages.size >= 12) disneyCatalogPages.delete(disneyCatalogPages.keys().next().value);
      const request = { attemptedAt: Date.now() };
      disneyCatalogPages.set(link, request);
      readDisneyCatalog(link).then(value => { request.value = value; }, () => {});
      return [];
    }
    return [];
  }

  function mediaArtwork(video, metadata, title, roots) {
    if (plexPlayer) {
      const artwork = plexArtwork.cover(video, metadata);
      return artwork ? [artwork] : [];
    }
    const size = item => Number.parseInt(String(item.sizes || '').split('x')[0], 10) || 0;
    const candidates = [...(metadata?.artwork || [])].sort((a, b) => size(b) - size(a)).slice(0, 5);
    const playerArtwork = [...candidates.map(item => item.src), video.poster];
    if (!disneyPlayer) return [...new Set([...playerArtwork, ...pageArtwork()].map(artworkUrl).filter(Boolean))];

    const currentTitle = disneyTitleKey(title);
    const pageArtTitle = disneyTitleKey(document.querySelector('meta[property="og:title"]')?.content);
    const cached = disneyCoverEntries().find(entry => entry.title === currentTitle);
    const cachedImages = Array.isArray(cached?.images) ? cached.images : [cached?.artwork];
    const related = currentTitle && currentTitle === pageArtTitle ? disneyArtworkUrls(pageArtwork()) : [];
    const coverImages = roots.flatMap(root => Array.from(root.querySelectorAll('img[alt]')))
      .filter(image => currentTitle && disneyTitleKey(image.alt) === currentTitle && image.naturalWidth >= 280)
      .map(image => image.currentSrc || image.src);
    const known = disneyArtworkUrls([...related, ...cachedImages, ...coverImages]);
    const catalog = known.length ? [] : findDisneyCatalogArtwork(currentTitle, roots);
    const covers = disneyArtworkUrls([...known, ...catalog, ...playerArtwork]);
    if (related.length || catalog.length) cacheDisneyCover(currentTitle, [...related, ...catalog]);
    return covers.length ? covers : playerArtwork.map(artworkUrl).filter(source => source.startsWith('data:image/'));
  }

  const send = () => {
    if (disneyPlayer) rememberDisneyCover();
    const roots = disneyPlayer ? playerRoots() : [];
    const video = playbackVideo(roots);
    if (!video) return;
    const playback = disneyPlayer ? trackDisneyPlayback(video, readDisneyEpisode(roots)) : null;

    const progress = playback ? readDisneyProgress(playback, roots) : null;
    if (playback?.refreshControls && !video.paused && (!playback.episode || !progress)) {
      playback.refreshControls = false;
      revealDisneyControls(video);
    }
    const metadata = navigator.mediaSession?.metadata;
    const netflix = globalThis.EdgeDeckNetflix?.read(metadata);
    const episode = playback?.episode ?? netflix?.episode ?? null;
    const title = metadata?.title || video.getAttribute('aria-label') || video.getAttribute('title') || document.title || '';
    const pageTitle = disneyPlayer ? document.title.replace(/\s*\|\s*Disney\+\s*$/i, '').trim() : '';
    const album = metadata?.album || '';
    const albumTitle = album.replace(disneySeasonSuffix, '').trim();
    const episodeKey = disneyTitleKey(episode?.title || title);
    const series = disneyPlayer && (episode || disneySeasonSuffix.test(album))
      ? [albumTitle, pageTitle].find(candidate => {
        const key = disneyTitleKey(candidate);
        return key && key !== 'disney+' && key !== episodeKey;
      }) : '';
    const artist = disneyPlayer ? 'Disney+' : netflix ? 'Netflix' : plexPlayer ? 'Plex' : (metadata?.artist || location.hostname.replace(/^www\./, ''));
    const browserTitle = (episode && series) || netflix?.title || title;
    const coverTitle = series || (disneyTitleKey(pageTitle) === 'disney+' ? title : pageTitle || title);
    const [artwork, ...artworkAlternatives] = mediaArtwork(video, metadata, coverTitle, roots);
    const seriesTitle = plexPlayer ? metadata?.artist || '' : '';
    const payload = {
      available: true,
      title: browserTitle,
      artist,
      seriesTitle,
      episode,
      album,
      status: video.ended ? 'Stopped' : video.paused ? 'Paused' : 'Playing',
      positionSeconds: disneyPlayer ? (progress?.position ?? 0) : video.currentTime,
      durationSeconds: disneyPlayer ? (progress?.duration ?? 0) : video.duration,
      canSeek: Boolean(disneyPlayer && progress?.duration),
      nextTarget,
      canSkipNext: Boolean(disneyPlayer && nextEpisodeButton(roots)),
      artwork,
      artworkAlternatives
    };
    const signature = [payload.title, episode?.season, episode?.episode, episode?.title, artist, album, seriesTitle, payload.status, Math.floor(video.currentTime), video.duration, artwork, ...artworkAlternatives].join('|');
    const now = Date.now();
    const plexHeartbeat = plexPlayer && now - lastReportAt >= 3000;
    if (!disneyPlayer && signature === lastSignature && !plexHeartbeat) return;
    lastSignature = signature;
    lastReportAt = now;
    chrome.runtime.sendMessage({ type: 'edge-deck-media', payload }).catch(() => {});
  };
  if (disneyPlayer) rememberDisneyCover();
  setInterval(send, 1000);
  if (plexPlayer) {
    document.addEventListener('loadedmetadata', send, true);
    document.addEventListener('playing', send, true);
  }
  document.addEventListener('play', send, true);
  document.addEventListener('pause', send, true);
})();
