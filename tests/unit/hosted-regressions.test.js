import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { adapterById as adapter } from '../../src/core/adapters/index.js';
import { inspectSubmit } from '../../src/core/navigation.js';
import { captureJob, isJobPage } from '../../src/core/jobs.js';
import { verifyField } from '../../src/core/fields/verify.js';
import { fillField } from '../../src/core/fields/fillers.js';

function page(url, html) {
  const dom = new JSDOM(html, { url, pretendToBeVisual: true });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.CSS = { escape: value => String(value) };
  globalThis.MouseEvent = dom.window.MouseEvent;
  return dom.window.document;
}

test('Recruitee uses its form submit button even when another widget says Submit', () => {
  const doc = page('https://sample.recruitee.com/o/engineer/c/new', `
    <button type="button">Submit</button>
    <form id="offer-application-form">
      <input name="candidate.name"><button id="submit-application-form-button" type="submit">Send</button>
    </form>`);
  assert.equal(inspectSubmit(doc).control?.id, 'submit-application-form-button');
});

test('Personio maps the live native availability-date input to the saved start date', () => {
  const doc = page('https://sample.jobs.personio.com/job/2460369/apply?language=en', `
    <form><input id="field-first_name"><input id="field-email">
      <label for="available">What is your earliest possible start date?</label>
      <input type="date" id="available" name="custom_attribute_5219600">
    </form>`);
  const field = { type: 'text', ...adapter('personio').fieldMetadata(doc.querySelector('#available')) };
  assert.equal(adapter('personio').resolveAnswer(field, { startDate: '2027-01-15' })?.value, '2027-01-15');
});

test('Workable verifies the committed date and rejects invalid dates or stale attributes', async () => {
  const doc = page('https://apply.workable.com/fixture/j/123/apply', `
    <form data-ui="application-form"><label>
      <strong id="availability-label">When would you be available to begin work?</strong>
      <div class="react-datepicker__input-container">
        <input id="available" type="text" placeholder="MM/DD/YYYY" aria-labelledby="availability-label" value="02/29/2028">
      </div>
    </label></form>`);
  const input = doc.querySelector('#available');
  const workable = adapter('workable');
  const field = { element: input, type: 'text', ...workable.fieldMetadata(input) };
  assert.equal(workable.resolveAnswer(field, { startDate: '2028-02-29' })?.value, '2028-02-29');
  assert.equal((await verifyField(field, '2028-02-29')).verified, true);
  assert.equal((await verifyField(field, '2/29/2028')).verified, true);
  input.value = '02/29/2027';
  assert.equal((await verifyField(field, '2027-02-29')).verified, false);
  input.value = '';
  assert.equal((await verifyField(field, '02/29/2028')).verified, false);
});

test('Breezy verifies only valid full dates that remain in the native date control', async () => {
  const doc = page('https://sample.breezy.hr/p/example/apply', `
    <form ng-controller="FormWithQuestionnaireCtrl"><ul>
      <li ng-repeat="candidatePosition in candidate.work_history">
        <span class="date-label">Start date</span>
        <input type="date" ng-model="candidatePosition.date_start" placeholder="Company" value="2024-03">
      </li>
    </ul></form>`);
  const element = doc.querySelector('input');
  const field = { element, type: 'text', ...adapter('breezy').fieldMetadata(element) };
  assert.equal(element.value, '');
  assert.equal((await verifyField(field, '2024-03')).verified, false);
  assert.equal(field.label, 'Start date');
  assert.equal(await fillField(field, '3/15/2024'), true);
  assert.equal(element.value, '2024-03-15');
  assert.equal((await verifyField(field, '2024-03-15')).verified, true);
  assert.equal(await fillField(field, '2024-03'), false);
  assert.equal(element.value, '2024-03-15');
  element.value = '';
  assert.equal((await verifyField(field, '2024-03-15')).verified, false);
});

