import { FIELD_TYPES } from '../constants.js';
import { extractOptionLabel, extractLabel, choiceValue, isRadioChecked } from './labels.js';
import { isResidenceLabel } from '../location.js';
import { logger } from '../debug.js';
import { isLeverLocation, isPlacesLocation, recordLocationActivation } from './combobox.js';
import { optionKey, findExactOption, optionData, resolveComboboxParts, readComboboxSelection, discoverComboboxOptions, openCombobox, closeCombobox, setComboboxSearch, captureComboboxSearch, waitForComboboxOptions, waitForComboboxSelection, clickFieldControl } from './combobox.js';
import { platform } from '../platform.js';
import { detectAdapter } from '../adapters/index.js';
import { fillCheckboxQuestion } from '../adapters/application-fields.js';
import { formatIsoDate, formatMonthDayYear } from './dates.js';

function setNativeInputValue(element, value) {
  try {
    const valueSetter = Object.getOwnPropertyDescriptor(element, 'value')?.set;
    const prototype = Object.getPrototypeOf(element);
    const prototypeValueSetter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;

    if (prototypeValueSetter && valueSetter !== prototypeValueSetter) {
      prototypeValueSetter.call(element, value);
    } else if (valueSetter) {
      valueSetter.call(element, value);
    } else {
      element.value = value;
    }
  } catch {
    try {
      element.value = value;
    } catch {}
  }
}

function setNativeChecked(element, checked) {
  try {
    const checkedSetter = Object.getOwnPropertyDescriptor(element, 'checked')?.set;
    const prototype = Object.getPrototypeOf(element);
    const prototypeCheckedSetter = Object.getOwnPropertyDescriptor(prototype, 'checked')?.set;

    if (prototypeCheckedSetter && checkedSetter !== prototypeCheckedSetter) {
      prototypeCheckedSetter.call(element, checked);
    } else if (checkedSetter) {
      checkedSetter.call(element, checked);
    } else {
      element.checked = checked;
    }
  } catch {
    try {
      element.checked = checked;
    } catch {}
  }
}

function dispatchEventSequence(element, eventTypes = ['input', 'change']) {
  try {
    element.dispatchEvent(new Event('focus', { bubbles: true }));
  } catch {}

  for (const type of eventTypes) {
    try {
      const event = new Event(type, { bubbles: true, cancelable: true, composed: true });
      element.dispatchEvent(event);
    } catch {}
  }

  try {
    element.dispatchEvent(new Event('blur', { bubbles: true }));
  } catch {}
}

export function fillTextInput(element, value) {
  if (!element) return false;
  const strVal = value !== null && value !== undefined ? String(value) : '';
  
  try {
    element.focus();
  } catch {}
  setNativeInputValue(element, strVal);
  try {
    element.setAttribute?.('value', strVal);
  } catch {}
  const shadowInput = element.shadowRoot?.querySelector?.('input, textarea');
  if (shadowInput) {
    setNativeInputValue(shadowInput, strVal);
    dispatchEventSequence(shadowInput, ['input', 'change']);
  }
  dispatchEventSequence(element, ['input', 'change']);
  return true;
}

function fillWorkableDate(element, value) {
  const formatted = formatMonthDayYear(value);
  if (!formatted || element.disabled || element.readOnly) return false;
  const { KeyboardEvent, InputEvent, Event } = element.ownerDocument.defaultView;
  try {
    if (element.value === formatted) return true;
    element.focus();
    element.select();
    // Workable's mask tracks the key before accepting each digit. The mask
    // adds separators itself as it processes the synchronous input events.
    let replace = true;
    for (const digit of formatted.replaceAll('/', '')) {
      const code = digit.charCodeAt(0);
      const key = { key: digit, code: `Digit${digit}`, keyCode: code, which: code, bubbles: true, cancelable: true };
      element.dispatchEvent(new KeyboardEvent('keydown', key));
      element.dispatchEvent(new KeyboardEvent('keypress', key));
      const next = (replace ? '' : element.value) + digit;
      setNativeInputValue(element, next);
      element.setSelectionRange(next.length, next.length);
      element.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: digit }));
      element.dispatchEvent(new KeyboardEvent('keyup', key));
      replace = false;
    }
    element.dispatchEvent(new Event('change', { bubbles: true }));
    return element.value === formatted;
  } finally {
    element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
    element.blur();
  }
}

function fillNativeDate(element, value) {
  const date = formatIsoDate(value);
  if (!date || element.disabled || element.readOnly) return false;
  const { Event } = element.ownerDocument.defaultView;
  element.focus();
  setNativeInputValue(element, date);
  element.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
  element.dispatchEvent(new Event('change', { bubbles: true }));
  element.blur();
  return element.value === date && element.validity.valid;
}

