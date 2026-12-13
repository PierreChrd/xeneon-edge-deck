const { app, BrowserWindow, screen, ipcMain, shell, Tray, Menu, Notification, nativeImage, clipboard } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const os = require('node:os');
const http = require('node:http');
const { pathToFileURL } = require('node:url');
const { createMediaBridgeAuth, isExtensionOrigin, sanitizeMediaArtwork } = require('./media-bridge-auth.cjs');
const { createDdcClient } = require('./ddc-client.cjs');
const { checkLatestRelease } = require('./release-check.cjs');
const { createMediaCoverCache, titleKey, plexSeriesTitle } = require('./media-cover-cache.cjs');
const { createNetflixCatalog } = require('./netflix-catalog.cjs');
const readNetflixCatalog = createNetflixCatalog();
const execFileAsync = promisify(execFile);
const indexFile = path.join(__dirname, 'index.html');
const studioUrl = pathToFileURL(indexFile).href;
function powershellScriptPath(name) {
  return app.isPackaged ? path.join(process.resourcesPath, name) : path.join(__dirname, name);
}

let dashboardWindow;
let outputWindow;
let outputControlCenterOpen = false;
let tray;
let isQuitting = false;
const browserMediaSnapshots = new Map();
let mediaCoverCache;
const mediaBridgePort = 43821;

function displayList() {
  return screen.getAllDisplays().map((display, index) => ({
    id: display.id,
    index: index + 1,
    width: display.bounds.width,
    height: display.bounds.height,
    x: display.bounds.x,
    y: display.bounds.y,
    scaleFactor: display.scaleFactor,
    primary: display.id === screen.getPrimaryDisplay().id,
    bounds: display.bounds
  }));
}

function publishDisplays() {
  const payload = displayList();
  for (const window of [dashboardWindow, outputWindow]) {
    if (window && !window.isDestroyed()) window.webContents.send('display:list', payload);
  }
}

function readAppState() {
  try { return JSON.parse(fs.readFileSync(stateFilePath(), 'utf8')); }
  catch { return {}; }
}

function saveStartMinimizedPreference(enabled) {
  const state = readAppState();
  state.startMinimized = Boolean(enabled);
  writeAppState(state);
  for (const window of [dashboardWindow, outputWindow]) {
    if (window && !window.isDestroyed()) window.webContents.send('state:update', state);
  }
  if (tray) tray.setContextMenu(Menu.buildFromTemplate(trayMenuTemplate()));
}

function protectWindow(window) {
  window.webContents.on('will-navigate', event => event.preventDefault());
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
}

