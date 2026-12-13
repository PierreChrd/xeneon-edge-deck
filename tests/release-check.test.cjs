const assert = require('node:assert/strict');
const { test } = require('node:test');
const { checkLatestRelease } = require('../release-check.cjs');

test('a newer GitHub release is compared numerically and links to the fixed repository', async () => {
  const result = await checkLatestRelease('0.2.9', {
    request: async (url, options) => {
      assert.equal(url, 'https://api.github.com/repos/PierreChrd/xeneon-edge-deck/releases/latest');
      assert.equal(options.redirect, 'error');
      assert.equal(options.headers.Authorization, undefined);
      return Response.json({ tag_name: 'v0.2.10', html_url: 'https://wrong.invalid/' });
    }
  });
  assert.deepEqual(result, {
    status: 'available', currentVersion: '0.2.9', latestVersion: '0.2.10',
    releaseUrl: 'https://github.com/PierreChrd/xeneon-edge-deck/releases/tag/v0.2.10'
  });
});

test('a local build stays ahead when the published version is older', async () => {
  const result = await checkLatestRelease('0.2.47', {
    request: async () => Response.json({ tag_name: 'v0.2.41' })
  });
  assert.equal(result.status, 'ahead');
  assert.equal(result.latestVersion, '0.2.41');
});

test('a missing public release makes one anonymous request and rate limits are reported', async () => {
  let requests = 0;
  assert.equal((await checkLatestRelease('0.2.47', {
    request: async (_, { headers, credentials }) => {
      requests++;
      assert.equal(headers.Authorization, undefined);
      assert.equal(credentials, 'omit');
      return new Response(null, { status: 404 });
    }
  })).status, 'inaccessible');
  assert.equal(requests, 1);
  assert.equal((await checkLatestRelease('0.2.47', {
    request: async () => new Response(null, { status: 403, headers: { 'x-ratelimit-remaining': '0' } })
  })).status, 'rate-limited');
});

test('draft and prerelease responses are never offered as upgrades', async () => {
  for (const release of [{ tag_name:'v1.2.0', draft:true }, { tag_name:'v1.2.0-rc.1', prerelease:true }]) {
    const result = await checkLatestRelease('1.1.0', { request: async () => Response.json(release) });
    assert.equal(result.status, 'error');
    assert.equal(result.releaseUrl, undefined);
  }
});
