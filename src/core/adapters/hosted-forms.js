import { applicationAnswer, applicationMetadata, applicationOptionMatches, applicationProfileValue, applicationUploadState, canonicalField } from './application-fields.js';
import { prepareApplicationSections } from './application-sections.js';
import { cleanText } from '../fields/labels.js';
import { isVisible } from '../pageClassifier.js';
import { waitForResumeParsing } from '../resume.js';
import { genericAdapter } from './generic.js';

const RIPPLING_FIELD = '[data-testid="field"]';
const RIPPLING_LOCATION = '[data-testid="location"] input[aria-autocomplete="list"]';
const RIPPLING_UPLOAD = 'label[data-testid="resume"], label[data-testid="cover_letter"]';
const ripplingDeliveredFiles = new WeakMap();
const TEAMTAILOR_LOCATION = 'input[name="candidate[location][query]"]';
const breezyRows = 'li[ng-repeat*="candidatePosition"], li[ng-repeat*="candidateSchool"]';
const breezySections = [
  { section: '.section:has(> .section-footer > a[ng-click*="addPosition"])', row: 'li[ng-repeat*="candidatePosition"]', add: 'a[ng-click*="addPosition"]', records: 'workExperiences', identity: ['company', 'title'], allowPrimaryMatch: false },
  { section: '.section:has(> .section-footer > a[ng-click*="addEducation"])', row: 'li[ng-repeat*="candidateSchool"]', add: 'a[ng-click*="addEducation"]', records: 'education', identity: ['institution', 'degree'] },
];

// These hosted forms use the shared field writer. The adapter owns form and
// upload discovery so a search box or unrelated attachment cannot enter the run.
function hostedForm({ id, label, host, selector, bindings = {}, exclude, parsesResume = false, submit, rowSelector, ...hooks }) {
  function applicationRoot(doc) {
    return [...(doc?.querySelectorAll(selector) || [])].find(isVisible);
  }

  const fields = Object.entries(bindings);
  return {
    ...genericAdapter,
    id, label, applicationRoot, parsesResume, explicitResumeTarget: true,
    detect(loc, doc) {
      const hostname = loc?.hostname || doc?.location?.hostname || '';
      return [host].flat().some(domain => hostname === domain || hostname.endsWith(`.${domain}`)) && Boolean(applicationRoot(doc));
    },
    excludeField: element => Boolean(exclude && element.matches(exclude)),
    ...(submit && { submitControl: doc => applicationRoot(doc)?.querySelector(submit) }),
    fieldMetadata(element) {
      // Native radio groups keep the scanner's question label, not an option label.
      if (element.matches('input[type="radio"]')) return { ats: { adapter: id, version: 1 } };
      const title = element.getAttribute('aria-labelledby')?.split(/\s+/).filter(Boolean)
        .map(id => element.getRootNode().getElementById?.(id))
        .find(node => node && node !== element && !element.contains(node) && node.textContent.trim())
        || (id === 'breezy' && element.type === 'date' && element.previousElementSibling?.matches('.date-label') ? element.previousElementSibling : null)
        || (id === 'clearcompany' && element.type === 'file' ? element.closest('.file-field, .file-upload-field, .form-field')?.querySelector('label, .field-name') : null);
      const metadata = applicationMetadata(element, id, { title, rowSelector });
      const binding = fields.find(([selector]) => element.matches(selector));
      if (metadata.label) metadata.label = cleanText(metadata.label);
      const fileLabel = element.type === 'file' ? metadata.label || '' : '';
      const documentKey = /\bcover[\s-]*letter\b/i.test(fileLabel) ? 'coverLetter'
        : id === 'clearcompany' && /\b(?:r[eé]sum[eé]|cv|curriculum vitae)\b/i.test(fileLabel) ? 'resume' : '';
      const availability = id === 'personio' && element.type === 'date' &&
        /\b(?:start date|available from|availability date|verf[uü]gbar ab|eintrittstermin)\b/i.test(metadata.label || element.placeholder);
      metadata.ats.canonicalKey = binding?.[1] || documentKey || (availability ? 'start_date' :
        canonicalField(element, metadata.label, Boolean(metadata.ats.rowId)));
      if (metadata.ats.rowId && metadata.ats.canonicalKey) metadata.id = `${id}:${metadata.ats.rowId}:${metadata.ats.canonicalKey}`;
      if (metadata.ats.rowId && /^(startDate|endDate)$/.test(metadata.ats.canonicalKey) && element.type === 'date') metadata.ats.dateFormat = 'date';
      if (id === 'rippling' && element.type === 'file' && binding) metadata.id = `rippling:${binding[1]}`;
      if (id === 'rippling' && element.matches('[data-testid="phone_number-code"] input[role="combobox"]')) metadata.label = 'Phone country code';
      return metadata;
    },
    profileValue: applicationProfileValue,
    resolveAnswer: applicationAnswer,
    optionMatches: applicationOptionMatches,
    ...hooks,
  };
}