function createDashboard() {
  const hideAtStartup = process.argv.includes('--autostart') && readAppState().startMinimized !== false;
  dashboardWindow = new BrowserWindow({
    width: 1440,
    height: 960,
    minWidth: 1050,
    minHeight: 700,
    show: false,
    backgroundColor: '#0b0d11',
    title: 'Edge Deck',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  if (process.argv.includes('--chrome-connector')) {
    dashboardWindow.webContents.once('did-finish-load', showMediaConnectorSettings);
  }
  protectWindow(dashboardWindow);
  dashboardWindow.loadFile(indexFile);
  dashboardWindow.once('ready-to-show', () => {
    if (!hideAtStartup) dashboardWindow?.show();
  });
  dashboardWindow.on('close', event => {
    if (isQuitting) return;
    event.preventDefault();
    dashboardWindow.hide();
  });
  dashboardWindow.on('closed', () => { dashboardWindow = null; if (!outputWindow && isQuitting) app.quit(); });
}

function showDashboard() {
  if (!dashboardWindow || dashboardWindow.isDestroyed()) {
    createDashboard();
    return;
  }
  if (dashboardWindow.isMinimized()) dashboardWindow.restore();
  dashboardWindow.show();
  dashboardWindow.focus();
}

function showStudioSection(event) {
  showDashboard();
  if (!dashboardWindow || dashboardWindow.isDestroyed()) return;
  const contents = dashboardWindow.webContents;
  const open = () => {
    if (!contents.isDestroyed()) contents.send(event);
  };
  if (contents.isLoading()) contents.once('did-finish-load', open);
  else open();
}

function showMediaConnectorSettings() {
  showStudioSection('media:show-connector-settings');
}

function showUpdateSettings() {
  showStudioSection('updates:show-settings');
}

let updateStatus = { status: 'idle', currentVersion: app.getVersion() };
let updateCheck;
let updateNotification;

function setUpdateStatus(status) {
  updateStatus = status;
  if (dashboardWindow && !dashboardWindow.isDestroyed()) {
    dashboardWindow.webContents.send('updates:status-changed', status);
  }
}

async function runUpdateCheck(atStartup = false) {
  if (updateCheck) return updateCheck;
  const currentVersion = app.getVersion();
  setUpdateStatus({ status: 'checking', currentVersion });
  updateCheck = checkLatestRelease(currentVersion).then(result => {
    setUpdateStatus(result);
    if (atStartup && result.status === 'available' && Notification.isSupported()) {
      updateNotification = new Notification({
        title: 'Mise à jour Edge Deck disponible',
        body: 'La version ' + result.latestVersion + ' est disponible sur GitHub.'
      });
      updateNotification.once('click', showUpdateSettings);
      updateNotification.once('close', () => { updateNotification = null; });
      updateNotification.show();
    }
    return result;
  }).finally(() => { updateCheck = null; });
  return updateCheck;
}

function hideDashboard() {
  if (dashboardWindow && !dashboardWindow.isDestroyed()) dashboardWindow.hide();
}

function savedOutputTarget() {
  const saved = readAppState();
  const displays = screen.getAllDisplays();
  const primary = screen.getPrimaryDisplay();
  const selected = displays.find(display => display.id === Number(saved.display?.targetId));
  const bySavedSize = displays.find(display => display.bounds.width === Number(saved.display?.targetWidth) && display.bounds.height === Number(saved.display?.targetHeight));
  const xeneon = displays.find(display => display.bounds.width === 2560 && display.bounds.height === 720);
  const widescreen = displays.filter(display => display.id !== primary.id).sort((a, b) => (b.bounds.width / b.bounds.height) - (a.bounds.width / a.bounds.height))[0];
  return selected || bySavedSize || xeneon || widescreen;
}

function openSavedOutput() {
  const target = savedOutputTarget();
  if (!target) return;
  if (outputWindow && !outputWindow.isDestroyed()) {
    const current = outputWindow.getBounds();
    if (current.x === target.bounds.x && current.y === target.bounds.y && current.width === target.bounds.width && current.height === target.bounds.height) return;
  }
  setTimeout(() => { try { openOutput(target.id, 'widgets'); } catch {} }, 350);
}

function refreshOutput() {
  if (outputWindow && !outputWindow.isDestroyed()) {
    outputWindow.webContents.reload();
    return;
  }
  openSavedOutput();
}

function trayMenuTemplate() {
  return [
    { label: 'Afficher Edge Deck', click: showDashboard },
    { label: 'Connecteur navigateur…', click: showMediaConnectorSettings },
    { label: 'Rechercher les mises à jour…', click: () => { showUpdateSettings(); void runUpdateCheck(); } },
    { label: 'Rafraîchir l’affichage XENEON', click: refreshOutput },
    { type: 'checkbox', label: 'Démarrer en arrière-plan', checked: readAppState().startMinimized !== false, click: item => { try { saveStartMinimizedPreference(item.checked); } catch {} } },
    { label: 'Masquer Edge Deck', click: hideDashboard },
    { type: 'separator' },
    { label: 'Quitter Edge Deck', click: () => { isQuitting = true; app.quit(); } }
  ];
}

function createTray() {
  if (tray) return;
  const iconPath = app.isPackaged ? path.join(process.resourcesPath, 'edge-deck-mark.png') : path.join(__dirname, 'assets', 'edge-deck-mark.png');
  let icon = nativeImage.createFromPath(iconPath);
  if (icon.isEmpty()) icon = nativeImage.createFromPath(process.execPath);
  tray = new Tray(icon.resize({ width: 16, height: 16 }));
  tray.setToolTip('Edge Deck · XENEON Edge');
  tray.setContextMenu(Menu.buildFromTemplate(trayMenuTemplate()));
  tray.on('click', showDashboard);
  tray.on('double-click', showDashboard);
}

function openOutput(displayId, mode = 'widgets') {
  const display = screen.getAllDisplays().find(item => item.id === Number(displayId));
  if (!display) throw new Error('Écran indisponible');
  if (outputWindow && !outputWindow.isDestroyed()) outputWindow.close();
  outputWindow = new BrowserWindow({
    x: display.bounds.x,
    y: display.bounds.y,
    width: display.bounds.width,
    height: display.bounds.height,
    frame: false,
    fullscreen: true,
    kiosk: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    backgroundColor: '#101216',
    title: 'Edge Deck · XENEON Edge',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  protectWindow(outputWindow);
  outputWindow.loadFile(indexFile, { query: { display: '1', mode: mode === 'deck' ? 'deck' : 'widgets' } });
  outputWindow.webContents.on('before-input-event', (_event, input) => {
    if (input.key === 'Escape' && input.type === 'keyDown') {
      if (outputControlCenterOpen) { _event.preventDefault(); outputWindow?.webContents.send('control-center:escape'); }
      else outputWindow?.close();
    }
    if (input.key === 'F5' && input.type === 'keyDown') outputWindow?.webContents.reload();
  });
  outputControlCenterOpen = false;
  outputWindow.on('closed', () => { outputWindow = null; outputControlCenterOpen = false; dashboardWindow?.webContents.send('output:state', false); });
  outputWindow.webContents.once('did-finish-load', () => dashboardWindow?.webContents.send('output:state', true));
  return { ok: true, displayId: display.id };
}

ipcMain.handle('display:list', () => displayList());
ipcMain.handle('display:open', (_event, displayId, mode) => openOutput(displayId, mode));
ipcMain.handle('display:close', () => {
  if (outputWindow && !outputWindow.isDestroyed()) outputWindow.close();
  return { ok: true };
});
ipcMain.handle('output:is-open', () => Boolean(outputWindow && !outputWindow.isDestroyed()));
ipcMain.on('control-center:state', (_event, open) => { outputControlCenterOpen = Boolean(open); });
ipcMain.handle('app:version', () => app.getVersion());
ipcMain.handle('app:show-dashboard', () => { showDashboard(); return { ok: true }; });
function startupOptions() {
  const args = app.isPackaged ? ['--autostart'] : [app.getAppPath(), '--autostart'];
  return { path: process.execPath, args };
}

ipcMain.handle('startup:get', () => {
  if (process.platform !== 'win32') return { supported: false, enabled: false };
  try { return { supported: true, enabled: app.getLoginItemSettings(startupOptions()).openAtLogin }; }
  catch { return { supported: true, enabled: false }; }
});
ipcMain.handle('startup:set', (_event, enabled) => {
  if (process.platform !== 'win32') return { ok: false, error: 'Le démarrage automatique est disponible sous Windows.' };
  try {
    const options = startupOptions();
    app.setLoginItemSettings({ ...options, openAtLogin: Boolean(enabled) });
    return { ok: true, enabled: app.getLoginItemSettings(options).openAtLogin };
  } catch (error) { return { ok: false, error: String(error.message || 'Réglage de démarrage impossible.') }; }
});
ipcMain.handle('startup:hidden', (_event, enabled) => {
  if (process.platform !== 'win32') return { ok: false, error: 'Cette option est disponible sous Windows.' };
  try {
    saveStartMinimizedPreference(Boolean(enabled));
    return { ok: true, enabled: readAppState().startMinimized !== false };
  } catch (error) { return { ok: false, error: String(error.message || 'Réglage impossible.') }; }
});
let cpuPrevious = null;
let cachedCpuPercent = 0;
let temperatureCache = { at: 0, value: null };
function cpuSnapshot() {
  const cpus = os.cpus();
  let idle = 0, total = 0;
  for (const cpu of cpus) for (const [name, value] of Object.entries(cpu.times)) { total += value; if (name === 'idle') idle += value; }
  const current = { idle, total, at: Date.now() };
  if (cpuPrevious) {
    const elapsed = current.total - cpuPrevious.total;
    if (elapsed > 0) cachedCpuPercent = Math.max(0, Math.min(100, (1 - (current.idle - cpuPrevious.idle) / elapsed) * 100));
  }
  cpuPrevious = current;
  return Math.round(cachedCpuPercent * 10) / 10;
}
async function readCpuTemperature() {
  if (Date.now() - temperatureCache.at < 5000) return temperatureCache.value;
  temperatureCache.at = Date.now();
  if (process.platform !== 'win32') return null;
  const command = "$v = @(Get-CimInstance -Namespace root/wmi -ClassName MSAcpi_ThermalZoneTemperature -ErrorAction SilentlyContinue | ForEach-Object { [math]::Round($_.CurrentTemperature / 10 - 273.15, 1) } | Where-Object { $_ -ge 0 -and $_ -le 125 }); if ($v.Count) { ($v | Measure-Object -Minimum).Minimum }";
  try {
    const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], { windowsHide: true, timeout: 5000, maxBuffer: 32768 });
    const value = Number(stdout.trim());
    temperatureCache.value = stdout.trim() && Number.isFinite(value) ? value : null;
  } catch { temperatureCache.value = null; }
  return temperatureCache.value;
}
function localIpAddress() { const all = Object.values(os.networkInterfaces()).flat().filter(item => item && (item.family === 'IPv4' || item.family === 4) && !item.internal).map(item => item.address); const privateIp = all.find(ip => /^192\.168\./.test(ip)) || all.find(ip => /^10\./.test(ip)) || all.find(ip => /^172\.(1[6-9]|2[0-9]|3[01])\./.test(ip)); return privateIp || all[0] || 'IP indisponible'; }
ipcMain.handle('system:stats', async () => ({ cpu: cpuSnapshot(), ram: Math.round((1 - os.freemem() / os.totalmem()) * 1000) / 10, temperature: await readCpuTemperature(), ip: localIpAddress() }));
ipcMain.handle('powershell:run', async (_event, script) => {
  if (typeof script !== 'string' || !script.trim() || script.length > 10000) return { ok: false, error: 'Commande PowerShell invalide.' };
  try {
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    const { stdout, stderr } = await execFileAsync('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], { windowsHide: true, timeout: 30000, maxBuffer: 256 * 1024 });
    return { ok: true, output: String(stdout || stderr || '').trim().slice(0, 180) };
  } catch (error) {
    return { ok: false, error: String(error.stderr || error.message || 'Le script a échoué').trim().slice(0, 180) };
  }
});
let pendingBrowserCommand = null;

function requestBrowserCommand(snapshot, seekSeconds) {
  if (pendingBrowserCommand) return { ok: false, error: 'Une commande du navigateur est déjà en cours.' };
  return new Promise(resolve => {
    const id = require('node:crypto').randomUUID();
    const finish = (ok, positionSeconds) => {
      clearTimeout(timeout);
      pendingBrowserCommand = null;
      const error = Number.isFinite(seekSeconds)
        ? 'Disney+ n’a pas confirmé le déplacement. Fais apparaître ses commandes, puis réessaie.'
        : 'Disney+ ne propose plus l’épisode suivant dans cet onglet.';
      resolve(ok ? { ok: true, positionSeconds } : { ok: false, error });
    };
    const timeout = setTimeout(() => finish(false), 4500);
    pendingBrowserCommand = { id, target: snapshot.nextTarget, origin: snapshot.extensionOrigin, browser: snapshot.source, finish, seekSeconds, sent: false };
  });
}

let mediaBridgeAuth;

function clearBrowserMedia(browser) {
  if (browser) browserMediaSnapshots.delete(browser);
  else browserMediaSnapshots.clear();
  if (!browser || browser === pendingBrowserCommand?.browser) pendingBrowserCommand?.finish(false);
}

function isStudioRequest(event) {
  return event.sender === dashboardWindow?.webContents &&
    event.senderFrame?.parent === null && event.senderFrame.url === studioUrl;
}

ipcMain.handle('updates:status', event => isStudioRequest(event) ? updateStatus : null);
ipcMain.handle('updates:check', event => isStudioRequest(event) ? runUpdateCheck() : null);
ipcMain.handle('updates:open-release', event => {
  if (!isStudioRequest(event) || updateStatus.status !== 'available') return false;
  return shell.openExternal(updateStatus.releaseUrl).then(() => true, () => false);
});

ipcMain.handle('media:pair-connector', event => {
  if (!isStudioRequest(event) || !mediaBridgeAuth) return false;
  clipboard.writeText(mediaBridgeAuth.openPairing());
  return true;
});

ipcMain.handle('media:revoke-connector', event => {
  if (!isStudioRequest(event) || !mediaBridgeAuth) return false;
  mediaBridgeAuth.revoke();
  clearBrowserMedia();
  return true;
});

function startBrowserMediaBridge() {
  mediaBridgeAuth = createMediaBridgeAuth(path.join(app.getPath('userData'), 'media-bridge-auth.json'));
  const server = http.createServer({ requestTimeout: 5000, headersTimeout: 4000 }, (request, response) => {
    const origin = request.headers.origin || '';
    const pairing = request.url === '/pair';
    const acknowledgement = request.url === '/media/next-result';
    if (request.headers.host !== `127.0.0.1:${mediaBridgePort}` ||
        !isExtensionOrigin(origin) || (!pairing && !acknowledgement && request.url !== '/media')) {
      response.writeHead(404).end();
      return;
    }
    if (pairing ? !mediaBridgeAuth.canPair() : !mediaBridgeAuth.isPaired(origin)) {
      response.writeHead(403).end();
      return;
    }

    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Access-Control-Allow-Origin', origin);
    response.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    response.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    response.setHeader('Access-Control-Allow-Private-Network', 'true');
    response.setHeader('Vary', 'Origin');
    if (request.method === 'OPTIONS') { response.writeHead(204).end(); return; }
    if (request.method !== 'POST' || !/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] || '')) {
      response.writeHead(415).end();
      return;
    }
    if (!pairing && !mediaBridgeAuth.authorizedBrowser(origin, request.headers.authorization)) {
      response.writeHead(401).end();
      return;
    }

    const limit = pairing || acknowledgement ? 1024 : 1450000;
    if (Number(request.headers['content-length']) > limit) { response.writeHead(413).end(); return; }
    const chunks = [];
    let size = 0;
    request.on('data', chunk => {
      size += chunk.length;
      if (size > limit) { request.destroy(); return; }
      chunks.push(chunk);
    });
    request.on('end', () => {
      try {
        const media = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!media || typeof media !== 'object' || Array.isArray(media)) {
          response.writeHead(400).end();
          return;
        }
        if (pairing) {
          const browser = media.browser ?? 'Chrome';
          const token = mediaBridgeAuth.acceptPair(origin, media.code, browser);
          if (!token) { response.writeHead(403).end(); return; }
          clearBrowserMedia(browser);
          try { if (clipboard.readText() === media.code) clipboard.clear(); } catch { /* The one-time code is already invalid. */ }
          response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ token }));
          return;
        }
        // A pairing can be revoked or replaced while a body is still arriving.
        const browser = mediaBridgeAuth.authorizedBrowser(origin, request.headers.authorization);
        if (!browser) {
          response.writeHead(401).end();
          return;
        }
        if (acknowledgement) {
          const pending = pendingBrowserCommand;
          if (!pending?.sent || pending.origin !== origin || pending.browser !== browser || pending.target !== media.nextTarget || pending.id !== media.id) {
            response.writeHead(409).end();
            return;
          }
          const position = media.positionSeconds;
          const confirmed = !Number.isFinite(pending.seekSeconds) ||
            (Number.isFinite(position) && position >= 0 && position <= 86400 && Math.abs(position - pending.seekSeconds) <= 6);
          pending.finish(media.ok === true && confirmed, Number.isFinite(position) ? position : undefined);
          response.writeHead(204).end();
          return;
        }
        const nextTarget = typeof media.nextTarget === 'string' && /^[a-f0-9-]{36}$/i.test(media.nextTarget) ? media.nextTarget : '';
        browserMediaSnapshots.set(browser, {
          nextTarget,
          extensionOrigin: origin,
          canSkipNext: Boolean(nextTarget && media.canSkipNext === true),
          canSeek: Boolean(nextTarget && media.canSeek === true),
          available: Boolean(media.available),
          source: browser,
          netflixId: media.artist === 'Netflix' && typeof media.netflixId === 'string' && /^\d{6,10}$/.test(media.netflixId) ? media.netflixId : null,
          title: String(media.title || '').slice(0, 300),
          artist: String(media.artist || '').slice(0, 200),
          album: String(media.album || '').slice(0, 200),
          seriesTitle: media.artist === 'Plex'
            ? plexSeriesTitle({ title: media.title, album: media.album, artist: media.seriesTitle }) : '',
          episode: Number.isInteger(media.episode?.episode) && media.episode.episode > 0 && media.episode.episode <= 9999
            ? { season: Number.isInteger(media.episode.season) && media.episode.season >= 0 && media.episode.season <= 999 ? media.episode.season : null, episode: media.episode.episode, title: String(media.episode.title || '').trim().slice(0, 240) }
            : null,
          status: ['Playing', 'Paused', 'Stopped'].includes(media.status) ? media.status : 'Paused',
          positionSeconds: Math.max(0, Math.min(86400, Number(media.positionSeconds) || 0)),
          durationSeconds: Math.max(0, Math.min(86400, Number(media.durationSeconds) || 0)),
          artwork: sanitizeMediaArtwork(media.artwork),
          artworkAlternatives: Array.isArray(media.artworkAlternatives)
            ? media.artworkAlternatives.slice(0, 3).map(sanitizeMediaArtwork).filter(url => url?.startsWith('https:'))
            : [],
          updatedAt: Date.now()
        });
        const pending = pendingBrowserCommand;
        if (pending && !pending.sent && pending.origin === origin && pending.browser === browser && pending.target === nextTarget) {
          pending.sent = true;
          response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ nextId: pending.id, seekSeconds: pending.seekSeconds }));
          return;
        }
        response.writeHead(204).end();
      } catch { response.writeHead(400).end(); }
    });
  });
  server.on('error', error => console.warn('Browser media bridge unavailable:', error.message));
  server.listen(mediaBridgePort, '127.0.0.1');
}

