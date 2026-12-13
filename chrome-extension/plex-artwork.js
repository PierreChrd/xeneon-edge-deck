(() => {
  const maxBytes = 3 * 1024 * 1024;
  const maxEdge = 960;
  const retryMs = 10000;
  const metadataArtwork = /^\/library\/metadata\/\d+\/(?:thumb|art|poster)(?:\/\d+)?$/i;
  const transcodedArtwork = /^\/photo\/(?:\:|%3a)\/transcode$/i;
  const imageTypes = ['image/jpeg', 'image/png', 'image/webp'];
  let active;

  function isPlexWeb() {
    return /^https?:$/.test(location.protocol) && /^(?:\/web\/?|\/web\/index\.html)$/i.test(location.pathname) &&
      (location.hostname === 'app.plex.tv' || location.hostname.endsWith('.plex.direct') ||
        /^#!\/(?:server|home|media|playqueue)(?:\/|\?|$)/i.test(location.hash));
  }

  function artworkUrl(value) {
    if (typeof value !== 'string' || value.length > 4096) return null;
    try {
      const url = new URL(value, location.href);
      if (url.origin !== location.origin || url.username || url.password) return null;
      if (metadataArtwork.test(url.pathname)) return url.href;
      if (!transcodedArtwork.test(url.pathname)) return null;
      const target = new URL(url.searchParams.get('url') || '', location.origin);
      const plexLoopback = target.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) &&
        target.port === '32400';
      return (target.origin === location.origin || plexLoopback) && !target.username &&
        !target.password && metadataArtwork.test(target.pathname) ? url.href : null;
    } catch { return null; }
  }

  function titleKey(title) {
    return String(title || '').normalize('NFKC').toLowerCase()
      .replace(/\s+[·–—-]\s*(?:saison|season)\s+\d+\s*$/i, '')
      .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  }

  function encode(image, width, height) {
    if (!width || !height || width < 100 || height < 100) return null;
    const scale = Math.min(1, maxEdge / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) return null;
    try {
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/jpeg', 0.84);
    } catch { return null; }
  }

  async function download(url) {
    const response = await fetch(url, {
      credentials: 'same-origin', redirect: 'error', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(3500)
    });
    const type = response.headers.get('content-type')?.split(';')[0].toLowerCase();
    if (!response.ok || !response.body || !imageTypes.includes(type) ||
        Number(response.headers.get('content-length')) > maxBytes) {
      await response.body?.cancel();
      return null;
    }
    let size = 0;
    const chunks = [];
    for await (const chunk of response.body) {
      size += chunk.byteLength;
      if (size > maxBytes) return null;
      chunks.push(chunk);
    }
    const image = await createImageBitmap(new Blob(chunks, { type }));
    try { return encode(image, image.width, image.height); }
    finally { image.close(); }
  }

  async function readArtwork(entry, urls) {
    for (const url of urls) {
      const artwork = await download(url).catch(() => null);
      if (entry !== active) return;
      if (artwork) {
        entry.artwork = artwork;
        return;
      }
    }
  }

  function matchesTitle(node, titles) {
    const label = node.alt || node.getAttribute('aria-label') || node.getAttribute('title') ||
      node.closest?.('[aria-label]')?.getAttribute('aria-label') || '';
    return [label, ...label.split(',')].some(item => titles.has(titleKey(item)));
  }

  function cover(video, metadata) {
    const artwork = [...(metadata?.artwork || [])];
    const titleKeys = [metadata?.title, metadata?.album, metadata?.artist].map(titleKey).filter(Boolean);
    const identity = [...titleKeys, video.currentSrc].join('\n');
    if (identity !== active?.identity) active = { identity };
    if (active.artwork) return active.artwork;
    if (active.pending || Date.now() - active.attemptedAt < retryMs) return null;

    const titles = new Set(titleKeys);
    const sized = item => Number.parseInt(item.sizes, 10) || 0;
    const metadataUrls = artwork.sort((a, b) => sized(b) - sized(a)).map(item => artworkUrl(item.src)).filter(Boolean);
    const known = new Set(metadataUrls);
    const named = [];
    for (const image of document.images) {
      const url = artworkUrl(image.currentSrc || image.src);
      if (!url || (!known.has(url) && !matchesTitle(image, titles))) continue;
      if (image.complete) {
        const artwork = encode(image, image.naturalWidth, image.naturalHeight);
        if (artwork) return active.artwork = artwork;
      }
      named.push(url);
    }
    if (titles.size && !metadataUrls.length && !named.length) {
      for (const tile of document.querySelectorAll('[style*="background-image"]')) {
        if (!matchesTitle(tile, titles)) continue;
        const source = tile.style.backgroundImage.match(/^url\(["']?(.*?)["']?\)$/i)?.[1];
        const url = artworkUrl(source);
        if (url) named.push(url);
        if (named.length >= 3) break;
      }
    }
    const urls = [...new Set([...metadataUrls, artworkUrl(video.poster), ...named].filter(Boolean))].slice(0, 3);
    if (!urls.length) return null;
    const entry = active;
    entry.attemptedAt = Date.now();
    entry.pending = true;
    void readArtwork(entry, urls).finally(() => { entry.pending = false; });
    return null;
  }

  globalThis.EdgeDeckPlexArtwork = { isPlexWeb, cover };
})();
