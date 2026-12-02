const page = document.getElementById('page');
const feedback = document.getElementById('feedback');
const buttons = [...document.querySelectorAll('button[data-kind]')];
let retry;

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || typeof tab.url !== 'string' || !/^https?:\/\//i.test(tab.url)) {
    throw new Error('Open a web page, or import an image in the desktop app.');
  }
  return tab;
}

function showStatus(message, error = false) {
  feedback.textContent = message;
  feedback.toggleAttribute('data-error', error);
}

async function capture(kind) {
  buttons.forEach(button => { button.disabled = true; });
  showStatus('Saving full page…');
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
      : message, true);
    buttons.forEach(button => { button.disabled = false; });
  }
}

buttons.forEach(button => button.addEventListener('click', () => void capture(button.dataset.kind)));
void activeTab().then(tab => {
  page.textContent = tab.title || new URL(tab.url).hostname;
  page.title = page.textContent;
}).catch(error => {
  page.textContent = error.message;
  page.style.whiteSpace = 'normal';
  buttons.forEach(button => { button.disabled = true; });
});