function readVlcPassword() {
  try { return String(JSON.parse(fs.readFileSync(stateFilePath(), 'utf8')).vlc?.password || ''); } catch { return ''; }
}

async function requestVlcMedia(action, password, positionSeconds = 0) {
  if (!password) return null;
  const auth = `Basic ${Buffer.from(`:${password}`).toString('base64')}`;
  const command = { Play: 'pl_play', Pause: 'pl_pause', Stop: 'pl_stop', Seek: 'seek' }[action];
  const url = new URL('http://127.0.0.1:8080/requests/status.json');
  if (command) url.searchParams.set('command', command);
  if (action === 'Seek') url.searchParams.set('val', String(Math.max(0, Math.min(86400, Number(positionSeconds) || 0))));
  try {
    let response = await fetch(url, { headers: { Authorization: auth }, signal: AbortSignal.timeout(1200) });
    if (!response.ok) return null;
    if (command) {
      await new Promise(resolve => setTimeout(resolve, 180));
      response = await fetch('http://127.0.0.1:8080/requests/status.json', { headers: { Authorization: auth }, signal: AbortSignal.timeout(1200) });
      if (!response.ok) return null;
    }
    const info = await response.json();
    const metadata = info.information?.category?.meta || {};
    let artwork = null;
    try {
      const image = await fetch('http://127.0.0.1:8080/art', { headers: { Authorization: auth }, signal: AbortSignal.timeout(800) });
      const type = image.headers.get('content-type') || 'image/jpeg';
      if (image.ok && type.startsWith('image/')) {
        const bytes = Buffer.from(await image.arrayBuffer());
        if (bytes.length > 0 && bytes.length < 1200000) artwork = `data:${type};base64,${bytes.toString('base64')}`;
      }
    } catch { /* Artwork is optional. */ }
    return {
      ok: true,
      available: Boolean(metadata.title || metadata.filename || info.length),
      source: 'VLC',
      bridge: 'vlc-http',
      title: String(metadata.title || metadata.filename || 'VLC').split(/[\\/]/).pop(),
      artist: String(metadata.artist || ''),
      album: String(metadata.album || ''),
      status: info.state === 'playing' ? 'Playing' : info.state === 'paused' ? 'Paused' : info.state === 'stopped' ? 'Stopped' : 'Unknown',
      positionSeconds: Math.max(0, Number(info.time) || 0),
      durationSeconds: Math.max(0, Number(info.length) || 0),
      artwork
    };
  } catch { return null; }
}

