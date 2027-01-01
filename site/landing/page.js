import { chromeStore, firefoxStore } from '../src/browser-stores.ts';

export const root = document.documentElement;
export const still = matchMedia('(prefers-reduced-motion: reduce)');
export const desktopNav = matchMedia('(min-width: 1025px) and (min-height: 541px) and (hover: hover) and (pointer: fine)');
export const pageScroll = document.querySelector('.page-scroll');
export const clamp = (value, low = 0, high = 1) => Math.min(high, Math.max(low, value));
export const mix = (a, b, t) => a + (b - a) * t;
export const smooth = (low, high, value) => { const t = clamp((value - low) / (high - low)); return t * t * (3 - 2 * t); };
export const isDark = () => root.dataset.theme === 'dark';

/** 0 when the element's top reaches the top of the screen, 1 when its bottom reaches the bottom. */
export const progress = element => { const box = element.getBoundingClientRect(); return clamp(-box.top / Math.max(1, box.height - innerHeight)); };

const listeners = new Set();
export const onTheme = listener => { listeners.add(listener); listener(isDark()); };

const toggle = document.querySelector('[data-theme-toggle]');
const nameToggle = () => toggle.setAttribute('aria-label', isDark() ? 'Use light theme' : 'Use dark theme');
if (toggle) nameToggle();
toggle?.addEventListener('click', () => {
  root.dataset.theme = isDark() ? 'light' : 'dark';
  try { localStorage.setItem('kareer-theme', root.dataset.theme); } catch { /* Storage can be blocked. */ }
  nameToggle();
  for (const listener of listeners) listener(isDark());
});

const stores = { chrome: chromeStore, firefox: firefoxStore };
for (const link of document.querySelectorAll('[data-store]')) link.href = stores[link.dataset.store];
if (!/Mobi|Android|iPhone|iPad/i.test(navigator.userAgent)) {
  const browser = /Firefox\//.test(navigator.userAgent) ? 'firefox' : /Chrome\//.test(navigator.userAgent) ? 'chrome' : null;
  if (browser) for (const link of document.querySelectorAll('[data-install]')) {
    link.href = stores[browser];
    if (!link.classList.contains('small')) link.textContent = `Add to ${browser === 'chrome' ? 'Chrome' : 'Firefox'} for free`;
  }
}

/** Runs `frame(seconds, delta)` only while the element can be seen. */
export function loop(element, frame) {
  let visible = false, id = 0, last = 0;
  const tick = now => { const delta = Math.min(.05, (now - last) / 1000); last = now; frame(now / 1000, delta); id = visible && !still.matches ? requestAnimationFrame(tick) : 0; };
  const wake = () => { if (visible && !id) { last = performance.now(); id = requestAnimationFrame(tick); } };
  new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; wake(); }, { rootMargin: '10%' }).observe(element);
  // With reduced motion the scene is still, and is redrawn only when the layout or theme changes.
  addEventListener('scroll', wake, { passive: true }); pageScroll?.addEventListener('scroll', wake, { passive: true }); addEventListener('resize', wake); listeners.add(wake); still.addEventListener('change', wake);
  return wake;
}

export function pointer() {
  const state = { x: innerWidth / 2, y: innerHeight / 2, tx: innerWidth / 2, ty: innerHeight / 2, vx: 0, vy: 0, on: 0, seen: false };
  addEventListener('pointermove', event => { if (event.pointerType === 'touch') return; state.tx = event.clientX; state.ty = event.clientY; state.seen = true; }, { passive: true });
  root.addEventListener('pointerleave', () => { state.seen = false; });
  state.step = delta => {
    const ease = 1 - Math.exp(-delta * 10), x = state.x, y = state.y;
    state.x += (state.tx - x) * ease; state.y += (state.ty - y) * ease;
    state.vx = mix(state.vx, state.x - x, .3); state.vy = mix(state.vy, state.y - y, .3);
    state.on += ((state.seen ? 1 : 0) - state.on) * ease;
  };
  return state;
}

