const duration = 48;
const deck = document.getElementById('deck');
const studio = document.getElementById('studio');
const pointer = document.getElementById('pointer');
const device = document.getElementById('device');
const heading = document.getElementById('heading');
const scenes = [
  { start: 0, feature: 'Touch dashboard', title: 'Your desktop at your fingertips.', text: 'Edge Deck for the CORSAIR XENEON EDGE.', detail: 'Check the time, PC stats and favorites at a glance.' },
  { start: 5.5, feature: 'Studio', title: 'Arrange your dashboard.', text: 'Choose your widgets and set the order in Studio.', detail: 'Reorder a section and see the layout update in the preview.', studio: true },
  { start: 12.5, feature: 'Home Assistant', title: 'Control your home by room.', text: 'See sensors, switch devices and tune your lighting.', detail: 'Adjust brightness, warmth or color on compatible lights.' },
  { start: 20.5, feature: 'Control Center', title: 'Switch audio. Set the brightness.', text: 'One place for your Windows audio and DDC/CI monitors.', detail: 'Choose your headphones and adjust each display independently.' },
  { start: 28.5, feature: 'Cinema', title: 'Stay in control while you watch.', text: 'Artwork, playback and timeline at a touch.', detail: 'Seek through playback, dim your lights and adjust the volume.' },
  { start: 37, feature: 'Calendar', title: 'See your week at a glance.', text: 'Browse weeks from a dedicated touchscreen scene.', detail: 'The side rail keeps your other scenes one touch away.' },
  { start: 43.5, endCard: true }
];

const deckEval = source => deck.contentWindow.eval(source);
const studioEval = source => studio.contentWindow.eval(source);
function select(id) {
  deckEval('selectOutputScreen(' + JSON.stringify(id) + ')');
}
function element(frame, selector) {
  const node = frame.contentDocument.querySelector(selector);
  if (!node) throw new Error('Demo selector unavailable: ' + selector);
  return node;
}
function cursorPosition(frame, node, value) {
  const outer = frame.getBoundingClientRect();
  const inner = node.getBoundingClientRect();
  const scaleX = outer.width / frame.clientWidth;
  const scaleY = outer.height / frame.clientHeight;
  const portion = value == null ? .5 : (value - (Number(node.min) || 0)) / (Number(node.max) - (Number(node.min) || 0));
  const vertical = inner.height > inner.width;
  return {
    x: outer.left + (inner.left + inner.width * (vertical ? .5 : portion)) * scaleX,
    y: outer.top + (inner.top + inner.height * (vertical ? 1 - portion : .5)) * scaleY
  };
}
let lastTouch = null;
const actions = [
  { t: 6.45, frame: studio, selector: '#toggle-layout-edit',
    after: () => element(studio, '#scene-layout-editor').scrollIntoView({ block: 'nearest' }) },
  { t: 8.7, frame: studio, selector: '[data-scene-item="media"] [data-layout-move="-1"]' },
  { t: 12.5, run: () => select('home-assistant') },
  { t: 13.55, frame: deck, selector: '[data-ed-ha-room="salon"]' },
  { t: 20.5, run: () => select('home') },
  { t: 21.5, frame: deck, selector: '[data-output-control-center]' },
  { t: 23, frame: deck, selector: '[data-ed-output="headphones"]' },
  { t: 28.5, run: () => { deckEval('setControlCenterOpen(false)'); select('studio'); } },
  { t: 31, frame: deck, selector: '#output-grid .cinema-play-main' },
  { t: 34.8, frame: deck, selector: '#output-grid .cinema-play-main' },
  { t: 37, run: () => select('calendar') },
  { t: 39.2, frame: deck, selector: '[data-calendar-shift="1"]' }
];
const drags = [
  { start: 15.1, end: 16.65, selector: '#output-grid [data-ha-brightness]', target: 34 },
  { start: 24.7, end: 26.4, selector: '[data-control-brightness="edge"]', target: 72 },
  { start: 32.25, end: 33.65, selector: '#output-grid [data-cinema-seek]', target: 870 },
  { start: 35.25, end: 36.35, selector: '#output-grid [data-cinema-light-level="light.living_room"]', target: 19 }
];
let actionIndex = 0;
let currentScene;
let lastTime = -1;
const ease = t => t * t * (3 - 2 * t);
const clamp = t => Math.max(0, Math.min(1, t));
const paint = () => new Promise(resolve => requestAnimationFrame(() => resolve()));