test('hosted posting context uses the posting URL, not the application questionnaire', async t => {
  const doc = page('https://ats.rippling.com/acme/jobs/example/apply', `
    <main><h1>Application: Engineer</h1><form><label>Tell us about your experience</label>
      <input data-input="first_name"><input data-input="email"></form></main>`);
  const fetch = t.mock.method(globalThis, 'fetch', async () => ({
    ok: true,
    text: async () => `<script type="application/json" id="__NEXT_DATA__">${JSON.stringify({
      props: { pageProps: { apiData: { jobPost: { name: 'Engineer', description: '<p>Build safe systems.</p>', companyName: 'Acme' } } } },
    })}</script>`,
  }));
  const job = captureJob(doc);
  assert.equal(job.title, 'Engineer');
  assert.equal(job.description, '');
  assert.equal(job.listingUrl, 'https://ats.rippling.com/acme/jobs/example');
  assert.equal(job.applicationUrl, doc.location.href);
  await job.pendingHydration;
  assert.equal(fetch.mock.calls[0].arguments[0], job.listingUrl);
  assert.equal(job.company, 'Acme');
  assert.equal(job.description, 'Build safe systems.');
});

test('Rippling verifies the accepted chip after its input clears, without counting progress or failure', () => {
  const doc = page('https://ats.rippling.com/acme/jobs/example/apply', `
    <label data-testid="resume"><input type="file" data-testid="input-resume">
      <div data-testid="chip"><div role="button" aria-label="Preview file : casey-resu...pdf"></div></div>
      <div role="progressbar"></div>
    </label>`);
  const rippling = adapter('rippling');
  const input = doc.querySelector('input');
  rippling.recordUpload(input, 'casey-resume.pdf');
  assert.equal(rippling.uploadState(input).accepted, false);
  doc.querySelector('[role=progressbar]').remove();
  assert.deepEqual(rippling.uploadState(input), { accepted: true, busy: false, name: 'casey-resume.pdf' });
  input.parentElement.setAttribute('aria-invalid', 'true');
  assert.equal(rippling.uploadState(input).accepted, false);
});

test('Rippling keeps a primary Pebble combobox and ignores an unowned search input', () => {
  const doc = page('https://ats.rippling.com/acme/jobs/example/apply', `
    <form><div data-testid="field"><div data-testid="select-controller">
      <input id="owned" data-input="select-search-input" data-pebble-searchable-select role="combobox">
    </div><ul role="listbox"><li data-selectable="true">Yes</li></ul></div>
    <input id="unowned" data-input="select-search-input" role="combobox"></form>`);
  assert.equal(adapter('rippling').excludeField(doc.querySelector('#owned')), false);
  assert.equal(adapter('rippling').excludeField(doc.querySelector('#unowned')), true);
  assert.equal(adapter('rippling').comboboxMenus(doc.querySelector('#owned'))?.[0]?.role, 'listbox');
});

test('Teamtailor uses the committed place ID and keeps the saved phone text', () => {
  const doc = page('https://sample.teamtailor.com/jobs/1-engineer/applications/new', `
    <form id="job-application-form" data-controller="careersite--form">
      <input name="candidate[phone]" type="tel">
      <div data-controller="forms--inputs--location">
        <input id="candidate_location" name="candidate[location][query]" value="Toronto">
        <input id="candidate_place_id" type="hidden" value="">
      </div>
    </form>`);
  const teamtailor = adapter('teamtailor');
  const input = doc.querySelector('#candidate_location');
  assert.deepEqual(teamtailor.readComboboxSelection?.(input), []);
  doc.querySelector('#candidate_place_id').value = 'place-123';
  assert.deepEqual(teamtailor.readComboboxSelection?.(input), ['Toronto']);
  const field = teamtailor.fieldMetadata(doc.querySelector('input[type=tel]'));
  assert.equal(teamtailor.profileValue(field, { phone: '416 555 0123', phoneCountry: 'CA' }), '416 555 0123');
});

test('ClearCompany binds file slots by their labels without taking supporting documents', () => {
  const doc = page('https://sample.clearcompany.com/careers/jobs/example/apply', `
    <div class="form-page-holder"><form class="section-form" role="form">
      <div class="file-field"><div class="form-field"><div class="field-name">Cover Letter</div><input id="upload1" type="file"></div></div>
      <div class="file-field"><div class="form-field"><div class="field-name">Supporting documents</div><input id="upload2" type="file"></div></div>
    </form></div>`);
  assert.equal(adapter('clearcompany').fieldMetadata(doc.querySelector('#upload1')).ats.canonicalKey, 'coverLetter');
  assert.equal(adapter('clearcompany').fieldMetadata(doc.querySelector('#upload2')).ats.canonicalKey, '');
});

