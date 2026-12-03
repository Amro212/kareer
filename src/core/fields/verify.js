import { FIELD_TYPES } from '../constants.js';
import { readComboboxSelection, optionKey, waitForComboboxSelection, findExactOption } from './combobox.js';
import { detectAdapter } from '../adapters/index.js';
import { choiceValue, isRadioChecked } from './labels.js';
import { readCheckboxQuestion } from '../adapters/application-fields.js';
import { formatIsoDate, formatMonthDayYear } from './dates.js';

export async function verifyField(field, expectedValue) {
  if (!field || !field.element) {
    return { verified: false, actualValue: '', error: 'Element missing' };
  }

  // Artificial rejection check for test fixtures / validation gates
  if (field.element.getAttribute('data-reject-fill') === 'true') {
    return {
      verified: false,
      actualValue: field.element.value || '',
      error: 'Form field rejected programmatic input (Gate 4)',
    };
  }

  const expectedStr = String(expectedValue || '').trim().toLowerCase();
  if (field.element.type === 'date') {
    const actualValue = field.element.value;
    const verified = Boolean(actualValue && field.element.validity.valid &&
      (!expectedStr || actualValue === formatIsoDate(expectedValue)));
    return { verified, actualValue, error: verified ? undefined : 'The date did not persist in the input' };
  }
  if (field.ats?.adapter === 'workable' && field.ats.dateFormat === 'MM/DD/YYYY') {
    const actualValue = field.element.value;
    const actual = formatMonthDayYear(actualValue);
    const verified = Boolean(actual && (!expectedStr || actual === formatMonthDayYear(expectedStr)));
    return { verified, actualValue, error: verified ? undefined : 'The date did not persist in the Workable input' };
  }
  if (field.widget) {
    const actual = field.widget === 'ats-choice' ? readCheckboxQuestion(field) : detectAdapter().readChoice?.(field) || [];
    if (field.ats?.multiple) {
      const values = Array.isArray(expectedValue) ? expectedValue : [expectedValue];
      const verified = field.widget === 'workday-choice'
        ? values.length > 0 && values.every(value => field.options.some(option => option.value === value) && actual.includes(value))
        : (values.length > 0 || field.widget === 'ats-choice' && !field.required) && actual.length === values.length && values.every(value => field.options.some(option => option.value === value) && actual.includes(value));
      return { verified, actualValue: actual.join(', '), error: verified ? undefined : 'Expected choices were not accepted' };
    }
    const option = findExactOption(field.options || [], expectedValue, field);
    const verified = Boolean(option && actual.length === 1 && optionKey(actual[0]) === optionKey(option.value));
    return { verified, actualValue: actual.join(', '), error: verified ? undefined : 'The expected single choice was not accepted' };
  }

  switch (field.type) {
    case FIELD_TYPES.RADIO: {
      const radios = field.elements || [field.element];
      const adapter = detectAdapter();
      const checked = radios.filter(r => isRadioChecked(r, adapter));
      if (checked.length !== 1) {
        return { verified: false, actualValue: '', error: 'No option selected' };
      }
      const actualVal = choiceValue(checked[0], radios);
      const option = findExactOption(field.options || [], expectedValue, field);
      const verified = Boolean(option && optionKey(actualVal) === optionKey(option.value));
      return { verified, actualValue: actualVal, error: verified ? undefined : 'Selected radio does not match the expected option' };
    }

    case FIELD_TYPES.CHECKBOX: {
      const shadowCheck = field.element.shadowRoot?.querySelector?.('input[type="checkbox"], input');
      const isChecked = field.element.tagName && field.element.tagName.includes('-')
        ? Boolean(field.element.checked || field.element.getAttribute?.('value') === 'true' || shadowCheck?.checked)
        : Boolean(field.element.checked);
      const expectedChecked = expectedValue === true || ['true', 'yes', '1', 'checked'].includes(expectedStr);
      const matches = isChecked === expectedChecked;
      return {
        verified: matches,
        actualValue: String(isChecked),
        error: matches ? undefined : `Expected checked=${expectedChecked}, found ${isChecked}`,
      };
    }

    case FIELD_TYPES.SELECT: {
      const select = field.element;
      const selectedOption = select.options[select.selectedIndex];
      if (!selectedOption) {
        return { verified: false, actualValue: '', error: 'No option selected' };
      }

      const isPlaceholder = selectedOption.value === '' || /--|select|choose/i.test(selectedOption.text);
      const actualVal = selectedOption.value || selectedOption.text.trim();

      if (isPlaceholder) {
        return {
          verified: false,
          actualValue: selectedOption.text.trim(),
          error: 'Dropdown remained on placeholder',
        };
      }

      const option = findExactOption(field.options || [], expectedValue, field);
      const verified = Boolean(option && optionKey(actualVal) === optionKey(option.value));
      return {
        verified,
        actualValue: actualVal,
        error: verified ? undefined : 'Selected option does not match the expected option',
      };
    }

    case FIELD_TYPES.CONTENTEDITABLE: {
      const actualVal = (field.element.textContent || '').trim();
      const verified = field.ats?.adapter ? sameWorkdayValue(field, actualVal, expectedStr) : actualVal.length > 0;
      return {
        verified,
        actualValue: actualVal,
        error: verified ? undefined : 'Contenteditable text remained empty',
      };
    }

    case FIELD_TYPES.COMBOBOX: {
      if (Array.isArray(expectedValue)) {
        if (!field.ats?.multiple) return { verified: false, error: 'This field accepts one value' };
        const verified = await waitForComboboxSelection(field.element, expectedValue);
        return { verified, actualValue: readComboboxSelection(field.element).join(', '), error: verified ? undefined : 'Expected choices did not remain accepted and stable' };
      }
      return await verifyCombobox(field.element, expectedValue);
    }

    case FIELD_TYPES.FILE: {
      const upload = detectAdapter().uploadState?.(field.element);
      if (upload) {
        const expected = String(expectedValue || field.element.files?.[0]?.name || '').trim();
        const verified = upload.accepted && Boolean(upload.name) && (!expected || upload.name === expected);
        return { verified, actualValue: upload.name, error: verified ? undefined : 'The application has not accepted the uploaded file' };
      }
      const actualVal = field.element.files?.[0]?.name || '';
      const expectedName = String(expectedValue || '').trim();
      const verified = Boolean(actualVal) && (!expectedName || actualVal.toLowerCase() === expectedName.toLowerCase());
      return {
        verified,
        actualValue: actualVal,
        error: verified ? undefined : actualVal ? `Attached "${actualVal}" did not match "${expectedValue}"` : 'No file attached',
      };
    }

    case FIELD_TYPES.TEXT:
    case FIELD_TYPES.TEXTAREA:
    case FIELD_TYPES.EMAIL:
    case FIELD_TYPES.TEL:
    case FIELD_TYPES.URL:
    case FIELD_TYPES.NUMBER:
    default: {
      const shadowVal = field.element.shadowRoot?.querySelector?.('input, textarea')?.value;
      const actualVal = (field.element.value || shadowVal || field.element.getAttribute?.('value') || field.element.textContent || '').trim();
      if (!expectedStr) {
        return { verified: true, actualValue: actualVal };
      }
      const verified = field.ats?.adapter ? sameWorkdayValue(field, actualVal, expectedStr) : actualVal.length > 0;
      return {
        verified,
        actualValue: actualVal,
        error: verified ? undefined : 'Value did not persist in DOM',
      };
    }
  }
}

