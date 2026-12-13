(() => {
  if (window.top !== window || !/(^|\.)netflix\.com$/i.test(location.hostname)) return;

  const headings = 'h1, h2, h3, h4, h5, h6, [role="heading"]';
  const titleSelector = '[data-uia="video-title"], [data-uia="player-title"]';
  const seasonPattern = /(?:^|[\s:·–-])(?:saison|season|s)\s*(\d{1,3})(?=$|[\s:·–-]|e\d)/i;
  const episodePattern = /(?:^|[\s:·–-]|(?<=\d))(?:(?:é|e)pisode|(?:é|e)p\.?|e)\s*(\d{1,4})(?!\d)/i;
  const normalize = value => String(value || '').replace(/\s+/g, ' ').trim();
  const titleText = value => normalize(value)
    .replace(/^(?:regarder|watch)\s+/i, '').replace(/\s*[|–-]\s*netflix\s*$/i, '').trim();
  const showTitle = value => {
    const result = titleText(value);
    return /^netflix(?:\.com)?$/i.test(result) ? '' : result.slice(0, 300);
  };
  let current;

  function parseEpisode(lines) {
    let season = null;
    let episode = null;
    let title = '';
    for (const line of lines) {
      const seasonMatch = line.match(seasonPattern);
      const episodeMatch = line.match(episodePattern);
      if (seasonMatch) season ??= Number(seasonMatch[1]);
      if (!episodeMatch) continue;
      episode ??= Number(episodeMatch[1]);
      const name = normalize(line.replace(seasonPattern, '').replace(episodePattern, ''))
        .replace(/^[\s:·–-]+|[\s:·–-]+$/g, '');
      if (name) title = name.slice(0, 240);
    }
    return episode > 0 ? { season, episode, title } : null;
  }

  function overlayDetails(doc) {
    // The paused player's accessible group gives a series heading, a season
    // heading and an episode heading. The transport uses a compact title block.
    for (const group of doc.querySelectorAll('[aria-label*="regardez" i], [aria-label*="watching" i], [aria-labelledby]')) {
      const lines = [...group.querySelectorAll(headings)].map(node => normalize(node.textContent)).filter(Boolean);
      if (lines.length < 2 || lines.length > 4 || !lines.slice(1).some(line => seasonPattern.test(line) || episodePattern.test(line))) continue;
      const title = showTitle(lines[0]);
      if (title) return { title, episode: parseEpisode(lines.slice(1)) };
    }

    for (const block of doc.querySelectorAll(titleSelector)) {
      const heading = block.querySelector(headings) || block.firstElementChild;
      const title = showTitle(heading?.textContent);
      if (!title) continue;
      const lines = [...block.children].filter(node => node !== heading).map(node => normalize(node.textContent));
      const remainder = normalize(block.textContent).slice(normalize(heading.textContent).length);
      return { title, episode: parseEpisode([...lines, remainder]) };
    }
    return null;
  }

  function read(metadata) {
    const id = location.pathname.match(/^\/watch\/(\d{6,10})\/?$/)?.[1];
    if (!id) {
      current = null;
      return null;
    }

    if (current?.id !== id) {
      current = { id, previousOverlay: current?.overlaySignature || '' };
    }

    const overlay = overlayDetails(document);
    if (overlay) {
      const signature = JSON.stringify(overlay);
      if (signature !== current.previousOverlay) {
        current.overlay = {
          title: overlay.title,
          episode: overlay.episode ?? current.overlay?.episode ?? null
        };
        current.overlaySignature = signature;
      }
    }

    const title = current.overlay?.title || showTitle(metadata?.title) || showTitle(document.title);
    return { title, episode: current.overlay?.episode ?? null };
  }

  globalThis.EdgeDeckNetflix = { read };
})();