export function fillTextarea(element, value) {
  if (!element) return false;
  const strVal = value !== null && value !== undefined ? String(value) : '';

  try {
    element.focus();
  } catch {}
  setNativeInputValue(element, strVal);
  try {
    element.setAttribute?.('value', strVal);
  } catch {}
  const shadowInput = element.shadowRoot?.querySelector?.('textarea, input');
  if (shadowInput) {
    setNativeInputValue(shadowInput, strVal);
    dispatchEventSequence(shadowInput, ['input', 'change']);
  }
  dispatchEventSequence(element, ['input', 'change']);
  return true;
}

export function fillSelect(element, targetValue) {
  if (!element || !(element instanceof HTMLSelectElement)) return false;
  const targetStr = String(targetValue).trim().toLowerCase();
  if (!targetStr) return false;

  const validOptions = Array.from(element.options).filter((opt) => {
    const isPlaceholder = opt.value === '' || /--|select|choose/i.test(opt.text);
    return !isPlaceholder;
  });

  let matchedOption = null;

  // 1. Match exact value
  for (const opt of validOptions) {
    if (opt.value.trim().toLowerCase() === targetStr) {
      matchedOption = opt;
      break;
    }
  }

  // 2. Match exact label text
  if (!matchedOption) {
    for (const opt of validOptions) {
      if (opt.text.trim().toLowerCase() === targetStr) {
        matchedOption = opt;
        break;
      }
    }
  }

  // 3. Match prefix / contains
  if (!matchedOption) {
    for (const opt of validOptions) {
      const optText = opt.text.trim().toLowerCase();
      if (optText.startsWith(targetStr) || targetStr.startsWith(optText)) {
        matchedOption = opt;
        break;
      }
    }
  }

  // 4. Match substring tokens (e.g. "senior", "mid", "entry", "lead", "yes", "no")
  if (!matchedOption) {
    for (const opt of validOptions) {
      const optText = opt.text.trim().toLowerCase();
      const optVal = opt.value.trim().toLowerCase();
      if (optText.includes(targetStr) || optVal.includes(targetStr) || targetStr.includes(optVal)) {
        matchedOption = opt;
        break;
      }
    }
  }

  if (matchedOption) {
    try {
      element.focus();
    } catch {}
    matchedOption.selected = true;
    element.selectedIndex = matchedOption.index;
    setNativeInputValue(element, matchedOption.value);
    dispatchEventSequence(element, ['input', 'change']);
    return true;
  }

  return false;
}

export function fillRadioGroup(elements, targetValue) {
  if (!Array.isArray(elements) || elements.length === 0) return false;
  const targetStr = String(targetValue).trim().toLowerCase();
  if (!targetStr) return false;

  let matchedRadio = null;

  // 1. Exact value match
  for (const r of elements) {
    if (choiceValue(r, elements).trim().toLowerCase() === targetStr) {
      matchedRadio = r;
      break;
    }
  }

  // 2. Exact label match
  if (!matchedRadio) {
    for (const r of elements) {
      const optLabel = extractOptionLabel(r).toLowerCase();
      if (optLabel === targetStr) {
        matchedRadio = r;
        break;
      }
    }
  }

  // 3. Boolean semantic match (Yes vs No)
  if (!matchedRadio) {
    const isYes = ['yes', 'true', '1', 'authorized', 'eligible', 'agree'].includes(targetStr);
    const isNo = ['no', 'false', '0', 'declined', 'disagree', 'not'].includes(targetStr);

    for (const r of elements) {
      const optVal = r.value.trim().toLowerCase();
      const optLabel = extractOptionLabel(r).toLowerCase();

      if (isYes) {
        if (optVal === 'yes' || optVal === 'true' || optVal === '1' || optLabel.startsWith('yes') || optLabel.startsWith('true') || optLabel.startsWith('i am authorized')) {
          matchedRadio = r;
          break;
        }
      } else if (isNo) {
        if (optVal === 'no' || optVal === 'false' || optVal === '0' || optLabel.startsWith('no') || optLabel.startsWith('false') || optLabel.startsWith('i am not')) {
          matchedRadio = r;
          break;
        }
      }
    }
  }

  // 4. Substring label match
  if (!matchedRadio) {
    for (const r of elements) {
      const optLabel = extractOptionLabel(r).toLowerCase();
      if (optLabel.includes(targetStr) || targetStr.includes(optLabel)) {
        matchedRadio = r;
        break;
      }
    }
  }

  if (matchedRadio) {
    const adapter = detectAdapter();
    if (adapter.id === 'workable') {
      if (matchedRadio.disabled) return false;
      if (!isRadioChecked(matchedRadio, adapter)) matchedRadio.click();
      // The framework can commit after click() returns. Verification reads the
      // settled group before recording success.
      return true;
    }
    try {
      matchedRadio.focus();
    } catch {}
    setNativeChecked(matchedRadio, true);
    dispatchEventSequence(matchedRadio, ['click', 'input', 'change']);
    return true;
  }

  return false;
}