function sameWorkdayValue(field, actual, expected) {
  if (['phone_stripped','phone'].includes(field.ats?.canonicalKey)) return actual.replace(/\D/g,'') === expected.replace(/\D/g,'');
  if (/_(?:year|month|day)$/.test(field.ats?.canonicalKey || '') && /^\d+$/.test(actual) && /^\d+$/.test(expected)) return Number(actual) === Number(expected);
  return optionKey(actual) === optionKey(expected);
}

export async function verifyCombobox(element, expectedValue) {
  if (!element) {
    return { verified: false, actualValue: '', error: 'Element missing' };
  }

  const verified = await waitForComboboxSelection(element, expectedValue);
  const result = _checkComboboxState(element, expectedValue);
  return { ...result, verified, error: verified ? undefined : result.error || 'Combobox selection did not remain valid and stable' };
}

function _checkComboboxState(element, expectedValue) {
  const values = readComboboxSelection(element);
  const expected = optionKey(expectedValue);
  const adapter = detectAdapter();
  const meta = adapter.fieldMetadata?.(element);
  const verified = values.some(value =>
    optionKey(value) === expected ||
    Boolean(meta && adapter.optionMatches?.(meta, value, expectedValue))
  );
  return {
    verified,
    actualValue: values.join(', '),
    error: verified ? undefined : values.length
      ? `Selected option "${values.join(', ')}" does not match expected "${expectedValue}"`
      : 'Combobox has no committed selection',
  };
}