ipcMain.handle('media:open-connector-folder', () => {
  const folder = path.join(app.isPackaged ? process.resourcesPath : __dirname, 'chrome-extension');
  return shell.openPath(folder);
});

function withLocalMediaCover(media, alternatives) {
  mediaCoverCache ??= createMediaCoverCache(app.getPath('userData'), {
    isDecodable: url => !nativeImage.createFromDataURL(url).isEmpty()
  });
  return mediaCoverCache.resolve(media, alternatives);
}

function isFreshBrowserMedia(snapshot) {
  return snapshot?.available && Date.now() - snapshot.updatedAt < 8000;
}

function browserMatchesWindows(browser, source) {
  return String(source || '').toLowerCase().includes(browser.toLowerCase());
}

function selectBrowserMedia(windowsMedia) {
  const fresh = [...browserMediaSnapshots.values()].filter(isFreshBrowserMedia)
    .sort((a, b) => b.updatedAt - a.updatedAt);
  const native = fresh.find(snapshot => browserMatchesWindows(snapshot.source, windowsMedia.source));
  if (native?.status === 'Playing') return native;
  return fresh.find(snapshot => snapshot.status === 'Playing') ?? native ?? fresh[0];
}

ipcMain.handle('media:request', async (_event, action, positionSeconds = 0, expectedSource = '') => {
  if (!['State', 'Play', 'Pause', 'Stop', 'Seek', 'Next'].includes(action)) return { ok: false, error: 'Commande multimédia inconnue.' };
  if (process.platform !== 'win32') return { ok: false, error: 'Le contrôle multimédia est disponible sous Windows.' };
  try {
    if (typeof expectedSource !== 'string' || expectedSource.length > 300 || (action === 'Next' && !expectedSource)) {
      return { ok: false, error: 'Aucun lecteur sélectionné.' };
    }
    const requested = browserMediaSnapshots.get(expectedSource);
    const snapshot = isFreshBrowserMedia(requested) ? requested : null;
    if (action === 'Next' && snapshot?.canSkipNext) return requestBrowserCommand(snapshot);
    if (action === 'Seek' && snapshot?.canSeek && snapshot.durationSeconds > 0) {
      const seconds = Number(positionSeconds);
      if (!Number.isFinite(seconds)) return { ok: false, error: 'Position incorrecte.' };
      return requestBrowserCommand(snapshot, Math.max(0, Math.min(snapshot.durationSeconds, seconds)));
    }
    if (action !== 'Next' && (action === 'State' || !expectedSource || /vlc/i.test(expectedSource))) {
      const vlcResult = await requestVlcMedia(action, readVlcPassword(), positionSeconds);
      if (vlcResult) return withLocalMediaCover(vlcResult);
    }
    const script = powershellScriptPath('media.ps1');
    const mediaArgs = ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-Action', action];
    if (action === 'Seek') mediaArgs.push('-PositionSeconds', String(Math.max(0, Math.min(86400, Number(positionSeconds) || 0))));
    if (action !== 'State' && expectedSource) mediaArgs.push('-ExpectedSource', expectedSource);
    const { stdout } = await execFileAsync('powershell.exe', mediaArgs, { windowsHide: true, timeout: 12000, maxBuffer: 2 * 1024 * 1024 });
    const result = JSON.parse(stdout.trim());
    const activeBrowser = action === 'State' ? selectBrowserMedia(result) : null;
    if (activeBrowser) {
      const { nextTarget, extensionOrigin, artworkAlternatives, netflixId, ...browserMedia } = activeBrowser;
      const catalog = readNetflixCatalog(netflixId, app.getLocale().split('-')[0]);
      const sameBrowser = browserMatchesWindows(browserMedia.source, result.source);
      const windowsNext = sameBrowser && result.canSkipNext;
      const sameBrowserTitle = sameBrowser && result.title &&
        [browserMedia.title, browserMedia.episode?.title].some(title => titleKey(title) === titleKey(result.title));
      const genericNetflixSession = sameBrowser && browserMedia.artist === 'Netflix' &&
        /^netflix(?:\.com)?$/.test(titleKey(result.title));
      const artwork = catalog?.artworks[0] || browserMedia.artwork || (sameBrowserTitle ? result.artwork : null);
      const title = catalog && (!browserMedia.title || /^netflix(?:\.com)?$/i.test(browserMedia.title))
        ? catalog.title : browserMedia.title;
      const seriesTitle = browserMedia.seriesTitle || (browserMedia.artist === 'Plex' && sameBrowserTitle
        ? plexSeriesTitle({ title, album: browserMedia.album || result.album, artist: result.artist }) : '');
      const nativeTimeline = sameBrowserTitle && result.durationSeconds > 0 && !browserMedia.durationSeconds;
      const coverAlternatives = catalog?.artworks.length
        ? [...catalog.artworks.slice(1), ...(browserMedia.artwork ? [browserMedia.artwork] : []), ...artworkAlternatives]
        : artworkAlternatives;
      return withLocalMediaCover({
        ...result, ...browserMedia, title, seriesTitle, artwork, bridge: 'chrome-extension',
        canSkipNext: Boolean(browserMedia.canSkipNext || windowsNext),
        canSeek: Boolean(browserMedia.canSeek || ((sameBrowserTitle || genericNetflixSession) && result.canSeek)),
        positionSeconds: nativeTimeline ? result.positionSeconds : browserMedia.positionSeconds,
        durationSeconds: nativeTimeline ? result.durationSeconds : browserMedia.durationSeconds
      }, coverAlternatives);
    }
    return withLocalMediaCover(result);
  } catch (error) {
    return { ok: false, error: String(error.stderr || error.message || 'Commande multimédia impossible.').trim().slice(0, 180) };
  }
});
const ddc = createDdcClient(powershellScriptPath('ddc.ps1'));
let ddcScan;

