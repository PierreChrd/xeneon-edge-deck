const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

const app = readFileSync(join(__dirname, '../app.js'), 'utf8');
const rendererFunctions = [
  app.slice(app.indexOf('function entityDomain('), app.indexOf('function isActionEntity(')),
  app.slice(app.indexOf('function dashboardText('), app.indexOf('function dashboardEntityCard(')),
  app.slice(app.indexOf('function dashboardSensorIcon('), app.indexOf('function dashboardSensorCard(')),
  app.slice(app.indexOf('async function discoverEntities('), app.indexOf('async function refreshHomeAssistant('))
].join('\n');

function dashboardFixture(states = []) {
  const context = {
    haRequest: async () => ({ ok: true, body: JSON.stringify(states) }),
    availableEntities: [],
    availableSensors: [],
    availableWeather: []
  };
  const dashboard = runInNewContext(rendererFunctions + `
    ({ dashboardArea, dashboardSensorVisible, dashboardSensorIcon, dashboardEntityIcon,
       discoverEntities, catalog: () => ({ availableEntities, availableSensors, availableWeather }) })
  `, context);
  return dashboard;
}

test('discovery preserves the supplied area of controls and sensors, including legacy area metadata', async () => {
  const dashboard = dashboardFixture([
    { entity_id: 'light.fixture', state: 'on', attributes: { friendly_name: 'Lumière du test', area_name: 'Atelier test' } },
    { entity_id: 'sensor.fixture', state: '21', attributes: { area: 'Atelier test', device_class: 'temperature' } },
    { entity_id: 'sensor.no_attributes', state: '42' }
  ]);
  assert.equal(await dashboard.discoverEntities(), true);
  const { availableEntities, availableSensors } = dashboard.catalog();
  assert.equal(availableEntities[0].name, 'Lumière du test');
  assert.equal(availableEntities[0].id, 'light.fixture');
  assert.equal(dashboard.dashboardArea(availableEntities[0]), 'Atelier test');
  assert.equal(dashboard.dashboardArea(availableSensors[0]), 'Atelier test');
  assert.equal(dashboard.dashboardSensorIcon(availableSensors[0]), 'thermometer');
  assert.equal(availableSensors[1].state, '42');
});

test('unassigned devices fall back to category without using a household inventory', () => {
  const dashboard = dashboardFixture();
  assert.equal(dashboard.dashboardArea({ id: 'light.fixture', name: 'Éclairage', area: 'Home Assistant' }), 'Éclairage');
  assert.equal(dashboard.dashboardArea({ id: 'binary_sensor.fixture', deviceClass: 'occupancy' }), 'Présence');
  assert.equal(dashboard.dashboardArea({ id: 'sensor.fixture', deviceClass: 'humidity' }), 'Capteurs');
  assert.equal(dashboard.dashboardArea({ id: 'sensor.outdoor_humidity', deviceClass: 'humidity' }), 'Extérieur');
  assert.equal(dashboard.dashboardArea({ id: 'sensor.fixture', deviceClass: 'voltage' }), 'Énergie');
  assert.equal(dashboard.dashboardArea({ id: 'sensor.fixture', deviceClass: 'data_size' }), 'Stockage');
  assert.equal(dashboard.dashboardArea({ id: 'sensor.fixture', deviceClass: 'data_rate' }), 'Réseau');
  assert.equal(dashboard.dashboardEntityIcon({ id: 'switch.fixture', attributes: { device_class: 'outlet' } }), 'plug');
});

test('ordinary sensors remain visible and diagnostics are filtered by metadata', () => {
  const dashboard = dashboardFixture();
  const sensor = { id: 'sensor.fixture', deviceClass: 'voltage' };
  assert.equal(dashboard.dashboardSensorVisible(sensor), true);
  assert.equal(dashboard.dashboardSensorVisible({ ...sensor, attributes: { entity_category: 'diagnostic' } }), false);
  assert.equal(dashboard.dashboardSensorVisible({ id: 'sensor.test', deviceClass: 'battery' }), false);
  assert.equal(dashboard.dashboardSensorVisible({ id: 'sensor.outdoor_temperature' }), true);
});
