import { animate, scroll, stagger } from 'motion';
import { desktopNav, once, pageScroll, still } from './page.js';
import { storm } from './storm.js';

const $ = selector => document.querySelector(selector), all = selector => [...document.querySelectorAll(selector)];
await document.fonts.load('800 58px "Bricolage Grotesque"').then(() => Promise.all([document.fonts.load('650 24px "DM Sans"'), document.fonts.load('500 24px "Geist Mono"')])).catch(() => {});

storm($('#storm'), { hero: $('.hero'), frame: $('.demo-frame'), closing: $('.closing') });

if (still.matches) {
  for (const word of all('.hero .slam')) word.style.opacity = 1;
  $('.source b').textContent = $('.source b').dataset.type; $('.copies').classList.add('filled');
} else {
  const mark = $('.hero .mark'); mark.style.setProperty('--swipe', 0);
  animate('.hero .slam', { opacity: [0, 1, 1], scale: [2.6, .94, 1], rotate: [-9, 1.5, 0] }, { duration: .62, delay: stagger(.17, { startDelay: .25 }), times: [0, .62, 1], ease: [[.5, 0, .9, .5], [.2, .9, .3, 1]] });
  animate(0, 1, { duration: .5, delay: 1.12, ease: [.7, 0, .2, 1], onUpdate: value => mark.style.setProperty('--swipe', value) });
  animate('.hero .lede, .hero .cta', { y: [70, 0], rotate: [2.5, 0], opacity: [0, 1] }, { type: 'spring', stiffness: 170, damping: 19, delay: stagger(.12, { startDelay: .95 }) });

  // Scroll-linked effects follow the desktop reading pane or the mobile document.
  const scrollEffects = [];
  const track = (animation, options) => scrollEffects.push({ animation, options });
  all('.sheet').forEach((sheet, index) => {
    const inner = sheet.firstElementChild, lean = [-7, 8, -6][index], rest = [-.7, .6, 0][index];
    track(animate(inner, { rotate: [lean, rest], scale: [.86, 1], y: [120, 0] }, { ease: [.2, .7, .3, 1] }), { target: sheet, offset: ['start end', 'start 9vh'] });
  });
  track(animate('.page.left', { rotate: [0, -11], x: ['0%', '-13%'] }, { ease: 'linear' }), { target: $('.fan'), offset: ['start end', 'center center'] });
  track(animate('.page.right', { rotate: [0, 11], x: ['0%', '13%'] }, { ease: 'linear' }), { target: $('.fan'), offset: ['start end', 'center center'] });
  all('.sites li').forEach((item, index) => track(animate(item, { x: [index % 2 ? '38vw' : '-38vw', '0vw'], rotate: [index % 2 ? 5 : -5, 0] }, { ease: [.2, .8, .3, 1] }), { target: item, offset: ['start 1.15', 'start .68'] }));

  let stopTracking = [];
  const trackScroll = () => {
    for (const stop of stopTracking) stop();
    const container = desktopNav.matches ? pageScroll : document.scrollingElement;
    stopTracking = scrollEffects.map(({ animation, options }) => scroll(animation, { ...options, container }));
  };
  desktopNav.addEventListener('change', trackScroll);
  trackScroll();

  for (const word of all('mark')) word.style.setProperty('--drawn', '0%');
  once([$('.page.front')], page => page.querySelectorAll('mark').forEach((word, index) => setTimeout(() => word.style.setProperty('--drawn', '100%'), 250 + index * 260)), '0px 0px -45% 0px');

  const receipt = $('.receipt'); receipt.style.clipPath = 'inset(0 0 100%)';
  once([$('.printer')], () => {
    // A receipt printer feeds a line at a time.
    animate(receipt, { y: ['-88%', '-66%', '-66%', '-40%', '-40%', '-18%', '-18%', '0%'], clipPath: ['inset(88% 0 0)', 'inset(66% 0 0)', 'inset(66% 0 0)', 'inset(40% 0 0)', 'inset(40% 0 0)', 'inset(18% 0 0)', 'inset(18% 0 0)', 'inset(0% 0 0)'] }, { duration: 1.7, ease: 'easeInOut' });
  }, '0px 0px -30% 0px');

  for (const heading of all('.docs h2, .price h2, .folder h2, .closing h2')) {
    heading.style.opacity = 0;
    once([heading], () => animate(heading, { opacity: [0, 1, 1], scale: [1.5, .97, 1], rotate: [-4, .6, 0] }, { duration: .6, times: [0, .6, 1], ease: 'easeOut' }));
  }
  once([$('.copies')], copies => {
    const target = $('.source b'), text = target.dataset.type; let length = 0;
    const type = () => { target.textContent = text.slice(0, ++length); if (length < text.length) setTimeout(type, 62); else copies.classList.add('filled'); };
    setTimeout(type, 200);
  }, '0px 0px -12% 0px');
}

let presses = 0;
$('#press').addEventListener('click', () => {
  const pad = $('.stamp-pad');
  const visibleBottom = desktopNav.matches ? pageScroll.getBoundingClientRect().bottom : innerHeight;
  if (pad.getBoundingClientRect().bottom > visibleBottom) {
    pad.scrollIntoView({ block: 'center', behavior: still.matches ? 'instant' : 'smooth' });
  }
  $('#stamped').textContent = `Checked by you. ${presses++ ? 'Again.' : 'This button sends nothing.'}`;
  if (still.matches) { $('#stamp').style.opacity = 1; return; }
  animate('#stamp', { opacity: [0, 1, 1, 1, 0], scale: [1.12, .96, 1, 1, 1] }, { duration: 2.4, times: [0, .09, .14, .88, 1], ease: 'easeOut' });
  animate('.ink .sheet-in', { x: [0, -7, 6, -3, 0], y: [0, 5, -3, 1, 0] }, { duration: .34, delay: .18 });
});
