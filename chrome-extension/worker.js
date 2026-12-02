import { readPage } from './page.js';
import { captureFullPage, scrollPage } from './screenshot.js';

const NATIVE_HOST = 'com.applicationtracker.capture';
const MAX_ARCHIVE_BYTES = 24 * 1024 * 1024;
const MAX_MESSAGE_BYTES = 62 * 1024 * 1024;
const MAX_IMAGE_BASE64 = 24 * 1024 * 1024 / 3 * 4;
let capturing = false;

chrome.runtime.onMessage.addListener((request, sender, respond) => {
  if (sender.url !== chrome.runtime.getURL('popup.html')) return false;
  if (capturing) {
    respond({ saved: false, error: 'A page capture is already in progress.' });
    return false;
  }
  capturing = true;
  void capture(request).then(respond, error => {
    respond({ saved: false, error: error instanceof Error ? error.message : String(error) });
  }).finally(() => { capturing = false; });
  return true;
});

async function capture({ tabId, url, kind, id }) {
  const tab = await chrome.tabs.get(tabId);
  checkTab(tab, url);
  const visuals = await captureWithDebugger(tabId, url, id);
  const details = await runInTab(tabId, readPage);
  let { image, pageArchive } = visuals;
  const fullPage = Boolean(image);
  if (!image) {
    checkTab(await chrome.tabs.get(tabId), url);
    image = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 90 });
  }
  if (!pageArchive) {
    const source = await runInTab(tabId, readHtml);
    if (source && byteLength(source) <= MAX_ARCHIVE_BYTES) {
      pageArchive = { format: 'html', contents: source };
    }
  }
  checkTab(await chrome.tabs.get(tabId), url);
  const request = {
    kind, url, id, image, fullPage, pageArchive,
    title: details?.title || tab.title || '',
    pageText: details?.text || '',
    pageLinks: details?.links || [],
  };
  if (byteLength(JSON.stringify(request)) > MAX_MESSAGE_BYTES) {
    throw new Error('The page capture exceeded Chrome’s transfer limit.');
  }
  const response = await chrome.runtime.sendNativeMessage(NATIVE_HOST, request);
  return { ...response, fullPage };
}

function checkTab(tab, url) {
  if (!tab.active || tab.url !== url) throw new Error('The active page changed. Try the capture again.');
}

async function runInTab(tabId, func) {
  try {
    const [injection] = await chrome.scripting.executeScript({ target: { tabId }, func });
    return injection?.result;
  } catch {
    return undefined;
  }
}

function readHtml() {
  const root = document.documentElement;
  if (!root || root.outerHTML.length > 24 * 1024 * 1024) return '';
  const copy = root.cloneNode(true);
  // Include the original URL so exported relative links still resolve.
  if (!copy.querySelector('base[href]')) {
    const base = document.createElement('base');
    base.href = document.baseURI;
    copy.querySelector('head')?.prepend(base);
  }
  for (const script of copy.querySelectorAll('script')) script.remove();
  const doctype = document.doctype ? new XMLSerializer().serializeToString(document.doctype) : '<!doctype html>';
  return doctype + '\n' + copy.outerHTML;
}

async function captureWithDebugger(tabId, url, id) {
  const target = { tabId };
  try {
    await chrome.debugger.attach(target, '1.3');
  } catch {
    return {};
  }
  try {
    const positionPage = async (command, position) => {
      if (command !== 'restore') checkTab(await chrome.tabs.get(tabId), url);
      const [result] = await chrome.scripting.executeScript({
        target, func: scrollPage, args: [command, id, position ?? null],
      });
      return result?.result;
    };
    let image;
    try {
      const data = await captureFullPage(positionPage, async () => {
        const frame = await chrome.debugger.sendCommand(target, 'Page.captureScreenshot', {
          format: 'jpeg', quality: 94, fromSurface: true, captureBeyondViewport: false,
        });
        if (!frame.data) throw new Error('Chrome returned an empty screenshot.');
        return frame.data;
      });
      if (data.length <= MAX_IMAGE_BASE64) image = 'data:image/jpeg;base64,' + data;
    } catch {
      // The visible viewport can still be saved if the entire page cannot be captured.
    } finally {
      await positionPage('restore').catch(() => undefined);
    }
    const pageArchive = await chrome.debugger.sendCommand(target, 'Page.captureSnapshot', { format: 'mhtml' })
      .then(({ data }) => data && byteLength(data) <= MAX_ARCHIVE_BYTES ? { format: 'mhtml', contents: data } : undefined)
      .catch(() => undefined);
    return { image, pageArchive };
  } finally {
    await chrome.debugger.detach(target).catch(() => undefined);
  }
}

function byteLength(value) {
  return new TextEncoder().encode(value).byteLength;
}
