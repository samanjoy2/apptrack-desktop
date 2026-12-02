import assert from 'node:assert/strict';
import test from 'node:test';

test('builds a valid calendar with alerts, escaping and folded lines', async () => {
  globalThis.window = { __TAURI_INTERNALS__: {} };
  const { calendarFile } = await import('../src/data.ts');
  const base = { organization: 'MBZUAI, Abu Dhabi', applicationUrl: 'https://example.org/apply', sourceUrl: null,
    checklist: [{ label: 'CV', done: true }, { label: 'Transcript; certified', done: false }] };
  const ics = calendarFile([
    { ...base, id: 'a', title: 'Master of Science in Artificial Intelligence with a very long title that needs folding', deadlineAt: 1797339600 },
    { ...base, id: 'b', title: 'No deadline', deadlineAt: null },
  ], Date.UTC(2026, 10, 24));
  const lines = ics.split('\r\n');
  assert.equal(lines[0], 'BEGIN:VCALENDAR');
  assert.ok(ics.endsWith('END:VCALENDAR\r\n'));
  assert.equal(ics.match(/BEGIN:VEVENT/g).length, 1, 'undated items are skipped');
  assert.equal(ics.match(/BEGIN:VALARM/g).length, 2);
  assert.ok(lines.includes('DTEND:20261215T130000Z'));
  assert.ok(ics.includes('MBZUAI\\, Abu Dhabi'));
  assert.ok(ics.includes('Transcript\\; certified'));
  assert.ok(!ics.includes('• CV'), 'finished checklist items are left out');
  assert.ok(lines.every(line => line.length <= 75));
  assert.ok(lines.some(line => line.startsWith(' ')), 'long lines are folded');
});