export function fillCheckbox(element, targetValue) {
  if (!element) return false;
  const targetStr = String(targetValue).trim().toLowerCase();
  const shouldBeChecked = targetValue === true || ['true', 'yes', '1', 'checked', 'agree'].includes(targetStr);

  try {
    element.focus();
  } catch {}
  setNativeChecked(element, shouldBeChecked);
  if (element.tagName && element.tagName.includes('-')) {
    try {
      element.setAttribute?.('value', shouldBeChecked ? 'true' : 'false');
    } catch {}
  }
  const shadowCheckbox = element.shadowRoot?.querySelector?.('input[type="checkbox"], input');
  if (shadowCheckbox) {
    setNativeChecked(shadowCheckbox, shouldBeChecked);
    dispatchEventSequence(shadowCheckbox, ['click', 'input', 'change']);
  }
  dispatchEventSequence(element, ['click', 'input', 'change']);
  return true;
}

export async function fillCombobox(element, targetValue, knownOptions) {
  if (!element || !optionKey(targetValue)) return false;
  const known = knownOptions ? findExactOption(knownOptions, targetValue, element) : null;
  let { input } = resolveComboboxParts(element);
  const isSearchable = Boolean(input) || Boolean(detectAdapter().searchQuery?.(element, targetValue));
  if (knownOptions?.length && !known && !isSearchable) {
    logger.warn(`Fill[${element.id}]: rejected answer outside this field's options`);
    return false;
  }
  const target = known?.label || String(targetValue);
  let ownsSearch;
  try {
    if (readComboboxSelection(element).some(value => optionKey(value) === optionKey(target) || detectAdapter().optionMatches?.(detectAdapter().fieldMetadata?.(element) || {}, value, target))) {
      closeCombobox(element);
      return await waitForComboboxSelection(element, target);
    }
    // Opening awaits the widget. A user search during that wait owns the input.
    ownsSearch = captureComboboxSearch(input);
    await openCombobox(element);
    if (!ownsSearch()) return false;
    input = resolveComboboxParts(element).input;
    const adapter = detectAdapter();
    const metadata = adapter.fieldMetadata?.(element);
    const location = isLeverLocation(element) || isPlacesLocation(element) || known && (metadata?.ats?.canonicalKey === 'location' || isResidenceLabel(extractLabel(element)));
    ownsSearch = setComboboxSearch(input, location ? target.split(',')[0].trim() : ['workday', 'smartrecruiters'].includes(adapter.id) && input ? (adapter.searchQuery?.(element, target) || target) : '');
    let options = await waitForComboboxOptions(element, undefined, location || detectAdapter().id === 'workday' ? target : undefined);
    if (!ownsSearch()) return false;
    let match = findExactOption(options.map(option => ({ ...optionData(option), element: option })), target, element);
    // Search only for an option already harvested from this field (async/virtual menus).
    if (!match && known && input) {
      ownsSearch = setComboboxSearch(input, known.label);
      options = await waitForComboboxOptions(element);
      if (!ownsSearch()) return false;
      match = findExactOption(options.map(option => ({ ...optionData(option), element: option })), target, element);
    }
    // Resolve the option again after waiting; async menus can replace nodes.
    if (match) match = findExactOption(discoverComboboxOptions(element).map(option => ({ ...optionData(option), element: option })), target, element);
    if (!match || !element.isConnected) {
      logger.warn(`Fill[${element.id}]: no exact owned option for "${target}"`);
      return false;
    }
    logger.info(`Fill[${element.id}]: selecting exact option "${match.label}"`);
    match.element.scrollIntoView?.({ block: 'nearest' });
    match.element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
    match.element.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0 }));
    clickFieldControl(match.element);
    const checkbox = match.element.querySelector?.('input[type="checkbox"], [role="checkbox"]');
    if (checkbox && checkbox.checked !== true) {
      try { checkbox.focus?.(); } catch {}
      checkbox.click?.();
      if (checkbox.checked !== true) {
        checkbox.checked = true;
        checkbox.dispatchEvent(new Event('input', { bubbles: true }));
        checkbox.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }
    detectAdapter().afterComboboxOptionClick?.(element, match, options);
    recordLocationActivation(element, match.label);
    const expectedTarget = match.label || target;
    if (!await waitForComboboxSelection(element, expectedTarget)) return false;
    closeCombobox(element);
    // The site's blur handler can reject or clear an apparent selection.
    return await waitForComboboxSelection(element, expectedTarget);
  } catch (err) {
    logger.warn(`Fill[${element.id}]: ${err.message}`);
    return false;
  } finally {
    // Some controls display their committed location in the search input itself.
    // Clearing that value fires a new search and may erase the saved selection.
    const selected = readComboboxSelection(element).length > 0;
    // A prior chip does not authorize cleanup of a newer search. Successful
    // commits are already blurred and checked above before returning.
    if (!ownsSearch || ownsSearch()) {
      if (!selected && element.isConnected && ownsSearch?.()) setComboboxSearch(input, '');
      closeCombobox(element);
    }
  }
}

