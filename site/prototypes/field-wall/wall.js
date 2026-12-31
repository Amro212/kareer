import { clamp, isDark, loop, mix, pointer, smooth, still } from '../shared/page.js';

const LABELS = ['Full name', 'Name', 'First and last name', 'Legal name', 'Your name', 'Applicant name', 'Name again', 'Print your name', 'Candidate name', 'Name on résumé', 'Preferred name', 'Signature', 'Confirm name'];
const GAP = 16;
const COLORS = {
  light: { ground: '#c5f55a', line: '#4d651a', label: '#2a340f', empty: '#d6f98a', full: '#fffefa', text: '#20231c', hot: '#20231c', hotText: '#c5f55a', shadow: '#6d8c26' },
  dark: { ground: '#14170f', line: '#74855a', label: '#d9dfc9', empty: '#1d2215', full: '#c5f55a', text: '#20231c', hot: '#fffefa', hotText: '#20231c', shadow: '#5d7a22' },
};
const mouse = pointer();
let stepped = 0;

/** A wall of boxes that all ask for the same name, laid out around the `hole` element. */
export function wall(canvas, hole, { zoom = () => 0 } = {}) {
  const pen = canvas.getContext('2d');
  let cells = [], width = 0, height = 0, name = 'Alex Morgan', wave = 0, born = 0;

  function layout() {
    const ratio = Math.min(devicePixelRatio, 2); width = canvas.clientWidth; height = canvas.clientHeight;
    canvas.width = width * ratio; canvas.height = height * ratio; pen.setTransform(ratio, 0, 0, ratio, 0, 0);
    const across = Math.max(1, Math.round(hole.offsetWidth / 280)), down = Math.max(3, Math.round(hole.offsetHeight / 116));
    const w = (hole.offsetWidth + GAP) / across - GAP, h = (hole.offsetHeight + GAP) / down - GAP;
    const box = hole.getBoundingClientRect(), at = canvas.getBoundingClientRect(), left = box.left - at.left, top = box.top - at.top;
    cells = [];
    for (let column = -6; column < across + 6; column++) for (let row = -7; row < down + 7; row++) {
      if (column >= 0 && column < across && row >= 0 && row < down) continue;
      const x = left + column * (w + GAP), y = top + row * (h + GAP);
      if (x > width + w || x < -w * 2 || y > height + h || y < -h * 2) continue;
      const index = Math.abs(column * 7 + row * 5 + 70);
      cells.push({ x, y, w, h, cx: x + w / 2, cy: y + h / 2, label: LABELS[index % LABELS.length], full: 0, heat: 0, shown: '', reach: Math.hypot(x + w / 2 - width / 2, (y + h / 2 - height / 2) * 1.3) });
    }
  }
  new ResizeObserver(layout).observe(canvas); new ResizeObserver(layout).observe(hole);

  const wake = loop(canvas, (now, delta) => {
    if (!cells.length) return;
    if (stepped !== now) { mouse.step(delta); stepped = now; }
    born += delta; wave += delta;
    const color = COLORS[isDark() ? 'dark' : 'light'], z = zoom(), at = canvas.getBoundingClientRect(), mx = mouse.x - at.left, my = mouse.y - at.top;
    const scale = 1 + z * z * 2.4, far = Math.hypot(width, height) / 2, front = still.matches ? 1e4 : wave * 620, cycle = far * 2.6;
    pen.clearRect(0, 0, width, height);
    for (const cell of cells) {
      const near = mouse.on * Math.exp(-((cell.cx - mx) ** 2 + ((cell.cy - my) * 1.25) ** 2) / 34000);
      cell.heat = mix(cell.heat, near, 1 - Math.exp(-delta * 12));
      const lag = (front - cell.reach) % cycle, filled = front > cell.reach && lag < cycle * .74;
      cell.full = clamp(cell.full + (filled || near > .4 ? 1 : -1) * delta * 2.6);
      if (still.matches) cell.full = 1;
    }
    cells.sort((a, b) => a.heat - b.heat);
    for (const cell of cells) {
      const arrive = still.matches ? 1 : smooth(0, .5, born - cell.reach / 1500), heat = cell.heat, ease = 1 - (1 - cell.full) ** 3;
      if (!arrive) continue;
      const dx = cell.cx - width / 2, dy = cell.cy - height / 2, away = Math.hypot(cell.cx - mx, cell.cy - my) || 1;
      const x = width / 2 + dx * scale + (cell.cx - mx) / away * heat * 12, y = height / 2 + dy * scale + (cell.cy - my) / away * heat * 12 + (1 - arrive) * 90;
      const pop = scale * (.7 + .3 * arrive) * (1 + heat * .16 + Math.sin(ease * Math.PI) * .05), w = cell.w * pop, h = cell.h * pop;
      if (x + w / 2 < -20 || x - w / 2 > width + 20 || y + h / 2 < -20 || y - h / 2 > height + 20) continue;
      pen.save(); pen.translate(x - w / 2, y - h / 2); pen.scale(pop, pop);
      const top = 29, boxHeight = cell.h - top;
      pen.fillStyle = color.label; pen.font = '650 18px "DM Sans"'; pen.textBaseline = 'middle'; pen.fillText(cell.label, 3, 12);
      if (heat > .04) { pen.fillStyle = color.shadow; pen.beginPath(); pen.roundRect(0, top + heat * 11, cell.w, boxHeight, 13); pen.fill(); }
      pen.beginPath(); pen.roundRect(0, top, cell.w, boxHeight, 13); pen.fillStyle = color.empty; pen.fill();
      pen.save(); pen.clip();
      if (ease > 0) { pen.fillStyle = heat > .45 ? color.hot : color.full; pen.fillRect(0, top, cell.w * ease, boxHeight); }
      const text = name.slice(0, Math.ceil(name.length * cell.full));
      if (text && cell.full > .05) { pen.fillStyle = heat > .45 ? color.hotText : color.text; pen.font = `700 ${Math.min(31, boxHeight * .5)}px "Bricolage Grotesque"`; pen.fillText(text, 17, top + boxHeight / 2 + 1, cell.w - 30); }
      pen.restore();
      pen.lineWidth = 2.5; pen.strokeStyle = cell.full > .5 ? color.text : color.line; pen.beginPath(); pen.roundRect(1, top, cell.w - 2, boxHeight - 1, 13); pen.stroke();
      pen.restore();
    }
  });
  return {
    write(value) { name = value.trim() || 'Alex Morgan'; for (const cell of cells) cell.full = Math.min(cell.full, .35); wave = Math.max(wave, 0); wave = far(); wake(); },
  };
  function far() { return (Math.hypot(width, height) / 2 + 40) / 620; }
}
