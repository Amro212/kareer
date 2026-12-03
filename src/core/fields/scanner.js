import { FIELD_TYPES, UI_IDS } from '../constants.js';
import { detectAdapter } from '../adapters/index.js';
import { extractLabel, extractGroupLabel, extractOptionLabel, extractDescription, choiceValue, isRadioChecked } from './labels.js';
import { logger } from '../debug.js';
import { getProfile } from '../storage.js';
import { isResidenceLabel, locationMatches } from '../location.js';
import { isVisible as isPageVisible } from '../pageClassifier.js';
import { isLeverLocation, isCustomCombobox } from './combobox.js';
import { COMBO, discoverComboboxOptions, optionData, readComboboxSelection, resolveComboboxParts, openCombobox, closeCombobox, setComboboxSearch, waitForComboboxOptions } from './combobox.js';
import { accessibleRoots, FORM_CONTROLS } from '../domRoots.js';
import { checkboxQuestions } from '../adapters/application-fields.js';

let fieldCounter = 0;
const scanStates = new WeakMap();

function isVisible(el) {
  if (!el || !(el instanceof HTMLElement)) return false;
  if (el.hidden || el.closest('[hidden]')) return false;
  if (el.tagName === 'SELECT') return isPageVisible(el);
  if (el.getAttribute('aria-hidden') === 'true') return false;
  if (el.offsetWidth === 0 && el.offsetHeight === 0 && el.getClientRects().length === 0) {
    if (el.tagName === 'SELECT' || el.type === 'radio' || el.type === 'checkbox') {
      return true;
    }
    return false;
  }
  const style = window.getComputedStyle(el);
  return style.display !== 'none' && style.visibility !== 'hidden' &&
    (parseFloat(style.opacity) > 0 || el.matches(COMBO));
}

function isInsideCopilot(el) {
  let curr = el;
  while (curr) {
    if (curr.id === UI_IDS.CONTAINER || curr.id === UI_IDS.INLINE_REWRITE) return true;
    curr = curr.parentElement || curr.getRootNode?.()?.host;
  }
  return false;
}

export function isVisibleField(field, adapter = detectAdapter()) {
  const element = field.element;
  const anchor = adapter.fieldAnchor?.(element) || element;
  return isPageVisible(anchor) || field.type === FIELD_TYPES.FILE && isPageVisible(element.parentElement);
}

function isRequired(el, labelText) {
  if (el.hasAttribute('required') || el.required) return true;
  if (el.getAttribute('aria-required') === 'true') return true;
  if (el.getAttribute('data-required') === 'true') return true;
  if (labelText && /\*\s*$/.test(labelText)) return true;
  return false;
}

function extractConstraints(el) {
  const constraints = {};
  if (el.maxLength > 0 && el.maxLength < 100000) constraints.maxLength = el.maxLength;
  if (el.minLength > 0) constraints.minLength = el.minLength;
  if (el.pattern) constraints.pattern = el.pattern;
  if (el.min) constraints.min = el.min;
  if (el.max) constraints.max = el.max;
  return constraints;
}

function buildFieldSelector(el) {
  try {
    if (el.id) return `#${CSS.escape(el.id)}`;
    if (el.name) return `[name="${CSS.escape(el.name)}"]`;
    const ariaLabel = el.getAttribute('aria-label');
    if (ariaLabel) return `[aria-label="${CSS.escape(ariaLabel)}"]`;
    const dataTest = el.getAttribute('data-test');
    if (dataTest) return `[data-test="${CSS.escape(dataTest)}"]`;
  } catch {}
  return '';
}

function extractComboboxOptionsAndValue(el) {
  const options = discoverComboboxOptions(el).map(optionData);
  const currentValue = readComboboxSelection(el).join(', ');
  const state = JSON.stringify([options, currentValue]);
  if (scanStates.get(el) !== state) {
    scanStates.set(el, state);
    logger.info(`Scan[${el.id || '(combobox)'}]: ${options.length} owned options, committed=${Boolean(currentValue)}`);
  }
  return { options, currentValue };
}

function collectCandidatesWithShadow(root) {
  return accessibleRoots(root).flatMap(current => [...current.querySelectorAll(FORM_CONTROLS)]);
}