/** Splits text into words and letters without changing what assistive tech reads. */
export function letters(element) {
  const text = element.textContent.trim(), spans = [];
  element.setAttribute('aria-label', text); if (!/^H\d$/.test(element.tagName)) element.setAttribute('role', 'text');
  element.replaceChildren(...text.split(' ').flatMap((word, index) => {
    const box = document.createElement('span'); box.className = 'word'; box.ariaHidden = 'true';
    for (const letter of word) { const span = document.createElement('span'); span.className = 'letter'; span.textContent = letter; box.append(span); spans.push(span); }
    return index ? [' ', box] : [box];
  }));
  return spans;
}

export function once(elements, run, margin = '0px 0px -18% 0px') {
  const observer = new IntersectionObserver(entries => { for (const entry of entries) if (entry.isIntersecting) { observer.unobserve(entry.target); run(entry.target); } }, { rootMargin: margin });
  for (const element of elements) observer.observe(element);
}

const LENGTHS = { fill: 9, review: 4.5, rewrite: 5, profile: 6, documents: 10 };
const order = Object.keys(LENGTHS);

function mountDemo(demo) {
  const frame = demo.querySelector('.demo-frame'), caption = demo.querySelector('.demo-caption'), buttons = [...demo.querySelectorAll('[data-scene]')];
  let iframe = null, ready = false, wanted = null, touring = false, watched = false;

  const say = text => { caption.textContent = text; caption.classList.remove('swap'); void caption.offsetWidth; caption.classList.add('swap'); };
  const send = (type, detail) => iframe?.contentWindow.postMessage({ source: 'kareer-landing', type, ...detail }, location.origin);
  const mark = (scene, playing) => { for (const button of buttons) {
    const active = button.dataset.scene === scene;
    button.setAttribute('aria-pressed', String(active)); button.classList.toggle('playing', active && playing);
    button.style.setProperty('--length', `${LENGTHS[button.dataset.scene]}s`);
  } };

  function size() {
    if (!iframe) return;
    // Reflow the real demo at phone dimensions. Only scale the desktop artboard.
    const width = frame.clientWidth;
    const inner = Math.max(width, Number(getComputedStyle(frame).getPropertyValue('--demo-width')));
    const scale = width / inner;
    iframe.style.width = `${inner}px`;
    iframe.style.height = `${frame.clientHeight / scale}px`;
    iframe.style.transform = `scale(${scale})`;
  }
  function load() {
    if (iframe) return;
    iframe = document.createElement('iframe');
    iframe.title = 'Kareer running on a fictional job application'; iframe.src = `/demo/?theme=${root.dataset.theme}`;
    frame.append(iframe); size();
  }
  function play(scene) { touring = false; load(); if (ready) send('scene', { scene }); else wanted = scene; mark(scene, true); }

  for (const button of buttons) button.addEventListener('click', () => {
    const box = demo.getBoundingClientRect();
    if (box.height <= innerHeight && (box.top < 0 || box.bottom > innerHeight)) {
      demo.scrollIntoView({ block: 'center', behavior: still.matches ? 'auto' : 'smooth' });
    }
    play(button.dataset.scene);
  });
  for (const link of document.querySelectorAll('[data-show]')) link.addEventListener('click', () => {
    demo.scrollIntoView({ block: 'center', behavior: still.matches ? 'auto' : 'smooth' });
    play(link.dataset.show);
  });

  const start = () => { if (ready && watched && !still.matches && touring === null) { touring = true; send('scene', { scene: order[0] }); } };
  touring = null;
  addEventListener('message', ({ source, origin, data }) => {
    if (!iframe || source !== iframe.contentWindow || origin !== location.origin || data?.source !== 'kareer-demo') return;
    const { type, scene, text } = data;
    if (type === 'ready') { ready = true; iframe.classList.add('ready'); send('theme', { theme: root.dataset.theme }); if (wanted) { send('scene', { scene: wanted }); wanted = null; } else start(); }
    if (type === 'scene') mark(scene, true);
    if (type === 'caption') say(text);
    if (type === 'done' || type === 'failed') {
      mark(scene, false);
      const next = order[order.indexOf(scene) + 1];
      if (touring && watched && next) send('scene', { scene: next });
      else say('Your turn. Click around in it.');
    }
    if (type === 'handover') { touring = false; mark(null, false); say('It is all yours. Press any button to watch again.'); }
    if (type === 'reset') { mark(null, false); say('Fresh form. Press Autofill in the panel.'); }
    if (type === 'submitted') say('That is the end. You pressed it, and nothing was sent.');
  });
  onTheme(dark => send('theme', { theme: dark ? 'dark' : 'light' }));

  // Keep a demo that was aligned to the screen in place when the hero reflows on rotation.
  let demoTop = demo.getBoundingClientRect().top + scrollY;
  let aligned = Math.abs(scrollY - demoTop) < 2;
  addEventListener('scroll', () => {
    // Safari can adjust scrollY before delivering the corresponding resize.
    if (Math.abs(demo.getBoundingClientRect().top + scrollY - demoTop) < 1) {
      aligned = Math.abs(scrollY - demoTop) < 2;
    }
  }, { passive: true });
  const resize = new ResizeObserver(() => {
    const nextTop = demo.getBoundingClientRect().top + scrollY;
    if (aligned && nextTop !== demoTop && demo.offsetHeight === innerHeight) {
      demo.scrollIntoView({ block: 'start' });
    }
    demoTop = nextTop;
    size();
  });
  resize.observe(frame);
  const hero = document.querySelector('.hero');
  if (hero) resize.observe(hero);
  new IntersectionObserver(([entry], observer) => { if (entry.isIntersecting) { observer.disconnect(); load(); } }, { rootMargin: '900px' }).observe(frame);
  new IntersectionObserver(([entry]) => { watched = entry.isIntersecting; start(); }, { threshold: .45 }).observe(frame);
}
for (const demo of document.querySelectorAll('[data-demo]')) mountDemo(demo);

