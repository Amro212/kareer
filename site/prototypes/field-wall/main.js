import { animate, stagger } from 'motion';
import { clamp, letters, loop, mix, once, pointer, progress, smooth, still } from '../shared/page.js';
import { wall } from './wall.js';

const $ = selector => document.querySelector(selector), all = selector => [...document.querySelectorAll(selector)];
await Promise.all(['700 30px "Bricolage Grotesque"', '800 90px "Bricolage Grotesque"', '650 18px "DM Sans"'].map(font => document.fonts.load(font))).catch(() => {});

const hero = $('#hero'), big = $('#big'), edge = $('#edge'), fill = $('#fill'), inner = big.firstElementChild;
let opened = still.matches ? 1 : 0;

/** The centre box grows with the scroll until it is the page. */
function openField() {
  const p = still.matches ? 0 : progress(hero), grow = smooth(0, .86, p), W = innerWidth, H = big.parentElement.clientHeight;
  const w = big.offsetWidth * mix(.2, 1, opened), h = big.offsetHeight * mix(.12, 1, opened), shift = H * .02;
  const x = mix((W - w) / 2, -40, grow), top = mix((H - h) / 2 + shift, -40, grow), bottom = mix((H - h) / 2 - shift, -40, grow), round = mix(28, 0, grow);
  edge.style.clipPath = `inset(${top - 5}px ${x - 5}px ${bottom - 5}px round ${round + 5}px)`;
  fill.style.clipPath = `inset(${top}px ${x}px ${bottom}px round ${round}px)`;
  inner.style.transform = p ? `translateY(${-smooth(.12, .8, p) * H * .5}px) scale(${1 + grow * .12})` : '';
  inner.style.opacity = 1 - smooth(.34, .66, p); inner.style.visibility = p > .68 ? 'hidden' : '';
}
const front = wall($('#wall'), big, { zoom: () => still.matches ? 0 : progress(hero) });
const end = wall($('#wall-end'), $('#big-end'));
$('#name').addEventListener('input', event => { front.write(event.target.value); end.write(event.target.value); });
openField(); addEventListener('scroll', openField, { passive: true }); addEventListener('resize', openField);

const spans = all('h1 > span').flatMap(letters);
if (!still.matches) {
  inner.style.opacity = 0;
  animate(0, 1, { type: 'spring', stiffness: 120, damping: 15, delay: .35, onUpdate: value => { opened = value; openField(); if (value < .5) inner.style.opacity = 0; } });
  // The headline is typed, one key at a time.
  animate(spans, { opacity: [0, 1], y: [26, 0], scaleY: [1.5, 1] }, { duration: .16, delay: stagger(.042, { startDelay: .8 }), ease: 'easeOut' });
  animate('.hero .lede, .hero .cta, .hero .once', { opacity: [0, 1], scale: [.8, 1] }, { type: 'spring', stiffness: 260, damping: 18, delay: stagger(.1, { startDelay: 1.75 }) });

  // Letters thin out under the pointer. Widths are fixed first so nothing reflows.
  const mouse = pointer(); let boxes = [];
  const measure = () => { for (const span of spans) span.style.width = ''; const widths = spans.map(span => span.offsetWidth ? span.getBoundingClientRect().width : 0); boxes = spans.map((span, index) => { span.style.width = `${widths[index]}px`; return { span, weight: 780 }; }); };
  setTimeout(measure, 2400); let resized; addEventListener('resize', () => { clearTimeout(resized); resized = setTimeout(measure, 200); });
  loop(hero, (_, delta) => {
    mouse.step(delta);
    if (progress(hero) > .3) return;
    const places = boxes.map(({ span }) => span.getBoundingClientRect());
    boxes.forEach((box, index) => {
      const at = places[index], force = mouse.on * Math.exp(-((at.left + at.width / 2 - mouse.x) ** 2 + (at.top + at.height / 2 - mouse.y) ** 2) / 22000), next = Math.round(mix(780, 230, force));
      if (Math.abs(next - box.weight) > 6) { box.weight = next; box.span.style.fontWeight = next; }
    });
  });
}

for (const [index, strip] of all('.strip').entries()) {
  strip.innerHTML = Array.from({ length: 22 }, (_, cell) => `<span class="${(cell * 5 + index * 3) % 4 ? '' : 'on'}">${(cell * 5 + index * 3) % 4 ? '' : 'Alex Morgan'}</span>`).join('');
}
for (const block of all('[data-ask]')) {
  const answer = block.querySelector('[data-answer]'), text = answer.textContent, strips = block.querySelectorAll('.strip');
  answer.parentElement.setAttribute('role', 'text'); answer.parentElement.setAttribute('aria-label', text);
  const paint = () => {
    const box = block.getBoundingClientRect(); if (box.bottom < 0 || box.top > innerHeight) return;
    const travel = (innerHeight - box.top) / (box.height + innerHeight), typed = clamp((innerHeight * .42 - box.top) / (box.height * .42));
    strips[0].style.transform = `translateX(${-300 - travel * 1100}px)`; strips[1].style.transform = `translateX(${-1500 + travel * 1100}px)`;
    if (!still.matches) answer.textContent = text.slice(0, Math.round(typed * text.length));
  };
  paint(); addEventListener('scroll', paint, { passive: true }); addEventListener('resize', paint);
}

const reel = $('#reel'), choices = all('#sites button'); let chosen = -1, picked = false;
reel.innerHTML = choices.map(choice => `<b>${choice.textContent}</b>`).join('');
const pick = index => { chosen = index; reel.style.transform = `translateY(${-index * 100 / choices.length}%)`; choices.forEach((choice, at) => choice.setAttribute('aria-pressed', String(at === index))); };
choices.forEach((choice, index) => { choice.addEventListener('click', () => { picked = true; pick(index); }); choice.addEventListener('pointerenter', () => { picked = true; pick(index); }); });
pick(0);
if (!still.matches) setInterval(() => { const box = reel.parentElement.getBoundingClientRect(); if (!picked && box.top < innerHeight && box.bottom > 0) pick((chosen + 1) % choices.length); }, 1500);

for (const option of all('fieldset input')) option.addEventListener('change', () => {
  $('#total').textContent = option.value; $('#note').textContent = option.dataset.note;
  if (!still.matches) animate('#total', { scaleY: [.3, 1], scaleX: [1.12, 1] }, { type: 'spring', stiffness: 420, damping: 15 });
});

if (!still.matches) {
  for (const pair of all('.pair')) {
    pair.style.setProperty('--join', 0); const answer = pair.lastElementChild; answer.style.scale = 0;
    once([pair], () => animate(0, 1, { duration: .45, delay: .15, ease: [.7, 0, .3, 1], onUpdate: value => pair.style.setProperty('--join', value), onComplete: () => { answer.style.scale = 1; } }), '0px 0px -26% 0px');
  }
  // Section questions are typed as they arrive.
  for (const heading of all('.show h2, .sites h2, .price h2, .ask h2')) {
    const keys = letters(heading); for (const key of keys) key.style.opacity = 0;
    once([heading], () => animate(keys, { opacity: [0, 1], y: ['.3em', '0em'] }, { duration: .14, delay: stagger(.032) }));
  }
}
