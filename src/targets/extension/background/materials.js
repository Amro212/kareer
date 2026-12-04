import { api } from '../shared/browser.js';
import { readApiKey, updateStoredRecord, readAiStatus } from './storage.js';
import { proxyAiRequest } from './ai.js';
import { readStored, writeStored, removeStored, listStored, runFiles } from './documents.js';
import { buildMaterialSource, materialContactFields, validateMaterial, materialJobKey, mergeMaterialRewrite, MATERIAL_KINDS } from '../../../core/materials-model.js';
import { DEFAULT_SETTINGS } from '../../../core/constants.js';
import { materialWritingInstructions, parseModelJson } from '../../../core/ai-prompts.js';
import { exportMaterial, makePdf, MATERIAL_TEMPLATE_VERSION } from '../materials/export.js';
import { encodeMaterial, encodeDocument } from '../shared/binary.js';
import { documentLayout } from '../materials/layout.js';
import { recoverContactFields } from '../materials/document-format.js';
import { editableModel } from '../materials/editor-model.js';

const running = new Map();
const reviews = new Map();
let committing = Promise.resolve();
function commit(work) { const next = committing.catch(() => {}).then(work); committing = next; return next; }
const owner = crypto.randomUUID();
const recordId = (job, kind) => `material:${materialJobKey(job)}:${kind}`;
const meta = record => record && ({ id: record.id, kind: record.kind, revision: record.revision, job: record.job, pages: record.pages, updatedAt: record.updatedAt });
const applicationId = job => `application:${materialJobKey(job)}`;
async function availableRefs(job) {
  const refs = {};
  for (const kind of MATERIAL_KINDS) {
    const record = await readStored(recordId(job, kind));
    if (record) refs[kind] = { id: record.id, revision: record.revision };
  }
  return refs;
}
const createApplication = (job, updatedAt = new Date().toISOString()) =>
  ({ id: applicationId(job), job, archived: false, revision: crypto.randomUUID(), updatedAt });

async function writeMaterial(record, application) {
  await runFiles('readwrite', store => {
    store.put(record, record.id);
    store.put(application, application.id);
  });
}

async function clearMaterialRefs(documentIds, taskIds) {
  const stored = await api.storage.local.get(null);
  for (const [key, session] of Object.entries(stored)) {
    if (!key.startsWith('kr:sessions:') || !session) continue;
    if (!Object.values(session.materialRefs || {}).some(ref => documentIds.has(ref.id)) &&
        !Object.values(session.materialTasks || {}).some(id => taskIds.has(id))) continue;
    await updateStoredRecord(key, current => current && ({
      ...current,
      materialRefs: Object.fromEntries(Object.entries(current.materialRefs || {}).filter(([, ref]) => !documentIds.has(ref.id))),
      materialTasks: Object.fromEntries(Object.entries(current.materialTasks || {}).filter(([, id]) => !taskIds.has(id))),
    }));
  }
}

async function deleteMaterials(jobKey, kinds, wholeApplication = false) {
  const ids = new Set(kinds.map(kind => `material:${jobKey}:${kind}`));
  if ([...ids].some(id => running.has(id))) throw new Error('Cancel document generation or rewriting before deleting.');
  const tasks = (await listStored('task:')).filter(task => ids.has(task.documentId));
  const runs = (await listStored('material-run:')).filter(run => run.jobKey === jobKey);
  await runFiles('readwrite', store => {
    for (const id of ids) {
      store.delete(id);
      store.delete(`draft:${id}`);
    }
    for (const task of tasks) store.delete(task.id);
    for (const run of runs) {
      if (wholeApplication) store.delete(run.id);
      else {
        for (const kind of kinds) delete run.records[kind];
        store.put(run, run.id);
      }
    }
    if (wholeApplication) {
      store.delete(`application:${jobKey}`);
      store.delete(`job-context:${jobKey}`);
      if (jobKey.startsWith('local:')) store.delete(`job:${jobKey.slice(6)}`);
    }
  });
  for (const task of tasks) reviews.delete(task.id);
  await clearMaterialRefs(ids, new Set(tasks.map(task => task.id)));
}

function stampFiles(record) {
  for (const file of Object.values(record.files)) file.name = file.name.replace(/\.(pdf|docx)$/, `-${record.revision.slice(0, 8)}.$1`);
  return record;
}

