(() => {
  'use strict';
  const bridge = window.localRebuild;
  const microphone = window.createMicrophoneCapture({ bridge, mediaDevices: navigator.mediaDevices, AudioContextClass: window.AudioContext, AudioWorkletNodeClass: window.AudioWorkletNode, workletUrl: './pcm-worklet.js' });
  const systemAudio = window.createSystemAudioCapture({ bridge, mediaDevices: navigator.mediaDevices, AudioContextClass: window.AudioContext, AudioWorkletNodeClass: window.AudioWorkletNode, workletUrl: './pcm-worklet.js' });
  const $ = (id) => document.getElementById(id);
  const state = { auth: null, session: null, history: [], selectedHistoryId: null, overlayVisible: false, capabilities: null, capabilityDashboard: null, modelSettings: null, modelConnection: { interview: null, coding: null, transcription: null }, shellStatus: null, update: null, displays: [], ocrWatch: { running: false, intervalMs: 3000 }, codingInput: { text: '', language: '' }, latestCodingAnswer: null, codingComparison: [], career: { applications: [], offers: [] }, knowledge: { documents: [], settings: { enabled: true } } };
  let suggestionStreamItem = null;
  const transcriptTimeline = window.createTranscriptTimeline();
  const error = (message) => { const box = $('error'); box.textContent = message; box.hidden = !message; };
  const call = async (name, payload = {}, options = {}) => {
    try { const result = await window.localRebuild.invoke(name, payload); if (result?.ok === false) throw new Error(result.error?.message || 'Request failed'); return result; }
    catch (cause) { if (!options.silent) error(cause.message || 'Request failed'); return null; }
  };
  const createEventItem = (text, timestamp) => { const item = document.createElement('li'); item.textContent = text; if (timestamp) { const time = document.createElement('time'); time.textContent = new Date(timestamp).toLocaleTimeString(); item.append(time); } return item; };
  const addEvent = (list, text, timestamp) => { const empty = list.querySelector('.empty'); if (empty) empty.remove(); list.prepend(createEventItem(text, timestamp)); };
  function modelProfileReadiness(profile) {
    const endpoint = typeof profile?.endpoint === 'string' ? profile.endpoint.trim() : '';
    const model = typeof profile?.model === 'string' ? profile.model.trim() : '';
    if (!endpoint && !model) return { ready: false, label: 'Not configured', detail: 'Add an API endpoint and model name.' };
    if (!endpoint) return { ready: false, label: 'Incomplete', detail: 'Add an API endpoint.' };
    if (!model) return { ready: false, label: 'Incomplete', detail: 'Add a model name.' };
    return { ready: true, label: 'Ready to test', detail: profile?.hasApiKey ? 'Endpoint and model are set; the saved API key stays local.' : 'Endpoint and model are set; an API key is optional for providers that allow anonymous access.' };
  }
  function profileIsComplete(profile) { return modelProfileReadiness(profile).ready; }
  function renderTranscript() { const list = $('transcript'); list.replaceChildren(); const entries = transcriptTimeline.snapshot(); if (!entries.length) { const empty = document.createElement('li'); empty.className = 'empty'; empty.textContent = 'No transcript events yet.'; list.append(empty); return; } for (const entry of entries) { const item = createEventItem(entry.text, entry.timestamp); item.dataset.transcriptKind = entry.kind; if (entry.kind === 'partial') item.classList.add('transcript-partial'); list.append(item); } }
  function renderSetupGuide() { const list = $('setup-guide-list'); const status = $('setup-guide-status'); if (!list || !status) return; const signedIn = Boolean(state.auth); const profiles = state.modelSettings?.profiles || {}; const configuredProfiles = ['interview', 'coding', 'transcription'].filter((name) => Boolean(profiles[name]?.configured)); const coreModelReady = ['interview', 'coding'].every((name) => profileIsComplete(profiles[name])); const modelConfigured = configuredProfiles.length > 0 || Boolean(state.modelSettings?.configured); const configuredLabel = configuredProfiles.map((name) => `${name[0].toUpperCase()}${name.slice(1)}`).join(', '); const modelDetail = coreModelReady ? (profiles.transcription?.configured ? 'Interview, Coding and Transcription profiles are configured.' : 'Interview + Coding are configured. Transcription is optional.') : modelConfigured ? `Configured profiles: ${configuredLabel}. Add Interview + Coding before remote answers are fully ready.` : 'Optional: save endpoint, model name and API key when you want remote answers.'; const steps = [{ done: signedIn, title: 'Enter the local workspace', detail: signedIn ? 'Local mode is active; session history and practice tools are available.' : 'Click Continue in local mode, or sign in manually if you have another auth transport.' }, { done: coreModelReady, title: 'Connect your model API (Interview + Coding)', detail: modelDetail }, { done: signedIn, title: 'Start practicing', detail: signedIn ? 'Ask the Interview coach, start audio, or run screen OCR.' : 'After entering the workspace, use the manual coach without starting audio.' }]; list.replaceChildren(); for (const step of steps) { const item = document.createElement('li'); item.className = `setup-step${step.done ? ' done' : ''}`; const marker = document.createElement('span'); marker.className = 'setup-step-marker'; marker.textContent = step.done ? '✓' : '○'; const content = document.createElement('span'); const title = document.createElement('strong'); title.textContent = step.title; const detail = document.createElement('small'); detail.textContent = step.detail; content.append(title, detail); item.append(marker, content); list.append(item); } status.textContent = signedIn && coreModelReady ? (profiles.transcription?.configured ? 'Ready: local workspace and all model profiles are configured.' : 'Ready: local workspace and core model profiles are configured. Transcription is optional.') : signedIn && modelConfigured ? 'Local practice is ready; finish Interview + Coding model profiles for remote answers.' : signedIn ? 'Local practice is ready; add an Interview + Coding model API when you want remote answers.' : 'Continue in local mode first, then optionally connect a model API.'; }
  function readAlternateProfiles() { return [...document.querySelectorAll('.model-alternate')].map((row) => ({ endpoint: row.querySelector('[data-field="endpoint"]').value.trim(), apiKey: row.querySelector('[data-field="apiKey"]').value, model: row.querySelector('[data-field="model"]').value.trim(), protocol: row.querySelector('[data-field="protocol"]').value })).filter((profile) => profile.endpoint || profile.apiKey || profile.model); }
  function renderAlternateProfiles(profiles = []) { const container = $('model-alternates'); if (!container) return; container.replaceChildren(); for (const [index, profile] of profiles.slice(0, 3).entries()) { const row = document.createElement('div'); row.className = 'model-alternate'; const heading = document.createElement('div'); heading.className = 'model-alternate-heading'; const title = document.createElement('strong'); title.textContent = `Comparison model ${index + 1}`; const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'secondary model-alternate-remove'; remove.textContent = 'Remove'; remove.addEventListener('click', () => { const next = readAlternateProfiles(); next.splice(index, 1); renderAlternateProfiles(next); }); heading.append(title, remove); const fields = document.createElement('div'); fields.className = 'model-alternate-fields'; const makeLabel = (text, field, type, value, placeholder) => { const label = document.createElement('label'); label.className = field === 'endpoint' ? 'full' : ''; label.textContent = text; const input = document.createElement(type === 'select' ? 'select' : 'input'); input.dataset.field = field; if (type === 'select') { for (const [name, labelText] of [['auto', 'Auto detect'], ['openai-chat', 'OpenAI Chat'], ['openai-responses', 'OpenAI Responses'], ['anthropic-messages', 'Anthropic Messages']]) input.add(new Option(labelText, name)); input.value = value || 'auto'; } else { input.type = type; input.value = value || ''; input.placeholder = placeholder || ''; input.autocomplete = type === 'password' ? 'new-password' : 'off'; } label.append(input); return label; }; fields.append(makeLabel('API endpoint', 'endpoint', 'url', profile.endpoint, 'https://api.example.com/v1'), makeLabel('API key', 'apiKey', 'password', '', profile.hasApiKey ? 'Leave blank to keep saved key' : 'Optional'), makeLabel('Model name', 'model', 'text', profile.model, 'e.g. smaller-reviewer'), makeLabel('Protocol', 'protocol', 'select', profile.protocol, '')); row.append(heading, fields); container.append(row); } $('model-add-alternate').disabled = profiles.length >= 3; }
  function emptyModelProfile() { return { endpoint: '', model: '', protocol: 'auto', configured: false, hasApiKey: false }; }
  function publicProfile(settings, name) { return settings?.profiles?.[name] || (name === 'coding' ? { ...settings, alternates: settings?.alternates || [] } : settings) || emptyModelProfile(); }
  function profileFieldIds(name) { return name === 'interview' ? { endpoint: 'model-endpoint', apiKey: 'model-api-key', model: 'model-name', protocol: 'model-protocol' } : { endpoint: `model-${name}-endpoint`, apiKey: `model-${name}-api-key`, model: `model-${name}-name`, protocol: `model-${name}-protocol` }; }
  function readModelProfile(name) { if (name === 'interview') return { endpoint: $('model-endpoint').value.trim(), apiKey: $('model-api-key').value, model: $('model-name').value.trim(), protocol: $('model-protocol').value }; const ids = profileFieldIds(name); return { endpoint: $(ids.endpoint).value.trim(), apiKey: $(ids.apiKey).value, model: $(ids.model).value.trim(), protocol: $(ids.protocol).value, ...(name === 'coding' ? { alternates: readAlternateProfiles() } : {}) }; }
  function renderModelConnectionStatus(name, profile = publicProfile(state.modelSettings || {}, name)) {
    const status = $(`model-${name}-connection-status`);
    if (!status) return;
    const readiness = modelProfileReadiness(profile);
    const connection = state.modelConnection[name];
    status.className = 'muted model-connection-status';
    if (connection?.state === 'pending') {
      status.classList.add('pending');
      status.textContent = 'Testing model connection…';
      return;
    }
    if (connection?.state === 'success') {
      status.classList.add('success');
      const testedAt = Number.isFinite(Date.parse(connection.testedAt || '')) ? ` · last tested ${new Date(connection.testedAt).toLocaleString()}` : '';
      status.textContent = `Connection succeeded · ${connection.protocol || 'model provider'}${Number.isFinite(connection.latencyMs) ? ` · ${connection.latencyMs} ms` : ''}${testedAt}.`;
      return;
    }
    if (connection?.state === 'failure') {
      status.classList.add('failure');
      const testedAt = Number.isFinite(Date.parse(connection.testedAt || '')) ? ` · last tested ${new Date(connection.testedAt).toLocaleString()}` : '';
      status.textContent = connection.message || `Connection failed${connection.code ? ` · ${connection.code}` : ''}${testedAt}.`;
      return;
    }
    if (connection?.state === 'dirty') {
      status.classList.add('dirty');
      status.textContent = 'Unsaved changes — save this profile before testing again.';
      return;
    }
    if (!readiness.ready) {
      status.classList.add('incomplete');
      status.textContent = `${readiness.label} — ${readiness.detail}`;
      return;
    }
    status.textContent = profile.configured ? 'Saved configuration has not been tested yet.' : readiness.detail;
  }
  function renderModelProfile(settings, name) {
    const profile = publicProfile(settings, name);
    const ids = profileFieldIds(name);
    $(ids.endpoint).value = profile.endpoint || '';
    $(ids.model).value = profile.model || '';
    $(ids.protocol).value = profile.protocol || 'auto';
    $(ids.apiKey).value = '';
    $(ids.apiKey).placeholder = profile.hasApiKey ? 'Leave blank to keep the saved key' : 'Optional; stays local';
    renderModelConnectionStatus(name, profile);
  }
  function renderModelSettings(settings) {
    state.modelSettings = settings || { endpoint: '', model: '', protocol: 'auto', configured: false, hasApiKey: false, alternates: [], profiles: {} };
    state.modelConnection = Object.fromEntries(['interview', 'coding', 'transcription'].map((name) => [name, publicProfile(state.modelSettings, name).connection || null]));
    for (const name of ['interview', 'coding', 'transcription']) renderModelProfile(state.modelSettings, name);
    renderAlternateProfiles(publicProfile(state.modelSettings, 'coding').alternates || state.modelSettings.alternates || []);
    const profiles = state.modelSettings.profiles || {};
    const savedCount = Object.values(profiles).filter((profile) => profile?.configured).length;
    const readyCount = Object.values(profiles).filter((profile) => profileIsComplete(profile)).length;
    const coreReady = ['interview', 'coding'].every((name) => profileIsComplete(profiles[name]));
    const allReady = ['interview', 'coding', 'transcription'].every((name) => profileIsComplete(profiles[name]));
    const badge = $('model-settings-badge');
    badge.textContent = allReady ? 'All ready' : coreReady ? 'Core ready' : savedCount ? `${savedCount} saved` : 'Not configured';
    badge.className = `badge${readyCount ? ' active' : ''}`;
    const comparisonCount = profiles.coding?.alternates?.length || 0;
    $('model-settings-status').textContent = readyCount ? `${readyCount} model profile${readyCount === 1 ? '' : 's'} ready${savedCount > readyCount ? ` · ${savedCount - readyCount} incomplete` : ''}${comparisonCount ? ` · ${comparisonCount} comparison model${comparisonCount === 1 ? '' : 's'}` : ''}.` : savedCount ? `${savedCount} model profile${savedCount === 1 ? '' : 's'} saved but incomplete.` : 'No model API configured.';
    renderSetupGuide();
  }
  function renderKnowledge(snapshot) { state.knowledge = snapshot || { documents: [], settings: { enabled: true } }; const documents = Array.isArray(state.knowledge.documents) ? state.knowledge.documents : []; const settings = state.knowledge.settings || {}; const badge = $('knowledge-badge'); const checkbox = $('knowledge-enabled'); const list = $('knowledge-list'); badge.textContent = documents.length ? `${documents.length} document${documents.length === 1 ? '' : 's'}` : 'No documents'; badge.className = `badge${documents.length ? ' active' : ''}`; checkbox.checked = settings.enabled !== false; list.replaceChildren(); $('knowledge-status').textContent = documents.length ? `${documents.length} local document${documents.length === 1 ? '' : 's'} · context ${checkbox.checked ? 'enabled' : 'disabled'}.` : 'No local documents imported.'; if (!documents.length) { const empty = document.createElement('li'); empty.className = 'empty'; empty.textContent = 'No local documents yet.'; list.append(empty); return; } for (const document of documents) { const item = document.createElement('li'); const details = document.createElement('span'); details.textContent = `${document.sourceName} · ${document.chars} chars · ${document.chunks} chunks`; const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'danger knowledge-delete'; remove.textContent = 'Remove'; remove.addEventListener('click', async () => { remove.disabled = true; const result = await call('knowledge.delete', { id: document.id }); if (result) renderKnowledge(result); }); const title = document.createElement('strong'); title.textContent = document.title; item.append(title, details, remove); list.append(item); } }
  function renderCareer(board) { const applications = Array.isArray(board?.applications) ? board.applications : []; const offers = Array.isArray(board?.offers) ? board.offers : []; const applicationList = $('application-list'); const offerList = $('offer-list'); applicationList.replaceChildren(); offerList.replaceChildren(); $('career-status').textContent = `${applications.length} applications · ${offers.length} offers · stored locally`; if (!applications.length) { const empty = document.createElement('li'); empty.className = 'empty'; empty.textContent = 'No applications yet.'; applicationList.append(empty); } for (const application of applications) { const item = document.createElement('li'); const content = document.createElement('span'); const title = document.createElement('strong'); title.textContent = `${application.company} · ${application.role}`; const detail = document.createElement('small'); detail.textContent = `${application.stage}${application.nextAction ? ` · next: ${application.nextAction}` : ''}`; content.append(title, detail); const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'danger career-delete'; remove.textContent = 'Remove'; remove.addEventListener('click', async () => { const result = await call('career.delete-application', { id: application.id }); if (result) renderCareer(result); }); item.append(content, remove); applicationList.append(item); } if (!offers.length) { const empty = document.createElement('li'); empty.className = 'empty'; empty.textContent = 'No offers yet.'; offerList.append(empty); } for (const offer of offers) { const item = document.createElement('li'); const content = document.createElement('span'); const title = document.createElement('strong'); title.textContent = `${offer.company} · ${offer.role}`; const detail = document.createElement('small'); detail.textContent = [offer.compensation, offer.deadline && `deadline ${offer.deadline}`].filter(Boolean).join(' · ') || 'Offer details not added'; content.append(title, detail); const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'danger career-delete'; remove.textContent = 'Remove'; remove.addEventListener('click', async () => { const result = await call('career.delete-offer', { id: offer.id }); if (result) renderCareer(result); }); item.append(content, remove); offerList.append(item); } }
  function careerDeadlineMeta(deadline, status = '') {
    const normalized = typeof deadline === 'string' ? deadline.trim() : '';
    if (!normalized) return { label: 'No deadline', className: '' };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized)) return { label: `deadline ${normalized}`, className: '' };
    if (['accepted', 'declined', 'expired'].includes(String(status))) return { label: `deadline ${normalized}`, className: '' };
    const due = new Date(`${normalized}T00:00:00`);
    if (Number.isNaN(due.getTime())) return { label: `deadline ${normalized}`, className: '' };
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const days = Math.round((due.getTime() - today.getTime()) / 86400000);
    if (days < 0) return { label: `overdue by ${Math.abs(days)} day${Math.abs(days) === 1 ? '' : 's'}`, className: 'deadline-overdue' };
    if (days === 0) return { label: 'due today', className: 'deadline-today' };
    if (days <= 3) return { label: `due ${normalized} · ${days} day${days === 1 ? '' : 's'} left`, className: 'deadline-soon' };
    return { label: `due ${normalized} · ${days} days left`, className: 'deadline-future' };
  }
  function renderCareerApplicationOptions(applications) {
    for (const id of ['offer-application-id', 'career-edit-offer-application-id']) {
      const select = $(id);
      if (!select) continue;
      const selected = select.value;
      select.replaceChildren();
      const standalone = document.createElement('option');
      standalone.value = '';
      standalone.textContent = 'Standalone offer';
      select.append(standalone);
      for (const application of applications) {
        const option = document.createElement('option');
        option.value = application.id;
        option.textContent = `${application.company} · ${application.role}`;
        select.append(option);
      }
      if ([...select.options].some((option) => option.value === selected)) select.value = selected;
    }
  }
  function careerBadge(value) {
    const badge = document.createElement('span');
    const normalized = String(value || 'active');
    badge.className = `badge${['active', 'accepted'].includes(normalized) ? ' active' : ['paused', 'considering'].includes(normalized) ? ' paused' : ['rejected', 'withdrawn', 'declined', 'expired'].includes(normalized) ? ' stopped' : ''}`;
    badge.textContent = normalized;
    return badge;
  }
  function setCareerEditorFieldsDisabled(container, disabled) {
    for (const field of container.querySelectorAll('input, select, textarea')) field.disabled = disabled;
  }
  function openCareerEditor(kind, record) {
    const editor = $('career-editor');
    const applicationFields = $('career-edit-application-fields');
    const offerFields = $('career-edit-offer-fields');
    $('career-edit-id').value = record.id;
    $('career-edit-kind').value = kind;
    $('career-editor-heading').textContent = kind === 'application' ? 'Edit application' : 'Edit offer';
    $('career-editor-status').textContent = 'Changes stay on this device until you save them.';
    applicationFields.hidden = kind !== 'application';
    offerFields.hidden = kind !== 'offer';
    setCareerEditorFieldsDisabled(applicationFields, kind !== 'application');
    setCareerEditorFieldsDisabled(offerFields, kind !== 'offer');
    if (kind === 'application') {
      $('career-edit-company').value = record.company || '';
      $('career-edit-role').value = record.role || '';
      $('career-edit-stage').value = record.stage || 'applied';
      $('career-edit-application-status').value = record.status || 'active';
      $('career-edit-url').value = record.url || '';
      $('career-edit-next-action').value = record.nextAction || '';
      $('career-edit-next-action-at').value = record.nextActionAt || '';
      $('career-edit-application-notes').value = record.notes || '';
    } else {
      $('career-edit-offer-application-id').value = record.applicationId || '';
      $('career-edit-offer-company').value = record.company || '';
      $('career-edit-offer-role').value = record.role || '';
      $('career-edit-compensation').value = record.compensation || '';
      $('career-edit-location').value = record.location || '';
      $('career-edit-deadline').value = record.deadline || '';
      $('career-edit-offer-status').value = record.status || 'considering';
      $('career-edit-offer-notes').value = record.notes || '';
    }
    editor.hidden = false;
    editor.scrollIntoView?.({ block: 'nearest' });
  }
  function closeCareerEditor() {
    const editor = $('career-editor');
    const applicationFields = $('career-edit-application-fields');
    const offerFields = $('career-edit-offer-fields');
    editor.hidden = true;
    $('career-edit-form').reset();
    setCareerEditorFieldsDisabled(applicationFields, true);
    setCareerEditorFieldsDisabled(offerFields, true);
    applicationFields.hidden = false;
    offerFields.hidden = true;
    $('career-editor-status').textContent = 'Select an item to edit.';
  }
  function renderCareerDetails(board) {
    const applications = Array.isArray(board?.applications) ? board.applications : [];
    const offers = Array.isArray(board?.offers) ? board.offers : [];
    state.career = { applications, offers };
    const applicationList = $('application-list');
    const offerList = $('offer-list');
    applicationList.replaceChildren();
    offerList.replaceChildren();
    renderCareerApplicationOptions(applications);
    $('career-status').textContent = `${applications.length} applications · ${offers.length} offers · stored locally`;
    if (!applications.length) {
      const empty = document.createElement('li');
      empty.className = 'empty';
      empty.textContent = 'No applications yet.';
      applicationList.append(empty);
    }
    for (const application of applications) {
      const item = document.createElement('li');
      item.className = 'career-item';
      const content = document.createElement('span');
      content.className = 'career-item-content';
      const title = document.createElement('strong');
      title.textContent = `${application.company} · ${application.role}`;
      const detail = document.createElement('small');
      detail.textContent = [application.stage, application.nextAction && `next: ${application.nextAction}`, application.nextActionAt && `on ${application.nextActionAt}`].filter(Boolean).join(' · ') || 'No next action set';
      const meta = document.createElement('div');
      meta.className = 'career-item-meta';
      meta.append(careerBadge(application.status || 'active'), detail);
      content.append(title, meta);
      const actions = document.createElement('div');
      actions.className = 'career-actions';
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'secondary';
      edit.textContent = 'Edit';
      edit.addEventListener('click', () => openCareerEditor('application', application));
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'danger career-delete';
      remove.textContent = 'Remove';
      remove.addEventListener('click', async () => { if (!confirm(`Remove ${application.company} · ${application.role}?`)) return; const result = await call('career.delete-application', { id: application.id }); if (result) renderCareerDetails(result); });
      actions.append(edit, remove);
      item.append(content, actions);
      applicationList.append(item);
    }
    if (!offers.length) {
      const empty = document.createElement('li');
      empty.className = 'empty';
      empty.textContent = 'No offers yet.';
      offerList.append(empty);
    }
    for (const offer of offers) {
      const item = document.createElement('li');
      item.className = 'career-item';
      const content = document.createElement('span');
      content.className = 'career-item-content';
      const title = document.createElement('strong');
      title.textContent = `${offer.company} · ${offer.role}`;
      const detail = document.createElement('small');
      detail.textContent = [offer.compensation, offer.location].filter(Boolean).join(' · ') || 'Offer details not added';
      const meta = document.createElement('div');
      meta.className = 'career-item-meta';
      const deadline = careerDeadlineMeta(offer.deadline, offer.status);
      const deadlineLabel = document.createElement('small');
      deadlineLabel.className = `career-deadline ${deadline.className}`.trim();
      deadlineLabel.textContent = deadline.label;
      meta.append(careerBadge(offer.status || 'considering'), deadlineLabel, detail);
      content.append(title, meta);
      const actions = document.createElement('div');
      actions.className = 'career-actions';
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'secondary';
      edit.textContent = 'Edit';
      edit.addEventListener('click', () => openCareerEditor('offer', offer));
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'danger career-delete';
      remove.textContent = 'Remove';
      remove.addEventListener('click', async () => { if (!confirm(`Remove ${offer.company} · ${offer.role}?`)) return; const result = await call('career.delete-offer', { id: offer.id }); if (result) renderCareerDetails(result); });
      actions.append(edit, remove);
      item.append(content, actions);
      offerList.append(item);
    }
  }
  async function refreshCareer() { const result = await call('career.get-board'); if (result?.ok) renderCareerDetails(result); }
  async function refreshKnowledge() { const result = await call('knowledge.list'); if (result?.ok) renderKnowledge(result); }
  function renderAsrSetup(report) { const setup = report?.configuration?.asr; const mode = $('asr-mode'); const list = $('asr-config-list'); const command = $('asr-command'); const copy = $('asr-copy-command'); if (!setup || !mode || !list || !command || !copy) return; const endpointLabels = { configured: `Loopback endpoint · ${setup.endpoint.address}`, missing: 'Loopback endpoint · not configured', invalid: 'Loopback endpoint · invalid or non-local' }; const modelLabels = { ready: 'Model directory · ready', missing: 'Model directory · WHISPER_MODEL is not set', invalid: 'Model directory · configured path is not a directory', unavailable: 'Model directory · could not be inspected' }; const serviceLabels = { configured: `Local service command · ${setup.service.executable || 'configured'}`, missing: 'Local service command · not configured' }; const remote = report?.configuration?.transcription?.remote === true; mode.textContent = remote ? 'Remote model API transcription is selected.' : setup.mode === 'loopback' ? 'Loopback ASR mode is selected.' : 'Demo mode is active; speech recognition is not running.'; list.replaceChildren(); const texts = remote ? ['Remote model API · configured', 'Raw microphone/system audio is sent to the configured transcription endpoint'] : [endpointLabels[setup.endpoint.status] || 'Loopback endpoint · unavailable', modelLabels[setup.model.status] || 'Model directory · unavailable', serviceLabels[setup.service.status] || 'Local service command · unavailable']; for (const text of texts) { const item = document.createElement('li'); item.textContent = text; list.append(item); } command.textContent = setup.recommendedCommand || ''; command.hidden = remote || !setup.recommendedCommand; copy.disabled = remote || !setup.recommendedCommand; copy.dataset.command = setup.recommendedCommand || ''; }
  function renderCapabilities(report) { state.capabilities = report || null; const list = $('capabilities-list'); const status = $('capabilities-status'); const hint = $('capabilities-hint'); if (!list || !status || !hint) return; list.replaceChildren(); const checks = report?.checks || {}; const labels = { ocr: 'Screen OCR', audio: 'Audio input', asr: 'Speech recognition', update: 'Offline updates' }; const statuses = { ready: 'Ready', needs_configuration: 'Needs setup', unavailable: 'Unavailable' }; for (const name of ['ocr', 'audio', 'asr', 'update']) { const check = checks[name]; const item = document.createElement('li'); item.dataset.capability = name; item.className = `capability-${check?.status || 'unavailable'}`; item.textContent = `${labels[name]} · ${statuses[check?.status] || 'Unavailable'}${check?.code ? ` · ${check.code}` : ''}`; list.append(item); } const remoteTranscription = report?.configuration?.transcription?.remote === true; const needsAsr = checks.asr?.status === 'needs_configuration' && !remoteTranscription; const remoteAssistant = report?.configuration?.interviewAssistant?.mode === 'remote'; const remoteCoding = report?.configuration?.codingAssistant?.mode === 'remote'; status.textContent = remoteTranscription ? 'Remote model API transcription is active; audio leaves this device.' : needsAsr ? 'Local speech recognition needs configuration.' : report?.ok === true ? 'Local capabilities are ready.' : 'Some local capabilities need attention.'; $('privacy').textContent = remoteAssistant || remoteCoding || remoteTranscription ? 'Privacy indicator: selected text/audio sent to configured model API' : 'Privacy indicator: local mode'; $('coding-assistant-mode').textContent = remoteCoding ? 'Coding answer API configured · OCR text will be sent after each manual screen analysis.' : 'Coding answer API is not configured; OCR text will still be shown.'; hint.textContent = remoteTranscription ? 'Remote transcription sends bounded WAV segments to the configured API. Stop the session before changing model settings.' : needsAsr ? 'Set WHISPER_MODEL to a local model directory, then configure CODING_HELP_TRANSCRIPTION_URL for the loopback ASR service.' : remoteAssistant || remoteCoding ? 'Model APIs receive text only; raw audio and screenshots remain local.' : 'Use Refresh diagnostics after changing local dependencies or permissions.'; renderAsrSetup(report); }
  function renderCodingList(id, values) { const list = $(id); if (!list) return; list.replaceChildren(); for (const value of Array.isArray(values) ? values : []) { const item = document.createElement('li'); item.textContent = value; list.append(item); } }
  function renderKnowledgeSources(sources) { const section = $('coding-answer-sources'); const list = $('coding-answer-sources-list'); if (!section || !list) return; list.replaceChildren(); const unique = []; const seen = new Set(); for (const source of Array.isArray(sources) ? sources : []) { const key = `${source.title || ''}\u0000${source.sourceName || ''}`; if (seen.has(key)) continue; seen.add(key); unique.push(source); } for (const source of unique.slice(0, 8)) { const item = document.createElement('li'); item.textContent = `${source.title || source.sourceName || 'Local reference'} · ${source.sourceName || 'local file'}${Number.isFinite(source.score) ? ` · match ${source.score}` : ''}`; list.append(item); } section.hidden = !list.children.length; }
  function renderCodingAnswer(answer) {
    const box = $('coding-answer');
    if (!box) return;
    const normalized = answer && typeof answer === 'object' ? answer : {};
    state.latestCodingAnswer = normalized;
    box.hidden = false;
    $('coding-answer-heading').textContent = normalized.title || 'Coding answer';
    $('coding-answer-status').textContent = normalized.ok === false
      ? normalized.status === 'cancelled' ? 'Generation stopped' : `Unavailable${normalized.code ? ` · ${normalized.code}` : ''}`
      : normalized.source === 'remote' ? 'Model answer' : 'Local analysis';
    $('coding-answer-cancel').disabled = true;
    $('coding-answer-retry').disabled = !state.codingInput.text;
    $('coding-answer-copy-all').disabled = normalized.ok === false || !codingAnswerText(normalized);
    $('coding-answer-stream').hidden = true;
    $('coding-answer-stream').textContent = '';
    $('coding-answer-result').hidden = true;
    $('coding-answer-result').textContent = '';
    $('coding-answer-summary').textContent = normalized.summary || normalized.text || 'No answer summary returned.';
    renderKnowledgeSources(normalized.knowledgeSources);
    $('coding-answer-code').textContent = normalized.code || '(No code returned)';
    $('coding-answer-copy').disabled = !normalized.code;
    $('coding-answer-copy-status').textContent = '';
    const complexity = normalized.complexity || {};
    $('coding-answer-complexity').textContent = [complexity.time && `Time: ${complexity.time}`, complexity.space && `Space: ${complexity.space}`].filter(Boolean).join(' · ') || 'Not provided';
    renderCodingList('coding-answer-approach', normalized.approach);
    renderCodingList('coding-answer-edge-cases', normalized.edgeCases);
    renderCodingList('coding-answer-follow-ups', normalized.followUps);
  }
  function renderCodingComparison(event) {
    const section = $('coding-comparison');
    const list = $('coding-comparison-list');
    if (!section || !list) return;
    state.codingComparison = Array.isArray(event?.variants) ? event.variants : [];
    section.hidden = false;
    list.replaceChildren();
    for (const variant of state.codingComparison) {
      const card = document.createElement('article');
      card.className = 'coding-variant';
      const heading = document.createElement('div');
      heading.className = 'coding-code-heading';
      const title = document.createElement('strong');
      title.textContent = variant.model || 'Model';
      heading.append(title);
      if (variant.ok !== false) {
        const select = document.createElement('button');
        select.type = 'button';
        select.className = 'secondary';
        select.textContent = 'Use this answer';
        select.addEventListener('click', () => renderCodingAnswer(variant));
        heading.append(select);
      }
      const summary = document.createElement('p');
      summary.textContent = variant.ok === false ? `Unavailable · ${variant.code || 'request failed'}${variant.text ? ` · ${variant.text}` : ''}` : variant.summary || variant.text || 'No summary returned.';
      card.append(heading, summary);
      if (variant.code) {
        const code = document.createElement('pre');
        code.className = 'code-block';
        code.textContent = variant.code;
        card.append(code);
      }
      list.append(card);
    }
  }
  function codingAnswerText(answer) {
    if (!answer || answer.ok === false) return '';
    const complexity = answer.complexity || {};
    const sections = [
      answer.title || 'Coding answer',
      '',
      answer.summary || answer.text || '',
      '',
      'Approach:',
      ...(Array.isArray(answer.approach) ? answer.approach.map((value, index) => `${index + 1}. ${value}`) : []),
      '',
      `Complexity: ${[complexity.time && `Time ${complexity.time}`, complexity.space && `Space ${complexity.space}`].filter(Boolean).join(' · ') || 'Not provided'}`,
      '',
      'Code:',
      answer.code ? `\`\`\`${answer.language || ''}\n${answer.code}\n\`\`\`` : '(No code returned)',
      '',
      'Edge cases:',
      ...(Array.isArray(answer.edgeCases) ? answer.edgeCases.map((value) => `- ${value}`) : []),
      '',
      'Follow-ups:',
      ...(Array.isArray(answer.followUps) ? answer.followUps.map((value) => `- ${value}`) : []),
    ];
    return sections.join('\n').trim();
  }
  async function copyText(text) {
    if (!text) return false;
    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch {}
    if (!copied) {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.append(textarea);
      textarea.select();
      try { copied = document.execCommand('copy'); } catch {}
      textarea.remove();
    }
    return copied;
  }
  async function requestCodingAnalysis(text, language, editStatus = null) {
    const normalized = String(text || '').trim();
    if (!normalized) {
      if (editStatus) editStatus.textContent = 'Enter or recognize text first.';
      return null;
    }
    state.codingInput = { text: normalized, language: String(language || '').trim() };
    if (editStatus) editStatus.textContent = 'Generating answer…';
    $('coding-answer').hidden = false;
    $('coding-answer-status').textContent = 'Analyzing recognized question…';
    $('coding-answer-retry').disabled = true;
    const result = await call('coding.analyze-text', { text: normalized, language: state.codingInput.language });
    if (editStatus && result) editStatus.textContent = 'Answer ready.';
    if (!result) $('coding-answer-retry').disabled = false;
    return result;
  }
  function renderCodingDelta(text) { const box = $('coding-answer'); const stream = $('coding-answer-stream'); if (!box || !stream) return; box.hidden = false; $('coding-comparison').hidden = true; $('coding-answer-status').textContent = 'Generating model answer…'; $('coding-answer-cancel').disabled = false; stream.hidden = false; stream.textContent += String(text || ''); }
  function renderSuggestionStream(text, reset = false) { const list = $('suggestions'); if (!list) return; if (reset || !suggestionStreamItem) { suggestionStreamItem?.remove(); suggestionStreamItem = document.createElement('li'); suggestionStreamItem.className = 'streaming-event'; suggestionStreamItem.dataset.streamingSuggestion = 'true'; suggestionStreamItem.textContent = 'Generating coaching suggestion…'; const empty = list.querySelector('.empty'); if (empty) empty.remove(); list.prepend(suggestionStreamItem); } if (text) suggestionStreamItem.textContent += String(text); }
  function finishSuggestionStream() { suggestionStreamItem?.remove(); suggestionStreamItem = null; }
  function renderAuth() { const signedIn = Boolean(state.auth); $('auth-badge').textContent = signedIn ? `Signed in: ${state.auth.user?.email || 'local user'}` : 'Signed out'; $('logout').disabled = !signedIn; $('continue-local').disabled = signedIn; $('login-form').querySelector('button[type="submit"]').disabled = signedIn; renderSetupGuide(); }
  function renderSession() { const session = state.session || { state: 'idle' }; const current = session.state; const badge = $('session-state'); badge.textContent = current[0].toUpperCase() + current.slice(1); badge.className = `badge ${current}`; $('start').disabled = !state.auth || !['idle', 'stopped'].includes(current); $('pause').disabled = current !== 'active'; $('resume').disabled = current !== 'paused'; $('stop').disabled = !['active', 'paused'].includes(current); $('screenshot').disabled = !state.auth; $('screen-ocr').disabled = !state.auth; $('screen-ocr-auto').disabled = !state.auth; $('screen-ocr-interval').disabled = !state.auth || state.ocrWatch.running; $('screen-ocr-region').disabled = !state.auth; $('screen-ocr-pick-region').disabled = !state.auth; $('screen-ocr-analyze').disabled = !state.auth; $('audio-system').disabled = ['active', 'paused'].includes(current); $('system-audio-check').disabled = !state.auth || ['active', 'paused'].includes(current); for (const id of ['audio-file', 'audio-demo', 'audio-microphone', 'microphone-device', 'microphone-refresh']) $(id).disabled = ['active', 'paused'].includes(current); $('overlay-recording')?.classList.toggle('active', current === 'active'); renderDisplays(state.displays); }
  function renderQuestionGroups(groups) { const list = $('review-question-groups'); const status = $('review-question-groups-status'); if (!list || !status) return; list.replaceChildren(); const items = Array.isArray(groups) ? groups : []; status.textContent = items.length ? `${items.length} bounded question${items.length === 1 ? '' : 's'} · transcript and answer text hidden` : 'No question-level evidence yet'; if (!items.length) { const empty = document.createElement('li'); empty.className = 'empty'; empty.textContent = 'Complete a practice session to see question-level feedback.'; list.append(empty); return; } for (const group of items) { const item = document.createElement('li'); item.className = 'review-question-card'; const header = document.createElement('div'); header.className = 'review-question-header'; const title = document.createElement('strong'); title.textContent = `Question ${Number(group.questionNumber) || 0}`; const category = document.createElement('span'); category.className = 'review-question-category'; category.textContent = group.label || 'Open content'; const answer = document.createElement('span'); answer.className = `review-question-status ${group.hasFinalAnswer ? 'ready' : 'missing'}`; answer.textContent = group.hasFinalAnswer ? 'Final answer signal' : 'No final answer'; header.append(title, category, answer); const meta = document.createElement('div'); meta.className = 'review-question-meta-list'; for (const [label, value] of [['Coaching', group.coachingSuggestionCount], ['Coding', group.codingAnswerCount], ['Sources', group.knowledgeSourceCount], ['Errors', group.errorCount]]) { const entry = document.createElement('span'); entry.textContent = `${label} · ${Number(value) || 0}`; meta.append(entry); } item.append(header, meta); for (const [heading, values, className] of [['Weak points', group.weakPoints, 'review-question-weak'], ['Next step', group.nextSteps, 'review-question-next']]) { const entries = Array.isArray(values) ? values : []; if (!entries.length) continue; const section = document.createElement('div'); section.className = `review-question-guidance ${className}`; const label = document.createElement('strong'); label.textContent = heading; const guidance = document.createElement('ul'); guidance.className = 'coding-answer-list'; for (const value of entries) { const guidanceItem = document.createElement('li'); guidanceItem.textContent = value; guidance.append(guidanceItem); } section.append(label, guidance); item.append(section); } list.append(item); } }
  function renderReview(review) { const panel = $('history-review-panel'); if (!panel) return; panel.hidden = !review; if (!review) return; $('review-overall').textContent = `${review.scores?.overall ?? 0}/100`; $('history-review-status').textContent = `${review.questionCount || 0} questions · ${review.codingAnswerCount || 0} Coding answers · ${review.errorCount || 0} errors`; const scores = $('review-score-list'); scores.replaceChildren(); for (const [key, label] of [['clarity', 'Clarity'], ['structure', 'Structure'], ['technicalDepth', 'Technical depth'], ['resilience', 'Resilience']]) { const item = document.createElement('li'); item.textContent = `${label} · ${review.scores?.[key] ?? 0}/100`; scores.append(item); } for (const [id, values] of [['review-strengths', review.strengths], ['review-improvements', review.improvements]]) { const list = $(id); list.replaceChildren(); for (const value of Array.isArray(values) ? values : []) { const item = document.createElement('li'); item.textContent = value; list.append(item); } } renderQuestionGroups(review.questionGroups); }
  function renderCapability(dashboard) { state.capabilityDashboard = dashboard || null; if (!dashboard) return; $('capability-badge').textContent = dashboard.sessionCount ? `${dashboard.scores?.overall || 0}/100` : 'No data'; $('capability-badge').className = `badge${dashboard.sessionCount && dashboard.scores?.overall >= 70 ? ' active' : ''}`; $('capability-status').textContent = `${dashboard.sessionCount || 0} sessions · ${dashboard.questionCount || 0} questions · ${dashboard.errorCount || 0} errors`; $('capability-overall').textContent = dashboard.sessionCount ? `${dashboard.scores?.overall || 0}` : '—'; $('capability-sessions').textContent = dashboard.sessionCount || 0; $('capability-questions').textContent = dashboard.questionCount || 0; $('capability-coding').textContent = dashboard.codingAnswerCount || 0; const focus = $('capability-focus'); focus.replaceChildren(); for (const value of Array.isArray(dashboard.focusAreas) ? dashboard.focusAreas : []) { const item = document.createElement('li'); item.textContent = value; focus.append(item); } const scores = $('capability-scores'); scores.replaceChildren(); for (const [key, label] of [['clarity', '表达清晰度'], ['structure', '回答结构'], ['technicalDepth', '技术深度'], ['resilience', '临场稳定性']]) { const item = document.createElement('li'); item.textContent = `${label} · ${dashboard.scores?.[key] || 0}/100`; scores.append(item); } const trend = $('capability-trend'); trend.replaceChildren(); const entries = Array.isArray(dashboard.trend) ? dashboard.trend : []; $('capability-trend-status').textContent = entries.length ? `${entries.length} latest session${entries.length === 1 ? '' : 's'} · local aggregate only.` : 'Complete a saved session to start a trend.'; if (!entries.length) { const empty = document.createElement('li'); empty.className = 'empty'; empty.textContent = 'No trend data yet.'; trend.append(empty); return; } for (const entry of entries) { const item = document.createElement('li'); const label = document.createElement('span'); label.className = 'capability-trend-label'; const title = document.createElement('strong'); title.textContent = entry.title || entry.sessionId || 'Practice session'; const meta = document.createElement('small'); meta.textContent = `${Number.isFinite(entry.startedAt) ? new Date(entry.startedAt).toLocaleDateString() : 'Date unavailable'} · ${entry.questionCount || 0} questions`; label.append(title, meta); const bar = document.createElement('span'); bar.className = 'capability-trend-bar'; const fill = document.createElement('span'); fill.style.width = `${Math.max(0, Math.min(100, Number(entry.overall) || 0))}%`; bar.append(fill); const score = document.createElement('span'); score.className = 'capability-trend-score'; score.textContent = `${Number(entry.overall) || 0}/100`; item.append(label, bar, score); trend.append(item); } }
  async function refreshCapability() { const result = await call('capability.get-dashboard'); if (result?.dashboard) renderCapability(result.dashboard); }
  function renderHistory() { const list = $('history-list'); list.replaceChildren(); const selected = state.history.find((session) => session.id === state.selectedHistoryId) || null; $('history-export').disabled = !selected; $('history-review-action').disabled = !selected; $('history-backup').disabled = !state.auth; $('history-import').disabled = !state.auth; $('history-delete').disabled = !selected; $('history-detail').hidden = !selected; $('history-detail').textContent = selected ? JSON.stringify(selected, null, 2) : ''; renderReview(null); if (!state.history.length) { const empty = document.createElement('li'); empty.className = 'empty'; empty.textContent = 'No saved sessions yet.'; list.append(empty); return; } for (const session of state.history) { const item = document.createElement('li'); item.tabIndex = 0; item.classList.toggle('selected', session.id === state.selectedHistoryId); const title = document.createElement('strong'); title.textContent = session.metadata?.title || session.id; const details = document.createElement('span'); details.textContent = ` · ${session.events?.length || 0} events`; item.append(title, details); item.addEventListener('click', () => { state.selectedHistoryId = session.id; renderHistory(); }); list.append(item); } }
  async function refreshHistory() { const history = await call('session.list'); if (Array.isArray(history)) { state.history = history; renderHistory(); } }
  function renderAudio(status) {
    if (!status) return;
    const isMicrophone = status.source === 'microphone'; $('microphone-controls').hidden = !isMicrophone;
    $('audio-source').textContent = `${status.label} · ${status.sampleRate} Hz · ${status.channels} channel(s) · ${status.bitsPerSample} bit`;
    const labels = { requesting: status.source === 'system' ? 'Requesting system audio access' : 'Requesting microphone access', started: status.source === 'system' ? 'System audio active' : 'Microphone active', resumed: status.source === 'system' ? 'System audio active' : 'Microphone active', paused: 'Paused — audio released', stopped: 'Stopped — audio released', idle: status.source === 'system' ? 'System audio ready — click Start' : 'Microphone ready — click Start', error: 'Audio stopped after an error' };
    const mode = status.transcriptionMode === 'local-http' ? 'LOCAL ASR · loopback' : status.transcriptionMode === 'remote-http' ? 'REMOTE ASR · model API' : 'DEMO · no speech recognition';
    $('transcription-label').textContent = mode;
    $('audio-status').textContent = `${isMicrophone ? (labels[status.state] || status.state) : status.state} · ${status.chunks || 0} chunks · ${status.bytes || 0} bytes · ${mode}`;
  }
  async function refreshDevices(providedDevices) {
    try {
      const devices = providedDevices || await microphone.enumerateDevices(); const select = $('microphone-device'); const selected = select.value;
      select.replaceChildren(new Option('Default microphone', ''));
      for (const [index, device] of devices.entries()) if (device.deviceId) select.add(new Option(device.label || `Microphone ${index + 1}`, device.deviceId));
      if ([...select.options].some((option) => option.value === selected)) select.value = selected;
      else if (selected) { select.value = ''; $('microphone-device-status').textContent = 'The selected device is unavailable; Default microphone will be used.'; }
      else $('microphone-device-status').textContent = `${devices.length} microphone device${devices.length === 1 ? '' : 's'} available.`;
    } catch { error('Microphone devices could not be listed. Check system permissions.'); }
  }
  function selectedDisplayId() { return $('screen-display')?.value || state.displays.find((display) => display.primary)?.id || state.displays[0]?.id || ''; }
  function selectedDisplayPayload(payload = {}) { const displayId = selectedDisplayId(); return displayId ? { ...payload, displayId: String(displayId) } : payload; }
  function renderDisplays(displays = []) {
    const select = $('screen-display');
    if (!select) return;
    const previous = select.value;
    state.displays = Array.isArray(displays) ? displays.filter((display) => display?.id) : [];
    select.replaceChildren();
    for (const [index, display] of state.displays.entries()) {
      const bounds = display.bounds || {};
      const title = display.primary ? 'Primary display' : `Display ${index + 1}`;
      const size = Number.isFinite(bounds.width) && Number.isFinite(bounds.height) ? ` · ${bounds.width}×${bounds.height}` : '';
      select.add(new Option(`${title}${size}`, String(display.id)));
    }
    if ([...select.options].some((option) => option.value === previous)) select.value = previous;
    else select.value = state.displays.find((display) => display.primary)?.id || state.displays[0]?.id || '';
    select.disabled = !state.displays.length || !state.auth || state.ocrWatch.running;
    $('screen-display-refresh').disabled = !state.auth;
  }
  async function refreshDisplays(options = {}) { const displays = await call('capture.get-displays', {}, { silent: options.silent === true }); if (Array.isArray(displays)) renderDisplays(displays); }
  function renderShellStatus(status) { state.shellStatus = status || null; const supported = Boolean(status?.sharedStealthSupported); const enabled = Boolean(status?.sharedStealth); const applied = Boolean(status?.sharedStealthApplied); $('privacy-shared-stealth').checked = enabled; $('privacy-shared-stealth').disabled = !supported; $('privacy-minimize-to-tray').checked = status?.minimizeToTray !== false; $('overlay-click-through').checked = Boolean(status?.overlayClickThrough); $('overlay-click-through').disabled = false; $('privacy-status').textContent = supported ? (enabled && applied ? 'Protected' : enabled ? 'Pending' : 'Unprotected') : 'OS limitation'; $('privacy-status').className = `badge${supported && enabled && applied ? ' active' : ''}`; $('privacy-status-detail').textContent = supported ? (enabled && applied ? 'Dashboard, overlay and temporary OCR windows are excluded from supported screen sharing and recording paths.' : enabled ? 'Protection is enabled but has not been applied to every desktop window yet.' : 'Shared stealth is off; the app may appear in screen sharing.') : 'This platform does not expose reliable window-level screen sharing protection; Boss Key and tray hiding remain available.'; $('boss-key').textContent = status?.bossKeyHidden ? 'Show windows (Boss Key)' : 'Boss Key'; }
  function renderPrivacyStatus(status) { if (!status) return; renderShellStatus(status); const summary = $('privacy-data-summary'); if (!summary) return; const inventory = status.dataInventory || {}; $('privacy-sessions-count').textContent = String(inventory.sessions || 0); $('privacy-knowledge-count').textContent = String(inventory.knowledgeDocuments || 0); $('privacy-career-count').textContent = String((inventory.applications || 0) + (inventory.offers || 0)); $('privacy-model-status').textContent = inventory.modelConfigured ? (inventory.apiKeyStored ? 'API saved' : 'Endpoint saved') : 'Local only'; $('privacy-data-flow').textContent = status.remoteDataDescription || (status.remoteDataFlow === 'model-on-demand' ? 'Remote model is configured; data leaves this device only when you use a model-backed feature.' : 'No remote model is configured; interview data stays on this device unless you export it.'); }
  async function refreshAudio() { renderAudio(await call('audio.get-status')); }
  async function refreshCapabilities() { const result = await call('capabilities.get'); renderCapabilities(result?.report || result); }
  function safeCapabilityReport(report) {
    const pick = (value, keys) => Object.fromEntries(keys.filter((key) => value && Object.hasOwn(value, key)).map((key) => [key, value[key]]));
    return {
      version: $('version')?.textContent || 'unknown',
      generatedAt: new Date().toISOString(),
      capabilities: {
        ok: report?.ok === true,
        code: report?.code || 'CAPABILITIES_UNKNOWN',
        summary: report?.summary || {},
        checks: report?.checks || {},
        configuration: {
          asr: pick(report?.configuration?.asr, ['mode', 'model', 'service']),
          transcription: pick(report?.configuration?.transcription, ['mode', 'remote', 'endpointConfigured', 'modelConfigured', 'profile']),
          interviewAssistant: pick(report?.configuration?.interviewAssistant, ['mode', 'endpointConfigured', 'modelConfigured', 'profile']),
          codingAssistant: pick(report?.configuration?.codingAssistant, ['mode', 'endpointConfigured', 'modelConfigured', 'alternateModels', 'profile']),
        },
      },
    };
  }
  async function copyCapabilityReport() {
    const status = $('capabilities-copy-status');
    if (!state.capabilities) await refreshCapabilities();
    if (!state.capabilities) { if (status) status.textContent = 'No diagnostics available.'; return; }
    const copied = await copyText(JSON.stringify(safeCapabilityReport(state.capabilities), null, 2));
    if (status) status.textContent = copied ? 'Safe diagnostic report copied.' : 'Clipboard unavailable; select the report from the diagnostics panel manually.';
  }
  function renderUpdate(result) { state.update = result || null; const badge = $('update-badge'); const status = $('update-status'); const details = $('update-details'); const download = $('update-download'); const portable = $('update-download-portable'); if (!result) { badge.textContent = 'Unavailable'; badge.className = 'badge'; status.textContent = 'Update information is unavailable. Check your connection and try again.'; details.hidden = true; download.disabled = true; download.dataset.url = ''; portable.disabled = true; portable.hidden = true; portable.dataset.url = ''; return; } const available = result.status === 'update-available'; const development = result.status === 'newer-than-release'; badge.textContent = available ? 'Update available' : development ? 'Development build' : 'Up to date'; badge.className = `badge${available ? ' paused' : ' active'}`; status.textContent = available ? `Version ${result.latestVersion} is available (you are on ${result.currentVersion}). Nothing is installed automatically.` : development ? `You are running ${result.currentVersion}, which is newer than the latest published release (${result.latestVersion}).` : `You are using ${result.currentVersion}. The latest stable release is ${result.latestVersion}.`; details.hidden = !available; $('update-release-name').textContent = result.name || `Version ${result.latestVersion}`; $('update-release-notes').textContent = result.notes || 'No release notes were provided.'; download.disabled = !available || !result.asset?.url; download.dataset.url = result.asset?.url || ''; download.textContent = result.asset?.name?.endsWith('.deb') ? 'Download Debian package' : result.asset?.name?.endsWith('.exe') ? 'Download Windows installer' : 'Download update'; portable.disabled = !available || !result.portableAsset?.url; portable.hidden = !available || !result.portableAsset?.url; portable.dataset.url = result.portableAsset?.url || ''; portable.textContent = 'Download Windows portable'; }
  async function checkForUpdates() { const button = $('update-check'); button.disabled = true; $('update-status').textContent = 'Checking the official Release…'; const result = await call('update.check', {}, { silent: true }); renderUpdate(result); button.disabled = false; }
  async function copyAsrCommand() { const command = $('asr-copy-command')?.dataset.command; if (!command) return; let copied = false; try { if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(command); copied = true; } } catch {} if (!copied) { const textarea = document.createElement('textarea'); textarea.value = command; textarea.setAttribute('readonly', ''); textarea.style.position = 'fixed'; textarea.style.opacity = '0'; document.body.append(textarea); textarea.select(); try { copied = document.execCommand('copy'); } catch {} textarea.remove(); } $('asr-copy-status').textContent = copied ? 'Startup command copied.' : 'Clipboard is unavailable; select the command below to copy it manually.'; $('asr-command').hidden = false; }
  let autoLocalAuthEnabled = true;
  async function refresh() { state.auth = await call('auth.get-session', {}, { silent: true }); if (!state.auth && autoLocalAuthEnabled) state.auth = await call('auth.continue-local', {}, { silent: true }); state.session = await call('session.get-current'); const version = await call('app.get-version'); const modelSettings = await call('settings.get-model'); const privacyStatus = await call('privacy.get-status'); if (version) $('version').textContent = `v${version}`; if (modelSettings) renderModelSettings(modelSettings); if (privacyStatus) renderPrivacyStatus(privacyStatus); renderAuth(); renderSession(); await refreshDisplays(); await refreshKnowledge(); await refreshCareer(); await refreshCapability(); if (state.auth) await refreshHistory(); else { state.history = []; state.selectedHistoryId = null; renderHistory(); } await refreshAudio(); await refreshCapabilities(); }
  $('login-form').addEventListener('submit', async (event) => { event.preventDefault(); autoLocalAuthEnabled = false; const result = await call('auth.login', { email: $('email').value.trim(), password: $('password').value }); if (result) { state.auth = result; error(''); renderAuth(); renderSession(); await refreshHistory(); } });
  $('continue-local').addEventListener('click', async () => { autoLocalAuthEnabled = true; const result = await call('auth.continue-local'); if (result) { state.auth = result; error(''); renderAuth(); renderSession(); await refreshHistory(); } });
  $('logout').addEventListener('click', async () => { autoLocalAuthEnabled = false; if (await call('auth.logout')) { state.auth = null; state.history = []; state.selectedHistoryId = null; transcriptTimeline.reset(); renderTranscript(); renderHistory(); renderAuth(); renderSession(); } });
  $('privacy-shared-stealth').addEventListener('change', async (event) => { const result = await call('privacy.set-shared-stealth', { enabled: event.target.checked }); if (result) renderShellStatus(result); });
  $('privacy-minimize-to-tray').addEventListener('change', async (event) => { const result = await call('privacy.set-minimize-to-tray', { enabled: event.target.checked }); if (result) renderShellStatus(result); });
  $('overlay-click-through').addEventListener('change', async (event) => { const result = await call('overlay.set-click-through', { enabled: event.target.checked }); if (result) renderShellStatus(result); else event.target.checked = !event.target.checked; });
  $('boss-key').addEventListener('click', async () => { const result = await call('window.toggle-boss-key'); if (result) renderShellStatus(await call('privacy.get-status')); });
  $('show-dashboard').addEventListener('click', () => { call('window.show-dashboard'); });
  $('session-form').addEventListener('submit', async (event) => { event.preventDefault(); error(''); const result = await call('session.start', { title: $('title').value.trim(), language: $('language').value.trim(), notes: $('notes').value.trim() }); if (result) { transcriptTimeline.reset(); renderTranscript(); state.session = await call('session.get-current'); renderSession(); await refreshHistory(); await refreshAudio(); } });
  for (const [id, command] of [['pause', 'session.pause'], ['resume', 'session.resume'], ['stop', 'session.stop']]) $(id).addEventListener('click', async () => { const result = await call(command); if (result) { state.session = result; renderSession(); await refreshHistory(); await refreshAudio(); } });
  $('screenshot').addEventListener('click', async () => { const displayId = selectedDisplayId(); if (!displayId) { error('No display is available for capture.'); return; } const result = await call('capture.take-screenshot', { displayId: String(displayId) }); if (result?.dataUrl) { $('screenshot-image').src = result.dataUrl; $('screenshot-preview').hidden = false; error(''); } });
  $('screen-display-refresh').addEventListener('click', refreshDisplays);
  function readOcrRegion() { const values = ['x', 'y', 'width', 'height'].map((name) => Number.parseInt($(`screen-ocr-${name}`).value, 10)); if (values.some((value) => !Number.isSafeInteger(value)) || values[0] < 0 || values[1] < 0 || values[2] <= 0 || values[3] <= 0) { $('screen-ocr-edit-status').textContent = 'Enter a positive display rectangle.'; return null; } return { x: values[0], y: values[1], width: values[2], height: values[3] }; }
  function showOcrText(result) { state.codingInput = { text: String(result.text || '').trim(), language: String(result.language || $('language').value || '').trim() }; $('screen-ocr-result').textContent = result.text || '(No text detected)'; $('screen-ocr-result').hidden = false; $('screen-ocr-editable').value = result.text || ''; $('screen-ocr-edit-status').textContent = `Recognized ${result.chars} characters; edit before analyzing if needed.`; if (result.coding) renderCodingAnswer(result.coding); }
  $('screen-ocr').addEventListener('click', async () => { const result = await call('capture.ocr-screen', selectedDisplayPayload()); if (result?.ok) { showOcrText(result); $('screen-ocr-status').textContent = `Recognized ${result.chars} characters`; error(''); } });
  $('screen-ocr-auto').addEventListener('change', async () => { const enabled = $('screen-ocr-auto').checked; if (enabled) { const intervalMs = Number.parseInt($('screen-ocr-interval').value, 10); const result = await call('capture.ocr-watch-start', selectedDisplayPayload({ intervalMs })); if (!result?.running) { $('screen-ocr-auto').checked = false; return; } state.ocrWatch = result; $('screen-ocr-status').textContent = `Auto OCR active · checking every ${result.intervalMs / 1000}s`; renderSession(); } else { const result = await call('capture.ocr-watch-stop'); if (result) state.ocrWatch = result; $('screen-ocr-status').textContent = 'Auto OCR stopped.'; renderSession(); } });
  $('screen-ocr-region').addEventListener('click', async () => { const region = readOcrRegion(); if (!region) return; const button = $('screen-ocr-region'); button.disabled = true; $('screen-ocr-status').textContent = 'Recognizing selected region…'; const result = await call('capture.ocr-region', selectedDisplayPayload(region)); button.disabled = false; if (result?.ok) { showOcrText(result); $('screen-ocr-status').textContent = `Recognized region · ${result.chars} characters`; error(''); } });
  $('screen-ocr-pick-region').addEventListener('click', async () => { const result = await call('capture.pick-ocr-region', selectedDisplayPayload()); if (result?.ok) { $('screen-ocr-status').textContent = 'Drag across the interview question, then release to recognize it.'; error(''); } });
  $('screen-ocr-analyze').addEventListener('click', async () => { const button = $('screen-ocr-analyze'); button.disabled = true; await requestCodingAnalysis($('screen-ocr-editable').value, $('language').value.trim(), $('screen-ocr-edit-status')); button.disabled = false; });
  $('system-audio-check').addEventListener('click', async () => { const result = await call('audio.get-system-capabilities'); const box = $('system-audio-status'); if (!result || !box) return; box.hidden = false; box.textContent = result.capability === 'potential' ? `System audio API detected (${result.platform}); capture is not enabled. ${result.message}` : (result.message || 'System audio is unavailable.'); });
  $('overlay').addEventListener('click', async () => { state.overlayVisible = !state.overlayVisible; const result = await call('overlay.set-visible', { visible: state.overlayVisible }); if (result) $('overlay').textContent = state.overlayVisible ? 'Hide overlay' : 'Show overlay'; });
  $('audio-file').addEventListener('click', async () => { const status = await call('audio.select-file'); if (status) { renderAudio(status); error(''); } });
  $('audio-demo').addEventListener('click', async () => { const status = await call('audio.use-demo'); if (status) { renderAudio(status); error(''); } });
  $('audio-microphone').addEventListener('click', async () => { const status = await call('audio.use-microphone'); if (status) { renderAudio(status); error(''); await refreshDevices(); } });
  $('audio-system').addEventListener('click', async () => { const status = await call('audio.use-system'); if (status) { renderAudio(status); error(''); $('system-audio-status').hidden = false; $('system-audio-status').textContent = 'System audio will ask for display capture when the session starts.'; } });
  $('microphone-refresh').addEventListener('click', refreshDevices);
  $('capabilities-refresh').addEventListener('click', refreshCapabilities);
  $('asr-copy-command').addEventListener('click', copyAsrCommand);
  $('knowledge-import').addEventListener('click', async () => { const button = $('knowledge-import'); button.disabled = true; const result = await call('knowledge.import'); if (result) { renderKnowledge(result); error(''); } button.disabled = false; });
  $('knowledge-enabled').addEventListener('change', async () => { const checkbox = $('knowledge-enabled'); const result = await call('knowledge.set-enabled', { enabled: checkbox.checked }); if (result?.settings) renderKnowledge({ ...state.knowledge, settings: result.settings }); else checkbox.checked = !checkbox.checked; });
  $('interview-ask').addEventListener('click', async () => { const question = $('interview-question').value.trim(); if (!question) { $('interview-status').textContent = 'Enter a question first.'; return; } $('interview-ask').disabled = true; $('interview-cancel').disabled = false; $('interview-status').textContent = 'Generating coaching suggestion…'; const result = await call('interview.suggest', { text: question, language: $('language').value.trim() }); if (!result) { $('interview-ask').disabled = false; $('interview-cancel').disabled = true; } });
  $('interview-cancel').addEventListener('click', async () => { const result = await call('suggestion.cancel'); if (result?.cancelled) { $('interview-ask').disabled = false; $('interview-cancel').disabled = true; $('interview-status').textContent = 'Coaching stopped.'; } });
  $('model-add-alternate').addEventListener('click', () => { const profiles = readAlternateProfiles(); if (profiles.length < 3) { profiles.push({ endpoint: '', apiKey: '', model: '', protocol: 'auto' }); renderAlternateProfiles(profiles); $('model-alternates').parentElement.open = true; } });
  function modelSettingsPayload() { return { profiles: { interview: readModelProfile('interview'), coding: readModelProfile('coding'), transcription: readModelProfile('transcription') } }; }
  async function saveModelProfiles({ verifyCore = false } = {}) {
    const buttons = [$('model-settings-save'), $('model-verify-core')].filter(Boolean);
    buttons.forEach((button) => { button.disabled = true; });
    $('model-settings-status').textContent = verifyCore ? 'Saving profiles before testing…' : 'Saving model profiles…';
    try {
      const result = await call('settings.save-model', modelSettingsPayload());
      if (!result) return false;
      renderModelSettings(result);
      error('');
      await refreshCapabilities();
      if (!verifyCore) {
        $('model-settings-status').textContent = 'Model profiles saved and active now.';
        return true;
      }
      $('model-settings-status').textContent = 'Profiles saved. Testing Interview + Coding…';
      const checks = [
        await testModelProfile('interview', 'model-settings-test', 'model-interview-connection-status'),
        await testModelProfile('coding', 'model-coding-settings-test', 'model-coding-connection-status'),
      ];
      const passed = checks.every(Boolean);
      $('model-settings-status').textContent = passed
        ? 'Core profiles saved and connection tests passed. Transcription remains optional.'
        : 'Profiles saved. Fix the highlighted Interview or Coding profile and test again.';
      return passed;
    } finally {
      buttons.forEach((button) => { button.disabled = false; });
    }
  }
  $('model-settings-form').addEventListener('submit', async (event) => { event.preventDefault(); await saveModelProfiles(); });
  $('model-copy-profile').addEventListener('click', () => { const source = readModelProfile('interview'); for (const name of ['coding', 'transcription']) { const ids = profileFieldIds(name); $(ids.endpoint).value = source.endpoint; $(ids.model).value = source.model; $(ids.protocol).value = source.protocol; } $('model-settings-status').textContent = 'Interview endpoint, model and protocol copied to the other profiles. API keys remain unchanged.'; });
  async function testModelProfile(name, buttonId, statusId) {
    const button = $(buttonId);
    const profile = readModelProfile(name);
    if (state.modelConnection[name]?.state === 'dirty') {
      renderModelConnectionStatus(name, profile);
      return false;
    }
    const readiness = modelProfileReadiness({ ...profile, hasApiKey: Boolean(profile.apiKey) || Boolean(publicProfile(state.modelSettings || {}, name).hasApiKey) });
    if (!readiness.ready) {
      state.modelConnection[name] = { state: 'failure', message: `${readiness.label} — ${readiness.detail}` };
      renderModelConnectionStatus(name, profile);
      return false;
    }
    button.disabled = true;
    state.modelConnection[name] = { state: 'pending' };
    renderModelConnectionStatus(name, profile);
    try {
      const result = await window.localRebuild.invoke('settings.test-model', { profile: name, ...profile });
      if (result?.ok === false) throw new Error(result.error?.message || 'Model connection failed.');
      if (result.connection) state.modelConnection[name] = result.connection;
      else state.modelConnection[name] = { state: 'success', protocol: result.protocol, latencyMs: result.latencyMs };
      renderModelConnectionStatus(name, profile);
      error('');
      return true;
    } catch (cause) {
      state.modelConnection[name] = { state: 'failure', message: cause.message || 'Model connection failed.' };
      renderModelConnectionStatus(name, profile);
      return false;
    } finally {
      button.disabled = false;
    }
  }
  function markModelProfileDirty(name) {
    state.modelConnection[name] = { state: 'dirty' };
    renderModelConnectionStatus(name, readModelProfile(name));
    renderSetupGuide();
  }
  $('model-settings-test').addEventListener('click', () => testModelProfile('interview', 'model-settings-test', 'model-interview-connection-status'));
  $('model-coding-settings-test').addEventListener('click', () => testModelProfile('coding', 'model-coding-settings-test', 'model-coding-connection-status'));
  $('model-transcription-settings-test').addEventListener('click', () => testModelProfile('transcription', 'model-transcription-settings-test', 'model-transcription-connection-status'));
  $('model-verify-core').addEventListener('click', async () => { await saveModelProfiles({ verifyCore: true }); });
  for (const name of ['interview', 'coding', 'transcription']) { const ids = profileFieldIds(name); for (const id of Object.values(ids)) { $(id).addEventListener('input', () => markModelProfileDirty(name)); $(id).addEventListener('change', () => markModelProfileDirty(name)); } }
  $('model-copy-profile').addEventListener('click', () => { markModelProfileDirty('coding'); markModelProfileDirty('transcription'); });
  $('model-settings-clear').addEventListener('click', async () => { const result = await call('settings.clear-model'); if (result) { renderModelSettings(result); $('model-settings-status').textContent = 'Saved model API cleared.'; error(''); await refreshCapabilities(); } });
  window.addEventListener('pagehide', () => { microphone.dispose(); systemAudio.dispose(); });
  window.addEventListener('beforeunload', () => { microphone.dispose(); systemAudio.dispose(); });
  microphone.onDeviceChange((devices) => { if (!$('microphone-controls').hidden) refreshDevices(devices); });
  bridge.onEvent((event) => {
    if (event?.type === 'microphone.start') microphone.start({ captureId: event.captureId, deviceId: $('microphone-device').value }).then(refreshDevices).catch(() => error('Microphone could not start.'));
    if (event?.type === 'microphone.stop' && microphone.getState().captureId === event.captureId) microphone.stop();
    if (event?.type === 'system-audio.start') systemAudio.start({ captureId: event.captureId }).catch(() => error('System audio could not start.'));
    if (event?.type === 'system-audio.stop' && systemAudio.getState().captureId === event.captureId) systemAudio.stop();
  });
  $('history-refresh').addEventListener('click', refreshHistory);
  $('history-review-action').addEventListener('click', async () => { if (!state.selectedHistoryId) return; const button = $('history-review-action'); button.disabled = true; $('history-review-status').textContent = 'Building local review…'; const result = await call('session.review', { id: state.selectedHistoryId }); if (result?.review) renderReview(result.review); button.disabled = false; });
  $('application-form').addEventListener('submit', async (event) => { event.preventDefault(); const result = await call('career.add-application', { company: $('career-company').value, role: $('career-role').value, stage: $('career-stage').value, status: $('career-application-status').value, nextAction: $('career-next-action').value, nextActionAt: $('career-next-action-at').value }); if (result) { renderCareerDetails(result); event.target.reset(); } });
  $('offer-form').addEventListener('submit', async (event) => { event.preventDefault(); const result = await call('career.add-offer', { applicationId: $('offer-application-id').value, company: $('offer-company').value, role: $('offer-role').value, compensation: $('offer-compensation').value, location: $('offer-location').value, deadline: $('offer-deadline').value, status: $('offer-status').value }); if (result) { renderCareerDetails(result); event.target.reset(); } });
  $('offer-application-id').addEventListener('change', () => { const application = state.career.applications.find((item) => item.id === $('offer-application-id').value); if (!application) return; if (!$('offer-company').value.trim()) $('offer-company').value = application.company || ''; if (!$('offer-role').value.trim()) $('offer-role').value = application.role || ''; });
  $('career-edit-form').addEventListener('submit', async (event) => { event.preventDefault(); const kind = $('career-edit-kind').value; const id = $('career-edit-id').value; const button = $('career-edit-save'); button.disabled = true; $('career-editor-status').textContent = 'Saving locally…'; const payload = kind === 'application' ? { company: $('career-edit-company').value, role: $('career-edit-role').value, stage: $('career-edit-stage').value, status: $('career-edit-application-status').value, url: $('career-edit-url').value, nextAction: $('career-edit-next-action').value, nextActionAt: $('career-edit-next-action-at').value, notes: $('career-edit-application-notes').value } : { applicationId: $('career-edit-offer-application-id').value, company: $('career-edit-offer-company').value, role: $('career-edit-offer-role').value, compensation: $('career-edit-compensation').value, location: $('career-edit-location').value, deadline: $('career-edit-deadline').value, status: $('career-edit-offer-status').value, notes: $('career-edit-offer-notes').value }; const result = await call(kind === 'application' ? 'career.update-application' : 'career.update-offer', { id, ...payload }); button.disabled = false; if (result) { renderCareerDetails(result); closeCareerEditor(); } else $('career-editor-status').textContent = 'Could not save this record.'; });
  $('career-edit-cancel').addEventListener('click', closeCareerEditor);
  $('history-export').addEventListener('click', () => { const selected = state.history.find((session) => session.id === state.selectedHistoryId); if (!selected) return; const blob = new Blob([JSON.stringify(selected, null, 2)], { type: 'application/json' }); const link = document.createElement('a'); link.href = URL.createObjectURL(blob); link.download = `${selected.metadata?.title || selected.id}.json`; link.click(); URL.revokeObjectURL(link.href); });
  $('history-backup').addEventListener('click', async () => { const backup = await call('session.export'); if (!backup) return; const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' }); const link = document.createElement('a'); link.href = URL.createObjectURL(blob); link.download = `interviewcoder-session-backup-${backup.exportedAt?.slice(0, 10) || 'local'}.json`; link.click(); URL.revokeObjectURL(link.href); });
  $('history-import').addEventListener('click', async () => { const result = await call('session.import'); if (result?.ok) { state.selectedHistoryId = null; await refreshHistory(); error(''); } });
  $('history-delete').addEventListener('click', async () => { if (!state.selectedHistoryId || !confirm('Delete this saved session?')) return; const result = await call('session.delete', { id: state.selectedHistoryId }); if (result) { state.selectedHistoryId = null; await refreshHistory(); } });
  $('capabilities-copy').addEventListener('click', copyCapabilityReport);
  $('capability-refresh').addEventListener('click', refreshCapability);
  $('update-check').addEventListener('click', checkForUpdates);
  for (const id of ['update-download', 'update-download-portable']) $(id).addEventListener('click', async () => { const button = $(id); const url = button.dataset.url; if (!url) return; button.disabled = true; const result = await call('update.open-download', { url }); if (result) $('update-status').textContent = 'The official download page was opened in your browser.'; button.disabled = false; });
  $('privacy-check').addEventListener('click', async () => { const button = $('privacy-check'); button.disabled = true; const status = await call('privacy.get-status'); if (status) { renderPrivacyStatus(status); $('privacy-clear-status').textContent = 'Privacy status refreshed.'; } button.disabled = false; });
  $('privacy-clear-local-data').addEventListener('click', async () => { if (!confirm('Clear saved sessions, knowledge, career data, model settings and login credentials? Shared stealth and tray preferences will remain.')) return; const button = $('privacy-clear-local-data'); button.disabled = true; $('privacy-clear-status').textContent = 'Clearing local data…'; const result = await call('privacy.clear-local-data', { scope: 'all' }); if (result) { $('privacy-clear-status').textContent = 'Local data cleared. Privacy preferences were kept.'; await refresh(); } button.disabled = false; });
  $('resume-form').addEventListener('submit', async (event) => { event.preventDefault(); const button = $('resume-optimize'); button.disabled = true; $('resume-status').textContent = 'Analyzing locally…'; const result = await call('resume.optimize', { text: $('resume-text').value, targetRole: $('resume-role').value }); if (result?.ok) { $('resume-score').textContent = `${result.score}/100`; $('resume-score').className = `badge${result.score >= 70 ? ' active' : ''}`; $('resume-status').textContent = `${result.bulletCount} bullets · ${result.metricsCount} metrics · ${result.detectedKeywords?.length || 0} keywords detected`; for (const [id, values, empty] of [['resume-suggestions', result.suggestions, 'No suggestions.'], ['resume-rewrite-plan', result.rewritePlan, 'No rewrite plan.']]) { const list = $(id); list.replaceChildren(); for (const value of Array.isArray(values) ? values : []) { const item = document.createElement('li'); item.textContent = value; list.append(item); } if (!list.children.length) { const item = document.createElement('li'); item.className = 'empty'; item.textContent = empty; list.append(item); } } } button.disabled = false; });
  $('coding-answer-cancel').addEventListener('click', async () => { const result = await call('coding.cancel'); if (result?.cancelled) $('coding-answer-status').textContent = 'Stopping model answer…'; });
  $('coding-answer-retry').addEventListener('click', async () => { if (!state.codingInput.text) return; $('coding-answer-retry').disabled = true; await requestCodingAnalysis(state.codingInput.text, state.codingInput.language); });
  $('coding-answer-copy').addEventListener('click', async () => { const code = $('coding-answer-code').textContent; if (!code || code === '(No code returned)') return; $('coding-answer-copy-status').textContent = (await copyText(code)) ? 'Code copied.' : 'Clipboard unavailable; select the code manually.'; });
  $('coding-answer-copy-all').addEventListener('click', async () => { $('coding-answer-copy-status').textContent = (await copyText(codingAnswerText(state.latestCodingAnswer))) ? 'Full answer copied.' : 'Clipboard unavailable; select the answer manually.'; });
  window.localRebuild.onEvent((event) => {
    if (!event) return;
    if (event.type === 'shell.status') renderShellStatus(event);
    if (event.type === 'audio.status') renderAudio(event);
    if (event.type === 'audio.error' || event.type === 'session.error' || event.type === 'session.persistence-error' || event.type === 'transcription.error' || event.type === 'transcription.config-error') error(event.message || 'Input failed');
    if (event.type === 'capture.displays-changed') {
      const previous = selectedDisplayId();
      renderDisplays(event.displays);
      const current = selectedDisplayId();
      $('screen-ocr-status').textContent = previous && current && previous !== current ? 'Display list changed; using the available display.' : 'Display list updated.';
    }
    if (event.type === 'capture.region-picker-invalidated') $('screen-ocr-status').textContent = event.reason === 'display-changed' ? 'Display changed while selecting; please start again.' : 'Selected display was disconnected; please choose another display.';
    if (event.type === 'screen-ocr.started') { const display = state.displays.find((item) => String(item.id) === String(event.display)); $('screen-ocr-status').textContent = `Recognizing ${display?.primary ? 'primary display' : display ? 'selected display' : 'display'}`; }
    if (event.type === 'screen-ocr.result') { showOcrText(event); $('screen-ocr-status').textContent = event.automatic ? `New question detected · ${event.chars} characters` : `Recognized ${event.chars} characters`; }
    if (event.type === 'screen-ocr.failed') { $('screen-ocr-status').textContent = event.message || 'Screen OCR unavailable'; error(event.message || 'Screen OCR failed'); }
    if (event.type === 'ocr-watch.started') { state.ocrWatch = { ...state.ocrWatch, running: true, intervalMs: event.intervalMs }; $('screen-ocr-status').textContent = `Auto OCR active · checking every ${event.intervalMs / 1000}s`; renderSession(); }
    if (event.type === 'ocr-watch.polling') $('screen-ocr-status').textContent = 'Auto OCR checking the selected display…';
    if (event.type === 'ocr-watch.unchanged') $('screen-ocr-status').textContent = `No screen change · next check in ${state.ocrWatch.intervalMs / 1000}s`;
    if (event.type === 'ocr-watch.empty') $('screen-ocr-status').textContent = 'No readable question text · watching for changes.';
    if (event.type === 'ocr-watch.failed') $('screen-ocr-status').textContent = 'Auto OCR could not read the display; retrying.';
    if (event.type === 'ocr-watch.stopped') { state.ocrWatch = event; state.ocrWatch.running = false; $('screen-ocr-auto').checked = false; $('screen-ocr-status').textContent = 'Auto OCR stopped.'; renderSession(); }
    if (event.type === 'coding-answer.started') { $('coding-answer').hidden = false; $('coding-comparison').hidden = true; state.latestCodingAnswer = null; $('coding-answer-status').textContent = 'Analyzing recognized question…'; $('coding-answer-cancel').disabled = false; $('coding-answer-retry').disabled = true; $('coding-answer-copy-all').disabled = true; $('coding-answer-stream').hidden = true; $('coding-answer-stream').textContent = ''; }
    if (event.type === 'coding-answer.delta') renderCodingDelta(event.text);
    if (event.type === 'coding-answer.result') renderCodingAnswer(event);
    if (event.type === 'coding-answer.comparison') renderCodingComparison(event);
    if (event.type === 'coding-answer.failed') { $('coding-answer').hidden = false; $('coding-answer-cancel').disabled = true; $('coding-answer-retry').disabled = !state.codingInput.text; $('coding-answer-copy-all').disabled = true; $('coding-answer-stream').hidden = true; $('coding-answer-status').textContent = event.code === 'CODING_ASSISTANT_CANCELLED' ? 'Generation stopped' : event.code === 'CODING_ASSISTANT_UNAVAILABLE' ? 'Model unavailable' : 'Analysis failed'; $('coding-answer-summary').textContent = event.message || (event.code === 'CODING_ASSISTANT_CANCELLED' ? 'Model answer generation was stopped.' : 'OCR succeeded, but no Coding answer was returned.'); }
    if (event.type?.startsWith('audio.')) refreshAudio();
    if (event.type === 'transcript.partial' || event.type === 'transcript.final') { transcriptTimeline.apply(event); renderTranscript(); }
    if (event.type === 'suggestion.started') { renderSuggestionStream('', true); $('interview-status').textContent = event.source === 'manual' ? 'Generating coaching suggestion…' : 'Generating transcript coaching…'; $('interview-cancel').disabled = false; }
    if (event.type === 'suggestion.delta') renderSuggestionStream(event.text);
    if (event.type === 'suggestion') { finishSuggestionStream(); const text = event.text || 'Suggestion received'; const sources = Array.isArray(event.knowledgeSources) ? event.knowledgeSources : []; addEvent($('suggestions'), sources.length ? `${text}\nLocal references: ${sources.map((source) => source.title || source.sourceName).join(', ')}` : text, event.timestamp); $('interview-ask').disabled = false; $('interview-cancel').disabled = true; $('interview-status').textContent = event.fallback ? 'Model unavailable; local coaching used.' : 'Coaching suggestion ready.'; }
    if (event.type === 'suggestion.cancelled') { finishSuggestionStream(); $('interview-ask').disabled = false; $('interview-cancel').disabled = true; $('interview-status').textContent = 'Coaching stopped.'; }
    if (event.type === 'suggestion.failed') { finishSuggestionStream(); $('interview-ask').disabled = false; $('interview-cancel').disabled = true; $('interview-status').textContent = event.message || 'Coaching suggestion unavailable.'; }
    if (event.type === 'suggestion.fallback') $('interview-status').textContent = event.message || 'Model unavailable; local coaching used.';
    if (event.type === 'interview.question-detected') $('interview-status').textContent = `${event.label || 'Question'} detected · preparing coaching…`;
    if (event.type === 'capture.started' || event.type === 'session.resumed') { state.session = state.session || {}; state.session.state = 'active'; renderSession(); }
    if (event.type === 'session.paused') { state.session = state.session || {}; state.session.state = 'paused'; renderSession(); }
    if (event.type === 'capture.stopped' || event.type === 'session.stopped') { state.session = state.session || {}; state.session.state = 'stopped'; renderSession(); }
  });
  refresh();
})();