ipcMain.handle('ddc:list', () => {
  if (process.platform !== 'win32') return [];
  return ddcScan ??= ddc.request('List').finally(() => { ddcScan = null; });
});

ipcMain.handle('ddc:set-brightness', async (_event, { displayName, physicalIndex, brightness }) => {
  if (process.platform !== 'win32' || typeof displayName !== 'string' ||
      !/^\\\\\.\\DISPLAY\d+$/i.test(displayName) || !Number.isInteger(physicalIndex) || physicalIndex < 0 ||
      !Number.isInteger(brightness) || brightness < 0 || brightness > 100) {
    throw new Error('Réglage DDC/CI invalide.');
  }
  const result = await ddc.request('Set', { displayName, physicalIndex, brightness });
  for (const window of [dashboardWindow, outputWindow]) {
    if (window && !window.isDestroyed()) window.webContents.send('ddc:brightness', result);
  }
  return result;
});
async function audioRequest(action, volume = 0, deviceId = '') {
  if (process.platform !== 'win32') throw new Error('Le volume système est disponible sous Windows.');
  const script = powershellScriptPath('audio.ps1');
  const args = ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-Action', action];
  if (action === 'Set') args.push('-Volume', String(Math.max(0, Math.min(100, Math.round(Number(volume) || 0)))));
  if (action === 'GetDevice' || action === 'SetDevice' || action === 'SetDefault') args.push('-DeviceId', String(deviceId || ''));
  if (action === 'SetDevice') args.push('-Volume', String(Math.max(0, Math.min(100, Math.round(Number(volume) || 0)))));
  const { stdout } = await execFileAsync('powershell.exe', args, { windowsHide: true, timeout: 12000, maxBuffer: 256 * 1024 });
  return JSON.parse(stdout.trim());
}
ipcMain.handle('audio:get', () => audioRequest('Get'));
ipcMain.handle('audio:set', (_event, volume) => audioRequest('Set', volume));
ipcMain.handle('audio:toggle-mute', () => audioRequest('ToggleMute'));
ipcMain.handle('audio:list', () => audioRequest('List'));
ipcMain.handle('audio:get-device', (_event, deviceId) => audioRequest('GetDevice', 0, deviceId));
ipcMain.handle('audio:set-device', (_event, deviceId, volume) => audioRequest('SetDevice', volume, deviceId));
ipcMain.handle('audio:set-default', (_event, deviceId) => audioRequest('SetDefault', 0, deviceId));
function stateFilePath() { return path.join(app.getPath('userData'), 'state.json'); }
ipcMain.on('state:load-sync', event => {
  const file = stateFilePath();
  for (const candidate of [file, `${file}.bak`]) {
    try {
      const contents = fs.readFileSync(candidate, 'utf8');
      JSON.parse(contents);
      event.returnValue = contents;
      return;
    } catch { /* Try the previous copy, then migrate renderer storage. */ }
  }
  event.returnValue = null;
});
function writeAppState(state) {
  const file = stateFilePath();
  const temporary = `${file}.tmp`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (fs.existsSync(file)) fs.copyFileSync(file, `${file}.bak`);
  fs.writeFileSync(temporary, JSON.stringify(state, null, 2), 'utf8');
  fs.renameSync(temporary, file);
}

