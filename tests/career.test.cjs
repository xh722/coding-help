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
