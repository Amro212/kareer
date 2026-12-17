import { canRewriteApplication, captureJob, safeUrl } from './jobs.js';
import { createSession, restoreSession, saveSession, bindTab, matchesSession } from './sessions.js';
import { classifyPage, isVisible } from './pageClassifier.js';
import { inspectValidation } from './validation.js';
import { findContinue, inspectContinue, inspectSubmit, pageSignature, isDisabled, observePage, comparePages, workflowLabel, questionIdentity } from './navigation.js';
import { rememberAnswer, recallAnswer } from './memory.js';
import { getSettings, getProfile, hasAi } from './storage.js';
import { scanFormFields as scanAllFields, harvestComboboxOptions } from './fields/scanner.js';
import { normalizeFieldsForAI } from './fields/normalize.js';
import { fillField } from './fields/fillers.js';
import { uploadResumeAndWait, isResumeField } from './resume.js';
import { verifyField } from './fields/verify.js';
import { generateAutofillAnswers } from './ai.js';
import { fieldValidationValues, formCreditBatch, refundRejectedFields } from './form-credits.js';
import { resolveComboboxSearchAnswers, resolveDiscoveredAnswers } from './autofill.js';
import { platform } from './platform.js';
import { snapshotMaterials, applyGeneratedMaterials, materialKind } from './materials.js';
import { detectAdapter } from './adapters/index.js';
import { isKareerElement } from './domRoots.js';
import { observeJobPage } from './jobObserver.js';
import { logger } from './debug.js';
import { applyRemoteResumeUploads, embeddedApplicationStates, remoteFieldId, collectRemoteValidation } from './remote.js';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const scanPageFields = () => scanAllFields().filter(f => (isVisible(f.element) || f.type === 'file' && isVisible(f.element.parentElement)) && !f.element.closest('[role=listbox],.select__menu')).map(f => ({ ...f, label: workflowLabel(f) }));
const editable = fields => fields.filter(f => !f.element.disabled && !f.element.readOnly);
const scanFormFields = () => editable(scanPageFields());
const unfilled = field => field.hasExistingValue ? false : field.type === 'checkbox' && !field.widget ? !field.element.checked : !String(field.currentValue ?? '').trim();
const empty = field => detectAdapter().needsFill?.(field, getProfile()) ?? unfilled(field);
const shouldFill = field => detectAdapter().needsFill?.(field, getProfile()) ?? (getSettings().overwriteExisting || empty(field));
const runnable = new Set(['running', 'captcha', 'waiting', 'submitting']);