ipcMain.on('state:save-sync', (event, serialized) => {
  try {
    writeAppState(JSON.parse(serialized));
    event.returnValue = true;
  } catch {
    event.returnValue = false;
  }
});
ipcMain.on('state:publish', (_event, state) => {
  if (outputWindow && !outputWindow.isDestroyed()) outputWindow.webContents.send('state:update', state);
  if (dashboardWindow && !dashboardWindow.isDestroyed()) dashboardWindow.webContents.send('state:update', state);
});
ipcMain.on('screen:select', (event, screenId) => {
  if (typeof screenId !== 'string') return;
  const state = readAppState();
  if (!state.screens?.some(screen => screen.id === screenId)) return;
  for (const window of [dashboardWindow, outputWindow]) {
    if (window && !window.isDestroyed() && window.webContents !== event.sender) {
      window.webContents.send('screen:selected', screenId);
    }
  }
});
ipcMain.handle('ha:request', async (_event, { url, token, path: apiPath, method = 'GET', body }) => {
  const target = new URL(url);
  if (!['http:', 'https:'].includes(target.protocol)) throw new Error('URL Home Assistant invalide');
  if (!/^\/api\/(?:$|states$|services\/[a-z_]+\/[a-z_]+$)/.test(apiPath)) throw new Error('Requête Home Assistant non autorisée');
  const response = await fetch(`${target.href.replace(/\/+$/, '')}${apiPath}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
  const text = await response.text();
  return { ok: response.ok, status: response.status, body: text };
});
ipcMain.on('external:open', (_event, url) => {
  try { const parsed = new URL(url); if (['http:', 'https:'].includes(parsed.protocol)) shell.openExternal(parsed.href); } catch { /* Ignore malformed URLs. */ }
});

function initializeApp() {
  if (process.platform === 'win32') app.setAppUserModelId('fr.edgedeck.app');
  startBrowserMediaBridge();
  createTray();
  createDashboard();
  screen.on('display-added', () => { publishDisplays(); setTimeout(openSavedOutput, 1000); });
  screen.on('display-removed', publishDisplays);
  screen.on('display-metrics-changed', publishDisplays);
  if (process.platform === 'win32') {
    try {
      app.setLoginItemSettings({ ...startupOptions(), openAtLogin: readAppState().startWithWindows !== false });
    } catch { /* The Windows account may restrict startup settings. */ }
  }
  openSavedOutput();
  if (app.isPackaged && readAppState().checkUpdatesOnStartup !== false) {
    setTimeout(() => {
      if (!isQuitting && readAppState().checkUpdatesOnStartup !== false) void runUpdateCheck(true);
    }, 1500);
  }
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createDashboard(); });
}

if (app.requestSingleInstanceLock()) {
  app.on('second-instance', (_event, argv) => {
    if (argv.includes('--chrome-connector')) showMediaConnectorSettings();
    else if (!argv.includes('--autostart')) showDashboard();
  });
  app.whenReady().then(initializeApp);
} else {
  app.quit();
}

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('before-quit', () => { isQuitting = true; ddc.close(); if (tray) { tray.destroy(); tray = null; } });
