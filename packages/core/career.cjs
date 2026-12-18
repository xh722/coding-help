'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const CAREER_VERSION = 1;
const MAX_TEXT = 2000;

function text(value, label, { required = false, max = MAX_TEXT } = {}) {
  const normalized = typeof value === 'string' ? value.trim() : '';
  if (required && !normalized) throw new TypeError(`${label} is required.`);
  if (normalized.length > max) throw new TypeError(`${label} is too long.`);
  return normalized;
}

function url(value) {
  const normalized = text(value, 'url', { max: 1000 });
  if (!normalized) return '';
  let parsed;
  try { parsed = new URL(normalized); } catch { throw new TypeError('url must be a valid HTTP URL.'); }
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) throw new TypeError('url must be a safe HTTP URL.');
  return normalized;
}

function publicApplication(value) {
  return { id: value.id, company: value.company, role: value.role, stage: value.stage, status: value.status, url: value.url, nextAction: value.nextAction, nextActionAt: value.nextActionAt, notes: value.notes, createdAt: value.createdAt, updatedAt: value.updatedAt };
}

function publicOffer(value) {
  return { id: value.id, applicationId: value.applicationId, company: value.company, role: value.role, compensation: value.compensation, location: value.location, deadline: value.deadline, status: value.status, notes: value.notes, createdAt: value.createdAt, updatedAt: value.updatedAt };
}

function normalizeApplication(input = {}, base = {}) {
  const company = text(input.company ?? base.company, 'company', { required: true });
  const role = text(input.role ?? base.role, 'role', { required: true });
  return {
    id: base.id || String(input.id || ''), company, role,
    stage: text(input.stage ?? base.stage, 'stage', { max: 80 }) || 'applied',
    status: text(input.status ?? base.status, 'status', { max: 80 }) || 'active',
    url: input.url === undefined ? base.url || '' : url(input.url),
    nextAction: text(input.nextAction ?? base.nextAction, 'nextAction', { max: 500 }),
    nextActionAt: text(input.nextActionAt ?? base.nextActionAt, 'nextActionAt', { max: 80 }),
    notes: text(input.notes ?? base.notes, 'notes'),
    createdAt: Number.isFinite(base.createdAt) ? base.createdAt : Number(input.createdAt),
    updatedAt: Number.isFinite(base.updatedAt) ? base.updatedAt : Number(input.updatedAt),
  };
}

function normalizeOffer(input = {}, base = {}) {
  return {
    id: base.id || String(input.id || ''), applicationId: text(input.applicationId ?? base.applicationId, 'applicationId', { max: 120 }),
    company: text(input.company ?? base.company, 'company', { required: true }), role: text(input.role ?? base.role, 'role', { required: true }),
    compensation: text(input.compensation ?? base.compensation, 'compensation', { max: 500 }), location: text(input.location ?? base.location, 'location', { max: 300 }), deadline: text(input.deadline ?? base.deadline, 'deadline', { max: 80 }),
    status: text(input.status ?? base.status, 'status', { max: 80 }) || 'considering', notes: text(input.notes ?? base.notes, 'notes'),
    createdAt: Number.isFinite(base.createdAt) ? base.createdAt : Number(input.createdAt), updatedAt: Number.isFinite(base.updatedAt) ? base.updatedAt : Number(input.updatedAt),
  };
}

function createCareerStore(filePath, { fs: fileSystem = fs, clock = () => Date.now(), idFactory = randomUUID } = {}) {
  const target = typeof filePath === 'string' && filePath.trim() ? path.resolve(filePath) : null;
  let applications = [];
  let offers = [];

  function persist() {
    if (!target) return;
    fileSystem.mkdirSync(path.dirname(target), { recursive: true });
    const temporary = `${target}.tmp`;
    fileSystem.writeFileSync(temporary, JSON.stringify({ version: CAREER_VERSION, applications, offers }, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
    try { fileSystem.chmodSync(temporary, 0o600); } catch {}
    fileSystem.renameSync(temporary, target);
  }

  function load() {
    if (!target) return;
    let document;
    try { document = JSON.parse(fileSystem.readFileSync(target, 'utf8')); } catch { return; }
    if (document?.version !== CAREER_VERSION || !Array.isArray(document.applications) || !Array.isArray(document.offers)) return;
    applications = document.applications.filter((item) => item && typeof item.id === 'string').map((item) => normalizeApplication(item, item)).filter((item) => item.id);
    offers = document.offers.filter((item) => item && typeof item.id === 'string').map((item) => normalizeOffer(item, item)).filter((item) => item.id);
  }
  load();

  function snapshot() { return { applications: applications.map(publicApplication), offers: offers.map(publicOffer) }; }
  function addApplication(input = {}) { const now = Number(clock()); const item = normalizeApplication(input, { id: String(idFactory()), createdAt: now, updatedAt: now }); applications = [item, ...applications]; persist(); return publicApplication(item); }
  function updateApplication(id, patch = {}) { const index = applications.findIndex((item) => item.id === id); if (index < 0) return null; const item = normalizeApplication(patch, { ...applications[index], updatedAt: Number(clock()) }); applications[index] = item; persist(); return publicApplication(item); }
  function deleteApplication(id) { const before = applications.length; applications = applications.filter((item) => item.id !== id); offers = offers.filter((item) => item.applicationId !== id); if (applications.length !== before) persist(); return applications.length !== before; }
  function addOffer(input = {}) { const now = Number(clock()); const item = normalizeOffer(input, { id: String(idFactory()), createdAt: now, updatedAt: now }); offers = [item, ...offers]; persist(); return publicOffer(item); }
  function updateOffer(id, patch = {}) { const index = offers.findIndex((item) => item.id === id); if (index < 0) return null; const item = normalizeOffer(patch, { ...offers[index], updatedAt: Number(clock()) }); offers[index] = item; persist(); return publicOffer(item); }
  function deleteOffer(id) { const before = offers.length; offers = offers.filter((item) => item.id !== id); if (offers.length !== before) persist(); return offers.length !== before; }

  function clearData() {
    const deleted = applications.length + offers.length;
    applications = [];
    offers = [];
    if (target) {
      try { fileSystem.unlinkSync(target); } catch (error) { if (error?.code !== 'ENOENT') throw error; }
      try { fileSystem.unlinkSync(`${target}.tmp`); } catch (error) { if (error?.code !== 'ENOENT') throw error; }
    }
    return { deleted };
  }

  return { path: target, snapshot, addApplication, updateApplication, deleteApplication, addOffer, updateOffer, deleteOffer, clearData };
}

module.exports = { CAREER_VERSION, createCareerStore };
