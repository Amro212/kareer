import { applicationAnswer, applicationMetadata, applicationOptionMatches, applicationProfileValue, canonicalField } from './application-fields.js';
import { canonicalOptionMatches } from './canonical.js';
import { prepareWorkableSections } from './workable-sections.js';
import { cleanText } from '../fields/labels.js';
import { isVisible } from '../pageClassifier.js';
import { genericAdapter } from './generic.js';

const formSelector = 'form[data-ui="application-form"]';
const selectSelector = '[data-input-type="select"] input[role="combobox"][readonly]';
const availabilityLabel = /^(?:(?:what is your )?(?:earliest (?:possible )?start date|start date|availability date|date available(?: to start)?|available from)|when (?:would|could|can|are) you (?:be )?(?:available to )?(?:begin|start)(?: work(?:ing)?)?)[?.]?$/i;
const contactFields = [
  ['[data-ui="firstname"], #firstname', 'first_name'],
  ['[data-ui="lastname"], #lastname', 'last_name'],
  ['input[data-ui="resume"][type="file"]', 'resume'],
];

function applicationRoot(doc) {
  return [...(doc?.querySelectorAll(formSelector) || [])].find(isVisible);
}

export const workableAdapter = {
  ...genericAdapter,
  id: 'workable',
  label: 'Workable',
  applicationRoot,
  parsesResume: true,
  explicitResumeTarget: true,
  detect(loc, doc) {
    return (loc?.hostname || doc?.location?.hostname) === 'apply.workable.com' && Boolean(applicationRoot(doc));
  },
  excludeField(element) {
    return element.matches('input[aria-hidden="true"]:not([type="radio"],[type="checkbox"],[type="file"])');
  },
  fieldAnchor(element) {
    if (element.matches('input[type="radio"][aria-hidden="true"]')) return element.closest('label');
    return null;
  },
  canFillReadonly: element => element.matches(selectSelector),
  submitControl: doc => applicationRoot(doc)?.querySelector('button[data-ui="apply-button"][type="submit"]'),
  prepareSections: prepareWorkableSections,
  fieldMetadata(element) {
    const radio = element.type === 'radio';
    const group = radio ? element.closest('fieldset') : null;
    const labelledBy = (group || element).getAttribute('aria-labelledby');
    const title = labelledBy?.split(/\s+/)
      .map(id => element.getRootNode().getElementById?.(id))
      .find(node => node && node.textContent.trim()) || group?.querySelector('legend');
    if (radio && !title) return { ats: { adapter: 'workable', version: 1 } };

    const metadata = applicationMetadata(element, 'workable', { title });
    const label = cleanText(metadata.label || '');
    if (label) metadata.label = label;
    if (title?.parentElement?.previousElementSibling?.textContent.trim() === '*') metadata.required = true;
    const date = element.matches('input[type="text"][placeholder="MM/DD/YYYY"]') &&
      element.closest('.react-datepicker__input-container');
    if (date) metadata.ats.dateFormat = 'MM/DD/YYYY';

    const direct = contactFields.find(([selector]) => element.matches(selector))?.[1];
    metadata.ats.canonicalKey = direct ||
      (date && availabilityLabel.test(label) ? 'start_date' :
        date && /^(?:authorization )?signature date$/i.test(label) ? 'current_date' :
        /^home address line 1$/i.test(label) ? 'address' :
        /^home address line 2$/i.test(label) ? 'address_2' :
        /^hourly rate\s*\/\s*salary desired$/i.test(label) ? 'salary' :
        radio && /^are you at least 18 years (?:old|or older)\b/i.test(label) ? 'over18' :
        radio && /^are you legally eligible to be employed\b/i.test(label) ? 'work_auth' :
        element.type === 'file' && /\bcover[\s-]*letter\b/i.test(label) ? 'coverLetter' :
        canonicalField(element, label));
    return metadata;
  },
  radioOptionLabel(element) {
    const label = element.closest('label')?.querySelector('[id^="radio_label_"]');
    return label ? cleanText(label.textContent) : '';
  },
  radioChecked(element) {
    const state = element.closest('[data-ui="option"][role="radio"]')?.getAttribute('aria-checked');
    return state === 'true' ? true : state === 'false' ? false : undefined;
  },
  comboboxParts(element) {
    // The displayed input is readonly. Workable creates a separate search
    // input inside some menus; these closed-choice lists can be read directly.
    if (!element.matches(selectSelector)) return null;
    return { container: element.closest('[data-input-type="select"]'), controlBox: element, input: null, toggleBtn: null };
  },
  optionLabel(option) {
    return option.querySelector('[data-role="option-label"]')?.textContent.trim();
  },
  readComboboxSelection(element) {
    if (!element.matches(selectSelector)) return null;
    return element.value.trim() ? [element.value.trim()] : [];
  },
  afterComboboxClose(element) {
    if (element.matches(selectSelector) && element.getAttribute('aria-expanded') === 'true') {
      element.dispatchEvent(new element.ownerDocument.defaultView.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    }
  },
  profileValue: applicationProfileValue,
  resolveAnswer: applicationAnswer,
  optionMatches(field, actual, expected) {
    const key = field.ats?.canonicalKey;
    return applicationOptionMatches(field, actual, expected) ||
      (['disability_v2', 'veteran_v2'].includes(key) && canonicalOptionMatches(key, actual, expected));
  },
};