export const hostedFormAdapters = [
  hostedForm({
    id: 'recruitee', label: 'Recruitee', host: 'recruitee.com',
    selector: 'form#offer-application-form',
    submit: '#submit-application-form-button[type="submit"]',
    bindings: {
      '[name="candidate.name"], [name="candidate[name]"]': 'full_name',
      '[name="candidate.email"], [name="candidate[email]"]': 'email',
      '[name="candidate.phone"], [name="candidate[phone]"]': 'phone',
      'input[type="file"]:is([name="candidate.cv"], [name="candidate[cv]"])': 'resume',
      '[name="candidate.coverLetterFile"], [name="candidate[coverLetterFile]"], [name="candidate.cover_letter"], [name="candidate[cover_letter]"]': 'coverLetter',
    },
  }),
  hostedForm({
    id: 'breezy', label: 'Breezy HR', host: 'breezy.hr',
    selector: 'form[ng-controller="FormWithQuestionnaireCtrl"], .application-form form[ng-submit="apply()"]',
    submit: 'li.apply-button > button[type="submit"]',
    parsesResume: true,
    rowSelector: breezyRows,
    uploadBusy(doc) {
      return [...(this.applicationRoot(doc)?.querySelectorAll('a[ng-disabled="uploadingResume"]:is([disabled], [aria-disabled="true"])') || [])].some(isVisible);
    },
    async prepareSections(doc, profile, options) {
      if (this.uploadBusy(doc)) await waitForResumeParsing({ doc, isCurrent: options?.isCurrent });
      return prepareApplicationSections(doc, profile, this, breezySections, options);
    },
    bindings: {
      '[name="cName"]': 'full_name',
      '[name="cEmail"]': 'email',
      '[name="cPhoneNumber"]': 'phone',
      'input[name="cResume"][type="file"]': 'resume',
      '[name="cCoverLetter"]': 'coverLetter',
      '[ng-model="candidateSchool.school_name"]': 'institution',
      '[ng-model="candidateSchool.field_of_study"]': 'fieldOfStudy',
      '[ng-model="candidateSchool.summary"]': 'degree',
      '[ng-model="candidatePosition.title"]': 'title',
      '[ng-model="candidatePosition.company_name"]': 'company',
      '[ng-model="candidatePosition.summary"]': 'description',
      '[ng-model$=".date_start"]': 'startDate',
      '[ng-model$=".date_end"]': 'endDate',
    },
    exclude: 'input[name^="hp_"]',
  }),
  hostedForm({
    id: 'personio', label: 'Personio', host: ['jobs.personio.com', 'jobs.personio.de'],
    selector: 'form:has(#field-first_name):has(#field-email)',
    bindings: {
      'input[type="file"][name="documents.cv"]': 'resume',
      'input[type="file"][name="documents.cover-letter"]': 'coverLetter',
    },
    uploadState: element => hostedUploadState(element, '.document-input-wrapper', '[class*="fileName"], [class*="filename"], [class*="file-name"], [data-file-name]'),
  }),
  hostedForm({
    id: 'rippling', label: 'Rippling', host: 'ats.rippling.com',
    selector: 'form:has([data-input="first_name"]):has([data-input="email"])',
    submit: 'button[data-testid="Apply"][type="submit"]',
    bindings: {
      '[data-input="first_name"]': 'first_name',
      '[data-input="last_name"]': 'last_name',
      '[data-input="email"]': 'email',
      '[data-input="phone_number"]': 'phone_stripped',
      '[data-testid="phone_number-code"] input[role="combobox"]': 'phone_country',
      [RIPPLING_LOCATION]: 'location',
      'input[data-testid="input-resume"][type="file"]': 'resume',
      'input[data-testid="input-cover_letter"][type="file"]': 'coverLetter',
    },
    exclude: '[data-input="select-search-input"]:not([data-pebble-searchable-select][role="combobox"])',
    comboboxMenus(element) {
      const field = element.closest(RIPPLING_FIELD);
      return [...(field?.querySelectorAll('[role="listbox"]') || [])].filter(menu => menu.closest(RIPPLING_FIELD) === field);
    },
    comboboxOptionSelector() {
      return '[role="option"], li[data-selectable="true"]';
    },
    searchQuery(field, value) {
      return field.ats?.canonicalKey === 'location' ? value.split(',')[0].trim() : undefined;
    },
    needsFill(field, profile) {
      if (field.ats?.canonicalKey !== 'phone_country') return null;
      const expected = applicationProfileValue(field, profile);
      if (!expected) return null;
      return !applicationOptionMatches(field, field.currentValue || '', expected);
    },
    readComboboxSelection(element) {
      if (element.matches(RIPPLING_LOCATION)) {
        const placeId = element.form?.querySelector('[data-input="externalPlaceId"]');
        return placeId?.value && element.value ? [element.value] : [];
      }
      if (element.matches('[data-pebble-searchable-select]') && element.getAttribute('aria-expanded') === 'false' && element.value &&
          !this.comboboxMenus(element).some(isVisible)) return [element.value];
      return null;
    },
    recordUpload(element, name) {
      const widget = element.closest(RIPPLING_UPLOAD);
      if (widget) ripplingDeliveredFiles.set(widget, name);
    },
    uploadState(element) {
      const widget = element.closest(RIPPLING_UPLOAD);
      if (!widget) return null;
      const busy = Boolean(widget.querySelector('[role="progressbar"], [aria-busy="true"]'));
      const preview = widget.querySelector('[data-testid="chip"] [aria-label^="Preview file : "]');
      const displayed = preview?.getAttribute('aria-label').slice('Preview file : '.length).trim() || '';
      const delivered = ripplingDeliveredFiles.get(widget);
      const [prefix, suffix] = displayed.split('...');
      const name = delivered && (delivered === displayed || suffix && delivered.startsWith(prefix) && delivered.endsWith(suffix)) ? delivered : displayed;
      return { name, busy, accepted: Boolean(name && !busy && widget.getAttribute('aria-invalid') !== 'true') };
    },
    parsesResume: true,
  }),
  hostedForm({
    id: 'pinpoint', label: 'Pinpoint', host: 'pinpointhq.com',
    selector: 'form#application-form:has(input[name="application_form[application][email]"])',
    bindings: {
      '[name="application_form[application][first_name]"]': 'first_name',
      '[name="application_form[application][last_name]"]': 'last_name',
      '[name="application_form[application][email]"]': 'email',
      'input#application_form_application_phone, [name="application_form[application][phone]"], [name="application_form[phone]"]': 'phone',
      '[name="application_form[linkedin_url]"], [name="application_form[application][linkedin_url]"]': 'linkedin',
      'input[name="application_form[application][cv]"][type="file"]': 'resume',
    },
  }),
  hostedForm({
    id: 'teamtailor', label: 'Teamtailor', host: 'teamtailor.com',
    selector: 'form#job-application-form[data-controller~="careersite--form"]',
    submit: 'input[type="submit"][name="commit"]',
    bindings: {
      '[name="candidate[first_name]"]': 'first_name',
      '[name="candidate[last_name]"]': 'last_name',
      '[name="candidate[email]"]': 'email',
      '[name="candidate[phone]"]': 'phone',
      [TEAMTAILOR_LOCATION]: 'location',
      '#upload_resume_field input[type="file"], input#candidate_resume_remote_url[type="file"]': 'resume',
      'input#candidate_file_remote_url[type="file"]': 'coverLetter',
      'textarea[name$="[cover_letter]"]': 'coverLetter',
    },
    exclude: 'input[type="search"],input[disabled][data-forms--inputs--upload-preview-target="urlInput"]',
    searchQuery(field, value) {
      return field.ats?.canonicalKey === 'location' ? value.split(',')[0].trim() : undefined;
    },
    readComboboxSelection(element) {
      if (!element.matches(TEAMTAILOR_LOCATION)) return null;
      const placeId = element.closest('[data-controller~="forms--inputs--location"]')?.querySelector('[data-forms--inputs--location-target="placeIdInput"], #candidate_place_id');
      return placeId?.value && element.value ? [element.value] : [];
    },
  }),
  hostedForm({
    id: 'clearcompany', label: 'ClearCompany', host: 'clearcompany.com',
    selector: '.form-page-holder form.section-form[role="form"]',
    bindings: {
      'input[validationtype="email"]': 'email',
    },
  }),
];

function hostedUploadState(element, containerSelector, nameSelector) {
  const container = element.closest(containerSelector);
  if (!container) return null;
  const upload = applicationUploadState(element, containerSelector, nameSelector);
  const name = element.files?.[0]?.name;
  if (upload.name || !name) return upload;
  const busy = Boolean(container.querySelector('[aria-busy="true"], [role="progressbar"]'));
  const rejected = element.getAttribute('aria-invalid') === 'true' ||
    [...container.querySelectorAll('[role="alert"], [aria-invalid="true"]')].some(node => isVisible(node) && node.textContent.trim());
  return { name, busy, accepted: !busy && !rejected };
}
