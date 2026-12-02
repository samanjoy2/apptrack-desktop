const page = document.getElementById('page');
const feedback = document.getElementById('feedback');
const host = document.getElementById('host');
const favicon = document.getElementById('favicon');
const buttons = [...document.querySelectorAll('button[data-kind]')];
let retry;

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || typeof tab.url !== 'string' || !/^https?:\/\//i.test(tab.url)) {
    throw new Error('Open a web page, or import an image in the desktop app.');
  }
  return tab;
}

// state: 'busy' (spinner), 'ok' (green tick) or 'error'.
function showStatus(message, state = 'ok') {
  feedback.textContent = message;
  feedback.dataset.state = state;
  // Restart the pop-in animation for each new message.
  feedback.style.animation = 'none';
  void feedback.offsetWidth;
  feedback.style.animation = '';
}

async function capture(kind) {
  buttons.forEach(button => { button.disabled = true; });
  showStatus('Saving full page…', 'busy');
  try {
    const tab = await activeTab();
    if (!retry || retry.kind !== kind || retry.url !== tab.url || retry.tabId !== tab.id) {
      retry = {
        kind, url: tab.url, tabId: tab.id, id: crypto.randomUUID(),
      };
    }
    const response = await chrome.runtime.sendMessage(retry);
    if (!response?.saved) throw new Error(response?.error || 'The desktop app could not save the capture.');
    retry = undefined;
    showStatus(response.fullPage === false ? 'Saved. Chrome could only capture the visible area.'
      : response.opened ? 'Saved. Opening your review…' : 'Saved. Open Pending review in the desktop app.');
    setTimeout(() => window.close(), 1200);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    showStatus(/native messaging host|native host|specified native/i.test(message)
      ? 'Chrome could not reach the desktop app. Install or repair Application Tracker, then try again.'
      : message, 'error');
    buttons.forEach(button => { button.disabled = false; });
  }
}

buttons.forEach(button => button.addEventListener('click', () => void capture(button.dataset.kind)));
void activeTab().then(tab => {
  const url = new URL(tab.url);
  const site = url.hostname.replace(/^www\./, '');
  page.textContent = tab.title || site;
  page.title = page.textContent;
  host.textContent = site;
  favicon.textContent = site[0]?.toUpperCase() ?? '';
  if (tab.favIconUrl && /^(https?:|data:image\/)/i.test(tab.favIconUrl)) {
    const icon = new Image();
    icon.alt = '';
    icon.onload = () => favicon.replaceChildren(icon);
    icon.src = tab.favIconUrl;
  }
}).catch(error => {
  page.textContent = error.message;
  page.style.whiteSpace = 'normal';
  buttons.forEach(button => { button.disabled = true; });
});
