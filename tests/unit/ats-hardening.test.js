import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { scanFormFields, harvestComboboxOptions, refreshField } from '../../src/core/fields/scanner.js';
import { normalizeFieldsForAI } from '../../src/core/fields/normalize.js';
import { fillField } from '../../src/core/fields/fillers.js';
import { verifyField } from '../../src/core/fields/verify.js';
import { readComboboxSelection, setComboboxSearch, waitForComboboxOptions, discoverComboboxOptions, openCombobox } from '../../src/core/fields/combobox.js';
import { saveProfile, saveApiKey } from '../../src/core/storage.js';
import { generateAutofillAnswers } from '../../src/core/ai.js';
import { createFieldAgent } from '../../src/core/agent.js';
import { inspectValidation } from '../../src/core/validation.js';
import { isResumeField } from '../../src/core/resume.js';
import { materialKind } from '../../src/core/materials.js';
import { createApplicationEngine } from '../../src/core/application.js';

let dom;
function attachDom(html, url) {
  dom = new JSDOM(html, { url, runScripts: 'dangerously', pretendToBeVisual: true });
  for (const key of ['window', 'document', 'location', 'HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'HTMLSelectElement', 'Element', 'Event', 'KeyboardEvent', 'MouseEvent', 'MutationObserver']) globalThis[key] = dom.window[key];
  globalThis.CSS = { escape: value => value };
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => 200 });
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => 20 });
  HTMLElement.prototype.scrollIntoView = () => {};
  const values = new Map();
  globalThis.GM_getValue = (key, fallback) => values.has(key) ? values.get(key) : fallback;
  globalThis.GM_setValue = (key, value) => values.set(key, structuredClone(value));
  saveProfile({ location: 'Toronto, Ontario, Canada', linkedin: 'https://linkedin.com/in/example', pronouns: 'He/him' });
  saveApiKey('test-key');
}

function boot(ats) {
  attachDom(
    readFileSync(new URL(`../../fixtures/${ats}-hardening-fixture.html`, import.meta.url), 'utf8'),
    `https://jobs.${ats === 'lever' ? 'lever.co' : 'ashbyhq.com'}/example/apply`,
  );
}

function bootGreenhouseJobBoards() {
  attachDom(
    readFileSync(new URL('../../fixtures/greenhouse-job-boards-fixture.html', import.meta.url), 'utf8'),
    'https://job-boards.greenhouse.io/smartsheet/jobs/8108099',
  );
}
afterEach(() => dom?.window.close());

test('Greenhouse React-select options are not filtered as Places suggestions', async () => {
  boot('ashby');
  document.body.innerHTML = '<form id="application_form"><div class="field"><input role="combobox" aria-controls="choices"><div id="choices" role="listbox"><div role="option">Canada</div></div></div></form>';
  // Greenhouse detection wins over Ashby markup in this fixture.
  const input = document.querySelector('[role=combobox]');
  assert.deepEqual(discoverComboboxOptions(input).map(o => o.textContent), ['Canada']);
});

test('Ashby opens the unlabeled sibling toggle even when its owned menu is hidden', async () => {
  boot('ashby');
  document.querySelector('main').innerHTML = '<fieldset><label class="ashby-application-form-question-title" for="source">What brought you to this job posting</label><div class="_inputContainer_d7ago_28"><input class="ashby-application-form-input-autocomplete" role="combobox" aria-expanded="false" aria-controls="source-menu"><button class="_toggleButton_d7ago_32"></button></div></fieldset><div id="source-menu" role="listbox" hidden><div role="option">Other</div></div>';
  const input = document.querySelector('[role=combobox]');
  document.querySelector('button').onclick = () => { document.querySelector('#source-menu').hidden = false; input.setAttribute('aria-expanded', 'true'); };
  await openCombobox(input);
  assert.equal(input.getAttribute('aria-expanded'), 'true');
  assert.deepEqual(discoverComboboxOptions(input).map(o => o.textContent), ['Other']);
});

test('Lever custom questions retain their real labels and pronouns have one identity', () => {
  boot('lever');
  const fields = scanFormFields();
  for (const label of ['Where do you live? (City and State/Province)', 'What is your desired total compensation range for this role?', 'LinkedIn Link', 'Pronouns']) assert.ok(fields.some(f => f.label === label), label);
  assert.equal(new Set(fields.map(f => f.id)).size, fields.length);
  const pronouns = fields.filter(f => f.label === 'Pronouns');
  assert.equal(pronouns.length, 1);
  assert.equal(pronouns[0].type, 'radio');
  assert.equal(pronouns[0].options.length, 11);
});