const navRow = document.querySelector('.nav-row');
if (navRow && pageScroll) {
  let lastY = pageScroll.scrollTop;
  pageScroll.addEventListener('scroll', () => {
    if (!desktopNav.matches) return;
    const nextY = pageScroll.scrollTop;
    if (nextY > 8 && Math.abs(nextY - lastY) < 8) return;
    navRow.classList.toggle('away', nextY > 64 && nextY > lastY);
    // Taking the row out can enlarge the viewport and clamp scrollTop at the bottom.
    lastY = pageScroll.scrollTop;
  }, { passive: true });
  desktopNav.addEventListener('change', () => {
    navRow.classList.remove('away');
    lastY = pageScroll.scrollTop;
  });

  // When focus is outside the reading pane, preserve the document's scroll keys.
  addEventListener('keydown', event => {
    if (!desktopNav.matches || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    const fromBody = event.target === document.body;
    if (!fromBody && !navRow.contains(event.target)) return;
    const page = Math.max(1, pageScroll.clientHeight - 32);
    const steps = { ArrowUp: -40, ArrowDown: 40, PageUp: -page, PageDown: page };
    if (event.key === 'Home') pageScroll.scrollTop = 0;
    else if (event.key === 'End') pageScroll.scrollTop = pageScroll.scrollHeight;
    else if (Object.hasOwn(steps, event.key)) pageScroll.scrollBy(0, steps[event.key]);
    else if (event.key === ' ' && fromBody) pageScroll.scrollBy(0, event.shiftKey ? -page : page);
    else return;
    event.preventDefault();
  });
}

if (location.pathname === '/' && navRow) {
  for (const link of navRow.querySelectorAll('nav a')) link.href = link.hash;
  navRow.querySelector('.brand').addEventListener('click', event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    (desktopNav.matches ? pageScroll : window).scrollTo({ top: 0, behavior: still.matches ? 'auto' : 'smooth' });
  });
}
