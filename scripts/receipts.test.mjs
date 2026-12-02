import assert from 'node:assert/strict';
import test from 'node:test';
import { rankReceiptMatches, receiptEvidence } from '../src/receipts.ts';

test('recognizes confirmation pages but not listings', () => {
  assert.ok(receiptEvidence('Thank you for applying! Your application has been submitted. Reference number: MBZ-20391').length >= 2);
  assert.ok(receiptEvidence('We have received your application for the MSc programme.').length);
  assert.deepEqual(receiptEvidence('Apply now. Applications close Dec 15. Thank you for your interest in MBZUAI.'), []);
  assert.deepEqual(receiptEvidence('Application number: 12345'), []);
});

test('ranks the matching unsubmitted application first', () => {
  const base = { organization: null, applicationUrl: null, sourceUrl: null, updatedAt: 1, status: 'toApply' };
  const apps = [
    { ...base, id: 'other', title: 'Product Design Residency' },
    { ...base, id: 'msc', title: 'Master of Science in Artificial Intelligence', organization: 'MBZUAI', sourceUrl: 'https://mbzuai.ac.ae/study/msc-ai' },
    { ...base, id: 'phd', title: 'PhD in Machine Learning', organization: 'MBZUAI', sourceUrl: 'https://mbzuai.ac.ae/study/phd-ml' },
  ];
  const text = 'MBZUAI admissions portal. Thank you for applying to the Master of Science in Artificial Intelligence.';
  const ranked = rankReceiptMatches(apps, text, ['https://apply.example.org/portal']);
  assert.equal(ranked[0].application.id, 'msc');
  assert.ok(!ranked.some(match => match.application.id === 'other'));
});

test('reads the submitted title from receipt wording', async () => {
  const { receiptTitle } = await import('../src/receipts.ts');
  assert.equal(receiptTitle('Thank you for applying to the Climate Leaders Fellowship 2027! We will be in touch.'), 'Climate Leaders Fellowship 2027');
  assert.equal(receiptTitle('Your application for Junior Data Analyst has been submitted.'), 'Junior Data Analyst');
  assert.equal(receiptTitle('Done.'), null);
});
