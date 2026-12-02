import test from 'node:test';
import assert from 'node:assert/strict';
import { readPage } from '../chrome-extension/page.js';

test('captures body text and structured job metadata beyond the viewport', () => {
  const main = {
    innerText: 'Research internship\nDetails\n\nApplications close on December 18, 2026.',
    querySelector: () => ({ innerText: 'Research Internship' }),
    querySelectorAll: () => [
      { innerText: 'Apply now', href: 'https://example.org/apply' },
      { innerText: 'Home', href: 'https://example.org/' },
      { innerText: 'Apply now', href: 'javascript:void(0)' },
    ],
  };
  globalThis.document = {
    body: main,
    querySelector: () => main,
    querySelectorAll: selector => selector === 'a[href]' ? main.querySelectorAll()
      : selector.startsWith('time') ? [{
        getAttribute: name => ({ itemprop: 'validThrough', datetime: '2026-12-18T17:00:00+06:00' })[name],
      }] : [
      { textContent: '{broken' },
      { textContent: JSON.stringify({ '@graph': [{
        '@type': 'JobPosting', hiringOrganization: { name: 'Green Lake Lab' }, validThrough: '2026-12-18',
      }] }) },
    ],
  };
  globalThis.window = { devicePixelRatio: 1 };
  try {
    const result = readPage();
    assert.equal(result.title, 'Research Internship');
    assert.match(result.text, /Organization: Green Lake Lab/);
    assert.match(result.text, /Structured deadline: 2026-12-18T17:00:00\+06:00/);
    assert.match(result.text, /Applications close on December 18, 2026/);
    assert.deepEqual(result.links, ['https://example.org/apply']);
  } finally {
    delete globalThis.document;
    delete globalThis.window;
  }
});
