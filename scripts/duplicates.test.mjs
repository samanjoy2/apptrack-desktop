import assert from 'node:assert/strict';
import test from 'node:test';
import { findDuplicates } from '../src/duplicates.ts';

const old = {
  id: 'saved', title: 'EMLDS Application Form 2027–2029', organization: 'LDS Linguistic Data Science',
  sourceUrl: 'https://forms.example.org/old', applicationUrl: 'https://example.org/apply',
};
const draft = { title: 'Application Form – EMLDS 2027_2029', organization: old.organization, applicationUrl: null };

test('warns in spite of changed title order or a different page link', () => {
  const listing = { ...old, title: 'Data Science Research Internship 2027' };
  const other = { ...draft, title: 'Data Science Summer Internship 2027' };
  assert.equal(findDuplicates(other, 'https://new.example.org/', [listing])[0].application.id, listing.id);
  assert.equal(findDuplicates(draft, 'https://new.example.org/', [old])[0].application.id, old.id);
});

test('matches canonical links and preserves route and cohort distinctions', () => {
  const problem = { ...draft, title: 'Different page', applicationUrl: 'http://www.example.org/apply/?utm_source=tracker' };
  assert.equal(findDuplicates(problem, null, [old])[0].reason, 'Matching link');
  assert.deepEqual(findDuplicates({ ...draft, title: 'EMLDS Application Form 2028–2030' }, old.sourceUrl, [old]), []);
  assert.deepEqual(findDuplicates(draft, null, [old], old.id), []);
  assert.deepEqual(findDuplicates({ ...problem, applicationUrl: 'https://example.org/#/other' }, null,
    [{ ...old, applicationUrl: 'https://example.org/#/apply' }]), []);
});

test('groups saved duplicates and respects "not duplicates"', async () => {
  const { duplicateGroups, pairKey } = await import('../src/duplicates.ts');
  const a = { ...old, id: 'a', createdAt: 1, updatedAt: 1 };
  const b = { ...old, id: 'b', title: 'Totally different', sourceUrl: null, createdAt: 2, updatedAt: 2 };
  const c = { ...old, id: 'c', title: 'Unrelated item', sourceUrl: null, applicationUrl: null, organization: null, createdAt: 3, updatedAt: 3 };
  const groups = duplicateGroups([a, b, c], new Set());
  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0].members.map(item => item.id), ['a', 'b']);
  assert.equal(groups[0].reason, 'Matching link');
  assert.deepEqual(duplicateGroups([a, b, c], new Set([pairKey('b', 'a')])), []);
});