function sliderValue(node, value, type) {
  node.value = String(Math.round(value));
  node.dispatchEvent(new deck.contentWindow.Event(type, { bubbles: true }));
}

window.prepareVideo = async () => {
  await document.fonts.ready;
  await Promise.all([deckEval('refreshDdcMonitors()'), deckEval('refreshControlCenter()'), deckEval('refreshMediaState()'),
    studioEval('refreshDdcMonitors()'), studioEval('refreshMediaState()')]);
  await deckEval('Promise.all(Array.from(document.querySelectorAll("img[data-cinema-artwork]"), i => i.src ? i.decode().catch(() => {}) : null))');
  if (!deck.contentDocument.querySelector('.ed-home') || !studio.contentDocument.querySelector('#toggle-layout-edit')) {
    throw new Error('The Edge Deck output and Studio did not initialize');
  }
  await paint();
};

window.renderVideoFrame = async time => {
  if (time < lastTime) throw new Error('Demo frames must be rendered in time order');
  deck.contentWindow.edgeDemo.setTime(time);
  studio.contentWindow.edgeDemo.setTime(time);
  const scene = scenes.findLast(item => time >= item.start);
  if (scene !== currentScene) {
    currentScene = scene;
    device.classList.toggle('studio', Boolean(scene.studio));
    document.getElementById('end').style.display = scene.endCard ? 'grid' : 'none';
    document.getElementById('feature').textContent = scene.feature ?? '';
    document.getElementById('title').textContent = scene.title ?? '';
    document.getElementById('subtitle').textContent = scene.text ?? '';
    document.getElementById('detail').textContent = scene.detail ?? '';
    lastTouch = null;
  }

  while (actions[actionIndex]?.t <= time) {
    const action = actions[actionIndex++];
    if (action.run) action.run();
    else {
      const node = element(action.frame, action.selector);
      if (node.hidden || node.disabled) throw new Error('Demo control unavailable: ' + action.selector);
      lastTouch = { t: action.t, ...cursorPosition(action.frame, node) };
      node.click();
      action.after?.();
    }
  }

  for (const drag of drags) {
    if (time < drag.start || lastTime >= drag.end) continue;
    const node = element(deck, drag.selector);
    drag.from ??= Number(node.value);
    const completed = time >= drag.end;
    const value = drag.from + (drag.target - drag.from) * ease(clamp((time - drag.start) / (drag.end - drag.start)));
    sliderValue(node, value, 'input');
    if (completed) sliderValue(node, value, 'change');
    lastTouch = { t: time, ...cursorPosition(deck, node, value), drag: !completed };
  }

  const seconds = time - scene.start;
  const enter = ease(clamp(seconds / .45));
  heading.style.opacity = String(.16 + .84 * enter);
  heading.style.transform = 'translateY(' + 13 * (1 - enter) + 'px)';
  device.style.opacity = String(.26 + .74 * enter);
  const moment = 1 - clamp((time - (lastTouch?.t ?? -2)) / .72);
  pointer.style.display = lastTouch && moment > 0 && !scene.endCard ? 'block' : 'none';
  if (lastTouch) {
    pointer.style.left = lastTouch.x + 'px';
    pointer.style.top = lastTouch.y + 'px';
    pointer.style.opacity = String(lastTouch.drag ? 1 : moment);
    pointer.querySelector('i').style.transform = 'scale(' + (lastTouch.drag ? 1 : 1 + (1 - moment) * 1.25) + ')';
  }
  document.getElementById('progress').style.width = (time / duration * 100) + '%';
  if (time >= 28.5 && time < 37) deckEval('renderCinemaTimeline()');
  lastTime = time;
  await paint();
  return scene.feature ?? 'End card';
};
