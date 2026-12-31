const input = document.getElementById('job_application_location');
const menu = document.querySelector('.pac-container');
const toggle = open => { menu.style.display = open ? 'block' : 'none'; };
for (const type of ['focus', 'input']) input.addEventListener(type, () => toggle(true));
input.addEventListener('blur', () => setTimeout(() => toggle(false), 120));
for (const item of menu.children) {
  item.addEventListener('mousedown', event => event.preventDefault());
  item.addEventListener('click', () => { input.value = item.textContent; toggle(false); });
}

document.getElementById('application_form').addEventListener('submit', event => {
  event.preventDefault();
  document.querySelector('main').innerHTML = '<div class="confirmation__content"><h1>Demo complete</h1><p>On a real application, this is the moment you decide to send it. Nothing was sent here.</p></div>';
  parent.kareerDemo.submitted();
});

// Highlight values as they arrive, so the fill reads from a distance.
const seen = new WeakMap();
setInterval(() => {
  for (const control of document.querySelectorAll('.field input, .field select, .field textarea')) {
    if (seen.has(control) && seen.get(control) !== control.value && control.value && document.activeElement !== control) {
      control.classList.remove('arrived'); void control.offsetWidth; control.classList.add('arrived');
    }
    seen.set(control, control.value);
  }
}, 60);

import('../../../../src/targets/extension/content/index.js');
