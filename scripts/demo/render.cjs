/* Build the demo with: electron scripts/demo/render.cjs
   Use --stills to render verification frames without invoking FFmpeg. */
const { app, BrowserWindow, nativeImage } = require('electron');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const output = path.join(root, 'docs/media');
const previews = path.join(root, 'dist-demo');
const width = 1920;
const height = 1080;
const frameRate = 24;
const duration = 48;
const stillTimes = [2.6, 9.7, 17.4, 27.1, 36.6, 41.2, 46.0];
const stillsOnly = process.argv.includes('--stills');
const projectFiles = [
  'index.html', 'app.js', 'deck-screens.js', 'icons.js',
  'styles.css', 'output.css', 'app-theme.css', 'product-theme.css', 'studio-theme.css', 'deck-theme.css',
  'assets/edge-deck-mark.png', 'assets/edge-deck-logo.svg', 'assets/edge-deck-mark.svg',
  'assets/fonts/archivo-variable.woff2', 'assets/fonts/ibm-plex-mono-400.woff2', 'assets/fonts/ibm-plex-mono-500.woff2',
  'scripts/demo/stage.html', 'scripts/demo/stage.css', 'scripts/demo/stage.js', 'scripts/demo/fixture.js'
];
const types = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8', '.png': 'image/png',
  '.svg': 'image/svg+xml', '.woff2': 'font/woff2'
};
app.commandLine.appendSwitch('force-device-scale-factor', '1');
app.on('window-all-closed', () => {});

function soundtrack(filename) {
  const hz = 44100;
  const samples = hz * duration;
  const buffer = Buffer.alloc(44 + samples * 4);
  buffer.write('RIFF', 0); buffer.writeUInt32LE(buffer.length - 8, 4);
  buffer.write('WAVEfmt ', 8); buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20); buffer.writeUInt16LE(2, 22);
  buffer.writeUInt32LE(hz, 24); buffer.writeUInt32LE(hz * 4, 28);
  buffer.writeUInt16LE(4, 32); buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36); buffer.writeUInt32LE(samples * 4, 40);
  const chordRoots = [55, 65.406, 73.416, 61.735];
  const tau = Math.PI * 2;
  for (let i = 0; i < samples; i++) {
    const t = i / hz;
    const chord = Math.floor(t / 4);
    const root = chordRoots[chord % chordRoots.length];
    const other = chordRoots[(chord + chordRoots.length - 1) % chordRoots.length];
    const blend = Math.min(1, (t % 4) / .42);
    const fade = Math.max(0, Math.min(1, t / 1.5, (duration - t) / 2.5));
    const pad = (frequency, offset) => (Math.sin(tau * frequency * t + offset) +
      .44 * Math.sin(tau * frequency * 1.5 * t) + .28 * Math.sin(tau * frequency * 2.3784 * t)) * .041;
    const beat = t % .5;
    const pulse = .031 * Math.exp(-8 * beat) * Math.sin(tau * root * 2 * t) * (1 - Math.exp(-230 * beat));
    const pitch = [2, 2.3784, 3, 4][Math.floor(t * 2) % 4];
    const pluck = .018 * Math.sin(tau * root * pitch * t) * Math.exp(-12 * beat) * (1 - Math.exp(-140 * beat));
    const sample = fade * (blend * pad(root, 0) + (1 - blend) * pad(other, 0) + pulse + pluck);
    const stereo = fade * .013 * Math.sin(tau * root * 2.002 * t) * Math.sin(t * 1.1);
    buffer.writeInt16LE(Math.round((sample + stereo) * 32767), 44 + 4 * i);
    buffer.writeInt16LE(Math.round((sample - stereo) * 32767), 46 + 4 * i);
  }
  return fs.writeFile(filename, buffer);
}