// Call under commit: migration must not overwrite concurrent edits or generation.
async function readCurrentMaterial(id) {
  const record = await readStored(id);
  if (!record || record.templateVersion === MATERIAL_TEMPLATE_VERSION) return record;
  const profile = (await api.storage.local.get('kr:profile'))['kr:profile'];
  const contactFields = record.model.contactFields ?? recoverContactFields(record.model.contact, materialContactFields(profile));
  const model = { ...record.model, contactFields };
  const exported = await exportMaterial(model, record.job, record.options?.pageTarget || 1, { fit: false, layout: record.options?.layout });
  const current = stampFiles({ ...record, source: { ...record.source, contactFields }, ...exported, revision: crypto.randomUUID() });
  const draftId = `draft:${id}`, draft = await readStored(draftId);
  await runFiles('readwrite', store => {
    store.put(current, id);
    if (draft?.baseRevision === record.revision) {
      store.put({ ...draft, baseRevision: current.revision, model: { ...draft.model, contactFields } }, draftId);
    }
  });
  return current;
}

export { materialWritingInstructions };

export async function writingRequest(input, system, signal) {
  const instructions = `Write in English. ${system}`;
  const { contactFields: _fields, ...source } = input.source;
  const { contactFields: _currentFields, ...currentDocument } = input.currentDocument || {};
  input = { ...input, source, ...(input.currentDocument && { currentDocument }) };
  const status = await readAiStatus();
  if (status.mode === 'managed') {
    // The gateway rebuilds these instructions from the document kind; only the structured input is sent.
    const result = await proxyAiRequest({ operation: input.rewrite ? 'documentRewrite' : 'document', input }, signal.signal);
    if (result.error) throw new Error(result.error);
    return JSON.parse(JSON.parse(result.responseText).choices[0].message.content);
  }
  const key = await readApiKey();
  if (!key) throw new Error('Add your OpenRouter key in Settings, then retry.');
  const settings = (await api.storage.local.get('kr:settings'))['kr:settings'] || {};
  const model = settings.model || DEFAULT_SETTINGS.model;
  const timer = setTimeout(() => signal.abort('OpenRouter did not respond within 25 seconds. Retry or choose a faster model.'), 25000);
  let response;
  try {
    response = await fetch('https://openrouter.ai/api/v1/chat/completions', { method: 'POST', signal: signal.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({ model, stream: true, temperature: 0.25, max_tokens: 7000,
        provider: { data_collection: 'deny' },
        response_format: { type: 'json_object' },
        messages: [{ role: 'system', content: instructions }, { role: 'user', content: JSON.stringify(input) }] }) });
  } finally { clearTimeout(timer); }
  if (!response.ok) {
    let detail = '';
    try {
      const { error } = await response.json();
      let raw = error?.metadata?.raw;
      if (typeof raw === 'string') { try { raw = JSON.parse(raw); } catch { raw = null; } }
      detail = [error?.message, raw?.error?.message || raw?.message].filter(value => typeof value === 'string').join(': ');
    } catch {}
    detail = detail.split(key).join('[REDACTED]').replace(/sk-or-v1-[\w-]+/g, '[REDACTED]').slice(0, 500);
    throw new Error(`OpenRouter returned ${response.status} using ${model}${detail ? `: ${detail}` : ''}. Retry or check the selected model's settings.`);
  }
  let content = '', finishReason;
  if (!response.headers.get('content-type')?.includes('text/event-stream')) {
    const data = await response.json();
    content = data.choices?.[0]?.message?.content || '';
    finishReason = data.choices?.[0]?.finish_reason;
  } else {
    const reader = response.body.getReader(), decoder = new TextDecoder();
    let pending = '';
    for (;;) {
      const { done, value } = await reader.read();
      pending += done ? decoder.decode() : decoder.decode(value, { stream: true });
      const lines = pending.split('\n'); pending = lines.pop();
      if (done && pending) { lines.push(pending); pending = ''; }
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (!data || data === '[DONE]') continue;
        const event = JSON.parse(data);
        if (event.error) throw new Error('OpenRouter could not complete this generation. Retry or select another model.');
        content += event.choices?.[0]?.delta?.content || '';
        finishReason = event.choices?.[0]?.finish_reason || finishReason;
      }
      if (content.length > 150000) throw new Error('AI response was too large. Shorten your source and retry.');
      if (done) break;
    }
  }
  if (finishReason === 'length') throw new Error('The model reached its output limit and returned an incomplete document. Shorten the writing instructions or source, then retry.');
  try { return parseModelJson(content); }
  catch { throw new Error('AI returned malformed document data. Retry or choose another model.'); }
}

