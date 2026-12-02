const page = document.getElementById('page');
const feedback = document.getElementById('feedback');
const host = document.getElementById('host');
const favicon = document.getElementById('favicon');
const buttons = [...document.querySelectorAll('button[data-kind]')];
let retry;

class UnavailableTab extends Error {}

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || typeof tab.url !== 'string' || !/^https?:\/\//i.test(tab.url)) {
    throw new UnavailableTab('Open the listing or confirmation page you want to save, then click the extension again.');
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

function setBusy(active) {
  document.body.classList.toggle('busy', !!active);
  buttons.forEach(button => {
    button.disabled = !!active;
    button.classList.toggle('working', button === active);
  });
}

async function capture(kind, button) {
  setBusy(button);
  showStatus('Saving the full page…', 'busy');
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
    button.classList.remove('working');
    button.classList.add('done');
    showStatus(response.fullPage === false ? 'Saved. Chrome could only capture the visible area.'
      : response.opened ? 'Saved. Opening your review…' : 'Saved. Open Pending review in the desktop app.');
    setTimeout(() => window.close(), 1400);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    showStatus(/native messaging host|native host|specified native/i.test(message)
      ? 'Chrome could not reach the desktop app. Install or repair Application Tracker, then try again.'
      : message, 'error');
    setBusy(null);
  }
}

buttons.forEach(button => button.addEventListener('click', () => void capture(button.dataset.kind, button)));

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
  // Not a web page (new tab, chrome:// page, PDF viewer…): explain instead of showing buttons that can't work.
  document.body.classList.add('unavailable');
  buttons.forEach(button => { button.disabled = true; });
  page.textContent = "This tab can't be captured";
  page.removeAttribute('title');
  host.textContent = error instanceof UnavailableTab ? error.message : String(error?.message ?? error);
  favicon.replaceChildren();
});