async function startServer() {
  const files = new Map(await Promise.all(projectFiles.map(async file => {
    let data = await fs.readFile(path.join(root, file));
    if (file === 'index.html') {
      const entry = '<script src="app.js"></script>';
      const html = data.toString('utf8');
      if (!html.includes(entry)) throw new Error('Can no longer locate the app entry point');
      data = html.replace(entry, '<script src="/scripts/demo/fixture.js"></script>' + entry);
    }
    return ['/' + file, { data, type: types[path.extname(file)] }];
  })));
  const server = http.createServer((request, response) => {
    const resource = files.get(new URL(request.url, 'http://127.0.0.1').pathname);
    if (request.method !== 'GET' || !resource) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { 'Content-Type': resource.type, 'Cache-Control': 'no-store' }).end(resource.data);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { server, origin: 'http://127.0.0.1:' + server.address().port };
}

async function render(window, time, size) {
  const scene = await window.webContents.executeJavaScript('renderVideoFrame(' + time + ')');
  const { data } = await window.webContents.debugger.sendCommand('Page.captureScreenshot', {
    format: 'png', captureBeyondViewport: true,
    clip: { x: 0, y: 0, width: size.width, height: size.height, scale: 1 }
  });
  const image = nativeImage.createFromBuffer(Buffer.from(data, 'base64'));
  if (image.getSize().width !== size.width || image.getSize().height !== size.height) {
    const viewport = await window.webContents.executeJavaScript('[innerWidth, innerHeight, devicePixelRatio]');
    throw new Error('Unexpected image dimensions ' + JSON.stringify({ image: image.getSize(), viewport }));
  }
  return { image, scene };
}

async function encode(window, destination) {
  const wave = path.join(previews, 'soundtrack.wav');
  await soundtrack(wave);
  const ffmpeg = spawn(process.env.EDGE_DECK_DEMO_FFMPEG || 'ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'rawvideo', '-pix_fmt', 'bgra', '-s', width + 'x' + height, '-r', String(frameRate), '-i', 'pipe:0', '-i', wave,
    '-map_metadata', '-1', '-c:v', 'libx264', '-preset', 'fast', '-crf', '20', '-maxrate', '1450k', '-bufsize', '2900k',
    '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '80k', '-movflags', '+faststart', '-shortest', destination
  ], { windowsHide: true, stdio: ['pipe', 'ignore', 'inherit'] });
  const done = once(ffmpeg, 'exit');
  done.catch(() => {});
  ffmpeg.stdin.on('error', () => {});
  let lastScene;
  try {
    for (let frame = 0; frame < duration * frameRate; frame++) {
      const { image, scene } = await render(window, frame / frameRate, { width, height });
      if (scene !== lastScene) {
        console.log('Rendering ' + scene);
        lastScene = scene;
      }
      if (frame === 65) await fs.writeFile(path.join(output, 'edge-deck-demo.png'), image.toPNG());
      const bitmap = image.toBitmap();
      if (bitmap.length !== width * height * 4) throw new Error('Invalid BGRA frame');
      if (!ffmpeg.stdin.write(bitmap)) await once(ffmpeg.stdin, 'drain');
    }
    ffmpeg.stdin.end();
    const [exit] = await done;
    if (exit !== 0) throw new Error('FFmpeg exited with code ' + exit);
  } finally {
    if (ffmpeg.exitCode === null) ffmpeg.kill();
  }
}

async function main() {
  await fs.mkdir(previews, { recursive: true });
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'edge-deck-demo-'));
  app.setPath('userData', profile);
  await app.whenReady();
  const { server, origin } = await startServer();
  const window = new BrowserWindow({
    show: false, width, height, useContentSize: true, frame: false, enableLargerThanScreen: true,
    webPreferences: { offscreen: true, sandbox: true, backgroundThrottling: false }
  });
  window.webContents.session.webRequest.onBeforeRequest((request, callback) => {
    callback(request.url.startsWith(origin + '/') || request.url.startsWith('data:') ? {} : { cancel: true });
  });
  try {
    await window.loadURL(origin + '/scripts/demo/stage.html');
    window.webContents.debugger.attach('1.3');
    await window.webContents.debugger.sendCommand('Emulation.setDeviceMetricsOverride', {
      width, height, deviceScaleFactor: 1, mobile: false
    });
    await window.webContents.executeJavaScript('prepareVideo()');
    if (stillsOnly) {
      for (const [index, time] of stillTimes.entries()) {
        const { image } = await render(window, time, { width, height });
        await fs.writeFile(path.join(previews, 'scene-' + (index + 1) + '.png'), image.toPNG());
      }
    } else {
      await fs.mkdir(output, { recursive: true });
      await encode(window, path.join(output, 'edge-deck-demo.mp4'));
    }
    await fs.writeFile(path.join(previews, stillsOnly ? 'stills.json' : 'render.json'), JSON.stringify({ duration, width, height, frameRate, status: 'ok' }));
  } finally {
    server.close();
    window.destroy();
  }
}

main().then(() => app.exit(0)).catch(async error => {
  await fs.writeFile(path.join(previews, 'error.log'), error.stack).catch(() => {});
  console.error(error);
  app.exit(1);
});
