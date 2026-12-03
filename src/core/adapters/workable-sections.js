import { clickFieldControl, delay, optionKey } from '../fields/combobox.js';
import { fillCheckbox, fillTextInput } from '../fields/fillers.js';

const recipes = [
  { section: 'education', records: 'education', identity: ['school'], fields: { school: 'institution', field_of_study: 'fieldOfStudy', degree: 'degree' } },
  { section: 'experience', records: 'workExperiences', identity: ['title', 'company'], fields: { title: 'title', company: 'company', summary: 'description' } },
];
const editorSelector = '[data-ui="editor"]';

async function waitFor(read, isCurrent) {
  const deadline = Date.now() + 2000;
  while (isCurrent()) {
    const found = read();
    if (found || Date.now() >= deadline) return found;
    await delay(50);
  }
}

async function setMonth(input, date, isCurrent) {
  if (!input || !date || input.value) return true;
  const parsed = /^(\d{4})-(0[1-9]|1[0-2])(?:-\d{2})?$/.exec(date);
  const wrapper = input.closest('.react-datepicker-wrapper');
  if (!parsed || !wrapper || input.disabled || !isCurrent()) return false;
  const [, year, month] = parsed;
  const calendars = () => [...input.ownerDocument.querySelectorAll('.react-datepicker')];
  const before = new Set(calendars());
  const picker = () => {
    if (!input.isConnected) return null;
    // Workable's tab loop is a sibling of the input wrapper.
    const tabLoop = wrapper.nextElementSibling;
    const local = tabLoop?.matches('.react-datepicker__tab-loop') && tabLoop.querySelector('.react-datepicker');
    if (local) return local;
    const opened = calendars().filter(calendar => !before.has(calendar));
    return opened.length === 1 ? opened[0] : null;
  };
  const displayedYear = () => {
    const calendar = picker();
    const label = calendar?.querySelector('.react-datepicker__month[aria-label]')?.getAttribute('aria-label');
    const heading = calendar?.querySelector('.react-datepicker__header')?.textContent;
    return Number(label?.match(/(\d{4})-\d{1,2}/)?.[1] || heading?.match(/\b\d{4}\b/)?.[0]);
  };

  try {
    input.focus();
    clickFieldControl(input);
    if (!await waitFor(picker, isCurrent)) return false;
    const targetYear = Number(year);
    let shown = displayedYear();
    for (let attempt = 0; isCurrent() && Number.isInteger(shown) && shown !== targetYear && attempt < 80; attempt++) {
      const direction = shown > targetYear ? 'previous' : 'next';
      const move = picker()?.querySelector(`.react-datepicker__navigation--${direction}`);
      if (!move || move.disabled || move.getAttribute('aria-disabled') === 'true') return false;
      clickFieldControl(move);
      const next = await waitFor(() => {
        const updated = displayedYear();
        return Number.isInteger(updated) && updated !== shown && updated;
      }, isCurrent);
      if (!next) return false;
      shown = next;
    }
    if (!isCurrent() || shown !== targetYear) return false;
    const option = picker()?.querySelector(`.react-datepicker__month-${Number(month) - 1}[role="option"]`);
    if (!option || option.matches('[aria-disabled="true"], .react-datepicker__month--disabled, .react-datepicker__month-text--disabled')) return false;
    clickFieldControl(option);
    return Boolean(await waitFor(() => input.value === `${month}/${year}`, isCurrent));
  } finally {
    if (picker()) input.dispatchEvent(new input.ownerDocument.defaultView.KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
    input.blur();
  }
}

export async function prepareWorkableSections(doc, profile, { isCurrent = () => true } = {}) {
  for (const { section, records, identity, fields } of recipes) {
    const scope = doc.querySelector(`form[data-ui="application-form"] [data-ui="${section}"]`);
    if (!scope) continue;
    const readEditor = () => scope.querySelector(editorSelector);
    const readCards = () => [...scope.querySelectorAll('[data-ui="group"]')];
    const cardValue = (card, key) => optionKey(card.querySelector(`dd[data-ui="${key}"]`)?.textContent);
    const used = new Set();
    // Workable inserts each saved entry at the head of its list.
    for (const record of [...(profile[records] || [])].reverse()) {
      if (!isCurrent()) return;
      if (record.enabled === false || !record[fields[identity[0]]]) continue;
      const card = readCards().find(item => !used.has(item) && identity.every(key => cardValue(item, key) === optionKey(record[fields[key]])));
      if (card) { used.add(card); continue; }

      let editor = readEditor();
      if (!editor) {
        const add = scope.querySelector('button[data-ui="add-section"]');
        if (readCards().length >= 10) throw new Error(`Workable allows up to 10 ${section} entries. Select fewer saved records before retrying.`);
        if (!add || add.disabled) break;
        clickFieldControl(add);
        editor = await waitFor(readEditor, isCurrent);
      }
      if (!editor || !isCurrent()) break;
      if (identity.some(key => {
        const current = optionKey(editor.querySelector(`[name="${key}"]`)?.value);
        return current && current !== optionKey(record[fields[key]]);
      })) break;
      for (const [name, key] of Object.entries(fields)) {
        const input = editor.querySelector(`[name="${name}"], #${name}`);
        if (input && !input.value && record[key]) fillTextInput(input, record[key]);
      }
      const current = editor.querySelector('input[type="checkbox"][name="current"]');
      if (current && record.current && !current.checked) fillCheckbox(current, true);
      const start = editor.querySelector('[name="start_date"]');
      const end = editor.querySelector('[name="end_date"]');
      const startCommitted = await setMonth(start, record.startDate, isCurrent);
      const endCommitted = record.current || await setMonth(end, record.endDate, isCurrent);
      const save = editor.querySelector('button[data-ui="save-section"]');
      // Leave an uncommitted date visible for review instead of saving an
      // incomplete entry and treating it as finished on the next run.
      if (!isCurrent() || !save || save.disabled || !startCommitted || !endCommitted) break;
      clickFieldControl(save);
      if (!await waitFor(() => !readEditor(), isCurrent)) break;
      const saved = readCards().find(item => !used.has(item) && identity.every(key => cardValue(item, key) === optionKey(record[fields[key]])));
      if (!saved) break;
      used.add(saved);
    }
  }
}
