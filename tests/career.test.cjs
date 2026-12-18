'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createCareerStore } = require('../packages/core/career.cjs');

function fakeFs() {
  const files = new Map();
  return {
    files,
    readFileSync(file) { if (!files.has(file)) throw Object.assign(new Error('missing'), { code: 'ENOENT' }); return files.get(file); },
    writeFileSync(file, value) { files.set(file, String(value)); },
    renameSync(from, to) { files.set(to, files.get(from)); files.delete(from); },
    mkdirSync() {},
    chmodSync() {},
  };
}

test('career store creates bounded applications and offers with local persistence', () => {
  const fs = fakeFs();
  let id = 0;
  const store = createCareerStore('/tmp/career.json', { fs, clock: () => 1700000000000, idFactory: () => `id-${++id}` });
  const application = store.addApplication({ company: 'Acme', role: 'Backend Engineer', stage: 'onsite', nextAction: 'Send availability' });
  assert.equal(application.company, 'Acme');
  assert.equal(application.stage, 'onsite');
  const offer = store.addOffer({ applicationId: application.id, company: 'Acme', role: 'Backend Engineer', compensation: '$180k', deadline: '2027-01-10' });
  assert.equal(offer.applicationId, application.id);
  assert.equal(store.snapshot().applications.length, 1);
  assert.equal(store.snapshot().offers.length, 1);
  const reloaded = createCareerStore('/tmp/career.json', { fs, clock: () => 1700000001000, idFactory: () => 'new-id' });
  assert.equal(reloaded.snapshot().offers[0].compensation, '$180k');
  assert.throws(() => reloaded.addApplication({ company: '', role: 'Engineer' }), /company/);
});

test('career store updates and deletes records without exposing internal state', () => {
  let id = 0;
  const store = createCareerStore(null, { idFactory: () => `id-${++id}` });
  const application = store.addApplication({ company: 'Acme', role: 'Engineer' });
  const updated = store.updateApplication(application.id, { stage: 'offer', notes: 'Great loop' });
  assert.equal(updated.stage, 'offer');
  updated.notes = 'mutated outside';
  assert.equal(store.snapshot().applications[0].notes, 'Great loop');
  assert.equal(store.deleteApplication(application.id), true);
  assert.equal(store.snapshot().applications.length, 0);
  assert.equal(store.deleteApplication(application.id), false);
});

test('career store persists complete application and offer workflow fields', () => {
  let id = 0;
  const store = createCareerStore(null, { idFactory: () => `id-${++id}`, clock: () => 1700000000000 });
  const application = store.addApplication({
    company: 'Acme',
    role: 'Engineer',
    stage: 'screen',
    status: 'active',
    nextAction: 'Send availability',
    nextActionAt: '2027-01-12',
    url: 'https://example.com/jobs/1',
    notes: 'Referral from a former teammate',
  });
  const updatedApplication = store.updateApplication(application.id, { stage: 'onsite', status: 'paused', nextActionAt: '2027-01-15' });
  assert.equal(updatedApplication.stage, 'onsite');
  assert.equal(updatedApplication.status, 'paused');
  assert.equal(updatedApplication.nextActionAt, '2027-01-15');
  assert.equal(updatedApplication.url, 'https://example.com/jobs/1');

  const offer = store.addOffer({
    applicationId: application.id,
    company: 'Acme',
    role: 'Engineer',
    compensation: '$180k',
    location: 'Remote',
    deadline: '2027-01-20',
    status: 'considering',
    notes: 'Ask about signing bonus',
  });
  const updatedOffer = store.updateOffer(offer.id, { status: 'accepted', deadline: '2027-01-22', location: 'New York' });
  assert.equal(updatedOffer.status, 'accepted');
  assert.equal(updatedOffer.deadline, '2027-01-22');
  assert.equal(updatedOffer.location, 'New York');
  assert.equal(updatedOffer.notes, 'Ask about signing bonus');
});

test('career clearData removes applications, offers, and persisted file', () => {
  const root = require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'coding-help-career-clear-'));
  const file = require('node:path').join(root, 'career.json');
  try {
    let id = 0;
    const store = createCareerStore(file, { idFactory: () => `id-${++id}` });
    store.addApplication({ company: 'Acme', role: 'Engineer' });
    store.addOffer({ company: 'Acme', role: 'Engineer' });
    assert.deepEqual(store.clearData(), { deleted: 2 });
    assert.deepEqual(store.snapshot(), { applications: [], offers: [] });
    assert.equal(require('node:fs').existsSync(file), false);
  } finally {
    require('node:fs').rmSync(root, { recursive: true, force: true });
  }
});