async function sourceForGeneration() {
  const profile = (await api.storage.local.get('kr:profile'))['kr:profile'] || {};
  const source = buildMaterialSource(profile);
  if (!source.sections.length) throw new Error('Add experience, education, projects, or skills in Profile before generating.');
  return source;
}

async function sessionUpdate(sessionId, record) {
  if (!sessionId) return;
  return updateStoredRecord(`kr:sessions:${sessionId}`, session => {
    if (!session || materialJobKey(session.job) !== materialJobKey(record.job)) return null;
    return { ...session, materialRefs: { ...session.materialRefs, [record.kind]: { id: record.id, revision: record.revision } } };
  });
}

async function taskStatus(task) {
  if (task.status === 'running' && task.owner !== owner) {
    task.status = 'error'; task.error = 'Generation was interrupted. Retry when ready; no request was automatically repeated.';
    await writeStored(task.id, task);
  }
  return task;
}

async function execute(task, options, controller, initialDocument) {
  const timer = setTimeout(() => controller.abort('Generation timed out after 120 seconds. Retry or select a faster model.'), 120000);
  // Extension API activity is bounded to the task, not an indefinitely alive worker.
  const heartbeat = setInterval(() => { void api.storage.local.get('kr:settings').catch(() => {}); }, 20000);
  try {
    const previous = options.rewrite ? initialDocument : null;
    if (options.rewrite && (!previous || previous.revision !== options.rewrite.revision)) throw new Error('A newer document exists. Reopen it before rewriting.');
    const source = await sourceForGeneration();
    const currentDocument = previous ? validateMaterial(task.kind, previous.model, source) : null;
    const output = await writingRequest({ kind: task.kind, source, job: task.job, pageTarget: options.pageTarget || 1,
      tone: options.tone || 'professional', length: options.length || 'standard', instructions: options.instructions || '',
      rewrite: options.rewrite || null, currentDocument },
      materialWritingInstructions(task.kind), controller);
    const model = validateMaterial(task.kind, previous ? mergeMaterialRewrite(currentDocument, output, options.rewrite.path) : output, source);
    if (controller.signal.aborted) throw new Error(String(controller.signal.reason));
    if (initialDocument && !options.rewrite) {
      task.phase = 'Rendering preview'; await writeStored(task.id, task);
      const pdf = await makePdf(model, task.job, options.layout);
      if (controller.signal.aborted) throw new Error(String(controller.signal.reason));
      task.status = 'review';
      reviews.set(task.id, { candidate: { model, source, options, job: task.job, revision: initialDocument.revision }, pdf });
      setTimeout(() => reviews.delete(task.id), 30000);
      return;
    }
    task.phase = 'Formatting PDF and Word files'; await writeStored(task.id, task);
    const exported = await exportMaterial(model, task.job, options.pageTarget || 1, { fit: false, signal: controller.signal, layout: options.layout });
    const record = stampFiles({ id: task.documentId, kind: task.kind, job: task.job, source,
      ...(model.sections ? { baseSections: structuredClone(model.sections) } : {}),
      ...exported, revision: crypto.randomUUID(), updatedAt: new Date().toISOString(), options });
    await commit(async () => {
      const latest = await readStored(record.id);
      if (latest?.revision !== initialDocument?.revision) throw new Error('Newer edits were saved while generation was running. Reopen the document before regenerating.');
      if (controller.signal.aborted) throw new Error(String(controller.signal.reason || 'Generation cancelled.'));
      const application = await readStored(applicationId(task.job));
      const updated = !application || (task.jobEdited && application.revision === task.applicationRevision)
        ? createApplication(task.job, record.updatedAt) : application;
      await writeMaterial(record, updated);
      await sessionUpdate(task.sessionId, record);
    });
    task.status = 'ready'; task.material = meta(record); task.phase = 'Ready for next Autofill';
  } catch (error) {
    task.status = 'error'; task.error = controller.signal.aborted ? String(controller.signal.reason || 'Generation cancelled.') : error.message;
  } finally {
    clearTimeout(timer); clearInterval(heartbeat);
    try { await writeStored(task.id, task); } finally { running.delete(task.documentId); }
  }
}