test('Lever location searches on keydown and commits the real backing location', async () => {
  boot('lever');
  const field = scanFormFields().find(f => f.type === 'combobox');
  await harvestComboboxOptions([field]);
  assert.deepEqual(field.options.map(o => o.label), ['Toronto, ON, CAN']);
  assert.equal(await fillField(field, 'Toronto, ON, CAN'), true);
  assert.equal(JSON.parse(document.querySelector('[name=selectedLocation]').value).name, 'Toronto, ON, CAN');
  assert.equal((await verifyField(field, 'Toronto, ON, CAN')).verified, true);
  document.querySelector('[name=selectedLocation]').value = '';
  assert.deepEqual(readComboboxSelection(field.element), []);
});

test('Lever pronouns clear siblings and custom mode reflects explicit profile only', async () => {
  boot('lever');
  const field = scanFormFields().find(f => f.label === 'Pronouns');
  assert.ok(field);
  document.querySelectorAll('.standardPronounsOption').forEach(el => { el.checked = true; });
  assert.equal(await fillField(field, 'He/him'), true);
  assert.equal(document.querySelectorAll('#candidatePronounsCheckboxes input:checked').length, 1);
  assert.equal((await verifyField(field, 'She/her')).verified, false);
  saveProfile({ pronouns: 'ze/zir' });
  const custom = scanFormFields().find(f => f.label === 'Pronouns');
  assert.ok(custom.options.some(o => o.label === 'ze/zir'));
  assert.equal(await fillField(custom, 'ze/zir'), true);
  assert.equal(document.querySelector('#customPronounsTextField').value, 'ze/zir');
  assert.equal((await verifyField(custom, 'ze/zir')).verified, true);
});

test('Ashby yes/no is a required single choice with unanswered distinct from No', async () => {
  boot('ashby');
  let fields = scanFormFields();
  const field = fields.find(f => f.id === 'authorization');
  assert.ok(field);
  assert.equal(field.type, 'radio');
  assert.equal(field.required, true);
  assert.match(field.label, /legally authorized/);
  assert.equal(field.currentValue, '');
  assert.equal(fields.some(f => f.element.matches('.ashby-application-form-input-yesno input')), false);
  assert.equal(fields.some(f => f.label === 'Option'), false);
  assert.equal(await fillField(field, 'No'), true);
  assert.equal((await verifyField(field, 'No')).verified, true);
  assert.equal((await verifyField(field, 'Yes')).verified, false);
  fields = scanFormFields();
  assert.equal(fields.find(f => f.id === 'authorization').currentValue, 'No');
  assert.equal(document.body.dataset.submissions, '0');
});

test('Ashby search text is not committed and IDs come from the owning field', async () => {
  boot('ashby');
  const fields = scanFormFields();
  const field = fields.find(f => f.id === '_systemfield_location');
  assert.ok(field);
  assert.equal(field.required, true);
  setComboboxSearch(field.element, 'Toronto');
  assert.deepEqual(readComboboxSelection(field.element), []);
  await harvestComboboxOptions([field]);
  assert.equal(field.element.value, '');
  assert.equal(await fillField(field, 'Toronto, ON, CAN'), true);
  assert.equal(document.body.dataset.acceptedLocation, 'Toronto, ON, CAN');
  assert.equal((await verifyField(field, 'Toronto, ON, CAN')).verified, true);
});

test('correct questions reach AI and explicit short profile answers replace irrelevant prose', async () => {
  boot('lever');
  let sent = [];
  globalThis.GM_xmlhttpRequest = options => {
    const content = JSON.parse(JSON.parse(options.data).messages.at(-1).content);
    if (content.fieldsToFill) {
      sent.push(...content.fieldsToFill);
      options.onload({ status: 200, responseText: JSON.stringify({ choices: [{ message: { content: JSON.stringify({ answers: content.fieldsToFill.map(f => ({ fieldId: f.fieldId, value: 'An unrelated paragraph about my experience.' })) }) } }] }) });
    } else if (content.answersToEdit) {
      options.onload({ status: 200, responseText: JSON.stringify({ choices: [{ message: { content: JSON.stringify({ answers: content.answersToEdit }) } }] }) });
    }
  };
  const fields = normalizeFieldsForAI(scanFormFields().filter(f => f.type !== 'combobox'));
  const { answers } = await generateAutofillAnswers(fields);
  for (const [label, expected] of [['Where do you live? (City and State/Province)', 'Toronto, Ontario, Canada'], ['LinkedIn Link', 'https://linkedin.com/in/example'], ['Pronouns', 'He/him']]) {
    const field = fields.find(f => f.label === label);
    assert.ok(field, label);
    assert.equal(answers.find(a => a.fieldId === field.fieldId)?.value, expected);
  }
});