export function scanFormFields(root = document) {
  fieldCounter = 0;
  const detectedFields = [];
  const processedElements = new Set();
  const processedRadioGroups = new Set();
  const adapter = detectAdapter();
  const applicationRoot = adapter.applicationRoot?.(root.ownerDocument || root);
  if (applicationRoot && (root === document || root.contains(applicationRoot))) root = applicationRoot;
  const addChoice = field => {
    if (!isVisible(field.element) || isInsideCopilot(field.element)) return;
    if (!field.id) field.id = `jc_field_${++fieldCounter}`;
    detectedFields.push(field);
    field.elements.forEach(el => processedElements.add(el));
    if (field.customInput) processedElements.add(field.customInput);
  };
  for (const field of adapter.choiceGroups?.(root, getProfile()) || []) addChoice(field);
  for (const current of accessibleRoots(root)) {
    for (const field of checkboxQuestions(current, adapter, processedElements)) addChoice(field);
  }

  const allCandidates = collectCandidatesWithShadow(root);
  const candidates = allCandidates.filter((el) => {
    if (isInsideCopilot(el)) return false;
    if (el.type === 'checkbox' && (!isPageVisible(el.parentElement) || el.closest('[role="listbox"]'))) return false;
    if (el.closest('.select2-container') && !el.matches('.select2-container')) return false;
    if (el.matches('.select2-container') && !adapter.isCombobox?.(el)) return false;
    if (el.closest('header,nav,footer,[role="banner"],[role="navigation"],[role="contentinfo"],.g-recaptcha,.h-captcha,[data-captcha]')) return false;
    if (/^(g-recaptcha-response|h-captcha-response|cf-turnstile-response)(?:$|-)/i.test(el.name || el.id || '')) return false;
    if (el.shadowRoot && accessibleRoots(el.shadowRoot).some(current => current.querySelector('input, textarea, select'))) return false;
    return true;
  });

  for (const el of candidates) {
    if (processedElements.has(el)) continue;
    if (adapter.excludeField?.(el)) continue;
    if (adapter.id === 'workday' && el.closest('[data-automation-id="signInContent"], [data-automation-id="activeListContainer"], [data-automation-activepopup="true"]')) continue;
    if (adapter.id === 'workday' && el.matches('button') && el.closest('[data-automation-id="multiSelectContainer"], [data-automation-id="multiselectInputContainer"]')?.querySelector('input:not([type="hidden"])')) continue;
    // Workday single-select buttons can carry an unlabelled sibling input for
    // filtering. The button owns the question; the sibling is not a second field.
    if (adapter.id === 'workday' && el.matches('input:not([id]):not([name])') && !el.closest('[data-automation-id="multiSelectContainer"], [data-automation-id="multiselectInputContainer"]') && el.closest('[data-automation-id^="formField"]')?.querySelector('button[aria-haspopup="listbox"]')) continue;

    const tagName = el.tagName.toLowerCase();
    let typeAttr = (el.getAttribute('type') || '').toLowerCase();

    if (tagName === 'spl-input') {
      typeAttr = typeAttr || 'text';
    } else if (tagName === 'spl-textarea') {
      typeAttr = 'textarea';
    } else if (tagName === 'spl-checkbox') {
      typeAttr = 'checkbox';
    } else if (tagName === 'spl-phone-field') {
      typeAttr = 'tel';
    } else if (tagName === 'spl-dropzone') {
      typeAttr = 'file';
    }

    // Skip non-fillable inputs
    const isCombobox = el.matches(COMBO) || isCustomCombobox(el) || tagName === 'spl-autocomplete';
    if (typeAttr === 'hidden' || typeAttr === 'submit' || (typeAttr === 'button' && !isCombobox) || typeAttr === 'reset' || typeAttr === 'image' || typeAttr === 'password') {
      continue;
    }

    // Resume upload is a first-class field. Attach the stored file later.
    if (typeAttr === 'file') {
      processedElements.add(el);
      const label = extractLabel(el);
      const description = extractDescription(el);
      const upload = adapter.uploadState?.(el);
      const currentName = upload ? upload.accepted ? upload.name : '' : el.files?.[0]?.name || el.getAttribute?.('value') || '';
      detectedFields.push({
        id: el.id || el.name || el.getAttribute?.('data-test') || `jc_field_${++fieldCounter}`,
        name: el.name || '',
        selector: buildFieldSelector(el),
        type: FIELD_TYPES.FILE,
        element: el,
        label,
        description,
        required: isRequired(el, label),
        currentValue: currentName,
        options: [],
        constraints: { accept: el.getAttribute('accept') || '' },
        isNarrative: false,
      });
      continue;
    }

    if (!isVisible(el) && !['radio', 'checkbox'].includes(typeAttr)) {
      continue;
    }

    // 1. Radio button groups
    if (typeAttr === 'radio') {
      const groupName = el.getAttribute('name');
      if (groupName && processedRadioGroups.has(groupName)) {
        continue;
      }
      if (groupName) processedRadioGroups.add(groupName);

      const radioEls = groupName
        ? Array.from(root.querySelectorAll(`input[type="radio"][name="${CSS.escape(groupName)}"]`)).filter((r) => !isInsideCopilot(r))
        : [el];

      radioEls.forEach((r) => processedElements.add(r));

      const groupLabel = extractGroupLabel(radioEls, groupName);
      const description = extractDescription(el);
      const options = radioEls.map((r) => {
        const optionLabel = extractOptionLabel(r);
        return {
          value: choiceValue(r, radioEls),
          label: optionLabel || r.value,
          checked: isRadioChecked(r, adapter),
        };
      });

      const checkedRadio = radioEls.find(r => isRadioChecked(r, adapter));
      const currentValue = checkedRadio ? choiceValue(checkedRadio, radioEls) : '';

      detectedFields.push({
        id: el.name || el.id || `jc_field_${++fieldCounter}`,
        name: el.name || '',
        selector: buildFieldSelector(el),
        type: FIELD_TYPES.RADIO,
        element: el,
        elements: radioEls,
        label: groupLabel,
        description,
        required: radioEls.some((r) => isRequired(r, groupLabel)),
        currentValue,
        options,
        constraints: {},
        isNarrative: false,
      });
      continue;
    }

    // 2. Checkboxes
    if (typeAttr === 'checkbox') {
      processedElements.add(el);
      const label = extractOptionLabel(el) || extractLabel(el);
      const description = extractDescription(el);

      detectedFields.push({
        id: el.id || el.name || `jc_field_${++fieldCounter}`,
        name: el.name || '',
        selector: buildFieldSelector(el),
        type: FIELD_TYPES.CHECKBOX,
        element: el,
        label,
        description,
        required: isRequired(el, label),
        currentValue: el.checked ? 'true' : 'false',
        checked: el.checked,
        options: [
          { value: 'true', label: 'Yes / Checked' },
          { value: 'false', label: 'No / Unchecked' },
        ],
        constraints: {},
        isNarrative: false,
      });
      continue;
    }

    // 3. Native Select
    if (tagName === 'select') {
      processedElements.add(el);
      const label = extractLabel(el);
      const description = extractDescription(el);
      const options = Array.from(el.options).map((opt) => ({
        value: opt.value,
        label: opt.text.trim(),
        selected: opt.selected,
      })).filter((opt) => opt.value || opt.label);

      const selectedOption = el.options[el.selectedIndex];
      const isPlaceholder = !selectedOption || selectedOption.value === '' || /--|select|choose/i.test(selectedOption.text);
      const currentValue = !isPlaceholder && selectedOption ? (selectedOption.value || selectedOption.text.trim()) : '';

      detectedFields.push({
        id: el.id || el.name || `jc_field_${++fieldCounter}`,
        name: el.name || '',
        selector: buildFieldSelector(el),
        type: FIELD_TYPES.SELECT,
        element: el,
        label,
        description,
        required: isRequired(el, label),
        currentValue,
        options,
        constraints: {},
        isNarrative: false,
      });
      continue;
    }

    // 4. Textarea
    if (tagName === 'textarea') {
      processedElements.add(el);
      const label = extractLabel(el);
      const description = extractDescription(el);

      detectedFields.push({
        id: el.id || el.name || `jc_field_${++fieldCounter}`,
        name: el.name || '',
        selector: buildFieldSelector(el),
        type: FIELD_TYPES.TEXTAREA,
        element: el,
        label,
        description,
        required: isRequired(el, label),
        currentValue: el.value || '',
        options: [],
        constraints: extractConstraints(el),
        isNarrative: true,
      });
      continue;
    }

    // 5. Contenteditable
    if (el.getAttribute('contenteditable') === 'true') {
      processedElements.add(el);
      const label = extractLabel(el);
      const description = extractDescription(el);

      detectedFields.push({
        id: el.id || `jc_field_${++fieldCounter}`,
        name: '',
        selector: buildFieldSelector(el),
        type: FIELD_TYPES.CONTENTEDITABLE,
        element: el,
        label,
        description,
        required: isRequired(el, label),
        currentValue: el.textContent || '',
        options: [],
        constraints: {},
        isNarrative: true,
      });
      continue;
    }

    // 6. Custom Combobox [role="combobox"] or aria-haspopup="listbox"
    if (isCombobox || el.getAttribute('aria-haspopup') === 'listbox') {
      processedElements.add(el);
      const label = extractLabel(el);
      const description = extractDescription(el);
      const { options, currentValue } = extractComboboxOptionsAndValue(el);

      detectedFields.push({
        id: el.id || el.getAttribute('name') || `jc_field_${++fieldCounter}`,
        name: el.getAttribute('name') || '',
        selector: buildFieldSelector(el),
        type: FIELD_TYPES.COMBOBOX,
        element: el,
        label,
        description,
        required: isRequired(el, label),
        currentValue,
        // Preserve user text even when the widget exposes no proof of commitment.
        // This is an overwrite guard, never evidence used by verification.
        hasExistingValue: adapter.id === 'workday' ? Boolean(currentValue) : Boolean(String(el.value || '').trim()),
        options,
        constraints: {},
        isNarrative: false,
      });
      continue;
    }

    // 7. Standard text-like inputs
    processedElements.add(el);
    const label = extractLabel(el);
    const description = extractDescription(el);
    
    let fieldType = FIELD_TYPES.TEXT;
    if (typeAttr === 'email') fieldType = FIELD_TYPES.EMAIL;
    else if (typeAttr === 'tel') fieldType = FIELD_TYPES.TEL;
    else if (typeAttr === 'url') fieldType = FIELD_TYPES.URL;
    else if (typeAttr === 'number') fieldType = FIELD_TYPES.NUMBER;

    const isNarrative = label.length > 50 || /describe|explain|why|tell us about|cover letter/i.test(label);

    detectedFields.push({
      id: el.id || el.name || `jc_field_${++fieldCounter}`,
      name: el.name || '',
      selector: buildFieldSelector(el),
      type: fieldType,
      element: el,
      label,
      description,
      required: isRequired(el, label),
      currentValue: el.value || '',
      options: [],
      constraints: extractConstraints(el),
      isNarrative,
    });
  }

  const fields = detectedFields.map(field => {
    if (field.widget) return field;
    const metadata = adapter.fieldMetadata?.(field.element);
    // Ordinary checkboxes retain their own option identity and label. Only
    // adapter-declared single-choice widgets consume a whole question container.
    if (field.type === FIELD_TYPES.CHECKBOX && adapter.id !== 'workday' && !metadata?.ats?.canonicalKey) return field;
    return { ...field, ...metadata, id: metadata?.id || field.id };
  }).sort(compareDocumentOrder);
  deduplicateFields(fields);
  return fields;
}

