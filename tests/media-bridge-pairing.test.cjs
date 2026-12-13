const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { mkdtempSync, readFileSync, rmSync, rmdirSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { createMediaBridgeAuth } = require('../media-bridge-auth.cjs');

const origin = 'chrome-extension://' + 'a'.repeat(32);

test('a Brave pairing preserves a legacy Chrome pairing even with the same extension ID', () => {
  const directory = mkdtempSync(join(tmpdir(), 'edge-deck-browser-test-'));
  const file = join(directory, 'auth.json');
  try {
    const legacyToken = 'c'.repeat(43);
    const hash = createHash('sha256').update(legacyToken).digest('hex');
    writeFileSync(file, JSON.stringify({ origin, hash }));
    const auth = createMediaBridgeAuth(file);
    const code = auth.openPairing();
    assert.equal(auth.acceptPair(origin, code, 'Other'), null);
    const braveToken = auth.acceptPair(origin, code, 'Brave');
    assert.ok(braveToken);
    assert.equal(auth.acceptPair(origin, code, 'Brave'), null);
    assert.equal(auth.authorizedBrowser(origin, 'Bearer ' + braveToken), 'Brave');
    assert.equal(auth.authorizedBrowser(origin, 'Bearer ' + legacyToken), 'Chrome');
    assert.equal(auth.authorizedBrowser('chrome-extension://' + 'b'.repeat(32), 'Bearer ' + braveToken), null);
    assert.ok(!readFileSync(file, 'utf8').includes(braveToken));

    const restored = createMediaBridgeAuth(file);
    const renewed = restored.acceptPair(origin, restored.openPairing(), 'Brave');
    assert.equal(restored.authorizedBrowser(origin, 'Bearer ' + braveToken), null);
    assert.equal(restored.authorizedBrowser(origin, 'Bearer ' + renewed), 'Brave');
    assert.equal(restored.authorizedBrowser(origin, 'Bearer ' + legacyToken), 'Chrome');
    restored.revoke();
    assert.equal(restored.isPaired(origin), false);
  } finally {
    rmSync(file, { force: true });
    rmdirSync(directory);
  }
});
