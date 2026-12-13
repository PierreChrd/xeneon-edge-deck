const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { setImmediate } = require('node:timers/promises');
const { runInNewContext } = require('node:vm');

const app = readFileSync(join(__dirname, '../app.js'), 'utf8');
const source = app.slice(app.indexOf('const ddcChanges ='), app.indexOf('function bindDdcSliders('));

function brightnessFixture() {
  let clock = 0;
  const writes = [];
  const notices = [];
  const monitor = { id: 'display-1', displayName: 'Display 1', physicalIndex: 0, brightness: 50, supported: true };
  const api = runInNewContext(source + '\n({ setDdcBrightness, ddcBrightness });', {
    availableDdcMonitors: [monitor],
    document: { querySelectorAll: () => [] },
    getPreviewDocument: () => null,
    performance: { now: () => (clock += 200) },
    state: { widgets: [] },
    notify: message => notices.push(message),
    window: { edgeDeck: {
      setDdcBrightness: ({ brightness }) => new Promise((resolve, reject) => {
        writes.push({ brightness, confirm: () => resolve({ id: monitor.id, brightness }), reject });
      })
    } }
  });
  return {
    writes, notices,
    set: level => api.setDdcBrightness(monitor.id, level),
    value: () => api.ddcBrightness(monitor)
  };
}

test('brightness follows the last pointer value while a monitor write is pending', async () => {
  const slider = brightnessFixture();
  slider.set(60);
  slider.set(70);
  slider.set(80);
  assert.deepEqual(slider.writes.map(write => write.brightness), [60]);
  assert.equal(slider.value(), 80);
  slider.writes[0].confirm();
  await setImmediate();
  assert.deepEqual(slider.writes.map(write => write.brightness), [60, 80]);
  assert.equal(slider.value(), 80);
  slider.writes[1].confirm();
  await setImmediate();
  slider.set(80);
  assert.equal(slider.writes.length, 2);
  assert.equal(slider.value(), 80);
});

test('a rejected final write restores the last confirmed value', async () => {
  const slider = brightnessFixture();
  slider.set(65);
  assert.equal(slider.value(), 65);
  slider.writes[0].reject(new Error('Monitor disconnected'));
  await setImmediate();
  assert.equal(slider.value(), 50);
  assert.equal(slider.notices.length, 1);
});