test('generic AI answers cannot override their AI source metadata', async () => {
  attachDom('<form></form>', 'https://example.com/apply');
  globalThis.GM_xmlhttpRequest = options => {
    options.onload({
      status: 200,
      responseText: JSON.stringify({
        choices: [{ message: { content: JSON.stringify({
          answers: [{ fieldId: 'framework', value: 'React', inferred: true, provenance: 'inferred', source: 'profile' }],
        }) } }],
      }),
    });
  };

  const { answers } = await generateAutofillAnswers([{
    fieldId: 'framework',
    type: 'text',
    label: 'Preferred JavaScript framework',
    required: true,
    currentValue: '',
    isAlreadyFilled: false,
  }]);

  assert.equal(answers[0].source, 'ai');
});

test('frame agent fills separate questions sharing an HTML ID', async () => {
  boot('lever');
  document.querySelector('main').innerHTML = '<label>First<input id="duplicate"></label><label>Second<input id="duplicate"></label>';
  const agent = createFieldAgent();
  const scanned = await agent.handle({ action: 'scan' });
  assert.equal(scanned.fields.length, 2);
  assert.equal(new Set(scanned.fields.map(field => field.fieldId)).size, 2);
  const filled = await agent.handle({ action: 'fill', answers: scanned.fields.map((field, index) => ({ fieldId: field.fieldId, value: index ? 'Second answer' : 'First answer' })) });
  assert.equal(filled.results.every(result => result.status === 'verified'), true);
  assert.deepEqual([...document.querySelectorAll('input')].map(input => input.value), ['First answer', 'Second answer']);
});

test('native choices reject partial matches and verification checks the requested option', async () => {
  boot('lever');
  document.querySelector('main').innerHTML = '<label>Choice<select id="choice"><option value="">Choose</option><option value="a">Alpha</option><option value="b">Alphabet</option></select></label>';
  const [field] = scanFormFields();
  assert.equal(await fillField(field, 'Alph'), false);
  assert.equal(await fillField(field, 'Alpha'), true);
  assert.equal((await verifyField(field, 'Alphabet')).verified, false);
});

test('Ashby committed No passes required validation and ordinary checkbox IDs stay distinct', async () => {
  boot('ashby');
  const field = scanFormFields().find(f => f.id === 'authorization');
  await fillField(field, 'No');
  const scanned = scanFormFields();
  assert.deepEqual(scanned.filter(f => f.ats?.canonicalKey === 'work_auth').map(f => [f.id, f.currentValue]), [['authorization', 'No']]);
  assert.equal(inspectValidation(scanFormFields()).filter(e => e.fieldId === 'authorization').length, 0);
  document.querySelector('main').insertAdjacentHTML('beforeend', '<div class="ashby-application-form-field-entry" data-field-path="interests"><label class="ashby-application-form-question-title">Interests</label><label><input type="checkbox" id="interest-a">A</label><label><input type="checkbox" id="interest-b">B</label></div>');
  const fields = scanFormFields().filter(f => f.type === 'checkbox');
  assert.deepEqual(fields.map(f => f.id), ['interest-a', 'interest-b']);
  assert.deepEqual(fields.map(f => f.label), ['A', 'B']);
});

test('existing Ashby input is preserved without falsely verifying it as committed', async () => {
  boot('ashby');
  const input = document.querySelector('[role=combobox]');
  input.value = 'Ottawa, Ontario, Canada';
  const result = await createFieldAgent().handle({ action: 'scan' });
  assert.equal(result.fields.some(f => f.fieldId === '_systemfield_location'), false);
  assert.equal(input.value, 'Ottawa, Ontario, Canada');
  assert.deepEqual(readComboboxSelection(input), []);
});

