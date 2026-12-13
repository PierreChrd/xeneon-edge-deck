/* Edge Deck — "Instrument" screens for the XENEON output.
   Loaded after app.js. Replaces the markup of the output screens (Home, Maison,
   Agenda, Cinéma) and of the Control Center so they follow the design mockup,
   while keeping every data-* hook that app.js binds to (Home Assistant
   commands, DDC/CI brightness, media session, system volume, PC stats,
   PowerShell buttons and the shutdown timer). */
(() => {
  const icon = name => iconMarkup(name);
  const frenchNumber = value => String(value).replace('.', ',');
  const capitalize = text => text ? text.charAt(0).toUpperCase() + text.slice(1) : text;
  const timeText = () => new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());
  const shortDate = () => capitalize(new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' }).format(new Date()));
  const longDate = () => capitalize(new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date()));
  function isoWeek(date = new Date()) {
    const day = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
    const weekday = day.getUTCDay() || 7;
    day.setUTCDate(day.getUTCDate() + 4 - weekday);
    const yearStart = new Date(Date.UTC(day.getUTCFullYear(), 0, 1));
    return Math.ceil(((day - yearStart) / 86400000 + 1) / 7);
  }
  const normalize = text => String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

  /* ---------- Home sections: Maintenant, En lecture, Favoris, Luminosité, Ce PC ---------- */
  homeSectionIds.splice(0, homeSectionIds.length, 'clock', 'media', 'quick', 'ddc', 'pc');
  delete homeSectionMeta.weather;
  Object.assign(homeSectionMeta, {
    clock: { title: 'Maintenant', icon: 'clock' },
    media: { title: 'En lecture', icon: 'play' },
    quick: { title: 'Favoris', icon: 'bulb' },
    ddc: { title: 'Luminosité des écrans', icon: 'sun' },
    pc: { title: 'Ce PC', icon: 'monitor' }
  });
  homeSlotLabels.splice(0, homeSlotLabels.length, 'Position 1', 'Position 2', 'Position 3', 'Position 4', 'Position 5');
  // Orders saved before this layout still contain the old "weather" section: start from the new default.
  if (Array.isArray(state.homeSectionOrder) && state.homeSectionOrder.includes('weather')) {
    state.homeSectionOrder = [...homeSectionIds];
    save(false);
  }

  /* ---------- Shared pieces ---------- */
  function statusBar(title) {
    const connected = Boolean(state.ha?.connected);
    return `<header class="ed-status">
      <span class="ed-status-title">${esc(title)}</span>
      <span class="ed-status-fill"></span>
      <span class="ed-status-item"><i class="ed-dot${connected ? ' is-on' : ''}" aria-hidden="true"></i>${connected ? 'Home Assistant connecté' : 'Home Assistant non connecté'}</span>
      <span class="ed-status-item" data-ed-date>${esc(shortDate())}</span>
      <span class="ed-status-item ed-status-time" data-ed-time>${timeText()}</span>
    </header>`;
  }
  const label = (left, right = '') => `<div class="ed-label"><span>${left}</span><span>${right}</span></div>`;
  function fader({ wrapperClass = '', valueAttr = '', valueText, name, input, swatch = '', actions = '' }) {
    return `<div class="ed-fader ${wrapperClass}">
      <span class="ed-fader-value" ${valueAttr}>${valueText}</span>
      <div class="ed-fader-body"><span class="ed-ticks" aria-hidden="true"></span>${input}</div>
      <span class="ed-fader-name">${swatch}${name}</span>
      ${actions}
    </div>`;
  }
  function monitorName(monitor, index) {
    const raw = String(monitor.friendlyName || monitor.name || monitor.displayName || 'Écran');
    const cleaned = raw.replace(/^Generic Monitor\s*\((.*)\)$/i, '$1').replace(/^(?:DELL|ASUS|ACER|LG|SAMSUNG|CORSAIR)\s+/i, '').trim();
    return { raw, short: /^Generic (?:PnP )?Monitor$/i.test(cleaned) || !cleaned ? `Écran ${index + 1}` : cleaned };
  }
  function ddcFader(monitor, { raw, short }, actions) {
    const value = ddcBrightness(monitor) ?? 50;
    return fader({
      wrapperClass: 'ed-ddc',
      valueAttr: 'data-ddc-value',
      valueText: monitor.supported ? `${value} %` : 'N/D',
      name: `<span title="${esc(raw)}">${esc(short)}</span>`,
      input: `<input class="ed-range" type="range" min="0" max="100" step="1" value="${value}" data-ddc-brightness="${esc(monitor.id)}" aria-label="Luminosité ${esc(raw)}" ${monitor.supported ? '' : 'disabled'}>`,
      actions
    });
  }
  function ddcFaders(limit) {
    if (!availableDdcMonitors.length) return '<p class="ed-empty">Aucun écran DDC/CI détecté. Active DDC/CI dans le menu du moniteur.</p>';
    return availableDdcMonitors.slice(0, limit).map((monitor, index) => ddcFader(monitor, monitorName(monitor, index))).join('');
  }
  function liveEntity(entity) {
    const live = availableEntities.find(item => item.id === entity.id);
    const saved = state.entities.find(item => item.id === entity.id);
    return { ...(live || {}), ...entity, ...(saved ? { name: saved.name || entity.name, on: saved.on } : {}) };
  }
  function brightnessPercent(entity) {
    return Math.max(1, Math.round(Number(entity.attributes?.brightness ?? entity.brightness ?? 255) / 255 * 100));
  }
  function tileState(entity) {
    if (isActionEntity(entity)) return 'Scène';
    if (entityDomain(entity) === 'light' && entity.on) return `${brightnessPercent(entity)} %`;
    if (entityDomain(entity) === 'climate') {
      const target = entity.attributes?.temperature ?? entity.attributes?.current_temperature;
      const modes = { heat: 'Chauffe', cool: 'Refroidit', auto: 'Auto', heat_cool: 'Auto', dry: 'Déshumidifie', fan_only: 'Ventile', off: 'Éteint' };
      if (entity.state === 'off') return 'Éteint';
      return target != null ? `${frenchNumber(target)}°` : (modes[entity.state] || entityStatus(entity));
    }
    return entityStatus(entity);
  }
  const mediaHooks = 'data-player-enhanced="true"';
  const replayIcon = '<svg class="ed-glyph" viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 12a7.5 7.5 0 1 0 2.4-5.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M4.2 3.8v3.9h3.9" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><text x="12.4" y="15.1" text-anchor="middle">10</text></svg>';
  const forwardIcon = '<svg class="ed-glyph" viewBox="0 0 24 24" aria-hidden="true"><path d="M19.5 12a7.5 7.5 0 1 1-2.4-5.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M19.8 3.8v3.9h-3.9" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><text x="11.6" y="15.1" text-anchor="middle">10</text></svg>';
  const stopIcon = '<svg class="ed-glyph" viewBox="0 0 24 24" aria-hidden="true"><rect x="6.5" y="6.5" width="11" height="11" rx="2" fill="currentColor"/></svg>';
  const playIcon = '<svg class="ed-glyph" viewBox="0 0 24 24" aria-hidden="true"><path d="M8.5 5.8v12.4a.8.8 0 0 0 1.2.7l9.9-6.2a.8.8 0 0 0 0-1.4L9.7 5.1a.8.8 0 0 0-1.2.7z" fill="currentColor"/></svg>';
  const pauseIcon = '<svg class="ed-glyph" viewBox="0 0 24 24" aria-hidden="true"><rect x="6.5" y="5" width="4" height="14" rx="1.2" fill="currentColor"/><rect x="13.5" y="5" width="4" height="14" rx="1.2" fill="currentColor"/></svg>';
  const nextIcon = '<svg class="ed-glyph" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 5.5v13l10-6.5z" fill="currentColor"/><path d="M18.5 6v12" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
  let nextEpisodePending = false;
  function transport(size = '') {
    return `<div class="cinema-transport ed-transport ${size}">
      <button type="button" class="ed-key" data-media-command="Stop" aria-label="Arrêter la lecture" title="Arrêter">${stopIcon}</button>
      <button type="button" class="ed-key" data-ed-seek="-10" data-cinema-seek-step aria-label="Reculer de 10 secondes" title="Reculer de 10 s">${replayIcon}</button>
      <button type="button" class="cinema-play-main ed-play" data-media-command="Play" aria-label="Lecture" title="Lecture">${playIcon}</button>
      <button type="button" class="ed-key" data-ed-seek="10" data-cinema-seek-step aria-label="Avancer de 10 secondes" title="Avancer de 10 s">${forwardIcon}</button>
      ${size ? `<button type="button" class="ed-key ed-next" data-cinema-next aria-label="Épisode suivant" title="Épisode suivant" disabled>${nextIcon}<small>Suivant</small></button>` : ''}
    </div>`;
  }
  function timeline() {
    return `<div class="ed-seekbar">
      <span class="ed-time" data-cinema-position>--:--</span>
      <input class="ed-seek" type="range" min="0" max="0" step="1" value="0" data-cinema-seek aria-label="Position dans le média" disabled>
      <span class="ed-time ed-time-end" data-ed-remaining>--:--</span>
    </div>`;
  }
  function cover(extraClass = '') {
    return `<div class="ed-cover ${extraClass}"><img data-cinema-artwork alt="Pochette du média" hidden><div class="ed-cover-empty" data-cinema-art-fallback>${icon('film')}<span data-cinema-fallback-title>Aucun média détecté</span></div></div>`;
  }

  /* ---------- Home ---------- */
  function homeWeather() {
    const weather = availableWeather[0];
    const attrs = weather?.attributes || {};
    const outside = homeSensor(/temperature exterieure|temperature.*outdoor|outdoor.*temperature/);
    const humidity = attrs.humidity ?? homeSensor(/humidite exterieure|outdoor.*humidity|humidite.*outdoor/)?.state;
    const wind = attrs.wind_speed != null ? `${frenchNumber(attrs.wind_speed)} ${attrs.wind_speed_unit || 'km/h'}` : (() => { const sensor = homeSensor(/vent|wind/); return sensor ? `${frenchNumber(sensor.state)} ${sensor.unit || ''}` : null; })();
    const sunrise = homeSensor(/lever du soleil|sunrise|next rising/);
    const sunset = homeSensor(/coucher du soleil|sunset|next setting/);
    const condition = homeCondition(weather);
    const temperature = attrs.temperature ?? outside?.state;
    const cells = [
      attrs.apparent_temperature != null ? ['Ressenti', `${frenchNumber(Math.round(attrs.apparent_temperature))}°`] : null,
      humidity != null ? ['Humidité', `${frenchNumber(humidity)} %`] : null,
      wind ? ['Vent', wind] : null,
      attrs.pressure != null ? ['Pression', `${Math.round(attrs.pressure)} hPa`] : null,
      sunrise ? ['Lever', String(sunrise.state).slice(0, 5)] : null,
      sunset ? ['Coucher', String(sunset.state).slice(0, 5)] : null
    ].filter(Boolean).slice(0, 6);
    return { condition, temperature, cells };
  }
  const episodeDetails = () => `<div class="ed-episode" data-ed-episode hidden><span data-ed-episode-number></span><p data-ed-episode-title></p></div>`;
  function homeSections() {
    const { condition, temperature, cells } = homeWeather();
    const now = new Date();
    const clock = `<section class="ed-module ed-now home-layout-section" data-home-section="clock" style="order:${homeSectionSlot('clock')}">
      ${label('Maintenant', `Semaine ${isoWeek(now)}`)}
      <div class="ed-now-time"><span class="ed-clock" data-ed-clock>${timeText()}</span><span class="ed-now-date" data-ed-long-date>${esc(longDate())}</span></div>
      <div class="ed-now-weather">
        <span class="ed-figure ed-figure-l">${temperature != null ? `${esc(frenchNumber(Math.round(Number(temperature) * 10) / 10))}°` : '—'}</span>
        <span class="ed-now-condition"><strong>${esc(condition.label)}</strong><small>${availableWeather[0] ? 'Météo Home Assistant' : 'Ajoute une entité météo dans Home Assistant'}</small></span>
      </div>
      ${cells.length ? `<div class="ed-cells">${cells.map(([name, value]) => `<div class="ed-cell"><small>${esc(name)}</small><strong>${esc(value)}</strong></div>`).join('')}</div>` : ''}
    </section>`;

    const media = `<section class="ed-module ed-media home-layout-section cinema-dashboard-grid" ${mediaHooks} data-home-section="media" style="order:${homeSectionSlot('media')}">
      <div class="ed-label"><span data-cinema-status>Recherche du lecteur…</span><span data-cinema-source>Lecteur</span></div>
      <div class="ed-media-head">${cover()}<div class="ed-media-copy"><strong data-cinema-title>Aucun média en cours</strong>${episodeDetails()}<span data-cinema-artist>Lance une vidéo dans Brave, Chrome ou VLC</span></div></div>
      ${timeline()}
      ${transport()}
    </section>`;

    const source = state.entities.length ? state.entities.map(liveEntity) : availableEntities.filter(entity => ['light', 'switch', 'fan', 'cover', 'media_player', 'climate'].includes(entityDomain(entity)) && dashboardEntityVisible(entity));
    const favorites = source.filter(entity => entity.state !== 'unavailable').slice(0, 10);
    const onCount = favorites.filter(entity => entity.on && !isActionEntity(entity)).length;
    const tiles = favorites.map(entity => `<button type="button" class="ed-tile${entity.on && !isActionEntity(entity) ? ' is-on' : ''}" data-home-entity="${esc(entity.id)}" aria-pressed="${Boolean(entity.on)}" aria-label="${esc(entity.name)} : ${esc(tileState(entity))}">
        <span class="ed-tile-icon">${icon(dashboardEntityIcon(entity))}</span><span class="ed-tile-name">${esc(entity.name)}</span><span class="ed-tile-state">${esc(tileState(entity))}</span>
      </button>`).join('');
    const quick = `<section class="ed-module ed-favorites home-layout-section" data-home-section="quick" style="order:${homeSectionSlot('quick')}">
      ${label('Favoris', favorites.length ? `${onCount} sur ${favorites.length} allumés` : '')}
      ${tiles ? `<div class="ed-tile-grid">${tiles}</div>` : '<p class="ed-empty">Connecte Home Assistant puis ajoute tes appareils dans Maison connectée.</p>'}
    </section>`;

    const ddc = `<section class="ed-module ed-brightness home-layout-section" data-home-section="ddc" style="order:${homeSectionSlot('ddc')}">
      ${label('Luminosité', 'DDC/CI')}
      <div class="ed-fader-row">${ddcFaders(3)}</div>
    </section>`;

    const scripts = (state.homeScripts || []).slice(0, 2);
    while (scripts.length < 2) scripts.push({ name: `PowerShell ${scripts.length + 1}`, command: '' });
    const minutes = Math.max(10, Math.min(1440, Math.round((Number(state.shutdownMinutes) || 60) / 10) * 10));
    const shutdownActive = Number(state.pcShutdownAt) > Date.now();
    const pc = `<section class="ed-module ed-pc home-layout-section" data-home-section="pc" style="order:${homeSectionSlot('pc')}">
      <div class="ed-label"><span>Ce PC</span><span data-pc-ip>IP locale</span></div>
      <div class="ed-readout"><span>Processeur</span><strong data-pc-stat="cpu">–</strong></div>
      <div class="ed-readout"><span>Mémoire</span><strong data-pc-stat="ram">–</strong></div>
      <div class="ed-readout"><span>Température</span><strong data-pc-stat="temperature">–</strong></div>
      <div class="ed-stack">
        ${scripts.map((script, index) => `<div class="ed-stack-row">
          <button type="button" class="ed-stack-main" data-home-script="${index}" ${script.command ? '' : `data-configure-script="${index}"`}><span>${esc(script.command ? script.name : 'Configurer un bouton')}</span><small>${script.command ? 'PowerShell' : 'Toucher pour définir'}</small></button>
          ${script.command ? `<button type="button" class="ed-stack-side" data-home-script-edit="${index}" aria-label="Modifier ${esc(script.name)}">${icon('settings')}</button>` : ''}
        </div>`).join('')}
        <div class="ed-stack-row shutdown-control">
          <button type="button" class="ed-stack-main shutdown-toggle${shutdownActive ? ' is-active' : ''}" data-shutdown-toggle><span>Arrêt du PC · <span data-shutdown-label>${shutdownActive ? 'Annuler' : 'Programmer'}</span></span><small data-shutdown-countdown>Minuteur inactif</small></button>
          <div class="ed-stack-side shutdown-duration-picker">
            <button type="button" class="shutdown-minutes" data-shutdown-duration aria-expanded="false" aria-label="Durée avant arrêt" ${shutdownActive ? 'disabled' : ''}>${minutes} min</button>
            <div class="shutdown-stepper ed-stepper" data-shutdown-stepper hidden><button type="button" data-shutdown-adjust="-10" aria-label="Retirer 10 minutes">−10</button><output data-shutdown-value>${minutes}</output><button type="button" data-shutdown-adjust="10" aria-label="Ajouter 10 minutes">+10</button></div>
          </div>
        </div>
      </div>
    </section>`;
    return clock + media + quick + ddc + pc;
  }
  renderHomeDashboardMarkup = function () {
    return `<div class="ed-screen ed-screen-home">${statusBar(currentScreen()?.name || 'Home')}<div class="ed-body ed-home">${homeSections()}</div></div>`;
  };

  /* ---------- Maison (Home Assistant) ---------- */
  const haSelection = { room: '', light: '', devicePage: 0, sensorPage: 0 };
  const haPresent = item => !['unavailable', 'unknown'].includes(item.state);
  const sensorOrder = ['thermometer', 'droplet', 'presence', 'bolt', 'sun', 'wind'];
  const sensorRank = sensor => {
    const index = sensorOrder.indexOf(dashboardSensorIcon(sensor));
    return index < 0 ? sensorOrder.length : index;
  };

  function maisonData() {
    const coreEntities = (availableEntities.length ? availableEntities : state.entities).filter(haPresent).map(liveEntity);
    const favorites = new Set(state.entities.map(item => item.id));
    const usefulAction = item => favorites.has(item.id) || ['scene', 'script'].includes(entityDomain(item));
    const entities = coreEntities.filter(item => dashboardEntityVisible(item) || (isActionEntity(item) && usefulAction(item)));
    const sensors = availableSensors.filter(sensor => haPresent(sensor) && dashboardSensorVisible(sensor));
    const lights = entities.filter(entity => entityDomain(entity) === 'light');
    const devices = entities.filter(entity => entityDomain(entity) !== 'light');
    const rank = item => (favorites.has(item.id) ? 0 : 2) + (isActionEntity(item) ? 1 : 0);
    devices.sort((a, b) => rank(a) - rank(b));
    lights.sort((a, b) => Number(favorites.has(b.id)) - Number(favorites.has(a.id)));

    const weather = availableWeather.find(haPresent);
    const groups = new Map();
    function room(name) {
      const key = normalize(name);
      if (!groups.has(key)) groups.set(key, { key, name, lights: [], devices: [], sensors: [] });
      return groups.get(key);
    }
    for (const light of lights) room(dashboardArea(light)).lights.push(light);
    for (const device of devices) room(dashboardArea(device)).devices.push(device);
    for (const sensor of sensors) room(dashboardArea(sensor)).sensors.push(sensor);
    if (weather) room('Extérieur');
    const priority = group => group.lights.length ? 0 : group.devices.length ? 1 : group.key === 'exterieur' ? 2 : 3;
    const rooms = [...groups.values()].sort((a, b) => priority(a) - priority(b) || a.name.localeCompare(b.name, 'fr'));

    // Show distinct room readings up front. The room itself still has each sensor.
    const indoorSensors = rooms.filter(group => group.key !== 'exterieur').flatMap(group => group.sensors);
    const overviewSensors = sensorOrder.map(kind => indoorSensors.find(sensor => dashboardSensorIcon(sensor) === kind)).filter(Boolean);
    const overview = { lights, devices, sensors: [...new Set([...overviewSensors, ...sensors])] };
    return { rooms, overview, weather, lightsOn: lights.filter(light => light.on) };
  }

  function haPage(items, page, size) {
    const pages = Math.max(1, Math.ceil(items.length / size));
    const index = Math.min(page, pages - 1);
    return { index, pages, items: items.slice(index * size, (index + 1) * size) };
  }

  function haPager(kind, page, label) {
    if (page.pages < 2) return '';
    return `<div class="ed-ha-pager" aria-label="${label}">
      <button type="button" class="ed-chip-button" data-ed-ha-page="${kind}" data-ed-ha-index="${page.index}" data-ed-ha-step="-1" aria-label="${label} · précédent" ${page.index === 0 ? 'disabled' : ''}>${icon('chevronLeft')}</button>
      <span>${page.index + 1} / ${page.pages}</span>
      <button type="button" class="ed-chip-button" data-ed-ha-page="${kind}" data-ed-ha-index="${page.index}" data-ed-ha-step="1" aria-label="${label} · suivant" ${page.index + 1 === page.pages ? 'disabled' : ''}>${icon('chevronRight')}</button>
    </div>`;
  }

  function haRoomTile(entity) {
    const action = isActionEntity(entity);
    const active = Boolean(entity.on) && !action;
    const domain = entityDomain(entity);
    const status = action ? (domain === 'scene' ? 'Scène' : 'Action')
      : domain === 'media_player' && entity.state === 'playing' ? 'En lecture'
      : domain === 'media_player' && entity.state === 'paused' ? 'En pause'
      : tileState(entity);
    return `<button type="button" class="ed-tile ed-ha-device${active ? ' is-on' : ''}" data-ha-entity="${esc(entity.id)}"
      ${action ? '' : `aria-pressed="${active}"`} title="${esc(entity.name)}">
      <span class="ed-ha-device-top"><span class="ed-tile-icon">${icon(action ? 'sparkles' : dashboardEntityIcon(entity))}</span><span class="ed-tile-state">${esc(status)}</span></span>
      <strong class="ed-tile-name">${esc(entity.name)}</strong>
    </button>`;
  }

  function haSensorValue(sensor) {
    if (sensor.id?.startsWith('binary_sensor.')) {
      const presence = dashboardSensorIcon(sensor) === 'presence';
      if (sensor.state === 'on') return presence ? 'Détectée' : 'Actif';
      if (sensor.state === 'off') return presence ? 'Non détectée' : 'Inactif';
    }
    return frenchNumber(sensor.state);
  }

  function haSensorTile(sensor, overview) {
    const area = overview ? dashboardArea(sensor) : '';
    const name = sensor.name || area;
    const metric = { thermometer: 'Température', droplet: 'Humidité', presence: 'Présence', bolt: 'Puissance', wind: 'Vent' }[dashboardSensorIcon(sensor)];
    const caption = area && area !== 'Maison' && metric ? `${area} · ${metric}` : name;
    return `<div class="ed-ha-sensor" title="${esc(name)}">
      <span class="ed-ha-sensor-icon">${icon(dashboardSensorIcon(sensor))}</span>
      <div><strong>${esc(haSensorValue(sensor))}${sensor.unit ? ` <small>${esc(sensor.unit)}</small>` : ''}</strong>
      <span>${esc(caption)}</span></div>
    </div>`;
  }

  function haWeather(weather) {
    const attrs = weather?.attributes || {};
    if (!weather || attrs.temperature == null) return '';
    const condition = homeCondition(weather);
    return `<div class="ed-ha-weather">
      <span class="ed-ha-weather-icon">${icon(condition.icon)}</span>
      <div><span>Extérieur · ${esc(condition.label)}</span>
      <strong class="ed-figure">${esc(frenchNumber(attrs.temperature))}<small> ${esc(attrs.temperature_unit || '°C')}</small></strong></div>
      <div class="ed-ha-weather-details">
        ${attrs.humidity != null ? `<span title="Humidité">${icon('droplet')} ${esc(frenchNumber(attrs.humidity))} %</span>` : ''}
        ${attrs.wind_speed != null ? `<span title="Vent">${icon('wind')} ${esc(frenchNumber(attrs.wind_speed))} ${esc(attrs.wind_speed_unit || '')}</span>` : ''}
      </div>
    </div>`;
  }

  function haLightRange(light, kind, min, max, value, name, unit) {
    return `<label class="ed-ha-light-range">
      <span>${name}<strong data-light-value="${kind}">${value} ${unit}</strong></span>
      <span class="ed-ha-light-track"><input type="range" class="ed-range${kind === 'temperature' ? ' ed-temperature-range' : ''}"
        min="${min}" max="${max}" value="${value}" data-ha-${kind}="${esc(light.id)}" aria-label="${name} de ${esc(light.name)}"></span>
    </label>`;
  }

  function haLightControls(light, lights, lightsOn) {
    if (!light) return '<p class="ed-empty ed-ha-empty">Aucune lumière dans cette pièce.</p>';
    const attrs = light.attributes || {};
    const modes = light.supportedColorModes?.length ? light.supportedColorModes : (attrs.supported_color_modes || []);
    const dimmable = attrs.brightness != null || light.brightness != null || modes.some(mode => !['onoff', 'unknown'].includes(mode));
    const hasTemperature = modes.includes('color_temp');
    const hasColor = modes.some(mode => ['hs', 'xy', 'rgb', 'rgbw', 'rgbww'].includes(mode));
    const warmest = Number(attrs.min_color_temp_kelvin) || Math.round(1000000 / (Number(attrs.max_mireds) || 500));
    const coolest = Number(attrs.max_color_temp_kelvin) || Math.round(1000000 / (Number(attrs.min_mireds) || 153));
    const kelvin = Number(attrs.color_temp_kelvin) || (Number(attrs.color_temp) > 0 ? Math.round(1000000 / Number(attrs.color_temp)) : Math.round((warmest + coolest) / 2));
    const rgb = attrs.rgb_color || light.rgbColor || [255, 255, 255];
    const hex = '#' + rgb.slice(0, 3).map(channel => Math.round(Math.max(0, Math.min(255, Number(channel) || 0))).toString(16).padStart(2, '0')).join('');
    return `<div class="ed-ha-light-controls">
      <div class="ed-ha-light-select">
        <div><strong title="${esc(light.name)}">${esc(light.name)}</strong><span>${light.on ? 'Allumée' : 'Éteinte'}</span></div>
        ${lights.length > 1 ? `<button type="button" class="ed-chip-button" data-ed-ha-light aria-label="Lumière suivante">
          <span>${lights.indexOf(light) + 1} / ${lights.length}</span>${icon('chevronRight')}</button>` : ''}
      </div>
      <div class="ed-ha-light-ranges">
        ${dimmable ? haLightRange(light, 'brightness', 1, 100, brightnessPercent(light), 'Intensité', '%') : ''}
        ${hasTemperature && coolest > warmest ? haLightRange(light, 'temperature', warmest, coolest, Math.min(coolest, Math.max(warmest, kelvin)), 'Teinte du blanc', 'K') : ''}
        ${hasColor ? `<label class="ed-ha-color">Couleur<input type="color" value="${hex}" data-ha-color="${esc(light.id)}" aria-label="Couleur de ${esc(light.name)}"></label>` : ''}
      </div>
      <div class="ed-ha-light-actions">
        <button type="button" class="ed-light-toggle${light.on ? ' is-on' : ''}" data-ha-entity="${esc(light.id)}" aria-label="${light.on ? 'Éteindre' : 'Allumer'} ${esc(light.name)}">${icon('power')}${light.on ? 'Éteindre' : 'Allumer'}</button>
        ${lightsOn.length > 1 ? `<button type="button" class="ed-light-toggle" data-ed-all-off>${icon('bulb')}Tout éteindre <span>${lightsOn.length}</span></button>` : ''}
      </div>
    </div>`;
  }

  renderHADashboardMarkup = function () {
    const { rooms, overview, weather, lightsOn } = maisonData();
    const selected = rooms.find(room => room.key === haSelection.room);
    const current = selected || overview;
    const showWeather = !selected || selected.key === 'exterieur';
    const weatherMarkup = showWeather ? haWeather(weather) : '';
    const light = current.lights.find(item => item.id === haSelection.light) || current.lights[0];
    const sensorList = selected ? [...current.sensors].sort((a, b) => sensorRank(a) - sensorRank(b)) : current.sensors;
    const sensors = haPage(sensorList, haSelection.sensorPage, weatherMarkup ? 2 : 4);
    const devices = haPage(current.devices, haSelection.devicePage, 6);
    const roomTabs = [{ key: '', name: 'Vue d’ensemble', icon: 'grid' }, ...rooms.map(room => ({ ...room, icon: dashboardGroupIcon(room.name) }))];
    return `<div class="ed-screen ed-screen-maison">${statusBar(currentScreen()?.name || 'Home Assistant')}
      <nav class="ed-ha-nav" aria-label="Pièces et zones">${roomTabs.map(room => `<button type="button" data-ed-ha-room="${esc(room.key)}"
        aria-pressed="${room.key === (selected?.key || '')}">${icon(room.icon)}<span>${esc(room.name)}</span></button>`).join('')}</nav>
      <div class="ed-ha-board ed-body">
        <section class="ed-module ed-ha-panel ed-ha-ambience">
          <header class="ed-label ed-ha-heading"><h2>Ambiance</h2>${haPager('sensorPage', sensors, 'Capteurs')}</header>
          ${weatherMarkup}
          <div class="ed-ha-sensors">${sensors.items.map(sensor => haSensorTile(sensor, !selected)).join('')}${!weatherMarkup && !sensors.items.length ? '<p class="ed-empty ed-ha-empty">Aucune mesure dans cette pièce.</p>' : ''}</div>
        </section>
        <section class="ed-module ed-ha-panel">
          <header class="ed-label ed-ha-heading"><h2>Commandes</h2>${haPager('devicePage', devices, 'Commandes')}</header>
          <div class="ed-ha-devices">${devices.items.map(haRoomTile).join('') || '<p class="ed-empty ed-ha-empty">Aucune commande dans cette pièce.</p>'}</div>
        </section>
        <section class="ed-module ed-ha-panel ed-ha-light-panel">
          <header class="ed-label ed-ha-heading"><h2>Éclairage</h2></header>
          ${haLightControls(light, current.lights, selected ? [] : lightsOn)}
        </section>
      </div>
    </div>`;
  };

  function bindMaison(root) {
    if (!root.querySelector('.ed-screen-maison')) return;
    const nav = root.querySelector('.ed-ha-nav');
    const selected = nav.querySelector('[aria-pressed="true"]');
    if (selected && selected.offsetLeft + selected.offsetWidth > nav.clientWidth) {
      nav.scrollLeft = selected.offsetLeft - nav.firstElementChild.offsetLeft;
    }
    nav.querySelectorAll('[data-ed-ha-room]').forEach(button => {
      button.onclick = () => {
        Object.assign(haSelection, { room: button.dataset.edHaRoom, light: '', devicePage: 0, sensorPage: 0 });
        renderPreview();
        if (!nav.isConnected) root.querySelector('.ed-ha-nav [aria-pressed="true"]')?.focus({ preventScroll: true });
      };
    });
    root.querySelectorAll('[data-ed-ha-page]').forEach(button => {
      button.onclick = () => {
        const { edHaPage, edHaIndex, edHaStep } = button.dataset;
        const label = button.getAttribute('aria-label');
        haSelection[edHaPage] = Number(edHaIndex) + Number(edHaStep);
        renderPreview();
        const next = [...root.querySelectorAll(`[data-ed-ha-page="${edHaPage}"]:not(:disabled)`)];
        (next.find(control => control.getAttribute('aria-label') === label) || next[0])?.focus({ preventScroll: true });
      };
    });
    const nextLight = root.querySelector('[data-ed-ha-light]');
    if (nextLight) nextLight.onclick = () => {
      const { rooms, overview } = maisonData();
      const { lights } = rooms.find(room => room.key === haSelection.room) || overview;
      if (!lights.length) return;
      const current = Math.max(0, lights.findIndex(light => light.id === haSelection.light));
      haSelection.light = lights[(current + 1) % lights.length].id;
      renderPreview();
      root.querySelector('[data-ed-ha-light]')?.focus({ preventScroll: true });
    };
  }

  /* ---------- Cinéma ---------- */
  let editingCinemaMonitorOrder = false;
  function savedCinemaMonitorOrder() {
    return Array.isArray(state.cinemaMonitorOrder)
      ? [...new Set(state.cinemaMonitorOrder.filter(key => typeof key === 'string'))]
      : [];
  }
  function cinemaMonitorEntries() {
    const deviceCounts = new Map();
    for (const { deviceId } of availableDdcMonitors) {
      if (deviceId) deviceCounts.set(deviceId, (deviceCounts.get(deviceId) || 0) + 1);
    }
    const entries = availableDdcMonitors.map((monitor, index) => ({
      monitor,
      name: monitorName(monitor, index),
      key: deviceCounts.get(monitor.deviceId) === 1 ? `device:${monitor.deviceId}` : `output:${monitor.id}`
    }));
    const byKey = new Map(entries.map(entry => [entry.key, entry]));
    const orderedKeys = new Set([...savedCinemaMonitorOrder(), ...byKey.keys()]);
    return [...orderedKeys].filter(key => byKey.has(key)).map(key => byKey.get(key));
  }
  function cinemaMonitorMoves(key, name, index, length) {
    const arrow = (step, glyph, direction, disabled) => {
      const description = esc(`Déplacer ${name} vers la ${direction}`);
      return `<button type="button" class="ed-chip-button" data-ed-monitor-key="${esc(key)}" data-ed-monitor-step="${step}" aria-label="${description}" title="${description}" ${disabled ? 'disabled' : ''}>${icon(glyph)}</button>`;
    };
    return `<div class="ed-monitor-moves">${arrow(-1, 'chevronLeft', 'gauche', index === 0)}${arrow(1, 'chevronRight', 'droite', index === length - 1)}</div>`;
  }
  function moveCinemaMonitor(key, step) {
    if (!editingCinemaMonitorOrder || ![-1, 1].includes(step)) return;
    const visibleKeys = cinemaMonitorEntries().map(entry => entry.key);
    const from = visibleKeys.indexOf(key);
    const to = from + step;
    if (from < 0 || to < 0 || to >= visibleKeys.length) return;
    const visible = new Set(visibleKeys);
    const allKeys = new Set([...savedCinemaMonitorOrder(), ...visibleKeys]);
    [visibleKeys[from], visibleKeys[to]] = [visibleKeys[to], visibleKeys[from]];
    // Keep disconnected displays in their saved slots.
    let index = 0;
    state.cinemaMonitorOrder = [...allKeys].map(saved => visible.has(saved) ? visibleKeys[index++] : saved);
    save();
    renderPreview();
  }
  renderCinemaDashboardMarkup = function () {
    const monitors = cinemaMonitorEntries();
    const editingOrder = editingCinemaMonitorOrder && monitors.length > 1;
    const orderLabel = editingOrder ? 'Valider l’ordre des écrans' : 'Réordonner les écrans';
    const lights = cinemaLightEntities().map(liveEntity);
    const lightFaders = lights.length ? lights.map(light => {
      const attrs = light.attributes || {};
      const modes = light.supportedColorModes?.length ? light.supportedColorModes : (attrs.supported_color_modes || []);
      const brightness = light.on ? brightnessPercent(light) : 1;
      const intensityFader = fader({
        valueAttr: 'data-cinema-level',
        valueText: light.on ? `${brightness} %` : 'Éteinte',
        name: 'Intensité',
        input: `<input class="ed-range" type="range" min="1" max="100" step="1" value="${brightness}" data-cinema-light-level="${esc(light.id)}" aria-label="Intensité de ${esc(light.name)}">`
      });

      let temperatureFader = '';
      if (modes.includes('color_temp')) {
        const warmest = Number(attrs.min_color_temp_kelvin) || Math.round(1000000 / (Number(attrs.max_mireds) || 455));
        const coolest = Number(attrs.max_color_temp_kelvin) || Math.round(1000000 / (Number(attrs.min_mireds) || 154));
        const current = Number(attrs.color_temp_kelvin) ||
          (Number(attrs.color_temp) > 0 ? Math.round(1000000 / Number(attrs.color_temp)) : 0) ||
          Math.round((warmest + coolest) / 2);
        const kelvin = Math.min(coolest, Math.max(warmest, current));
        temperatureFader = fader({
          valueAttr: 'data-cinema-temperature',
          valueText: `${kelvin} K`,
          name: 'Couleur',
          input: `<input class="ed-range ed-temperature-range" type="range" min="${warmest}" max="${coolest}" step="1" value="${kelvin}" data-cinema-light-temperature="${esc(light.id)}" aria-label="Couleur du blanc de ${esc(light.name)}">`
        });
      }

      return `<div class="cinema-light-row ed-light">
        <div class="ed-fader-row ed-light-faders">${intensityFader}${temperatureFader}</div>
        <button type="button" class="ed-light-toggle cinema-light-toggle${light.on ? ' is-on' : ''}" data-cinema-light-toggle="${esc(light.id)}" aria-pressed="${Boolean(light.on)}">${esc(light.name)}</button>
      </div>`;
    }).join('') : '<p class="ed-empty">Connecte Home Assistant pour régler tes lumières.</p>';
    return `<div class="ed-screen ed-screen-cinema">${statusBar(currentScreen()?.name || 'Cinéma')}<div class="ed-body ed-cinema cinema-dashboard-grid" ${mediaHooks}>
      ${cover('ed-cover-xl')}
      <section class="ed-module ed-cinema-info">
        <div class="ed-label"><span data-cinema-status>Recherche du lecteur…</span><span data-cinema-source>Lecteur</span></div>
        <div class="ed-cinema-title">
          <strong data-cinema-title>Aucun média en cours</strong>
          ${episodeDetails()}
          <span data-cinema-artist>Lance une vidéo dans Brave, Chrome ou VLC</span>
        </div>
        ${timeline()}
        ${transport('ed-transport-l')}
        <small class="ed-caption" data-cinema-caption>Lance une vidéo sur Brave, Chrome ou VLC pour afficher ses informations.</small>
      </section>
      <section class="ed-module ed-cinema-lights">
        ${label('Lumières', lights.length ? `${lights.length} dans la pièce` : '')}
        <div class="ed-fader-row">${lightFaders}</div>
      </section>
      <section class="ed-module ed-cinema-sound cinema-volume">
        <div class="ed-label ed-label-action"><span>Son et écrans · <span data-pc-volume-state>Volume système</span></span>
          <div class="ed-cinema-sound-actions">
            ${monitors.length > 1 ? `<button type="button" class="ed-chip-button ed-monitor-order-toggle" data-ed-monitor-order aria-pressed="${editingOrder}" aria-label="${orderLabel}" title="${orderLabel}">${icon(editingOrder ? 'check' : 'arrowLeftRight')}</button>` : ''}
            <button type="button" class="ed-chip-button" data-pc-volume-mute aria-label="Couper le son">${icon('volume')}</button>
          </div>
        </div>
        <div class="ed-cinema-faders">
          ${fader({ valueAttr: 'data-pc-volume-value', valueText: '-- %', name: 'Volume', input: '<input class="ed-range" type="range" min="0" max="100" step="1" value="50" data-pc-volume aria-label="Volume principal du PC">', actions: editingOrder ? '<div class="ed-monitor-moves" aria-hidden="true"></div>' : '' })}
          ${monitors.map(({ monitor, name, key }, index) =>
            ddcFader(monitor, name, editingOrder ? cinemaMonitorMoves(key, name.short, index, monitors.length) : '')).join('')}
        </div>
      </section>
    </div></div>`;
  };

  /* ---------- Agenda ---------- */
  const baseCalendarMarkup = renderCalendarDashboardMarkup;
  renderCalendarDashboardMarkup = function () {
    return `<div class="ed-screen ed-screen-calendar">${statusBar(currentScreen()?.name || 'Agenda')}<div class="ed-body ed-calendar">${baseCalendarMarkup()}</div></div>`;
  };

  /* ---------- Bindings added on top of app.js ---------- */
  function bindSeek(root) {
    root.querySelectorAll('[data-ed-seek]').forEach(button => { button.onclick = () => seekMediaBy(Number(button.dataset.edSeek)); });
    root.querySelectorAll('.ed-screen [data-cinema-seek]').forEach(seek => {
      // While a finger is on the bar the live position must not overwrite it.
      seek.onpointerdown = () => { cinemaSeeking = true; };
      const release = () => setTimeout(() => { if (!seekRequestPending) cinemaSeeking = false; }, 250);
      seek.onpointerup = release;
      seek.onpointercancel = release;
      seek.oninput = () => {
        cinemaSeeking = true;
        const value = Number(seek.value), max = Number(seek.max) || 0;
        for (const container of dashboardContainers()) {
          container.querySelectorAll('.ed-screen [data-cinema-seek]').forEach(peer => { if (peer !== seek) peer.value = String(value); });
          container.querySelectorAll('.ed-screen [data-cinema-position]').forEach(label => { label.textContent = formatMediaTime(value); });
          container.querySelectorAll('.ed-screen [data-ed-remaining]').forEach(label => { label.textContent = max ? '−' + formatMediaTime(max - value) : '--:--'; });
        }
        syncRangeFills(root);
      };
      seek.onchange = async () => {
        seekRequestPending = true;
        try { await seekMediaPosition(Number(seek.value)); } finally { seekRequestPending = false; cinemaSeeking = false; updateTimeline(); }
      };
    });
  }
  let seekRequestPending = false;
  // Remaining time and bar fill, refreshed more often than app.js's one-second timeline.
  function updateTimeline() {
    const { position, duration, playing, updatedAt } = cinemaTimelineData;
    const elapsed = Math.min(duration, position + (playing ? (Date.now() - updatedAt) / 1000 : 0));
    for (const container of dashboardContainers()) {
      container.querySelectorAll('.ed-screen .ed-seekbar').forEach(bar => {
        const seek = bar.querySelector('[data-cinema-seek]');
        const shown = cinemaSeeking && seek ? Number(seek.value) : elapsed;
        if (seek && !cinemaSeeking) {
          seek.max = String(Math.floor(duration));
          seek.value = String(Math.floor(elapsed));
        }
        if (seek) seek.style.setProperty('--fill', duration ? `${Math.max(0, Math.min(100, shown / duration * 100)).toFixed(2)}%` : '0%');
        const position = bar.querySelector('[data-cinema-position]');
        const remaining = bar.querySelector('[data-ed-remaining]');
        if (position && !cinemaSeeking) position.textContent = duration ? formatMediaTime(elapsed) : '--:--';
        if (remaining && !cinemaSeeking) remaining.textContent = duration ? '−' + formatMediaTime(Math.max(0, duration - elapsed)) : '--:--';
        bar.classList.toggle('is-live', Boolean(currentMediaSnapshot?.available && duration));
      });
    }
  }
  setInterval(updateTimeline, 250);
  async function turnEverythingOff() {
    const { lightsOn } = maisonData();
    if (!lightsOn.length) return;
    if (!state.ha.connected) {
      for (const light of lightsOn) { const saved = state.entities.find(item => item.id === light.id); if (saved) saved.on = false; const live = availableEntities.find(item => item.id === light.id); if (live) live.on = false; }
      save(); renderAll(); notify('Lumières éteintes · mode aperçu');
      return;
    }
    const results = await Promise.all(lightsOn.map(light => callService(light, 'turn_off')));
    lightsOn.forEach((light, index) => {
      if (!results[index]) return;
      const saved = state.entities.find(item => item.id === light.id); if (saved) saved.on = false;
      const live = availableEntities.find(item => item.id === light.id); if (live) live.on = false;
    });
    save(); renderAll();
    notify(results.every(Boolean) ? 'Toutes les lumières sont éteintes' : 'Certaines lumières n’ont pas répondu');
  }
  function bindDeckScreen(root) {
    if (!root?.querySelector('.ed-screen')) return;
    bindMaison(root);
    bindSeek(root);
    root.querySelectorAll('[data-ed-monitor-order]').forEach(button => {
      button.onclick = () => {
        editingCinemaMonitorOrder = !editingCinemaMonitorOrder;
        renderPreview();
      };
    });
    root.querySelectorAll('[data-ed-monitor-step]').forEach(button => {
      button.onclick = () => moveCinemaMonitor(button.dataset.edMonitorKey, Number(button.dataset.edMonitorStep));
    });
    root.querySelectorAll('[data-cinema-next]').forEach(button => {
      button.onclick = async () => {
        if (nextEpisodePending || !window.edgeDeck?.controlMedia) return;
        nextEpisodePending = true;
        const snapshot = currentMediaSnapshot;
        button.disabled = true;
        try {
          const result = await window.edgeDeck.controlMedia('Next', 0, snapshot.source);
          if (!result?.ok) notify(result?.error || 'Épisode suivant indisponible.');
          else {
            if (result.available) renderMediaState(result);
            setTimeout(refreshMediaState, 700);
          }
        } catch {
          notify('Impossible de passer à l’épisode suivant.');
        } finally {
          nextEpisodePending = false;
          updateNextEpisodeButtons(currentMediaSnapshot);
        }
      };
    });
    root.querySelectorAll('[data-ed-all-off]').forEach(button => { button.onclick = turnEverythingOff; });
    syncRangeFills(root);
  }
  const baseRenderPreview = renderPreview;
  renderPreview = function () {
    if (deferOutputRender(renderPreview)) return;
    baseRenderPreview();
    for (const container of dashboardContainers()) bindDeckScreen(container);
    if (dashboardContainers().some(container => container.querySelector('.ed-screen .cinema-dashboard-grid, .ed-screen.cinema-dashboard-grid, .ed-media'))) {
      renderMediaState(currentMediaSnapshot);
      refreshShutdownCountdown();
      refreshSystemStats();
    }
  };
  function updateNextEpisodeButtons(media) {
    for (const container of dashboardContainers()) {
      container.querySelectorAll('[data-cinema-next]').forEach(button => {
        const available = Boolean(media?.available && media.canSkipNext);
        button.disabled = nextEpisodePending || !available;
        button.title = available ? 'Épisode suivant' : 'Épisode suivant indisponible pour ce lecteur';
      });
    }
  }

  const previousRenderMediaState = renderMediaState;
  renderMediaState = function (result) {
    previousRenderMediaState(result);
    updateNextEpisodeButtons(result);
    for (const container of dashboardContainers()) {
      const episodeBlock = container.querySelector('[data-ed-episode]');
      if (episodeBlock) {
        const episode = result?.available ? result.episode : null;
        episodeBlock.hidden = !episode;
        episodeBlock.querySelector('[data-ed-episode-number]').textContent =
          !episode ? '' : episode.season == null ? `Épisode ${episode.episode}` : `Saison ${episode.season} · Épisode ${episode.episode}`;
        episodeBlock.querySelector('[data-ed-episode-title]').textContent = episode?.title || '';
      }
      const title = container.querySelector('.ed-cinema-title [data-cinema-title]');
      if (title) {
        const length = title.textContent.length;
        title.dataset.titleLength = length > 110 ? 'extra-long' : length > 55 ? 'long' : 'normal';
      }
      container.querySelectorAll('.ed-screen .cinema-play-main').forEach(button => {
        const playing = button.dataset.mediaCommand === 'Pause';
        button.innerHTML = playing ? pauseIcon : playIcon;
        button.classList.toggle('is-playing', playing);
      });
    }
    updateTimeline();
  };
  // app.js only polls the media session when a Cinéma screen or a media widget exists;
  // the "En lecture" module on Home needs it too.
  setInterval(() => {
    if (!window.edgeDeck?.getMediaState) return;
    if (state.screens.some(screen => screen.dashboard === 'cinema') || state.widgets.some(widget => widget.type === 'media-control')) return;
    if (!dashboardContainers().some(container => container.querySelector('.ed-media'))) return;
    window.edgeDeck.getMediaState().then(renderMediaState).catch(() => renderMediaState({ available: false }));
  }, 4000);

  /* ---------- Control Center ---------- */
  renderControlCenter = function () {
    if (deferOutputRender(renderControlCenter)) return;
    const list = document.getElementById('control-center-display-list');
    if (!list) return;
    const outputs = controlCenterAudioDevices.length ? controlCenterAudioDevices.map(device => {
      const active = device.id === controlCenterDefaultDeviceId;
      return `<button type="button" class="ed-output${active ? ' is-active' : ''}" data-ed-output="${esc(device.id)}" aria-pressed="${active}">
        <i class="ed-radio" aria-hidden="true"></i><span><strong>${esc(device.name)}</strong><small>${isHeadsetAudioDevice(device) ? 'Casque' : 'Sortie Windows'} · ${Math.round(Number(device.volume) || 0)} %</small></span>${active ? '<em>Active</em>' : ''}
      </button>`;
    }).join('') : '<p class="ed-empty">Aucune sortie audio détectée.</p>';
    const cards = availableDdcMonitors.length ? availableDdcMonitors.map((monitor, index) => {
      const route = audioRouteFor(monitor, index);
      const volume = controlCenterVolumes[route] ?? controlCenterAudioDevices.find(device => device.id === route)?.volume ?? 50;
      const { raw, short } = monitorName(monitor, index);
      const options = '<option value="">Associer une sortie audio…</option>' + controlCenterAudioDevices.map(device => `<option value="${esc(device.id)}" ${device.id === route ? 'selected' : ''}>${esc(device.name)}</option>`).join('');
      const brightnessInput = `<input class="ed-range" type="range" min="0" max="100" step="1" value="${ddcBrightness(monitor) ?? 50}" data-control-brightness="${esc(monitor.id)}" ${monitor.supported ? '' : 'disabled'} aria-label="Luminosité ${esc(raw)}">`;
      const volumeInput = `<input class="ed-range" type="range" min="0" max="100" step="1" value="${volume}" data-control-volume="${esc(monitor.id)}" data-audio-route="${esc(route)}" ${route ? '' : 'disabled'} aria-label="Volume ${esc(raw)}">`;
      return `<article class="ed-module control-display-card" data-control-display="${esc(monitor.id)}">
        <header class="ed-cc-head"><span><small>Écran ${index + 1}</small><strong title="${esc(raw)}">${esc(short)}</strong></span><small>${monitor.supported ? 'DDC/CI' : 'DDC/CI indisponible'}</small></header>
        <div class="ed-fader-row">
          <label class="ed-fader control-display-control"><output class="ed-fader-value" data-control-brightness-value>${monitor.supported ? (ddcBrightness(monitor) ?? 50) + ' %' : 'N/D'}</output><div class="ed-fader-body"><span class="ed-ticks" aria-hidden="true"></span>${brightnessInput}</div><span class="ed-fader-name">Luminosité</span></label>
          <label class="ed-fader control-display-control control-volume"><output class="ed-fader-value" data-control-volume-value>${route ? volume + ' %' : '—'}</output><div class="ed-fader-body"><span class="ed-ticks" aria-hidden="true"></span>${volumeInput}</div><span class="ed-fader-name">Volume</span></label>
        </div>
        <label class="ed-select"><span>Sortie audio</span><select data-control-audio-route aria-label="Sortie audio de ${esc(raw)}">${options}</select></label>
      </article>`;
    }).join('') : '<p class="ed-empty">Aucun écran détecté. Actualise les écrans depuis Edge Deck.</p>';
    list.innerHTML = `<section class="ed-module ed-cc-outputs">${label('Sortie audio Windows')}<div class="ed-output-list">${outputs}</div></section>${cards}`;
    list.querySelectorAll('[data-ed-output]').forEach(button => { button.onclick = () => selectWindowsAudioOutput(button.dataset.edOutput); });
    list.querySelectorAll('[data-control-audio-route]').forEach(select => select.onchange = () => {
      const card = select.closest('[data-control-display]'), id = card.dataset.controlDisplay;
      if (!state.controlCenterAudioRoutes) state.controlCenterAudioRoutes = {};
      state.controlCenterAudioRoutes[id] = select.value; save();
      const slider = card.querySelector('[data-control-volume]'), device = controlCenterAudioDevices.find(item => item.id === select.value);
      slider.dataset.audioRoute = select.value; slider.disabled = !select.value; slider.value = String(device?.volume ?? 50);
      card.querySelector('[data-control-volume-value]').textContent = select.value ? (device?.volume ?? 50) + ' %' : '—';
      syncRangeFills(card);
    });
    bindDdcSliders(list);
    list.querySelectorAll('[data-control-volume]').forEach(slider => {
      slider.oninput = () => { slider.closest('.control-display-control').querySelector('output').textContent = slider.value + ' %'; };
      slider.onchange = async () => {
        const route = slider.dataset.audioRoute; if (!route) return;
        try { const device = await window.edgeDeck.setAudioDeviceVolume(route, Number(slider.value)); controlCenterVolumes[route] = device.volume; controlCenterAudioDevices = controlCenterAudioDevices.map(item => item.id === route ? { ...item, ...device } : item); }
        catch { notify('Réglage du volume impossible pour cette sortie audio'); }
      };
    });
    syncRangeFills(list);
  };

  /* ---------- Clock and date in the status bar ---------- */
  function tick() {
    const time = timeText(), date = shortDate(), long = longDate();
    for (const doc of [document, getPreviewDocument()].filter(Boolean)) {
      doc.querySelectorAll('[data-ed-time], [data-ed-clock]').forEach(node => { if (node.textContent !== time) node.textContent = time; });
      doc.querySelectorAll('[data-ed-date]').forEach(node => { if (node.textContent !== date) node.textContent = date; });
      doc.querySelectorAll('[data-ed-long-date]').forEach(node => { if (node.textContent !== long) node.textContent = long; });
    }
  }
  setInterval(tick, 1000);

  renderAll();
  renderControlCenter();
})();
