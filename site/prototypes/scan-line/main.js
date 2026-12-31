import { animate, stagger } from 'motion';
import { clamp, once, still } from '../shared/page.js';
import { glass } from './glass.js';

const $ = selector => document.querySelector(selector), all = selector => [...document.querySelectorAll(selector)];
await Promise.all(['560 160px "Bricolage Grotesque"', '500 20px "Geist Mono"'].map(font => document.fonts.load(font))).catch(() => {});
glass($('#glass'), { hero: $('#hero'), closing: $('#closing') });

const xray = $('#xray'); let held = 0;
const cut = value => xray.style.setProperty('--cut', `${clamp(value, .04, .96) * 100}%`);
xray.addEventListener('pointermove', event => { const box = xray.getBoundingClientRect(); held = performance.now(); cut((event.clientY - box.top) / box.height); });
const follow = () => { if (performance.now() - held < 1500) return; const box = xray.getBoundingClientRect(); if (box.bottom > 0 && box.top < innerHeight) cut((innerHeight * .82 - box.top) / (box.height * 1.18)); };
follow(); addEventListener('scroll', follow, { passive: true });

for (const answer of all('.answers button')) answer.addEventListener('click', () => answer.classList.toggle('on'));

if (!still.matches) {
  animate('.hero .lede, .hero .cta', { opacity: [0, 1], clipPath: ['inset(0 50% 0 50%)', 'inset(-10% 0% -10% 0%)'] }, { duration: .7, delay: stagger(.14, { startDelay: 1.35 }), ease: [.16, 1, .3, 1] });
  once([$('.answers')], list => [...list.children].forEach((answer, index) => {
    // Shows once that the rows react.
    setTimeout(() => answer.classList.add('on'), 250 + index * 260); setTimeout(() => answer.classList.remove('on'), 1500 + index * 260);
  }), '0px 0px -45% 0px');
  for (const [index, row] of all('.sites li').entries()) { row.style.clipPath = 'inset(0 50%)'; once([row], () => animate(row, { clipPath: ['inset(0 50%)', 'inset(0 0%)'] }, { duration: .8, delay: index * .04, ease: [.16, 1, .3, 1] })); }
  for (const amount of all('.amount')) once([amount], () => animate(amount, { scaleX: [.2, 1], filter: ['blur(14px)', 'blur(0px)'] }, { type: 'spring', stiffness: 150, damping: 17 }));
  once([$('.closing h2')], heading => animate(heading, { letterSpacing: ['.16em', '-.05em'], clipPath: ['inset(-10% 50%)', 'inset(-10% -5%)'] }, { duration: 1.2, ease: [.16, 1, .3, 1] }));
}