test('frame rerender replaces group option nodes and changed questions reject stale answers', async () => {
  boot('ashby');
  document.querySelector('[role=combobox]').closest('.ashby-application-form-field-entry').remove();
  const agent = createFieldAgent();
  await agent.handle({ action: 'scan' });
  const original = document.querySelector('.ashby-application-form-input-yesno');
  const replacement = original.cloneNode(true);
  original.replaceWith(replacement);
  replacement.querySelectorAll('button').forEach(button => button.addEventListener('click', () => replacement.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed',String(b === button)))));
  const { results } = await agent.handle({ action: 'fill', answers: [{ fieldId: 'authorization', value: 'No' }] });
  assert.equal(results[0].status, 'verified');
  replacement.parentElement.querySelector('label').textContent = 'Different question';
  const changed = await agent.handle({ action: 'fill', answers: [{ fieldId: 'authorization', value: 'Yes' }] });
  assert.equal(changed.results[0].status, 'failed');
  assert.equal(replacement.querySelector('[data-option=no]').getAttribute('aria-pressed'), 'true');
});

test('Lever does not accept old suggestions before its debounced result refresh', async () => {
  boot('lever');
  const input = document.querySelector('.location-input');
  document.querySelector('.dropdown-container').style.display = 'block';
  document.querySelector('.dropdown-results').innerHTML = '<div class="dropdown-location">Toronto, ON, CAN</div>';
  setComboboxSearch(input, 'Toronto');
  assert.deepEqual(await waitForComboboxOptions(input, 350), []);
  input.value = 'Ottawa';
  assert.deepEqual(await waitForComboboxOptions(input, 100), []);
  assert.equal(input.value, 'Ottawa');
});

test('Greenhouse job-boards Select... placeholder is not a field description', () => {
  bootGreenhouseJobBoards();
  const field = scanFormFields().find(f => f.id === '326');
  assert.ok(field);
  assert.equal(field.type, 'combobox');
  assert.equal(field.description, '');
  assert.equal(scanFormFields().some(f => f.element.getAttribute('aria-hidden') === 'true'), false);
});

test('Greenhouse job-boards multi-select stays verified after the placeholder drops', async () => {
  bootGreenhouseJobBoards();
  const field = scanFormFields().find(f => f.id === '326');
  await harvestComboboxOptions([field]);
  assert.deepEqual(field.options.map(o => o.label), ['Male', 'Female', "I don't wish to answer"]);
  assert.equal(await fillField(field, 'Male'), true);
  refreshField(field);
  assert.equal((await verifyField(field, 'Male')).verified, true);
  assert.equal(document.body.getAttribute('data-326'), 'Male');
  assert.match(field.element.closest('.select-shell').innerHTML, /select__multi-value__label/);
});

test('Greenhouse Location (City) typeahead harvests by typing the profile city', async () => {
  bootGreenhouseJobBoards();
  const field = scanFormFields().find(f => f.id === 'candidate-location');
  assert.ok(field);
  assert.equal(field.type, 'combobox');
  await harvestComboboxOptions([field]);
  assert.deepEqual(field.options.map(o => o.label), ['Toronto, Ontario, Canada']);
  assert.equal(await fillField(field, 'Toronto, Ontario, Canada'), true);
  refreshField(field);
  assert.equal((await verifyField(field, 'Toronto, Ontario, Canada')).verified, true);
  assert.equal(document.body.getAttribute('data-candidate-location'), 'Toronto, Ontario, Canada');
});

test('unset pronouns use contextual AI and partial native options are rejected at AI boundary', async () => {
  boot('lever');
  saveProfile({ pronouns: '', applicantNotes: 'Use he/him pronouns.' });
  globalThis.GM_xmlhttpRequest = options => options.onload({ status: 200, responseText: JSON.stringify({ choices: [{ message: { content: JSON.stringify({ answers: [{ fieldId: 'candidatePronounsCheckboxes', value: 'He/him' }, { fieldId: 'select', value: 'Alph' }] }) } }] }) });
  const pronouns = normalizeFieldsForAI(scanFormFields().filter(f => f.label === 'Pronouns'));
  const { answers } = await generateAutofillAnswers([...pronouns, { fieldId: 'select', type: 'select', label: 'Choice', options: [{ value: 'alpha', label: 'Alpha' }] }]);
  assert.equal(answers.find(a => a.fieldId === 'candidatePronounsCheckboxes').value, 'He/him');
  assert.equal(answers.find(a => a.fieldId === 'candidatePronounsCheckboxes').source, 'ai');
  assert.equal(answers.some(a => a.fieldId === 'select'), false);
});

test('Ashby and Lever choice groups preserve chronological DOM document order', () => {
  boot('ashby');
  const ashbyFields = scanFormFields();
  const ashbyLabels = ashbyFields.map(f => f.label || f.id);
  assert.equal(ashbyLabels[0], 'Full Name');
  assert.equal(ashbyLabels[1], 'Current Location');
  assert.match(ashbyLabels[2], /legally authorized/i);

  boot('lever');
  const leverFields = scanFormFields();
  const leverLabels = leverFields.map(f => f.label || f.id);
  assert.equal(leverLabels[0], 'Full name');
  assert.equal(leverLabels[1], 'Pronouns');
});

test('captured ClearCompany fixture resolves all fields and human radio group labels', () => {
  const html = readFileSync('./fixtures/brim.clearcompany.com-2026-10-07-21-51.html', 'utf8');
  attachDom(html, 'https://brim.clearcompany.com/careers/jobs/840641b6-dd54-c100-145d-58d344e979bb/apply/0ddf36e7-e0fd-b520-76ca-ed43a270393c');
  const fields = scanFormFields(dom.window.document);
  assert.equal(fields.length, 32);
  const labels = fields.map(f => f.label.replace(/\s*\*$/, ''));
  const firstName = fields.find(f => f.label === 'First Name');
  assert.equal(firstName.ats.canonicalKey, 'first_name');
  assert.equal(firstName.ats.adapter, 'clearcompany');
  assert.ok(labels.includes('City'));
  assert.ok(labels.includes('Type'));
  assert.ok(labels.includes('Did you Graduate?'));
  assert.ok(labels.includes('Are you legally eligible to work in the US or [REDACTED]?'));
  assert.ok(labels.includes('I Agree'));
});

test('ClearCompany explicit resume target recognizes a labeled file input only', () => {
  attachDom('<div class="form-page-holder"><form class="section-form" role="form"><div class="form-field"><label for="generated-id">Resume</label><input id="generated-id" name="generated-name" type="file"></div><div class="form-field"><label for="other-file">Additional document</label><input id="other-file" name="other-generated-name" type="file"></div></form></div>', 'https://brim.clearcompany.com/careers/jobs/example/apply');
  const files = scanFormFields(dom.window.document).filter(field => field.type === 'file');
  const resume = files.find(field => field.label === 'Resume');
  const attachment = files.find(field => field.label === 'Additional document');
  assert.ok(resume);
  assert.equal(resume.ats.adapter, 'clearcompany');
  assert.equal(resume.ats.canonicalKey, 'resume');
  assert.equal(isResumeField(resume, files), true);
  assert.equal(materialKind(resume, files), 'resume');
  assert.equal(isResumeField(attachment, files), false);
  assert.equal(materialKind(attachment, files), null);
});

test('captured SmartRecruiters fixture resolves custom elements, ignores avatar for resume, and extracts consent label', () => {
  const html = readFileSync('./fixtures/jobs.smartrecruiters.com-2026-10-07-21-49.html', 'utf8');
  attachDom(html, 'https://jobs.smartrecruiters.com/oneclick-ui/company/HextomInc/publication/5dfa4b27-4c3b-4e6d-8586-6210e032a9ae');
  const fields = scanFormFields(dom.window.document);
  assert.equal(fields.length, 14);
  const allFiles = fields.filter(f => f.type === 'file');

  const avatarField = fields.find(f => f.label.includes('Upload profile image'));
  assert.ok(avatarField);
  assert.equal(isResumeField(avatarField, allFiles), false);

  assert.equal(fields.some(f => f.id === 'apply-with-resume-container'), false, 'the resume parser is never scanned');

  const resumeField = fields.find(f => f.id === 'resume-upload');
  assert.ok(resumeField);
  assert.equal(isResumeField(resumeField, allFiles), true, 'the Resume widget is the resume target');

  const consentField = fields.find(f => f.id === 'noPolicy');
  assert.ok(consentField);
  assert.match(consentField.label, /processing of your personal data/i);
});

test('pause by user is only set when pause is userInitiated', async () => {
  attachDom('<div><input id="test"></div>', 'https://example.com');
  const engine = createApplicationEngine({ answer: async () => ({ answers: [] }) });
  await engine.initialize();
  // Internal engine pause / reset must not set 'Paused by user.'
  engine.pause(false);
  assert.notEqual(engine.session?.reason, 'Paused by user.');
  engine.reset();
  assert.notEqual(engine.session?.reason, 'Paused by user.');

  // When active session exists, only user initiated pause sets 'Paused by user.'
  const startPromise = engine.start({ id: 'job-1', title: 'Test Job' });
  engine.pause(true);
  await startPromise;
  assert.equal(engine.session?.status, 'paused');
  assert.equal(engine.session?.reason, 'Paused by user.');
  engine.destroy();
});