export async function handleMaterials(operation, input = {}, sender = {}) {
  if (['get', 'save', 'replace', 'delete', 'getDraft', 'putDraft', 'discardDraft', 'rewriteDraft', 'cancelRewrite'].includes(operation) && !input.id?.startsWith('material:')) throw new Error('Unknown application document.');
  if (['status', 'cancel', 'takeReview'].includes(operation) && !input.id?.startsWith('task:')) throw new Error('Unknown generation task.');
  switch (operation) {
    case 'start': return commit(async () => {
      if (!MATERIAL_KINDS.includes(input.kind)) throw new Error('Unknown material type.');
      let job = input.job;
      if (input.sessionId) {
        const key = `kr:sessions:${input.sessionId}`;
        let session;
        // Cached storage writes may be finishing when the first panel click arrives.
        for (let i = 0; i < 10 && !session; i++) { session = (await api.storage.local.get(key))[key]; if (!session) await new Promise(resolve => setTimeout(resolve, 20)); }
        if (!session) throw new Error('Application session is unavailable. Reopen the panel and retry.');
        job = { ...session.job, ...job };
        if (materialJobKey(session.job) !== materialJobKey(job)) throw new Error('The job changed. Reopen the workspace for this application.');
      }
      const contextId = `job-context:${materialJobKey(job)}`;
      const application = await readStored(applicationId(job));
      if (application?.archived) return { needsWorkspace: true, reason: 'Restore this application from Archived to use its tailored documents.' };
      if (input.jobEdited && (application?.revision ?? null) !== input.applicationRevision) throw new Error('The application changed. Reopen it before generating.');
      if (!input.jobEdited) {
        const savedContext = await readStored(contextId);
        job = { ...job, ...(application?.job || savedContext?.corrections) };
      }
      if (!job?.description?.trim()) return { needsWorkspace: true, reason: 'Paste the job description to generate tailored documents.' };
      const profile = (await api.storage.local.get('kr:profile'))['kr:profile'] || {};
      const source = buildMaterialSource(profile);
      if (!source.sections.length) return { needsWorkspace: true, reason: 'Add experience, education, projects, or skills in Profile before generating.' };
      const documentId = recordId(job, input.kind);
      if (running.has(documentId)) throw new Error('This document is already being generated.');
      const previous = await readCurrentMaterial(documentId);
      if (previous && !input.jobEdited && !input.options?.rewrite) return { needsWorkspace: true, reason: 'Open the workspace to review a regenerated document before replacing it.' };
      const task = { id: `task:${crypto.randomUUID()}`, owner, documentId, sessionId: input.sessionId, job, jobEdited: Boolean(input.jobEdited), applicationRevision: application?.revision, kind: input.kind, status: 'running', phase: 'Writing your document', createdAt: Date.now() };
      const controller = new AbortController();
      controller.taskId = task.id;
      await writeStored(task.id, task);
      if (task.sessionId) {
        await updateStoredRecord(`kr:sessions:${task.sessionId}`, session => session && ({ ...session, materialTasks: { ...session.materialTasks, [task.kind]: task.id } }));
      }
      const { rewrite: _previousRewrite, ...savedOptions } = previous?.options || {};
      running.set(documentId, controller);
      void execute(task, input.options ?? savedOptions, controller, previous);
      return task;
    });
    case 'status': { const task = await readStored(input.id); if (!task) throw new Error('Generation task is unavailable. Retry from the panel.'); return taskStatus(task); }
    case 'cancel': {
      const task = await readStored(input.id), controller = running.get(task?.documentId);
      if (task?.status === 'running' && controller?.taskId === task.id) controller.abort('Generation cancelled. Previous documents remain available.');
      return { ok: true };
    }
    case 'takeReview': return commit(async () => {
      const review = reviews.get(input.id);
      if (!review) throw new Error('This result is no longer available.');
      reviews.delete(input.id);
      return input.preview ? { ...review.candidate, preview: encodeDocument(review.pdf) } : review.candidate;
    });
    case 'replace': {
      const { candidate } = input;
      const previous = await readStored(input.id);
      if (!previous || previous.revision !== candidate?.revision || recordId(candidate.job, previous.kind) !== input.id) {
        throw new Error('The saved document changed. Reopen it before regenerating.');
      }
      const model = validateMaterial(previous.kind, candidate.model, candidate.source);
      const exported = await exportMaterial(model, candidate.job, candidate.options.pageTarget || 1, { fit: false, layout: candidate.options.layout });
      return commit(async () => {
        const application = await readStored(applicationId(candidate.job));
        const latest = await readStored(input.id);
        const draft = await readStored(`draft:${input.id}`);
        if (!application || application.archived || application.revision !== input.applicationRevision ||
            latest?.revision !== candidate.revision || draft) {
          throw new Error('The application or saved document changed during review. Discard this result and reopen the application.');
        }
        const record = stampFiles({ ...previous, ...exported, job: candidate.job, source: candidate.source,
          ...(model.sections ? { baseSections: structuredClone(model.sections) } : {}),
          options: candidate.options, revision: crypto.randomUUID(), updatedAt: new Date().toISOString() });
        await writeMaterial(record, createApplication(candidate.job, record.updatedAt));
        await sessionUpdate(input.sessionId, record);
        return encodeMaterial(record);
      });
    }
    case 'get': return commit(async () => encodeMaterial(await readCurrentMaterial(input.id)));
    case 'getDraft': return commit(async () => {
      const draft = await readStored(`draft:${input.id}`);
      const record = await readStored(input.id);
      return draft ? { ...draft, conflict: draft.baseRevision !== record?.revision } : null;
    });
    case 'putDraft': return commit(async () => {
      const record = await readStored(input.id), previous = await readStored(`draft:${input.id}`);
      if (record && (await readStored(applicationId(record.job)))?.archived) throw new Error('Restore this application from Archived before editing.');
      if (!record || record.revision !== input.revision || (previous && previous.baseRevision !== record.revision)) throw new Error('A newer document exists. Your draft is retained. Discard the draft to load the newer version.');
      if ((previous?.revision || null) !== (input.draftRevision || null)) throw new Error('A newer draft exists in another window. Your edits are retained here; reopen the document before retrying.');
      const baseSections = record.baseSections || record.model?.sections;
      const draft = { id: `draft:${input.id}`, baseRevision: record.revision, revision: crypto.randomUUID(),
        model: editableModel(record.model, input.model, baseSections), pageTarget: input.pageTarget === 2 ? 2 : 1, layout: documentLayout(record.kind, input.layout ?? record.options?.layout), updatedAt: new Date().toISOString() };
      await writeStored(draft.id, draft);
      return draft;
    });
    case 'discardDraft': return commit(async () => {
      const draft = await readStored(`draft:${input.id}`);
      if (draft && draft.revision !== input.draftRevision) throw new Error('A newer draft exists. Reopen the document before discarding.');
      await removeStored(`draft:${input.id}`);
      return { ok: true };
    });
    case 'cancelRewrite': {
      const controller = running.get(input.id);
      if (controller?.draftRewrite) controller.abort('Rewrite cancelled. Your text is unchanged.');
      return { ok: true };
    }
    case 'rewriteDraft': {
      const controller = new AbortController(); controller.draftRewrite = true;
      const { previous, baseSections, currentDocument, source } = await commit(async () => {
        if (running.has(input.id)) throw new Error('Wait for the current rewrite or generation, or cancel it.');
        const previous = await readStored(input.id);
        if (!previous || previous.revision !== input.revision) throw new Error('A newer document exists. Reopen it before rewriting.');
        if ((await readStored(applicationId(previous.job)))?.archived) throw new Error('Restore this application from Archived before editing.');
        const baseSections = previous.baseSections || previous.model?.sections;
        const currentDocument = editableModel(previous.model, input.model, baseSections);
        const source = await sourceForGeneration();
        running.set(input.id, controller);
        return { previous, baseSections, currentDocument, source };
      });
      const timer = setTimeout(() => controller.abort('Rewrite timed out. Your text is unchanged; retry when ready.'), 120000);
      const heartbeat = setInterval(() => { void api.storage.local.get('kr:settings').catch(() => {}); }, 20000);
      try {
        const output = await writingRequest({ kind: previous.kind, source, job: previous.job,
          ...input.options, rewrite: { path: input.path }, currentDocument }, materialWritingInstructions(previous.kind), controller);
        if (controller.signal.aborted) throw new Error(String(controller.signal.reason));
        const model = validateMaterial(previous.kind, mergeMaterialRewrite(currentDocument, output, input.path), previous.source);
        return { model: editableModel(currentDocument, model, baseSections) };
      } finally { clearTimeout(timer); clearInterval(heartbeat); running.delete(input.id); }
    }
    case 'snapshot': return commit(async () => {
      const key = `kr:sessions:${input.sessionId}`, session = (await api.storage.local.get(key))[key];
      const job = session?.job;
      const jobKey = job?.localId || job?.listingUrl || job?.applicationUrl ? materialJobKey(job) : null;
      const application = jobKey && await readStored(`application:${jobKey}`);
      if (application?.archived) return { refs: {}, tasks: {}, runRef: null, records: {}, archived: true };
      const refs = jobKey ? await availableRefs(job) : {};
      const frozen = input.resumeRun && session?.materialRunRef && await readStored(session.materialRunRef.id);
      if (frozen && frozen.revision === session.materialRunRef.revision && frozen.jobKey === jobKey) return { refs, tasks: session.materialTasks || {}, runRef: session.materialRunRef, records: Object.fromEntries(Object.entries(frozen.records).map(([kind, record]) => [kind, encodeMaterial(record)])) };
      const records = {};
      for (const [kind, ref] of Object.entries(refs)) {
        const stored = await readStored(ref.id);
        const record = stored && materialJobKey(stored.job) === jobKey ? await readCurrentMaterial(ref.id) : null;
        records[kind] = record && materialJobKey(record.job) === jobKey ? record : { error: 'Selected document is unavailable for this job. Generate it again or delete it in the workspace.' };
      }
      let runRef = session?.materialRunRef;
      if (input.persistRun && session) {
        runRef = { id: `material-run:${session.id}`, revision: crypto.randomUUID() };
        await writeStored(runRef.id, { ...runRef, jobKey, records });
        await updateStoredRecord(key, current => current && ({ ...current, materialRunRef: runRef }));
      }
      return { refs, tasks: session?.materialTasks || {}, runRef, records: Object.fromEntries(Object.entries(records).map(([kind, record]) => [kind, encodeMaterial(record)])) };
    });
    case 'endRun': return commit(async () => {
      const key = `kr:sessions:${input.sessionId}`, session = (await api.storage.local.get(key))[key];
      if (session?.materialRunRef?.revision === input.runRef?.revision) {
        await removeStored(session.materialRunRef.id);
        await updateStoredRecord(key, current => current && ({ ...current, materialRunRef: null }));
      }
      return { ok: true };
    });
    case 'list': return (await listStored('material:')).map(meta);
    case 'listApplications': return commit(async () => {
      const documents = (await listStored('material:')).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      const applications = new Map((await listStored('application:')).map(app => [app.id, app]));
      const migrated = [];
      for (const document of documents) {
        const id = applicationId(document.job);
        if (applications.has(id)) continue;
        const context = await readStored(`job-context:${materialJobKey(document.job)}`);
        const app = createApplication({ ...document.job, ...context?.corrections }, document.updatedAt);
        applications.set(id, app);
        migrated.push(app);
      }
      if (migrated.length) await runFiles('readwrite', store => {
        for (const app of migrated) store.put(app, app.id);
      });
      return { applications: [...applications.values()], documents: documents.map(meta) };
    });
    case 'saveApplication': return commit(async () => {
      const id = applicationId(input.job), previous = await readStored(id);
      if ((previous?.revision ?? null) !== input.revision || previous?.archived) throw new Error('The application changed. Reopen it before saving.');
      const application = createApplication(input.job);
      await writeStored(id, application);
      return application;
    });
    case 'archiveApplication':
    case 'deleteApplication': return commit(async () => {
      const application = await readStored(input.id);
      if (!input.id?.startsWith('application:') || !application || application.revision !== input.revision) {
        throw new Error('The application changed. Refresh Applications and try again.');
      }
      const jobKey = materialJobKey(application.job);
      if (MATERIAL_KINDS.some(kind => running.has(recordId(application.job, kind)))) throw new Error('Cancel document generation or rewriting before managing this application.');
      if (operation === 'deleteApplication') {
        await deleteMaterials(jobKey, MATERIAL_KINDS, true);
      } else {
        const archived = Boolean(input.archived);
        const runs = archived ? (await listStored('material-run:')).filter(run => run.jobKey === jobKey) : [];
        await runFiles('readwrite', store => {
          store.put({ ...application, archived, revision: crypto.randomUUID(), updatedAt: new Date().toISOString() }, application.id);
          for (const run of runs) store.delete(run.id);
        });
      }
      return { ok: true };
    });
    case 'session': {
      const key = `kr:sessions:${input.sessionId}`, session = (await api.storage.local.get(key))[key];
      if (!session?.job?.localId && !session?.job?.listingUrl && !session?.job?.applicationUrl) return session || null;
      const application = await readStored(applicationId(session.job));
      return application?.archived
        ? { ...session, materialRefs: {}, materialTasks: {}, materialsArchived: true }
        : { ...session, materialRefs: await availableRefs(session.job), materialsArchived: false };
    }
    case 'save': {
      const previous = await readStored(input.id);
      if (!previous) throw new Error('Document no longer exists. Generate it again.');
      if (input.revision !== previous.revision) throw new Error('A newer document exists. Reopen it before saving edits.');
      const baseSections = previous.baseSections || previous.model?.sections;
      const model = validateMaterial(previous.kind, input.draftRevision ? editableModel(previous.model, input.model, baseSections) : input.model, previous.source);
      const options = { ...previous.options, pageTarget: input.pageTarget || previous.options?.pageTarget || 1,
        layout: documentLayout(previous.kind, input.layout ?? previous.options?.layout) };
      const exported = await exportMaterial(model, previous.job, options.pageTarget, { fit: false, layout: options.layout });
      const { changes: _legacyChanges, ...saved } = previous;
      const record = stampFiles({ ...saved, ...(baseSections ? { baseSections } : {}), ...exported, revision: crypto.randomUUID(), options, updatedAt: new Date().toISOString() });
      await commit(async () => {
        const latest = await readStored(record.id);
        if ((await readStored(applicationId(previous.job)))?.archived) throw new Error('Restore this application from Archived before editing.');
        if (latest?.revision !== input.revision) throw new Error('A newer document exists. Reopen it before saving edits.');
        const draft = await readStored(`draft:${record.id}`);
        if (input.draftRevision && (draft?.revision !== input.draftRevision || draft.baseRevision !== input.revision)) throw new Error('A newer draft exists. Your edits are retained; reopen the document before exporting.');
        await writeStored(record.id, record); await sessionUpdate(input.sessionId, record);
        if (input.draftRevision) await removeStored(`draft:${record.id}`);
      });
      return encodeMaterial(record);
    }
    case 'delete': return commit(async () => {
      const record = await readStored(input.id);
      if (!record || record.revision !== input.revision) throw new Error('The document changed. Reopen it before deleting.');
      await deleteMaterials(materialJobKey(record.job), [record.kind]);
      return { ok: true };
    });
    case 'document': return commit(async () => {
      const record = await readCurrentMaterial(input.ref?.id);
      if (record && (await readStored(applicationId(record.job)))?.archived) throw new Error('Restore this application from Archived to use its tailored documents.');
      if (!record) throw new Error('Selected document was deleted. Generate a new version or use the original resume.');
      const file = record.files[input.format || 'pdf'];
      if (!file) throw new Error('Requested document format is unavailable.');
      return encodeDocument({ ...file, revision: record.revision });
    });
    case 'open': {
      const query = new URLSearchParams();
      if (input.sessionId) query.set('session', input.sessionId);
      if (input.id) query.set('document', input.id);
      if (input.kind) query.set('kind', input.kind);
      if (input.prepare) query.set('view', 'prepare');
      if (input.job && !input.sessionId) {
        const id = input.job.localId || crypto.randomUUID();
        await writeStored(`job:${id}`, { ...input.job, id: `job:${id}`, localId: id }); query.set('job', id);
      }
      await api.tabs.create({ url: api.runtime.getURL(`materials/index.html?${query}`) }); return { ok: true };
    }
    case 'job': return readStored(`job:${input.id}`);
    default: throw new Error('Unknown materials operation.');
  }
}
