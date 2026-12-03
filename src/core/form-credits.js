import { platform } from './platform.js';
import { inspectValidation } from './validation.js';

export function sameFieldValue(left, right) {
  if (Array.isArray(left) || Array.isArray(right)) return JSON.stringify(left) === JSON.stringify(right);
  return String(left ?? '').trim() === String(right ?? '').trim();
}

export function verifiedCreditImprovement(field, answer, actualValue, previousValue) {
  if (!answer.creditRequestIds || sameFieldValue(actualValue, previousValue)) return false;
  const exact = Boolean(field.ats?.adapter) || !['text', 'textarea', 'email', 'tel', 'url', 'number', 'contenteditable'].includes(field.type)
    || sameFieldValue(actualValue, answer.value);
  // The verified value can be newer than the scan, especially for asynchronous widgets.
  return exact && !inspectValidation([{ ...field, currentValue: actualValue }]).some(error => error.fieldId === field.id);
}

// Carry the search request's contribution into the request that resolves its choices.
export function discoveredCreditAnswer(answer, query) {
  if (!query?.creditRequestIds || answer.source !== 'ai') return answer;
  return { ...answer, creditRequestIds: [...new Set([...query.creditRequestIds, ...(answer.creditRequestIds || [])])] };
}

async function refund(receipt) {
  try { await platform.ai.refund({ id: receipt.id, refundUntil: receipt.refundUntil }); } catch { /* The background retries queued reports. */ }
}

export function fieldValidationValues(errors, fields) {
  const values = new Map(fields.map(field => [field.id, field.currentValue]));
  return errors.map(error => values.has(error.fieldId) ? { ...error, currentValue: values.get(error.fieldId) } : error);
}

export function formCreditBatch() {
  const requests = new Map();
  return {
    register: receipt => requests.set(receipt.id, { ...receipt, fields: [] }),
    verified(answer, value, previous) {
      if (sameFieldValue(value, previous)) return;
      for (const id of answer?.creditRequestIds || []) {
        requests.get(id)?.fields.push({ id: answer.fieldId, value });
      }
    },
    unknown(answer) {
      for (const id of answer?.creditRequestIds || []) {
        const request = requests.get(id);
        if (request) request.unknown = true;
      }
    },
    async finish(records = []) {
      const retained = records.filter(record => record.refundUntil > Date.now());
      for (const request of requests.values()) {
        if (request.unknown) continue;
        if (request.fields.length) retained.push(request);
        else await refund(request);
      }
      requests.clear();
      return retained;
    },
  };
}

export async function refundRejectedFields(records = [], errors = []) {
  const retained = [];
  for (const request of records) {
    if (request.refundUntil <= Date.now()) continue;
    const fields = request.fields.filter(field => !errors.some(error => error.fieldId === field.id
      && Object.hasOwn(error, 'currentValue') && sameFieldValue(error.currentValue, field.value)));
    if (fields.length) retained.push({ ...request, fields });
    else await refund(request);
  }
  return retained;
}
