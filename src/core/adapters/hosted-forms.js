import { applicationAnswer, applicationMetadata, applicationOptionMatches, applicationProfileValue, canonicalField } from './application-fields.js';
import { cleanText } from '../fields/labels.js';
import { isVisible } from '../pageClassifier.js';
import { genericAdapter } from './generic.js';

// These hosted forms use the shared field writer. The adapter owns form and
// upload discovery so a search box or unrelated attachment cannot enter the run.
function hostedForm({ id, label, host, selector, bindings = {}, exclude, parsesResume = false }) {
  function applicationRoot(doc) {
    return [...(doc?.querySelectorAll(selector) || [])].find(isVisible);
  }

  const fields = Object.entries(bindings);
  return {
    ...genericAdapter,
    id, label, applicationRoot, parsesResume, explicitResumeTarget: true,
    detect(loc, doc) {
      const hostname = loc?.hostname || doc?.location?.hostname || '';
      return (hostname === host || hostname.endsWith(`.${host}`)) && Boolean(applicationRoot(doc));
    },
    excludeField: element => Boolean(exclude && element.matches(exclude)),
    fieldMetadata(element) {
      // Native radio groups keep the scanner's question label, not an option label.
      if (element.matches('input[type="radio"]')) return { ats: { adapter: id, version: 1 } };
      const title = element.getAttribute('aria-labelledby')?.split(/\s+/)
        .map(id => element.getRootNode().getElementById?.(id))
        .find(node => node && node !== element && node.textContent.trim());
      const metadata = applicationMetadata(element, id, { title });
      const binding = fields.find(([selector]) => element.matches(selector));
      if (metadata.label) metadata.label = cleanText(metadata.label);
      metadata.ats.canonicalKey = binding?.[1] || (id === 'clearcompany' && element.type === 'file' && /\b(?:resume|cv|curriculum vitae)\b/i.test(metadata.label) ? 'resume' : canonicalField(element, metadata.label));
      return metadata;
    },
    profileValue: applicationProfileValue,
    resolveAnswer: applicationAnswer,
    optionMatches: applicationOptionMatches,
  };
}

export const hostedFormAdapters = [
  hostedForm({
    id: 'workable', label: 'Workable', host: 'apply.workable.com',
    selector: 'form[data-ui="application-form"]',
    bindings: {
      '[data-ui="firstname"]': 'first_name',
      '[data-ui="lastname"]': 'last_name',
      'input[data-ui="resume"][type="file"]': 'resume',
    },
    exclude: 'input[aria-hidden="true"]:not([type="radio"]):not([type="checkbox"]):not([type="file"])',
  }),
  hostedForm({
    id: 'recruitee', label: 'Recruitee', host: 'recruitee.com',
    selector: 'form#offer-application-form',
    bindings: {
      '[name="candidate.name"]': 'full_name',
      '[name="candidate.email"]': 'email',
      '[name="candidate.phone"]': 'phone',
      'input[name="candidate.cv"][type="file"]': 'resume',
      '[name="candidate.coverLetterFile"]': 'coverLetter',
    },
  }),
  hostedForm({
    id: 'breezy', label: 'Breezy HR', host: 'breezy.hr',
    selector: 'form[ng-controller="FormWithQuestionnaireCtrl"]',
    bindings: {
      '[name="cName"]': 'full_name',
      '[name="cEmail"]': 'email',
      'input[name="cResume"][type="file"]': 'resume',
      '[name="cCoverLetter"]': 'coverLetter',
    },
    exclude: 'input[name^="hp_"]',
  }),
  hostedForm({
    id: 'personio', label: 'Personio', host: 'jobs.personio.com',
    selector: 'form:has(#field-first_name):has(#field-email)',
    bindings: {
      'input[type="file"][name="documents.cv"]': 'resume',
      'input[type="file"][name="documents.cover-letter"]': 'coverLetter',
    },
  }),
  hostedForm({
    id: 'rippling', label: 'Rippling', host: 'ats.rippling.com',
    selector: 'form:has([data-input="first_name"]):has([data-input="email"])',
    bindings: {
      '[data-input="first_name"]': 'first_name',
      '[data-input="last_name"]': 'last_name',
      '[data-input="email"]': 'email',
      '[data-input="phone_number"]': 'phone',
      'input[data-testid="input-resume"][type="file"]': 'resume',
      'input[data-testid="input-cover_letter"][type="file"]': 'coverLetter',
    },
    exclude: '[data-input="select-search-input"]',
    parsesResume: true,
  }),
  hostedForm({
    id: 'pinpoint', label: 'Pinpoint', host: 'pinpointhq.com',
    selector: 'form#application-form:has(input[name="application_form[application][email]"])',
    bindings: {
      '[name="application_form[application][first_name]"]': 'first_name',
      '[name="application_form[application][last_name]"]': 'last_name',
      '[name="application_form[application][email]"]': 'email',
      '[name="application_form[application][phone]"]': 'phone',
      '[name="application_form[application][linkedin_url]"]': 'linkedin',
      'input[name="application_form[application][cv]"][type="file"]': 'resume',
    },
  }),
  hostedForm({
    id: 'teamtailor', label: 'Teamtailor', host: 'teamtailor.com',
    selector: 'form#job-application-form[data-controller~="careersite--form"]',
    bindings: {
      '[name="candidate[first_name]"]': 'first_name',
      '[name="candidate[last_name]"]': 'last_name',
      '[name="candidate[email]"]': 'email',
      '[name="candidate[phone]"]': 'phone',
      'input#candidate_resume_remote_url[type="file"]': 'resume',
      'textarea[name$="[cover_letter]"]': 'coverLetter',
    },
    exclude: 'input[type="search"],input[disabled][data-forms--inputs--upload-preview-target="urlInput"]',
  }),
  hostedForm({
    id: 'clearcompany', label: 'ClearCompany', host: 'clearcompany.com',
    selector: '.form-page-holder form.section-form[role="form"]',
    bindings: {
      'input[validationtype="email"]': 'email',
    },
  }),
];