function compareDocumentOrder(a, b) {
  const elA = a?.element;
  const elB = b?.element;
  if (!elA || !elB || elA === elB) return 0;
  if (typeof elA.compareDocumentPosition === 'function') {
    const pos = elA.compareDocumentPosition(elB);
    if (pos & 4 /* Node.DOCUMENT_POSITION_FOLLOWING */) return -1;
    if (pos & 2 /* Node.DOCUMENT_POSITION_PRECEDING */) return 1;
  }
  return 0;
}

export function deduplicateFields(fields) {
  // Reserve page IDs before suffixing so "email_2" cannot become a collision.
  const reserved = new Set(fields.map(field => field.id));
  const used = new Set();
  for (const field of fields) {
    const original = field.id;
    if (used.has(original)) {
      let n = 2;
      while (reserved.has(original + '_' + n)) n++;
      field.id = original + '_' + n;
      reserved.add(field.id);
    }
    used.add(field.id);
  }
}

export function assertUniqueFields(fields) {
  const ids = new Set();
  for (const field of fields) {
    if (ids.has(field.id)) throw new Error('Field IDs must be unique.');
    ids.add(field.id);
  }
}

// Replace the entire descriptor: framework rerenders can replace option nodes
// even when the outer group survives. Never apply an answer to a changed question.
export function refreshField(field, root = document) {
  const fields = scanFormFields(root);
  deduplicateFields(fields);
  const fresh = fields.find(candidate => candidate.id === field.id);
  if (!fresh || fresh.label !== field.label || fresh.type !== field.type || fresh.description !== field.description) {
    throw new Error('The question changed or disappeared. Scan the page again.');
  }
  const options = field.options;
  Object.assign(field, fresh);
  // An open first-page menu is not the harvested result. Keep the options we
  // already discovered so fill can search for that exact choice.
  if (field.type === FIELD_TYPES.COMBOBOX && options?.length) field.options = options;
  return field.element;
}

