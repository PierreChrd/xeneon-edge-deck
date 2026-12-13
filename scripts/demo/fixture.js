/* Synthetic desktop bridge for the demo only. It never uses Windows or the network. */
(() => {
  const demoTime = Date.UTC(2026, 8, 24, 19, 42);
  const OriginalDate = Date;
  let clock = demoTime;
  window.Date = class extends OriginalDate {
    constructor(...args) { super(...(args.length ? args : [clock])); }
    static now() { return clock; }
  };
  window.setInterval = () => 0;

  const lighting = (id, name, area, brightness, color) => ({
    id, name, area, domain: 'light', state: 'on', on: true, brightness,
    attributes: {
      brightness, supported_color_modes: color ? ['rgb', 'color_temp'] : ['brightness'],
      rgb_color: [241, 161, 98], color_temp_kelvin: 3150, min_color_temp_kelvin: 2200, max_color_temp_kelvin: 6500
    }
  });
  const entities = [
    lighting('light.living_room', 'Lumière du salon', 'Salon', 193, true),
    lighting('light.desk', 'Lampe de bureau', 'Bureau', 142, false),
    { id: 'switch.living_room', name: 'Prise du salon', area: 'Salon', domain: 'switch', state: 'on', on: true },
    { id: 'fan.desk', name: 'Ventilateur', area: 'Bureau', domain: 'fan', state: 'off', on: false },
    { id: 'scene.movie', name: 'Soirée cinéma', area: 'Salon', domain: 'scene', state: 'scening', action: true }
  ];
  const sensors = [
    { id: 'sensor.room_temp', name: 'Température du salon', area: 'Salon', state: '21.4', deviceClass: 'temperature', unit: '°C' },
    { id: 'sensor.room_humidity', name: 'Humidité du salon', area: 'Salon', state: '48', deviceClass: 'humidity', unit: '%' },
    { id: 'binary_sensor.office_motion', name: 'Présence bureau', area: 'Bureau', state: 'off', deviceClass: 'motion' }
  ];
  const weather = [{ id: 'weather.example', name: 'Météo', state: 'clear-night',
    attributes: { temperature: 18.5, humidity: 57, wind_speed: 12, pressure: 1018 } }];
  const profile = {
    screens: [
      { id: 'home', name: 'Home', icon: 'home', widgetIds: [] },
      { id: 'home-assistant', name: 'Home Assistant', icon: 'bulb', dashboard: 'home-assistant', widgetIds: [] },
      { id: 'calendar', name: 'Calendrier', icon: 'calendar', dashboard: 'calendar', widgetIds: [] },
      { id: 'studio', name: 'Cinéma', icon: 'film', dashboard: 'cinema', widgetIds: [] }
    ],
    activeScreen: 'home', widgets: [], entities,
    ha: { url: '', token: '', connected: true, catalog: { entities, sensors, weather } },
    display: { targetId: 2, resolution: '2560 × 720', rate: '60 Hz', sidebarPosition: 'left' },
    homeSectionOrder: ['clock', 'media', 'quick', 'ddc', 'pc']
  };
  const monitors = [
    { id: 'main', name: 'Écran principal', friendlyName: 'Écran principal', displayName: 'Écran 1', physicalIndex: 0, supported: true, brightness: 74 },
    { id: 'edge', name: 'XENEON EDGE', friendlyName: 'XENEON EDGE', displayName: 'Écran 2', physicalIndex: 0, supported: true, brightness: 45 }
  ];
  const devices = [
    { id: 'speakers', name: 'Écran principal', volume: 51, isDefault: true },
    { id: 'edge-audio', name: 'XENEON EDGE', volume: 34, isDefault: false },
    { id: 'headphones', name: 'Casque USB', volume: 37, isDefault: false }
  ];

  const artwork = document.createElement('canvas');
  artwork.width = 1200;
  artwork.height = 800;
  const g = artwork.getContext('2d');
  const sky = g.createLinearGradient(0, 0, 0, 800);
  for (const [stop, color] of [[0, '#111d31'], [.44, '#40556b'], [.70, '#de8654'], [1, '#231f32']]) sky.addColorStop(stop, color);
  g.fillStyle = sky;
  g.fillRect(0, 0, 1200, 800);
  g.shadowColor = '#f59a59'; g.shadowBlur = 93; g.fillStyle = '#ffdba2';
  g.beginPath(); g.arc(810, 318, 98, 0, 2 * Math.PI); g.fill(); g.shadowBlur = 0;
  for (const [color, ridge] of [
    ['#696376', [510, 434, 482, 398, 490, 409, 450]],
    ['#454655', [560, 502, 572, 482, 575, 495, 540]],
    ['#283039', [645, 568, 605, 535, 614, 546, 603]],
    ['#191f27', [701, 622, 677, 610, 700, 618, 657]]
  ]) {
    g.fillStyle = color;
    g.beginPath(); g.moveTo(0, ridge[0]);
    ridge.forEach((y, x) => g.lineTo(x * 200, y));
    g.lineTo(1200, 800); g.lineTo(0, 800); g.fill();
  }
  g.fillStyle = '#f8ead9';
  g.font = '600 78px Georgia';
  g.fillText('After the Rain', 86, 165);
  g.font = '500 20px Segoe UI';
  g.fillText('A   S H O R T   F I L M', 92, 207);
  const media = {
    available: true, title: 'After the Rain', artist: 'Short film', source: 'Brave', bridge: 'chrome-extension',
    artwork: artwork.toDataURL('image/jpeg', 0.9), status: 'Playing', canSeek: true,
    durationSeconds: 1480, positionSeconds: 454
  };

  let currentAudio = devices[0];
  const noop = () => {};
  window.edgeDeck = {
    isDesktop: true,
    loadStateSync: () => JSON.stringify(profile),
    saveStateSync: () => true,
    publishState: noop, selectScreen: noop, onDisplays: noop, onOutputState: noop,
    onScreenSelected: noop, onState: noop, onMediaConnectorSettings: noop,
    onUpdateStatus: noop, onUpdateSettings: noop, onControlCenterEscape: noop, onDdcBrightness: noop,
    isOutputOpen: async () => true,
    getAppVersion: async () => '0.2.49',
    getUpdateStatus: async () => ({ status: 'current', currentVersion: '0.2.49' }),
    getStartupSettings: async () => ({ enabled: true, hidden: true }),
    getDisplays: async () => [{ id: 2, label: 'XENEON EDGE', width: 2560, height: 720, refreshRate: 60, isXeneon: true }],
    getSystemStats: async () => ({ cpu: 23, ram: 48, temperature: 46, ip: '192.0.2.10' }),
    getDdcMonitors: async () => monitors.map(item => ({ ...item })),
    setDdcBrightness: async ({ id, brightness, displayName }) => {
      const monitor = monitors.find(item => item.id === id || item.displayName === displayName);
      if (monitor) monitor.brightness = brightness;
      return { id: monitor?.id, brightness };
    },
    setControlCenterOpen: noop,
    getAudioDevices: async () => devices.map(item => ({ ...item, isDefault: item === currentAudio })),
    getSystemVolume: async () => ({ id: currentAudio.id, volume: currentAudio.volume, muted: false }),
    setDefaultAudioDevice: async id => { currentAudio = devices.find(item => item.id === id) || currentAudio; return currentAudio; },
    setAudioDeviceVolume: async (id, volume) => ({ id, volume }),
    setSystemVolume: async volume => ({ volume, muted: false }),
    haRequest: async () => ({ ok: true, body: '{}' }),
    getMediaState: async () => ({ ...media }),
    controlMedia: async (action, position) => {
      if (action === 'Pause') media.status = 'Paused';
      if (action === 'Play') media.status = 'Playing';
      if (action === 'Seek') media.positionSeconds = position;
      return { ...media, ok: true };
    }
  };
  window.edgeDemo = { setTime: t => { clock = demoTime + t * 1000; }, media };
})();