test('ClearCompany carries the exact posting context across its listing and application hosts', async t => {
  const id = '5ca27333-b174-736e-dec4-433ea82b0469';
  const listing = page(`https://apply.clearcompany.com/fixture?jobId=${id}`, `
    <meta property="og:title" content="Custodian at Fixture Company">
    <meta property="og:description" content="Short summary.">
    <script data-site-id="fixture" src="https://careers-content.clearcompany.com/js/v1/career-site.js"></script>
    <div class="cc-job-description-text">Maintain facilities.</div>`);
  assert.equal(isJobPage(listing), true);
  const previous = captureJob(listing);
  assert.equal(previous.title, 'Custodian');
  assert.equal(previous.company, 'Fixture Company');
  const doc = page(`https://fixture.clearcompany.com/careers/jobs/${id}/apply`, `
    <title>Apply for a job at Fixture Company</title>
    <div class="js-apply-header-message"><p>Custodian</p></div>
    <form><label>Phone number</label><input type="tel"></form>`);
  t.mock.method(globalThis, 'fetch', async () => ({ ok: false, status: 404 }));
  const job = captureJob(doc);
  await job.pendingHydration;
  assert.equal(job.title, 'Custodian');
  assert.equal(job.company, 'Fixture Company');
  assert.equal(job.description, 'Maintain facilities.');
  assert.equal(job.listingUrl, previous.listingUrl);
});

test('Pinpoint maps the dedicated phone input without depending on its label', () => {
  const doc = page('https://fixture.pinpointhq.com/postings/123/applications/new', `
    <form id="application-form"><input id="application_form_application_phone" type="tel" aria-label="Telephone"></form>`);
  const pinpoint = adapter('pinpoint');
  const field = { type: 'tel', ...pinpoint.fieldMetadata(doc.querySelector('input')) };
  assert.equal(pinpoint.resolveAnswer(field, { phone: '+14165550123' })?.value, '+14165550123');
});

test('Breezy HR binds parsed education and adds only a missing saved school', async () => {
  const doc = page('https://fixture.breezy.hr/p/123-engineer/apply', `
    <div class="application-form"><form ng-submit="apply()"><div class="section">
      <ul><li ng-repeat="candidateSchool in candidate.schools">
        <input ng-model="candidateSchool.school_name" value="Parsed University">
        <textarea ng-model="candidateSchool.summary"></textarea>
      </li></ul>
      <div class="section-footer"><a href="" ng-click="addEducation()">Add Education</a></div>
    </div></form></div>`);
  const breezy = adapter('breezy');
  assert.equal(breezy.detect(doc.location, doc), true);
  const list = doc.querySelector('ul');
  doc.querySelector('a').addEventListener('click', () => {
    list.insertAdjacentHTML('beforeend', `<li ng-repeat="candidateSchool in candidate.schools">
      <input ng-model="candidateSchool.school_name">
      <input ng-model="candidateSchool.date_start" type="date">
    </li>`);
  });
  const records = [
    { id: 'parsed', institution: 'Parsed University', degree: 'B.Sc.' },
    { id: 'new', institution: 'Fixture College', startDate: '2023-05-12' },
  ];
  await breezy.prepareSections(doc, { education: records });
  assert.equal(list.children.length, 2);
  const parsed = breezy.fieldMetadata(list.querySelector('textarea'));
  assert.equal(parsed.ats.record.id, 'parsed');
  assert.equal(breezy.profileValue(parsed, {}), 'B.Sc.');
  const date = breezy.fieldMetadata(list.querySelector('input[type=date]'));
  assert.equal(date.ats.record.id, 'new');
  assert.equal(breezy.profileValue(date, {}), '2023-05-12');
  await breezy.prepareSections(doc, { education: records });
  assert.equal(list.children.length, 2);
});
