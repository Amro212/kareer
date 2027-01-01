import { animate } from 'motion';
import { isDark, onTheme, root, still } from '../landing/page.js';
import { storm } from '../landing/storm.js';

const canvas = document.querySelector('#storm');
if (canvas) storm(canvas, {});

if (!still.matches) {
  const heading = document.querySelector('main h1');
  if (heading) animate(heading, { opacity: [0, 1, 1], scale: [1.35, .97, 1], rotate: [-3, .4, 0] }, { duration: .6, times: [0, .6, 1], ease: 'easeOut' });
}

onTheme(dark => {
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#10130c' : '#dcdccb');
});

void isDark;
void root;