/**
 * Reads options from each field's own menu, optionally using grounded search queries
 * for remote results. Search queries are cleared without committing a selection.
 */
export async function harvestComboboxOptions(fields, searchQueries = new Map()) {
  const profileLocation = getProfile().location?.trim();
  // Re-harvest even previously discovered options: an open menu may be filtered.
  for (const field of fields.filter(field => field.type === FIELD_TYPES.COMBOBOX)) {
    const element = field.element;
    if (!element) continue;
    if (readComboboxSelection(element).length && !field.ats?.multiple && detectAdapter().needsFill?.(field, getProfile()) !== true) continue;
    let input = resolveComboboxParts(element).input;
    let ownsSearch;
    const started = Date.now();
    try {
      await openCombobox(element);
      input = resolveComboboxParts(element).input;
      const saved = detectAdapter().profileValue?.(field, getProfile());
      const rawQueries = searchQueries.has(field.id)
        ? (Array.isArray(searchQueries.get(field.id)) ? searchQueries.get(field.id) : [searchQueries.get(field.id)])
        : (field.ats?.canonicalKey === 'skill' || field.ats?.multiple)
          ? ['']
          : [typeof saved === 'string' ? saved : ''];
      const queries = rawQueries.map(q => searchQueries.has(field.id) ? q : detectAdapter().searchQuery?.(field, q) ?? q);
      const discovered = [];
      for (const savedQuery of queries) {
        const query = savedQuery || (isResidenceLabel(field.label) ? profileLocation : '') || '';
        // Search by city so provider formatting/abbreviations do not suppress
        // suggestions; retain every supplied region/country for final matching.
        const locationField = isLeverLocation(element) || field.ats?.canonicalKey === 'location' || isResidenceLabel(field.label);
        const search = locationField ? query.split(',')[0].trim() : query;
        ownsSearch = setComboboxSearch(input, search);
        let options = (await waitForComboboxOptions(element, undefined, adapterQuery(field, query))).map(optionData);
        if (query && locationField) options = options.filter(option => locationMatches(option.label, query));
        discovered.push(...options);
      }
      field.options = [...new Map(discovered.map(option => [JSON.stringify(option), option])).values()];
      logger.info(`Harvest[${field.id}]: ${field.options.length} owned options in ${Date.now()-started}ms`);
    } catch (err) {
      field.options = [];
      logger.warn(`Harvest[${field.id}]: ${err.message}`);
    } finally {
      if (ownsSearch?.()) {
        if (!readComboboxSelection(element).length || field.ats?.adapter === 'workday' && input?.closest('[data-automation-id="multiSelectContainer"], [data-automation-id="multiselectInputContainer"]')) setComboboxSearch(input, '');
        closeCombobox(element);
      }
    }
  }
  return fields;
}

function adapterQuery(field, query) {
  return field.ats?.adapter === 'workday' || field.ats?.canonicalKey === 'location' || isResidenceLabel(field.label) ? query : undefined;
}