export function createApplicationEngine({ answer = generateAutofillAnswers, onChange = () => {}, settleMs = 180, transitionMs = 1200, navigationTimeoutMs = transitionMs === 0 ? 0 : 10000, submitCountdownMs = 5000 } = {}) {
  let session = null, busy = false, generation = 0, timer = null, observer = null, reviewTimer = null, cancelDelay = null, unsubscribeNavigation = null, disposed = false;
  let wake = null;
  const delay = ms => new Promise(resolve => {
    let t = null;
    cancelDelay = () => { clearTimeout(t); cancelDelay = null; resolve(); };
    t = setTimeout(() => { cancelDelay = null; resolve(); }, ms);
  });
  const results = new Map();
  // Never interrupt countdowns or actuator delays. Only observation waits
  // may finish early, and every wakeup goes through the live guards again.
  async function waitForChange(deadline, stableAt = 0) {
    const now = Date.now();
    const timeout = Math.max(1, Math.min(deadline - now, stableAt > now ? stableAt - now : 250));
    const pending = delay(timeout);
    const interrupt = cancelDelay;
    wake = interrupt;
    await pending;
    if (wake === interrupt) wake = null;
  }
  let runMaterials = {};
  let pendingJob = null;
  let lastEmission = '';
  let lastObservationLog = '';
  let inactivePage = null, unsubscribeEdits = null, externalFillActive = false;
  function inactiveSnapshot(fields = scanPageFields()) {
    return { sessionId: session.id, observation: observePage(fields),
      fields, errors: inspectValidation(fields), values: fields.map(f => controlState(f.element)) };
  }
  function controlState(el) {
    return el.type === 'checkbox' || el.type === 'radio' ? el.checked : el.value;
  }
  function reconcileInactivePage(fields) {
    if (!session || session.active || session.frameOwner || disposed || externalFillActive) return;
    const current = inactiveSnapshot(fields);
    const previous = inactivePage;
    inactivePage = current;
    if (!previous || previous.sessionId !== session.id) return;
    const pageChanged = JSON.stringify(previous.observation) !== JSON.stringify(current.observation);
    let edited = false;
    for (const field of current.fields) {
      const old = previous.fields.find(old => old.id === field.id);
      if (!old) continue;
      const valueChanged = JSON.stringify(old.currentValue) !== JSON.stringify(field.currentValue);
      const errors = current.errors.filter(error => error.fieldId === field.id);
      const oldErrors = previous.errors.filter(error => error.fieldId === field.id);
      if (!valueChanged && JSON.stringify(errors) === JSON.stringify(oldErrors)) continue;
      edited = true;
      const missing = unfilled(field);
      results.set(field.id, { status: errors.length ? 'failed' : missing ? 'untouched' : 'verified',
        value: field.currentValue, error: errors.map(error => error.message).join(' '),
        inferred: false, provenance: errors.length || missing ? 'unresolved' : 'verified', source: 'manual' });
    }
    const invalidEdit = edited && (current.errors.length || current.fields.some(field => field.required && unfilled(field)));
    if ((pageChanged || invalidEdit) && session.status === 'review') {
      session.stepReview = false;
      status('idle', 'Application changed. Review the current page or run Autofill again.');
    } else if (edited || pageChanged) emit();
  }
  function updateJob(job) {
      if (disposed) return;
      pendingJob = job;
      if (!session || busy) return;
      pendingJob = null;
      if (JSON.stringify(session.job) === JSON.stringify(job)) return;
      // Preserve the listing description across form-only application steps.
      const previous = session.job;
      if (job.applicationStep && previous?.title) job = { ...job, title: previous.title };
      const samePage = Boolean(job.listingUrl && job.listingUrl === previous?.listingUrl || job.applicationUrl && job.applicationUrl === previous?.applicationUrl);
      const differentJob = previous?.jobId && job.jobId && previous.jobId !== job.jobId || samePage && previous?.title && job.title && previous.title !== job.title;
      if (differentJob || !matchesSession(session, window.location.href)) {
        session = createSession(job);
        results.clear();
        emit();
        return;
      }
      const hasLocation = Boolean(job.location || job.workCountries?.length);
      session.job = samePage && !job.applicationStep ? job : { ...job,
        applicationConfirmed: job.applicationConfirmed || previous?.applicationConfirmed === true,
        listingUrl: previous?.listingUrl || job.listingUrl,
        jobId: previous?.jobId || job.jobId,
        title: previous?.title || job.title,
        company: job.company || previous?.company,
        location: job.location || previous?.location,
        workCountries: hasLocation ? job.workCountries : previous?.workCountries,
        workCountry: hasLocation ? job.workCountry : previous?.workCountry,
        locationAmbiguous: hasLocation ? job.locationAmbiguous : previous?.locationAmbiguous,
        description: previous?.description || job.description,
      };
      saveSession(session);
      emit();
  }
  function compatibleSession() {
    if (session.identityVersion === 2) return true;
    status('paused', 'Step tracking was updated. Reload this job page to start a compatible session.');
    return false;
  }
  function completeStep() {
    session.currentUrl = window.location.href;
    const step = session.steps[session.currentStep];
    if (step?.creditRecords) delete step.creditRecords;
    if (session.quickFillCredits) delete session.quickFillCredits;
    if (step && !step.completed) {
      step.completed = true;
      session.completedSteps++;
      session.pendingStep = '';
      session.pendingUrl = '';
    }
    saveSession(session);
  }
  function checkPage(snapshot, token, stage, fieldId, fields) {
    if (!guard(token)) return false;
    const current = observePage(fields || scanPageFields());
    const change = comparePages(snapshot, current);
    const detail = {
      stage, fieldId, change, urlChanged: snapshot.url !== current.url,
      markerChanged: snapshot.marker !== current.marker, headingChanged: snapshot.heading !== current.heading,
      beforeFields: snapshot.fields.length, afterFields: current.fields.length,
      added: current.fields.filter(f => !snapshot.fields.some(old => old.id === f.id)).map(f => f.id),
      removed: snapshot.fields.filter(f => !current.fields.some(next => next.id === f.id)).map(f => f.id),
      questionsChanged: current.fields.filter(f => snapshot.fields.some(old => old.id === f.id && old.question !== f.question)).map(f => f.id),
      navigationClick: false,
    };
    const observationKey = JSON.stringify([snapshot, current]);
    if (JSON.stringify(snapshot) !== JSON.stringify(current) && observationKey !== lastObservationLog) {
      lastObservationLog = observationKey;
      session.lastPageChange = detail;
      logger[change === 'same' ? 'info' : 'warn'](`Workflow page observation changed: ${JSON.stringify(detail)}`);
    }
    if (change === 'same') return true;
    status('paused', stage === 'field action' && change === 'changed'
      ? 'Page changed while filling a field. Inspect the current step before resuming.'
      : `Page changed or became ambiguous during ${stage}. Inspect the current step before resuming.`);
    return false;
  }
  async function settleFields(snapshot, token, stage = 'form settling', fieldId) {
    const deadline = Date.now() + navigationTimeoutMs;
    let previous = '', stableSince = Date.now(), loading = false, disabledFields = [];
    do {
      if (!guard(token)) return false;
      const fields = scanPageFields();
      const change = comparePages(snapshot, observePage(fields));
      if (change === 'changed') return checkPage(snapshot, token, stage, fieldId, fields);
      const state = JSON.stringify(fields.map(f => [f.id, questionIdentity(f), f.element.disabled, f.element.readOnly]));
      if (state !== previous) { previous = state; stableSince = Date.now(); }
      loading = Array.from(document.querySelectorAll('[aria-busy="true"]')).some(node => isVisible(node) && fields.some(field => node.contains(field.element)));
      const questions = session.steps[session.currentStep]?.questions || {};
      if (fields.some(f => Object.hasOwn(questions, f.id) && questions[f.id] !== questionIdentity(f))) {
        checkPage(snapshot, token, stage, fieldId);
        if (!guard(token)) return false;
        status('paused', 'A question or its options changed. Inspect the page before resuming.');
        return false;
      }
      // Disabled controls present at the start are not pending actions, including
      // remembered consent questions. Newly disabled dependencies still settle.
      disabledFields = fields.filter(f => f.element.disabled && !snapshot.fields.find(old => old.id === f.id)?.disabled);
      const stableAt = stableSince + Math.min(settleMs, 200);
      if (change === 'same' && !loading && !disabledFields.length && Date.now() >= stableAt) return true;
      if (Date.now() >= deadline) break;
      await waitForChange(deadline, stableAt);
    } while (true);
    if (checkPage(snapshot, token, stage, fieldId)) {
      const cause = disabledFields.length ? `These fields became disabled: ${disabledFields.map(f => f.label || f.id).join(', ')}.`
        : loading ? 'The application form still reports aria-busy=true.' : 'The application controls kept changing.';
      logger.warn(`Workflow settling timeout: stage=${stage}, fieldId=${fieldId || ''}, loading=${loading}, disabledIds=${disabledFields.map(f => f.id).join(',')}`);
      status('paused', `Autofill paused during ${stage} after ${navigationTimeoutMs / 1000}s. ${cause} Resume Autofill retries the current page.`);
    }
    return false;
  }
  function validation(fields = scanFormFields(), control = null) {
    const errors = inspectValidation(fields, control);
    for (const field of fields) {
      const result = results.get(field.id);
      if (result?.status === 'failed' && String(result.value) === String(field.currentValue) && !errors.some(e => e.fieldId === field.id)) {
        errors.push({ fieldId: field.id, message: result.error, kind: 'persistence' });
      }
    }
    return errors;
  }
  function emit() {
    if (disposed) return;
    const state = JSON.stringify([session, busy, [...results]]);
    if (state === lastEmission) return;
    lastEmission = state;
    updateReviewTimer();
    onChange({ session, busy, results, get classification() { return classifyPage(); } });
  }
  function status(value, reason) {
    if (session.status === value && session.reason === reason) return;
    session.status = value;
    session.reason = reason;
    const stayActive = runnable.has(value) || (value === 'review' && getSettings().autoSubmit);
    if (!stayActive) {
      session.active = false;
      if (!disposed) inactivePage = inactiveSnapshot();
      if (session.materialRunRef && platform.capabilities.materials) void platform.materials.request('endRun', { sessionId: session.id, runRef: session.materialRunRef }).catch(() => {});
    }
    saveSession(session);
    emit();
  }
  function guard(token) {
    if (token !== generation || !session?.active) return false;
    const page = classifyPage();
    if (['captcha', 'review', 'confirmation'].includes(page.type)) {
      status(page.type, page.reason);
      return false;
    }
    return true;
  }
  /**
   * `navBaseline` must be sampled before the Continue click, because a same-document
   * navigation can commit synchronously during click() and would otherwise already
   * be included by the time this function starts.
   */
  async function waitForNavigation(signature, token, afterClick, navBaseline = platform.navigation.marker().id) {
    const extra = (!afterClick && navigationTimeoutMs !== 0) ? (detectAdapter().quirks.continueReadyTimeoutMs || 0) : 0;
    const deadline = Date.now() + Math.max(navigationTimeoutMs, extra);
    let lastSignature = '', stableSince = Date.now();
    const stableMs = Math.min(transitionMs, 200);
    status('running', afterClick ? 'Waiting for the next page to finish loading.' : 'Waiting for the page Continue button to become ready.');
    logger.info(`Navigation wait: ${afterClick ? 'after click' : 'button readiness'}, timeout=${navigationTimeoutMs}ms`);
    do {
      if (!guard(token)) {
        if (afterClick && token === generation && ['review', 'confirmation'].includes(session.status)) completeStep();
        return 'stopped';
      }
      const pageFields = scanPageFields();
      const fields = editable(pageFields);
      const current = observePage(pageFields);
      const state = JSON.stringify(current);
      if (state !== lastSignature) { lastSignature = state; stableSince = Date.now(); }
      const marker = platform.navigation.marker();
      const navigated = marker.id !== navBaseline;
      const change = comparePages(signature, current, afterClick);
      const busy = Array.from(document.querySelectorAll('[aria-busy="true"]')).some(isVisible);
      const control = findContinue();
      if (!busy && Date.now() - stableSince >= stableMs) {
        // A committed navigation is proof the step advanced, even when the new
        // page's structure resembles the old one closely enough to read as "same".
        if ((change === 'changed' || (afterClick && navigated)) && fields.length) {
          logger.info(`Navigation wait: next step ready, ${fields.length} fields${navigated ? `, navigation ${marker.kind} -> ${marker.url}` : ''}`);
          if (afterClick) completeStep();
          session.currentStep = '';
          return 'changed';
        }
        if (change === 'same' && !navigated) {
          if (inspectValidation(fields).length) return 'validation';
          if (!afterClick && control && !isDisabled(control)) return 'ready';
        }
      }
      if (Date.now() >= deadline) break;
      await waitForChange(deadline, stableSince + stableMs);
    } while (true);
    logger.warn(`Navigation wait timed out: buttonDisabled=${isDisabled(findContinue())}, path=${window.location.pathname}`);
    return 'timeout';
  }
  function pauseDisabledButton() {
    status('paused', `The page's Continue button stayed disabled after waiting ${navigationTimeoutMs / 1000}s. Auto Continue is still on; inspect the page before resuming.`);
  }
  async function applyResumeUploads(fields, token, signature) {
    for (const entry of await applyGeneratedMaterials(fields, runMaterials, { overwriteExisting: getSettings().overwriteExisting, isCurrent: () => guard(token) })) results.set(entry.fieldId, entry);
    const files = fields.filter(f => f.type === 'file' && isResumeField(f, fields) && !runMaterials.resume);
    if (!platform.capabilities.fileUpload) return true;
    const meta = await platform.documents.meta();
    for (const original of files) {
      if (!await settleFields(signature, token, 'before field action', original.id)) return false;
      const field = scanFormFields().find(f => f.id === original.id && f.type === 'file');
      if (!field) continue;
      if (!empty(field) && !getSettings().overwriteExisting) {
        // A preceding parser can attach the Resume widget before its turn.
        const verified = await verifyField(field, meta?.name);
        if (verified.verified) { results.set(field.id,{status:'verified',value:verified.actualValue,inferred:false,source:'profile',error:''}); emit(); }
        continue;
      }
      field.element.scrollIntoView?.({ block: 'center', behavior: 'instant' });
      const filled = await uploadResumeAndWait(field, { isCurrent: () => token === generation && Boolean(session?.active) });
      await delay(settleMs);
      if (!await settleFields(signature, token, 'field action', field.id)) return false;
      const live = scanFormFields().find(f => f.id === field.id);
      const verified = filled && live ? await verifyField(live, meta?.name) : { verified: false };
      results.set(field.id, {
        status: verified.verified ? 'verified' : 'failed',
        value: verified.actualValue || '',
        inferred: false,
        source: 'profile',
        error: verified.verified ? '' : (verified.error || 'Resume was not attached.'),
      });

      emit();
    }
    const remote = await applyRemoteResumeUploads({ overwriteExisting: getSettings().overwriteExisting, materials: runMaterials });
    for (const entry of remote) results.set(entry.fieldId, entry);
    return true;
  }

  async function applyCreditRejections(step, errors) {
    if (!step?.creditRecords?.length || !errors.some(error => error.fieldId)) return;
    step.creditRecords = await refundRejectedFields(step.creditRecords, errors);
    saveSession(session);
  }

  async function collectSubmissionRejections(step, fields, errors) {
    const localErrors = fieldValidationValues(errors, fields);
    if (step?.observation && comparePages(step.observation, observePage(scanPageFields())) === 'same') {
      await applyCreditRejections(step, localErrors);
    }
    const quickFill = session.quickFillCredits;
    if (quickFill?.url === window.location.href && comparePages(quickFill.observation, observePage(scanPageFields())) === 'same') {
      await applyCreditRejections(quickFill, localErrors);
    }
  }

  async function submissionProblem() {
    const remoteErrors = await collectRemoteValidation(results.keys());
    const fields = scanFormFields();
    const page = classifyPage();
    if (!['application', 'review'].includes(page.type)) return page.reason;
    const next = inspectContinue();
    if (next.count > 1) return next.reason;
    const continueControl = next.control;
    const submit = inspectSubmit();
    if (submit.reason) return submit.reason;
    if (continueControl && continueControl !== submit.control && !isDisabled(continueControl)) return 'Continue the application before submitting.';
    const errors = [...validation(fields), ...remoteErrors];
    await collectSubmissionRejections(session.steps[session.currentStep], fields, errors);
    if (errors.length) return errors.map(error => {
      const label = error.label || fields.find(field => field.id === error.fieldId)?.label;
      return `${label ? `${label}: ` : ''}${error.message}`;
    }).join(' ');
    const missing = fields.filter(field => field.required && empty(field));
    if (missing.length) return `Required fields still need input: ${missing.map(field => field.label || field.id).join(', ')}.`;
    return '';
  }

  async function attemptSubmit(token, step, manual = false) {
    if (!manual && !getSettings().autoSubmit) return false;
    const problem = await submissionProblem();
    if (token !== generation || !session?.active) return true;
    if (problem) {
      if (!manual) return false;
      status('paused', problem);
      return true;
    }
    if ((step?.submits || 0) >= 1 || (session.submits || 0) >= 1) {
      status('paused', 'Auto Submit already attempted this step. Submit manually.');
      return true;
    }
    const seconds = manual ? 0 : Math.max(0, Math.ceil(submitCountdownMs / 1000));
    for (let left = seconds; left > 0; left--) {
      if (token !== generation || !session?.active) return true;
      status('submitting', `Submitting in ${left}s. Click Pause to cancel.`);
      await delay(1000);
    }
    if (token !== generation || !session?.active) return true;
    const changed = await submissionProblem();
    if (token !== generation || !session?.active) return true;
    if (changed || !manual && !getSettings().autoSubmit) {
      status('paused', changed || 'Auto Submit was turned off. Submit manually.');
      return true;
    }
    if (step) step.submits = (step.submits || 0) + 1;
    session.submits = (session.submits || 0) + 1;
    status('submitting', 'Submitting application.');
    const submit = inspectSubmit();
    logger.info(`${manual ? 'Manual' : 'Auto'} Submit: ${submit.control.textContent?.trim() || submit.control.value || 'Submit'}`);
    submit.control.click();
    const deadline = Date.now() + Math.max(navigationTimeoutMs, 2500);
    do {
      if (token !== generation) return true;
      const next = classifyPage();
      if (next.type === 'confirmation') {
        completeStep();
        status('confirmation', next.reason);
        return true;
      }
      await waitForChange(deadline);
    } while (Date.now() < deadline);
    const fields = scanFormFields();
    const remoteErrors = await collectRemoteValidation(results.keys()).catch(() => []);
    if (token !== generation) return true;
    await collectSubmissionRejections(step, fields, [...inspectValidation(fields), ...remoteErrors]);
    if (token !== generation) return true;
    status('paused', 'Submit did not reach a confirmation page. Check the result, then continue manually.');
    return true;
  }
  async function applyAnswers(fields, answers, token, signature, credits) {
    const byId = new Map(answers.map(a => [a.fieldId, a]));
    for (const original of fields) {
      const pageFields = scanPageFields();
      if (!checkPage(signature, token, 'before field action', original.id, pageFields)) return false;
      const currentFields = editable(pageFields);
      const field = currentFields.find(f => f.id === original.id && f.label === original.label && f.type === original.type);
      let entry = byId.get(original.id);
      if (field?.ats?.record) {
        // A stale step cache cannot override the saved record bound to this row.
        const saved = detectAdapter().resolveAnswer?.(field,getProfile(),{allowSearch:false,jobContext:session.job});
        if (saved?.value != null && saved.value !== '') entry = saved;
      }
      if (!entry || entry.value === '' || entry.value == null) {
        if (original.required && entry && entry.value === '') {
          results.set(original.id, {
            status: 'failed',
            provenance: entry.provenance || 'unresolved',
            value: '',
            inferred: Boolean(entry.inferred),
            source: entry.source || 'profile',
            error: 'No matching option found for required field.',
          });
          emit();
        }
        continue;
      }
      const replacement = currentFields.find(f => f.id === original.id);
      const question = session.steps[session.currentStep]?.questions[original.id];
      if (replacement && (!field || question && question !== questionIdentity(replacement))) {
        status('paused', 'A question or its options changed. Inspect the page before resuming.');
        return false;
      }
      if (!field) continue; // A conditional question can disappear on this step.
      if (field.type === 'file') continue;
      if (!getSettings().overwriteExisting && !empty(field)
        && JSON.stringify(field.currentValue ?? '') !== JSON.stringify(original.currentValue ?? '')) {
        credits?.unknown(entry);
        continue;
      }
      field.options = original.options;
      const before = field.currentValue;
      const unchangedChoices = field.widget === 'ats-choice' && (await verifyField(field, entry.value)).verified;
      if (!unchangedChoices) field.element.scrollIntoView?.({ block: 'center', behavior: 'instant' });
      logger.info(`Field action [${entry.source === 'ai' ? 'AI' : entry.source === 'saved' ? 'Saved' : 'Profile'}]: id=${field.id}, label="${field.label}"`);
      const started = Date.now();
      const filled = unchangedChoices || await fillField(field, entry.value, { isCurrent: () => token === generation && session?.active });
      const filledAt = Date.now();
      if (!await settleFields(signature, token, 'field action', field.id)) return false;
      const live = scanFormFields().find(f => f.id === field.id && f.label === field.label);
      const settledAt = Date.now();
      const verified = filled && live ? await verifyField(live, entry.value) : { verified: false };
      logger.info(`Timing[${field.id}]: fill=${filledAt-started}ms, settle=${settledAt-filledAt}ms, verify=${Date.now()-settledAt}ms`);
      // Phase 2's generic verifier only checks non-empty values. Workflow requires exact persistence.
      let exact = Boolean(field.ats?.adapter) || !['text', 'textarea', 'email', 'tel', 'url', 'number', 'contenteditable'].includes(field.type) || String(verified.actualValue ?? '').trim() === String(entry.value).trim();
      if (['select', 'radio'].includes(field.type) && !field.widget) exact = field.options.some(o => (String(o.value) === String(entry.value) || o.label === String(entry.value)) && String(o.value) === String(verified.actualValue));
      const valid = verified.verified && exact && !inspectValidation([live]).some(error => error.fieldId === live.id);
      results.set(field.id, {
        status: valid ? entry.provenance === 'guessed' ? 'guessed' : entry.inferred ? 'inferred' : 'verified' : 'failed',
        provenance: entry.provenance || (entry.inferred ? 'inferred' : 'saved'),
        value: verified.actualValue ?? '',
        inferred: Boolean(entry.inferred),
        source: entry.source || (entry.inferred ? 'ai' : 'profile'),
        error: valid ? '' : 'Value rejected or failed verification.',
      });

      if (valid) {
        credits?.verified(entry, verified.actualValue ?? entry.value, before);
        rememberAnswer(session, field, entry);
      }
      saveSession(session);
      emit();
    }
    return true;
  }
  async function request(fields, context, token, signature, credits) {
    if (!guard(token)) return [];
    if (session?.job?.pendingHydration) await session.job.pendingHydration;
    await harvestComboboxOptions(fields, undefined, { isCurrent: () => token === generation && session?.active });
    if (!await settleFields(signature, token, 'option harvesting')) return [];
    let failure;
    const onAiFailure = error => { failure = error; };
    const onCreditReceipt = credits?.register;
    let response = await answer(normalizeFieldsForAI(fields), { jobContext: session.job, ...context, onAiFailure, onCreditReceipt });
    if (!await settleFields(signature, token, 'AI response')) return [];
    if (!failure && response.answers.some(a => a.searchQuery)) response = await resolveComboboxSearchAnswers(fields, response, {jobContext:session.job,isCurrent:()=>guard(token),onAiFailure,onCreditReceipt});
    if (!await settleFields(signature, token, 'option search')) return [];
    if (failure) {
      if (await applyAnswers(fields, response.answers, token, signature, credits)) {
        if (credits) await finishCredits(session.steps[session.currentStep], credits);
        throw failure;
      }
      return [];
    }
    return response.answers;
  }
  async function finishCredits(step, credits) {
    const records = await credits.finish(step.creditRecords);
    if (records.length || step.creditRecords) {
      step.creditRecords = records;
      saveSession(session);
    }
  }

  async function repair(errors, step, token, signature) {
    await applyCreditRejections(step, fieldValidationValues(errors, scanFormFields()));
    if (!guard(token)) return false;
    const blocked=errors.every(error=>{
      const field=scanFormFields().find(field=>field.id===error.fieldId);
      return field?.type==='file' || answer === generateAutofillAnswers && !hasAi() && field?.ats?.canonicalKey && step.answers[field.id]?.value==='';
    });
    if (blocked) {status('paused','Required saved values or documents are unavailable. Review the highlighted questions before resuming.');return false;}
    if (answer === generateAutofillAnswers && !hasAi()) {status('paused','AI is unavailable. Kareer used your saved information. Connect AI in Settings to help answer the remaining questions, then resume autofill. You can also complete them manually. Review answers before submitting.');return false;}
    if (step.repairs >= 2) { status('paused', 'Repair limit reached (2/2). Review errors and resume manually.'); return false; }
    step.repairs++;
    session.errors.push(...errors.map(error => ({ ...error, attempt: step.repairs, url: window.location.href, at: new Date().toISOString() })));
    session.errors = session.errors.slice(-100);
    status('running', `Repair ${step.repairs}/2: ${errors.map(e => e.message).join(' ').slice(0, 250)}`);
    const targets = scanFormFields().filter(f => errors.some(e => e.fieldId === f.id));
    if (!targets.length) { status('paused', 'Validation needs manual input: ' + errors.map(e => e.message).join(' ').slice(0, 250)); return false; }
    const previous = targets.map(f => ({ fieldId: f.id, ...(step.answers[f.id] || recallAnswer(session, f) || {}) })).filter(a => a.value != null);
    if (!await applyAnswers(targets, previous, token, signature)) return false;
    const remaining = validation();
    const credits = formCreditBatch();
    if (remaining.some(e => e.fieldId)) {
      const rejected = scanFormFields().filter(f => remaining.some(e => e.fieldId === f.id));
      const repaired = await request(rejected, { repairErrors: remaining, allowSearch: false }, token, signature, credits);
      for (const entry of repaired) step.answers[entry.fieldId] = entry;
      if (!await applyAnswers(rejected, repaired, token, signature, credits)) return false;
    } else if (errors.some(e => e.kind === 'semantic')) {
      // A server error can disappear on input even though the old semantic answer is still rejected.
      const repaired = await request(targets, { repairErrors: errors, allowSearch: false }, token, signature, credits);
      for (const entry of repaired) step.answers[entry.fieldId] = entry;
      if (!await applyAnswers(targets, repaired, token, signature, credits)) return false;
    }
    await finishCredits(step, credits);
    return guard(token);
  }

  async function embeddedWorkflow(token, manualSubmit = false) {
    const hasTopApplicationForm = Boolean(detectAdapter().applicationRoot?.(document)) || ['workday', 'lever'].includes(detectAdapter().id);
    if (!platform.capabilities.crossFrame || hasTopApplicationForm || ['captcha','confirmation'].includes(classifyPage().type)) return false;
    const current = () => token === generation && Boolean(session?.active);
    const discover = async () => {
      const states = await embeddedApplicationStates();
      const candidates = states.filter(state => ['application','review','confirmation','captcha'].includes(state.pageType));
      if (candidates.length > 1) throw new Error('Application frame ownership is ambiguous. Inspect embedded forms.');
      return candidates[0];
    };
    let state = await discover();
    if (!state && !session.frameOwner) return false;
    if (!state) throw new Error('Application frame is unavailable. Wait for it to load before resuming.');
    for (let pass=0; pass<30 && current(); pass++) {
      if (!getSettings().autofillEnabled) {status('paused','Autofill is disabled in Settings.');return true;}
      if (['captcha','confirmation'].includes(state.pageType)) {
        if (state.pageType === 'confirmation') completeStep();
        status(state.pageType,state.reason);return true;
      }
      if (session.frameOwner && (session.frameOwner.adapter !== state.adapter || new URL(session.frameOwner.url).origin !== new URL(state.url).origin)) throw new Error('Application frame ownership changed. Inspect before resuming.');
      session.frameOwner = {frameId:state.frameId,adapter:state.adapter,url:state.url};
      const command = async (action, data={}) => {
        if (!current()) return null;
        const result = await platform.frames.command(state.frameId,{action,expectedSignature:state.signature,...data});
        if (result?.error) throw new Error(result.error);
        if (!result) throw new Error('Application frame did not respond.');
        return result;
      };
      const refresh = async () => {
        const next = await discover();
        if (!next || next.frameId !== state.frameId || next.url !== state.url || next.pageType !== state.pageType || next.observation && state.observation && comparePages(state.observation,next.observation) !== 'same') throw new Error('Application frame changed while filling. Inspect before resuming.');
        state=next;
      };
      const signature = `embedded:${state.adapter}:${state.signature}`;
      let step = session.steps[session.currentStep];
      if (!step || step.frameUrl !== state.url) {
        session.currentStep=signature;
        step=session.steps[signature] ||= {answers:{},questions:{},primary:false,lateRequests:0,clicks:0,frameUrl:state.url};
        results.clear();
        if (!session.history.some(entry=>entry.signature===signature)) session.history.push({url:state.url,signature,at:new Date().toISOString()});
      }
      const rejectEmbedded = errors => applyCreditRejections(step, errors.map(error => ({
        ...error, fieldId: error.fieldId && remoteFieldId(state.frameId, error.fieldId),
      })));
      await rejectEmbedded(state.errors);
      if (!current()) return true;
      if (!manualSubmit) {
        const credits = formCreditBatch();
        const onCreditReceipt = credits.register;
        const materialRevision = JSON.stringify(Object.values(runMaterials).map(record => record.revision));
        if (step.materialRevision !== materialRevision) { step.uploaded = false; step.materialRevision = materialRevision; }
        if (platform.capabilities.fileUpload && !step.uploaded) {
          const uploaded=await command('uploadResume',{overwriteExisting:getSettings().overwriteExisting, materials: runMaterials});
          if (!current()) return true;
          for (const entry of uploaded.results || []) results.set(remoteFieldId(state.frameId,entry.fieldId),entry);
          step.uploaded=true;
          await refresh();
        }
        // Agents own DOM and local recipes; only this frame generates answers.
        const scanned=await command('scan',{overwriteExisting:!step.primary && getSettings().overwriteExisting});
        if (!current()) return true;
        await refresh();
        const fields=(scanned.fields || []).map(field=>({...field,fieldId:remoteFieldId(state.frameId,field.fieldId)}));
        // Discovery and answer availability are separate: an unanswered known
        // question must not consume the budget for genuinely new conditional fields.
        const key=field=>field.fieldId.replace(/^jcf\d+::/, '');
        if (fields.some(field=>Object.hasOwn(step.questions,key(field)) && step.questions[key(field)]!==questionIdentity(field))) throw new Error('An embedded question changed. Inspect before resuming.');
        const retry=step.retryRequested;
        step.retryRequested=false;
        const missing=fields.filter(field=>!Object.hasOwn(step.questions,key(field)) || retry && (!step.answers[field.fieldId]?.value || results.get(field.fieldId)?.status==='failed'));
        let failure;
        const onAiFailure = error => { failure = error; };
        if (missing.length) {
          if (step.primary && retry) {
            step.repairs=(step.repairs || 0)+1;
            if (step.repairs>2) throw new Error('Embedded repair limit reached. Review manually.');
          } else if (step.primary && step.lateRequests++ >= 2) throw new Error('Embedded dynamic field limit reached. Review manually.');
          status('running',`Resolving ${missing.length} embedded fields.`);
          for (const field of missing) step.questions[key(field)]=questionIdentity(field);
          const repair = retry ? { repairErrors: state.errors.map(({ currentValue, ...error }) => error), allowSearch: false } : {};
          const response=await answer(missing,{jobContext:session.job,onAiFailure,onCreditReceipt,...repair});
          if (!current()) return true;
          await refresh();
          for (const entry of response.answers) step.answers[entry.fieldId]=entry;
          const searches=response.answers.filter(entry=>entry.searchQuery).map(entry=>({...entry,fieldId:entry.fieldId.replace(/^jcf\d+::/, '')}));
          if (!failure && searches.length) {
            const discovered=await command('searchOptions',{queries:searches});
            if (!current()) return true;
            await refresh();
            if (!current()) return true;
            const resolved = await resolveDiscoveredAnswers((discovered.fields || []).map(field=>({...field,fieldId:remoteFieldId(state.frameId,field.fieldId)})), response.answers, {jobContext:session.job,isCurrent:current,onAiFailure,onCreditReceipt});
            if (!current()) return true;
            await refresh();
            if (!current()) return true;
            for (const entry of resolved) step.answers[entry.fieldId]=entry;
          }
        }
        step.primary=true;
        saveSession(session);
        const entries=fields.map(field=>step.answers[field.fieldId]).filter(Boolean);
        if (entries.length) {
          const filled=await command('fill',{answers:entries.map(entry=>({...entry,fieldId:entry.fieldId.replace(/^jcf\d+::/, '')}))});
          if (!current()) return true;
          for (const entry of filled.results || []) {
            const id = remoteFieldId(state.frameId, entry.fieldId);
            results.set(id, entry);
            if (entry.creditImproved) credits.verified(step.answers[id], entry.value);
          }
          await refresh();
          await finishCredits(step, credits);
          await rejectEmbedded(state.errors);
          if (!current()) return true;
          emit();
          if (failure) throw failure;
          // Conditional questions revealed by filling get their bounded late pass.
          const next=await command('scan');
          if (!current()) return true;
          await refresh();
          if (next.fields?.some(field=>!Object.hasOwn(step.questions,field.fieldId))) continue;
        } else {
          await finishCredits(step, credits);
          if (!current()) return true;
        }
        if (failure) throw failure;
      }
      if (state.errors.length || [...results.values()].some(entry=>entry.status==='failed')) {
        status('paused',`Embedded application needs review: ${state.errors.map(error=>error.message).join(' ').slice(0,250) || 'A value or upload was rejected.'}`);return true;
      }
      let action;
      if (manualSubmit && state.canContinue) throw new Error('Continue the application before submitting.');
      if (state.canContinue) {
        if (!getSettings().autoContinue && !step.forceContinue) {session.stepReview=true;status('paused','Page filled. Auto Continue is off.');return true;}
        step.forceContinue=false;
        if (step.clicks++>=3 || session.transitions++>=30) throw new Error('Embedded navigation limit reached. Continue manually.');
        action='continue';
      } else if (state.canSubmit && (manualSubmit || getSettings().autoSubmit)) {
        if (session.submits) throw new Error('Auto Submit already attempted. Check the result manually.');
        for (let left=manualSubmit?0:Math.ceil(submitCountdownMs/1000);left>0;left--) {
          if (!current()) return true;
          status('submitting',`Submitting in ${left}s. Click Pause to cancel.`);
          if (!current()) return true;
          await delay(1000);
        }
        if (!current()) return true;
        await refresh();
        if (!state.canSubmit || state.canContinue || state.errors.length) throw new Error('Embedded validation changed during countdown. Review manually.');
        session.submits=1;step.submits=1;action='submit';
      } else if (state.canSubmit) {
        status('review', 'Page filled. Review your answers, then submit the application.');return true;
      } else {status('paused',state.navigationReason || 'No enabled, unambiguous Submit or Continue control in the application frame.');return true;}
      status(action==='submit'?'submitting':'running',action==='submit'?'Submitting application.':'Continuing embedded application.');
      saveSession(session);
      const before=state;
      await command(action);
      const deadline=Date.now()+navigationTimeoutMs;
      let next;
      do {
        if (!current()) return true;
        next=await discover();
        if (next && (next.pageType!==before.pageType || next.url!==before.url || next.signature!==before.signature || next.frameId!==before.frameId)) break;
        if (next?.errors.length) {
          await rejectEmbedded(next.errors);
          throw new Error('Embedded navigation rejected by validation. Review manually.');
        }
        await waitForChange(deadline);
      } while (Date.now()<deadline);
      if (!next || next.signature===before.signature && next.pageType===before.pageType && next.url===before.url) throw new Error('Embedded navigation did not reach a new step. Check manually.');
      completeStep();session.currentStep='';state=next;
    }
    if (current()) status('paused','Embedded workflow limit reached. Continue manually.');
    return true;
  }
  function schedule() {
    if (disposed || externalFillActive) return;
    if (busy) { wake?.(); return; }
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      if (disposed || busy || externalFillActive || !session) return;
      if (session.stepReview && !session.frameOwner) {
        const fields = scanPageFields();
        const previous = session.steps[session.currentStep]?.observation;
        if (!previous || comparePages(previous, observePage(fields), true) !== 'changed') {
          reconcileInactivePage(fields);
          return;
        }
        logger.info('Detected step advancement via native on-page Continue action. Resuming autofill.');
        completeStep();
        session.stepReview = false;
        session.active = true;
        session.currentStep = '';
        status('running', 'Advancing to next step.');
      }
      void tick();
    }, 300);
  }

  function updateReviewTimer() {
    clearTimeout(reviewTimer);
    if (!observer || disposed || busy || !session || externalFillActive || session.frameOwner) return;
    if (!session.stepReview && session.status !== 'review' && !session.active) return;
    reviewTimer = setTimeout(() => {
      if (disposed || busy) return;
      // Programmatic value writes can bypass both input and mutation events.
      if (session.active || inactivePage && (inactivePage.observation.url !== document.location.href ||
        inactivePage.fields.some(({ element }, i) => !element.isConnected || controlState(element) !== inactivePage.values[i]))) schedule();
      updateReviewTimer();
    }, 1500);
  }

  async function tick() {
    if (busy) return;
    if (!session?.active) { reconcileInactivePage(); return; }
    if (session.status === 'review' && getSettings().autoSubmit) {
      if (!compatibleSession()) return;
      busy = true;
      const token = generation;
      try {
        await attemptSubmit(token, session.steps[session.currentStep]);
      } catch (error) {
        if (token === generation && session) status('paused', `Workflow stopped: ${error.message}`);
      } finally {
        busy = false;
        if (session?.status === 'review') session.active = false;
        emit();
      }
      return;
    }
    if (!runnable.has(session.status)) return;
    if (!compatibleSession()) return;
    busy = true;
    const token = generation;
    try {
      if (await embeddedWorkflow(token)) return;
      for (let pass = 0; pass < 40; pass++) {
        if (!guard(token)) {
          if (token === generation && session.status === 'review' && getSettings().autoSubmit) {
            await attemptSubmit(token, session.steps[session.currentStep]);
          }
          return;
        }
        if (!getSettings().autofillEnabled) { status('paused', 'AI Autofill is disabled in Settings.'); return; }
        const page = classifyPage();
        if (page.type !== 'application') { status('paused', page.reason); return; }
        const pageFields = scanPageFields();
        const fields = editable(pageFields);
        let signature = observePage(pageFields);
        session.currentUrl = window.location.href;
        session.pendingUrl = '';
        let step = session.steps[session.currentStep];
        if (!step || comparePages(step.observation, signature) !== 'same') {
          session.currentStep = pageSignature(pageFields);
          step = session.steps[session.currentStep];
          // A shared page heading must not reuse answers or retry state from another form.
          if (step && comparePages(step.observation, signature) !== 'same') {
            session.currentStep += JSON.stringify(signature.fields.map(f => [f.id, f.question]));
            step = session.steps[session.currentStep];
          }
        }
        if (!step) {
          results.clear();
          step = session.steps[session.currentStep] = { primary: false, answers: {}, questions: {}, lateRequests: 0, repairs: 0, clicks: 0, observation: signature };
          session.history.push({ url: window.location.href, signature: session.currentStep, at: new Date().toISOString() });
        }
        step.observation = signature;
        status('running', `Application step ${session.history.length}. Repair attempts ${step.repairs}/2.`);
        if (!step.primary) {
          const credits = formCreditBatch();
          for (const field of fields) {
            const question = questionIdentity(field);
            if (step.questions[field.id] && step.questions[field.id] !== question) delete step.answers[field.id];
            step.questions[field.id] = question;
          }
          if (!await applyResumeUploads(fields, token, signature)) return;
          await detectAdapter().prepareSections?.(document, getProfile(), { session, isCurrent: () => guard(token) });
          await detectAdapter().prepareFields?.(document, getProfile(), { overwrite: getSettings().overwriteExisting, isCurrent: () => guard(token) });
          if (!guard(token)) return;
          const prepared = scanPageFields();
          signature = observePage(prepared);
          step.observation = signature;
          const available = editable(prepared);
          for (const field of available) step.questions[field.id] = questionIdentity(field);
          const targets = available.filter(f => f.type !== 'file' && shouldFill(f) && !runMaterials[materialKind(f)]);
          const missing = [];
          for (const field of targets) {
            const cached = recallAnswer(session, field);
            if (cached) step.answers[field.id] = { fieldId: field.id, ...cached }; else missing.push(field);
          }
          if (missing.length) {
            const localOnly = answer === generateAutofillAnswers && !hasAi();
            if (!localOnly && (step.requests || 0) >= 2) {
              step.primary = true;
              saveSession(session);
              if (targets.length) await applyAnswers(targets, Object.values(step.answers), token, signature);
              status('paused', 'Primary request limit reached (2/2). Fill remaining fields manually.');
              return;
            }
            if (!localOnly) step.requests = (step.requests || 0) + 1;
            saveSession(session);
            status('running', `Generating answers for ${missing.length} fields.`);
            const answers = await request(missing, {}, token, signature, credits);
            if (!checkPage(signature, token, 'primary response')) return;
            if (!answers.length && !localOnly) {
              await finishCredits(step, credits);
              throw new Error('AI returned no usable answers. Resume to retry.');
            }
            for (const entry of answers) step.answers[entry.fieldId] = entry;
          }
          step.primary = true;
          saveSession(session);
          if (targets.length && !await applyAnswers(targets, Object.values(step.answers), token, signature, credits)) return;
          await finishCredits(step, credits);
        } else {
          // Recover persisted answers after a full document reload without another primary request.
          if (!await applyResumeUploads(fields, token, signature)) return;
          await detectAdapter().prepareSections?.(document,getProfile(),{session,isCurrent:()=>guard(token)});
          await detectAdapter().prepareFields?.(document,getProfile(),{overwrite:false,isCurrent:()=>guard(token)});
          signature=observePage(scanPageFields());
          step.observation=signature;
          const missing = scanFormFields().filter(f => f.type !== 'file' && shouldFill(f) && unfilled(f) && !runMaterials[materialKind(f)]);
          const choices = missing.filter(f => f.type === 'combobox');
          if (choices.length) {
            // Closed menus lose scanned options. Re-discover cached choices
            // before retrying; query text alone still cannot count as selection.
            const queries = new Map(choices.map(f => [f.id,step.answers[f.id]?.value || detectAdapter().profileValue?.(f,getProfile())]).filter(([,value]) => typeof value === 'string' && value));
            await harvestComboboxOptions(choices, queries, { isCurrent: () => token === generation && session?.active });
            if (!guard(token)) return;
          }
          for (const field of normalizeFieldsForAI(missing)) {
            if (!field.ats?.canonicalKey || step.answers[field.fieldId]?.value !== '') continue;
            const refreshed = detectAdapter().resolveAnswer?.(field, getProfile(), {jobContext:session.job,allowSearch:false});
            if (refreshed?.value != null && refreshed.value !== '') step.answers[field.fieldId] = refreshed;
          }
          if (missing.length && !await applyAnswers(missing, Object.values(step.answers), token, signature)) return;
        }
        if (!checkPage(signature, token, 'fill completion')) return;
        if (!await settleFields(signature, token)) return;
        const late = scanFormFields().filter(f => !Object.hasOwn(step.questions, f.id));
        if (late.length) {
          if (step.lateRequests >= 2) { status('paused', 'Dynamic field limit reached (2/2). Inspect the page before resuming.'); return; }
          step.lateRequests++;
          saveSession(session);
          const targets = late.filter(f => f.type !== 'file' && shouldFill(f) && !runMaterials[materialKind(f)]);
          if (!await applyResumeUploads(late, token, signature)) return;
          if (targets.length) {
            const credits = formCreditBatch();
            const answers = await request(targets, { allowSearch: false }, token, signature, credits);
            if (!guard(token)) return;
            if (!answers.length) {
              await finishCredits(step, credits);
              throw new Error('AI returned no usable late-field answers. Resume to retry.');
            }
            for (const entry of answers) step.answers[entry.fieldId] = entry;
            for (const field of late) step.questions[field.id] = questionIdentity(field);
            saveSession(session);
            if (!await applyAnswers(targets, answers, token, signature, credits)) return;
            await finishCredits(step, credits);
            if (!guard(token)) return;
          }
          for (const field of late) step.questions[field.id] = questionIdentity(field);
          saveSession(session);
          continue;
        }
        let control = findContinue();
        const errors = validation(scanFormFields());
        if (errors.length) {
          if (await repair(errors, step, token, signature)) continue;
          for (const err of errors) {
            if (err.fieldId && results.get(err.fieldId)?.status !== 'verified') {
              results.set(err.fieldId, {
                status: 'failed',
                provenance: 'unresolved',
                value: '',
                inferred: false,
                source: 'validation',
                error: err.message || 'Required field missing or rejected.',
              });
            }
          }
          emit();
          return;
        }
        if (await attemptSubmit(token, step)) return;
        // A single-page application keeps its fields on the final page. It
        // becomes ready for review only after filling and validation finish.
        // Inspect all forward candidates so ambiguous Next controls still get
        // a navigation diagnostic rather than being mistaken for a final page.
        if (!inspectContinue().count) {
          const submit = inspectSubmit();
          if (submit.count) {
            if (submit.reason) status('paused', submit.reason);
            else status('review', 'Page filled. Review your answers, then submit the application.');
            return;
          }
        }
        if (!getSettings().autoContinue && !step.forceContinue) {
          step.reviewed = true;
          session.stepReview = true;
          saveSession(session);
          status('paused', 'Page filled. Auto Continue is off.');
          return;
        }
        const wasForced = Boolean(step.forceContinue);
        step.forceContinue = false;
        if (wasForced) {
          step.reviewed = true;
        }
        control = findContinue();
        if (control && isDisabled(control)) {
          const readiness = await waitForNavigation(signature, token, false);
          if (readiness === 'stopped') {
            if (token === generation && session.status === 'review' && getSettings().autoSubmit) await attemptSubmit(token, step);
            return;
          }
          if (readiness === 'changed' || readiness === 'validation') continue;
          if (readiness === 'timeout') { pauseDisabledButton(); return; }
          control = findContinue();
        }
        if (!control || isDisabled(control)) {
          if (await attemptSubmit(token, step)) return;
          status('paused', inspectContinue().reason);
          return;
        }
        if (!await settleFields(signature, token, 'before navigation')) return;
        control = findContinue();
        if (!control || isDisabled(control)) { status('paused', `Continue changed while preparing navigation. ${inspectContinue().reason}`); return; }
        if (step.clicks >= 3 || session.transitions >= 30) { status('paused', 'Navigation limit reached. Continue manually.'); return; }
        if (!guard(token)) return;
        step.clicks++;
        session.transitions++;
        session.pendingUrl = control.tagName === 'A' ? safeUrl(control.getAttribute('href')) : safeUrl(control.getAttribute('formaction') || control.form?.getAttribute('action') || window.location.href);
        session.pendingAt = Date.now();
        session.pendingStep = session.currentStep;
        status('running', 'Continuing; waiting for the next step.');
        bindTab(session);
        logger.info(`Navigation action: ${control.textContent?.trim() || control.value || 'Continue'}, path=${window.location.pathname}`);
        const navBaseline = platform.navigation.marker().id;
        control.click();
        const transition = await waitForNavigation(signature, token, true, navBaseline);
        if (transition === 'stopped') {
          if (token === generation && session.status === 'review' && getSettings().autoSubmit) await attemptSubmit(token, session.steps[session.currentStep]);
          return;
        }
        if (transition === 'changed') continue;
        session.pendingStep = '';
        session.pendingUrl = '';
        const rejected = inspectValidation(scanFormFields());
        if (rejected.length && await repair(rejected, step, token, signature)) continue;
        if (!session.active) return;
        if (isDisabled(findContinue())) { pauseDisabledButton(); return; }
        if (session.active) status('paused', 'Continue did not change the step. Check the page, then resume.');
        return;
      }
      status('paused', 'Workflow limit reached. Continue manually.');
    } catch (error) {
      if (token === generation && session) status('paused', `Workflow stopped: ${error.message}`);
    } finally { busy = false; if (!disposed) { if (pendingJob) updateJob(pendingJob); emit(); } }
  }
  return {
    setExternalFillActive(active) {
      externalFillActive = active;
      inactivePage = active || !session ? null : inactiveSnapshot();
      updateReviewTimer();
    },
    get session() { return session; },
    ensureSession(job) { if (!session) { session = createSession(job || captureJob()); emit(); } return session; },
    get busy() { return busy; },
    get stepReview() { return Boolean(session?.stepReview); },
    async initialize() {
      if (disposed || observer) return;
      observer = observeJobPage(document, schedule, { workflow: true });
      const restored = await restoreSession();
      if (disposed) return;
      session ||= restored;
      if (session && session.identityVersion !== 2) session = null;
      if (session) {
        bindTab(session);
        // restoreSession also approves bounded POST redirects between steps.
        session.currentUrl = window.location.href;
        if (session.job && session.job.applicationConfirmed === undefined && canRewriteApplication(document, session)) {
          session.job.applicationConfirmed = true;
          saveSession(session);
        }
      }
      if (session && pendingJob) updateJob(pendingJob);
      if (session?.active && platform.capabilities.materials) runMaterials = await snapshotMaterials(session, { resumeRun: true });
      if (disposed) return;
      if (session && compatibleSession() && session.active && session.pendingStep === session.currentStep && Date.now() - session.pendingAt < 120000) {
        const previous = session.steps[session.currentStep];
        const page = classifyPage();
        // A navigation recorded after the Continue click proves the step advanced,
        // even if this document's structure still resembles the previous step.
        const navigation = platform.navigation.marker();
        const navigatedSincePending = navigation.at > 0 && navigation.at >= (session.pendingAt || 0);
        if (previous && (['review', 'confirmation'].includes(page.type) || navigatedSincePending || comparePages(previous.observation, observePage(scanPageFields()), true) === 'changed')) {
          completeStep();
          session.stepReview = false;
          if (page.type === 'application') session.currentStep = '';
        }
      } else if (!session) {
        try {
          const job = captureJob();
          if (job?.pendingHydration) await job.pendingHydration;
          if (disposed) return;
          if (!session) session = createSession(job);
        } catch { /* Ignore early DOM access */ }
      }
      if (pendingJob) updateJob(pendingJob);
      if (session && !session.active) inactivePage = inactiveSnapshot();
      emit();
      updateReviewTimer();
      const edited = event => { if (!isKareerElement(event.target)) schedule(); };
      document.addEventListener('input', edited, true);
      document.addEventListener('change', edited, true);
      unsubscribeEdits = () => {
        document.removeEventListener('input', edited, true);
        document.removeEventListener('change', edited, true);
      };
      unsubscribeNavigation = platform.navigation.onChange(marker => {
        logger.info(`Navigation ${marker.kind} in frame ${marker.frameId}: ${marker.url}`);
        schedule();
      });
      if (session?.active) await tick();
    },
    updateJob,
    async start(job) {
      if (busy || disposed) return;
      generation++;
      const startGeneration = generation;
      if (job || !session) session = createSession(job || captureJob());
      if (session?.job?.pendingHydration) {
        await session.job.pendingHydration;
        if (disposed) return;
        saveSession(session);
        emit();
      }
      if (!compatibleSession()) return;
      if (answer === generateAutofillAnswers && platform.ai.status().mode === 'managed' && !hasAi()) await platform.ai.refresh().catch(() => {});
      if (platform.capabilities.materials) runMaterials = await snapshotMaterials(session, { persistRun: true });
      if (disposed || startGeneration !== generation) return;
      session.stepReview = false;
      session.quickFillCredits = null;
      const step = session.steps[session.currentStep];
      if (step) {
        if (session.reason?.includes('Primary request limit reached')) {
          step.requests = 0;
          step.primary = false;
        }
        if (step.frameUrl && step.primary) step.retryRequested = true;
      }
      session.errors = [];
      session.active = true;
      status('running', 'Starting application workflow.');
      await tick();
    },
    async submit() {
      if (busy || disposed || session?.status !== 'review') return;
      const token = ++generation;
      busy = true;
      session.active = true;
      try {
        if (session.frameOwner) await embeddedWorkflow(token, true);
        else await attemptSubmit(token, session.steps[session.currentStep], true);
      } catch (error) {
        if (token === generation) status('paused', `Submission failed: ${error.message}`);
      } finally { busy = false; emit(); }
    },
    async reviewFilledPage(entries, creditRecords = []) {
      if (busy || disposed || !session) return;
      const token = ++generation;
      busy = true;
      session.active = true;
      session.frameOwner = null;
      session.quickFillCredits = creditRecords.length ? { url: window.location.href, observation: observePage(scanPageFields()), creditRecords } : null;
      results.clear();
      for (const [id, result] of entries) results.set(id, result);
      try {
        const problem = await submissionProblem();
        if (token !== generation || !session.active) return;
        if (problem) status('paused', problem);
        else if (!await attemptSubmit(token, session.steps[session.currentStep])) status('review', 'Page filled. Review your answers, then submit the application.');
      } catch (error) {
        if (token === generation) status('paused', `Submission needs review: ${error.message}`);
      } finally { busy = false; emit(); }
    },
    async continueStep() {
      if (busy || !session) return;
      generation++;
      const continueGeneration = generation;
      if (platform.capabilities.materials) runMaterials = await snapshotMaterials(session, { persistRun: true });
      if (disposed || continueGeneration !== generation) return;
      session.stepReview = false;
      session.active = true;
      const current = session.steps[session.currentStep];
      if (current) current.forceContinue = true;
      saveSession(session);
      status('running', 'Advancing to next step.');
      await tick();
    },
    reset() {
      if (busy) this.pause(false);
      results.clear();
      if (session) {
        session.errors = [];
        session.active = false;
        session.stepReview = false;
        session.status = 'idle';
        if (session.materialRunRef && platform.capabilities.materials) void platform.materials.request('endRun', { sessionId: session.id, runRef: session.materialRunRef }).catch(() => {});
        session.reason = '';
        session.quickFillCredits = null;
        const current = session.steps[session.currentStep];
        if (current) {
          current.primary = false;
          current.requests = 0;
          current.repairs = 0;
          current.lateRequests = 0;
          current.clicks = 0;
          current.answers = {};
          current.creditRecords = [];
        }
        saveSession(session);
      }
      emit();
    },
    pause(userInitiated = true, reason = 'Paused by user.') {
      generation++;
      if (session?.frameOwner) void platform.frames.command(session.frameOwner.frameId,{action:'cancel'}).catch(()=>{});
      clearTimeout(timer);
      timer = null;
      cancelDelay?.();
      busy = false;
      if (userInitiated && session) status('paused', reason);
    },
    tick,
    destroy(pauseReason) {
      disposed = true; pendingJob = null; generation++;
      if (pauseReason && session?.active) status('paused', pauseReason);
      if (session?.frameOwner) void platform.frames.command(session.frameOwner.frameId,{action:'cancel'}).catch(()=>{});
      clearTimeout(timer); cancelDelay?.(); clearTimeout(reviewTimer); observer?.disconnect(); unsubscribeNavigation?.(); unsubscribeEdits?.();
    },
  };
}
