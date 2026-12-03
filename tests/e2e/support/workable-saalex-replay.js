// The fixture contains blank captured markup. Replay only the widget events
// the autofiller needs, without loading Workable scripts or making requests.
const form = document.querySelector('form[data-ui="application-form"]');
form.addEventListener('submit', event => {
  event.preventDefault();
  form.dataset.submitted = 'true';
});

for (const group of form.querySelectorAll('fieldset[role="radiogroup"]')) {
  group.addEventListener('change', () => {
    for (const choice of group.querySelectorAll('[role="radio"]')) {
      choice.setAttribute('aria-checked', String(choice.querySelector('input').checked));
    }
  });
  if (group.matches('[data-ui^="QA_"]')) {
    group.addEventListener('click', event => {
      const input = event.target.closest('input[type="radio"]');
      if (!input) return;
      // These Workable buttons can commit the accessible choice while the
      // hidden native input remains unchecked.
      event.preventDefault();
      setTimeout(() => {
        for (const choice of group.querySelectorAll('[data-ui="option"][role="radio"]')) {
          choice.setAttribute('aria-checked', String(choice.contains(input)));
        }
      }, 30);
    });
  }
}

for (const template of document.querySelectorAll('template[data-workable-listbox]')) {
  const input = document.getElementById(template.dataset.workableListbox);
  const widget = input.closest('[data-input-type="select"]');
  let menu;
  const close = () => {
    menu?.remove();
    input.setAttribute('aria-expanded', 'false');
  };
  input.addEventListener('click', () => {
    if (menu?.isConnected) return;
    menu = template.content.firstElementChild.cloneNode(true);
    widget.append(menu);
    input.setAttribute('aria-expanded', 'true');
    menu.addEventListener('click', event => {
      const option = event.target.closest('[role="option"]');
      if (!option) return;
      input.value = option.querySelector('[data-role="option-label"]').textContent;
      close();
    });
  });
  input.addEventListener('keydown', event => { if (event.key === 'Escape') close(); });
  input.addEventListener('blur', close);
}

for (const input of form.querySelectorAll('input[placeholder="MM/DD/YYYY"]')) {
  let accepted = '', key = '';
  input.addEventListener('keydown', event => { key = event.key; });
  input.addEventListener('input', event => {
    const digits = input.value.replace(/\D/g, '');
    if (/^\d$/.test(key) && event.data === key) {
      accepted = [digits.slice(0, 2), digits.slice(2, 4), digits.slice(4, 8)].filter(Boolean).join('/');
    }
    input.value = accepted;
    key = '';
  });
}

const reason = document.getElementById('CA_31142');
reason.addEventListener('input', () => {
  reason.setAttribute('aria-invalid', String(reason.value.length > reason.maxLength));
});
