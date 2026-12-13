const repository = 'PierreChrd/xeneon-edge-deck';
const releasePage = 'https://github.com/' + repository + '/releases';
const latestEndpoint = 'https://api.github.com/repos/' + repository + '/releases/latest';
const stableTag = /^v?(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/;

function compareVersions(installed, available) {
  for (let index = 1; index <= 3; index++) {
    const difference = Number(available[index]) - Number(installed[index]);
    if (difference) return difference;
  }
  return 0;
}

async function checkLatestRelease(currentVersion, { request = fetch } = {}) {
  const installed = stableTag.exec(currentVersion);
  if (!installed) return { status: 'error', currentVersion };

  try {
    const response = await request(latestEndpoint, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'Edge-Deck/' + currentVersion,
        'X-GitHub-Api-Version': '2022-11-28'
      },
      credentials: 'omit', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(6500)
    });
    if (response.status === 429 || (response.status === 403 && response.headers.get('x-ratelimit-remaining') === '0')) {
      return { status: 'rate-limited', currentVersion };
    }
    if ([401, 403, 404].includes(response.status)) return { status: 'inaccessible', currentVersion };
    if (!response.ok) return { status: 'error', currentVersion };
    const release = await response.json();
    const available = stableTag.exec(release?.tag_name);
    if (!available || release.draft || release.prerelease) return { status: 'error', currentVersion };

    const difference = compareVersions(installed, available);
    return {
      status: difference > 0 ? 'available' : difference === 0 ? 'current' : 'ahead',
      currentVersion,
      latestVersion: available.slice(1).join('.'),
      releaseUrl: releasePage + '/tag/' + available[0]
    };
  } catch {
    return { status: 'error', currentVersion };
  }
}

module.exports = { checkLatestRelease };