export function fillContentEditable(element, value) {
  if (!element) return false;
  const strVal = value !== null && value !== undefined ? String(value) : '';
  
  try {
    element.focus();
  } catch {}
  element.textContent = strVal;
  dispatchEventSequence(element, ['input', 'change']);
  return true;
}

export async function fillFileInput(element, selectedDocument) {
  if (!element || (element.getAttribute('type') || '').toLowerCase() !== 'file') return false;
  if (!platform.capabilities.fileUpload) {
    logger.warn('Fill[file]: host cannot attach files');
    return false;
  }
  const stored = selectedDocument || await platform.documents.get();
  if (!stored?.buffer || !stored.name) {
    logger.warn('Fill[file]: no stored resume');
    return false;
  }
  const file = new File([stored.buffer], stored.name, { type: stored.type || 'application/octet-stream' });
  try {
    const transfer = new DataTransfer();
    transfer.items.add(file);
    element.files = transfer.files;
  } catch {
    try {
      Object.defineProperty(element, 'files', { configurable: true, value: [file] });
    } catch (err) {
      logger.warn(`Fill[file]: ${err.message}`);
      return false;
    }
  }
  const delivered = element.files?.[0]?.name === stored.name;
  if (delivered) detectAdapter().recordUpload?.(element, stored.name);
  try { element.focus(); } catch {}
  dispatchEventSequence(element, ['input', 'change']);
  const attached = element.files?.[0];
  const upload = detectAdapter().uploadState?.(element);
  // Workday can clear the input synchronously and accept the upload later.
  // Delivery starts the processing wait; verification proves acceptance.
  return Boolean(delivered || attached && attached.name === stored.name || upload?.accepted && upload.name === stored.name);
}

export async function fillField(field, targetValue) {
  if (!field || !field.element) return false;
  if (field.ats?.adapter === 'workable' && field.ats.dateFormat === 'MM/DD/YYYY') return fillWorkableDate(field.element, targetValue);
  if (field.ats?.adapter === 'breezy' && field.element.type === 'date') return fillNativeDate(field.element, targetValue);
  if (field.widget === 'workday-choice') return detectAdapter().fillChoice(field, targetValue, { checkbox: fillCheckbox }) === true;
  if (field.widget === 'ats-choice') return fillCheckboxQuestion(field, targetValue, {checkbox:fillCheckbox});
  if (['select', 'radio'].includes(field.type)) {
    const option = findExactOption(field.options || [], targetValue, field);
    if (!option) return false;
    targetValue = option.value;
    if (field.widget) return detectAdapter().fillChoice?.(field, targetValue, {
      click: clickFieldControl, checkbox: fillCheckbox, text: fillTextInput,
    }) === true;
  }
  logger.info(`Field action: id=${field.id || '(none)'}, type=${field.type}, tag=${field.element.tagName}, path=${window.location.pathname}`);

  switch (field.type) {
    case FIELD_TYPES.TEXTAREA:
      return fillTextarea(field.element, targetValue);

    case FIELD_TYPES.SELECT:
      return fillSelect(field.element, targetValue);

    case FIELD_TYPES.RADIO:
      return fillRadioGroup(field.elements || [field.element], targetValue);

    case FIELD_TYPES.CHECKBOX:
      return fillCheckbox(field.element, targetValue);

    case FIELD_TYPES.COMBOBOX:
      if (Array.isArray(targetValue)) {
        if (!field.ats?.multiple) return false;
        let filledCount = 0;
        for (const value of targetValue) {
          if (await fillCombobox(field.element, value, field.options || [])) filledCount++;
        }
        return filledCount > 0;
      }
      return await fillCombobox(field.element, targetValue, field.options || []);

    case FIELD_TYPES.CONTENTEDITABLE:
      return fillContentEditable(field.element, targetValue);

    case FIELD_TYPES.FILE:
      return fillFileInput(field.element);

    case FIELD_TYPES.TEXT:
    case FIELD_TYPES.EMAIL:
    case FIELD_TYPES.TEL:
    case FIELD_TYPES.URL:
    case FIELD_TYPES.NUMBER:
    default:
      return fillTextInput(field.element, targetValue);
  }
}

