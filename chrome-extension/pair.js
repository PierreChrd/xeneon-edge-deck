const form = document.getElementById('pair-form');
const code = document.getElementById('pair-code');
const submit = document.getElementById('pair-submit');
const status = document.getElementById('pair-status');

async function currentBrowser() {
  if (await navigator.brave?.isBrave?.()) return 'Brave';
  return navigator.userAgentData?.brands?.some(({ brand }) => brand === 'Brave') ? 'Brave' : 'Chrome';
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  const value = code.value.trim();
  code.value = '';
  submit.disabled = true;
  status.textContent = 'Appairage en cours…';
  try {
    const result = await chrome.runtime.sendMessage({ type: 'edge-deck-pair', code: value, browser: await currentBrowser() });
    status.textContent = result?.ok
      ? 'Connecteur associé. Recharge l’onglet vidéo.'
      : 'Code expiré ou incorrect. Copie un nouveau code dans Edge Deck.';
  } catch {
    status.textContent = 'Impossible de joindre Edge Deck. Vérifie que l’application est ouverte.';
  } finally {
    submit.disabled = false;
  }
});
