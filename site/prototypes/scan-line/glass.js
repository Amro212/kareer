import { clamp, loop, mix, onTheme, pointer, progress, root, smooth, still } from '../shared/page.js';

const vertex = `#version 300 es
const vec2 p[3] = vec2[](vec2(-1., -1.), vec2(3., -1.), vec2(-1., 3.));
void main() { gl_Position = vec4(p[gl_VertexID], 0., 1.); }`;

const fragment = `#version 300 es
precision highp float;
uniform vec2 size; uniform float ratio, time, turn, scroll, dark, width, power;
uniform vec2 center; uniform sampler2D form, history;
out vec4 color;
float hash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.), f.x), f.y); }
float box(vec2 p, vec2 half_, float r) { vec2 q = abs(p) - half_ + r; return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r; }

// Page-long wall of empty form fields. x: outline, y: inside, z: typed line.
vec3 fields(vec2 p) {
  vec2 cell = vec2(296., 116.);
  p.x -= size.x * .5 + cell.x * .5; p.y += scroll * .82;
  vec2 id = floor(p / cell), at = p - (id + .5) * cell;
  float d = box(at - vec2(0., 12.), vec2(132., 29.), 7.);
  float label = 1. - smoothstep(0., 1.2, box(at - vec2(-132. + 36. + hash(id) * 30., -31.), vec2(36. + hash(id) * 30., 4.), 4.));
  float typed = 1. - smoothstep(0., 1.2, box(at - vec2(-116. + 34. + hash(id + 9.) * 62., 12.), vec2(34. + hash(id + 9.) * 62., 6.), 5.));
  return vec3(max(1. - smoothstep(.6, 1.8, abs(d)), label * .75), 1. - smoothstep(-1., 1., d), typed);
}
void main() {
  vec2 p = vec2(gl_FragCoord.x, size.y * ratio - gl_FragCoord.y) / ratio;
  vec2 across = vec2(cos(turn), sin(turn));
  float d = dot(p - center, across), inside = 1. - smoothstep(width - 1.2, width, abs(d));
  float lens = d / width;
  // The bar bends what is under it, more at its edges.
  vec2 bent = p - across * inside * d * (.36 - .5 * pow(abs(lens), 5.));
  vec2 split = across * inside * (1.5 + 7. * pow(abs(lens), 3.)) * sign(d);

  vec2 a = (bent - split) / size, b = bent / size, c = (bent + split) / size;
  vec2 lift = vec2(0., scroll / size.y);
  vec4 fa = texture(form, a + lift), fb = texture(form, b + lift), fc = texture(form, c + lift);
  float on = step(b.y + lift.y, 1.);
  vec3 outline = vec3(fa.r, fb.r, fc.r) * on, letters = vec3(fa.g, fb.g, fc.g) * on; float plate = fb.b * on;
  vec2 seen = texture(history, vec2(b.x, .5)).rg;
  float read = max(seen.r, inside), heat = max(seen.g, inside * .6);

  vec3 wall = fields(bent);
  float quiet = on * smoothstep(0., .25, 1. - (b.y + lift.y)) * (1. - smoothstep(.36, .52, abs(p.x / size.x - .5)));
  float above = mix(seen.r, step(dot(bent - center, across), 0.), smoothstep(.5, 1.2, turn));
  float glow = exp(-abs(d) / 210.) * power, halo = exp(-abs(d) / 60.) * power;
  float lit = .22 + glow * 1.25;
  wall *= 1. - quiet * .85;
  // Keep the reading column calm.
  wall *= mix(.26, 1., smoothstep(.27, .46, abs(p.x / size.x - .5)));

  float dust = pow(noise(p * .16 + vec2(time * .5, -time * .8)) * noise(p * .41 - time * .6), 3.) * 4.;
  vec3 lime = vec3(.772, .96, .353);

  vec3 night = vec3(.047, .055, .035);
  night += lime * (glow * .17 + halo * .12 + glow * dust * .16);
  night += vec3(.42, .48, .34) * wall.x * lit * .75 + lime * wall.x * glow * .5;
  night += lime * wall.y * above * (.03 + glow * .12) + lime * wall.z * above * (.13 + glow * .7);
  night += lime * plate * (.035 + heat * .2);
  night = mix(night, mix(vec3(.45, .5, .38), lime, clamp(glow + heat, 0., 1.)), outline * .9);
  night = mix(night, mix(vec3(.957, .953, .914), lime, heat * .75), letters * read);

  vec3 day = vec3(.941, .937, .89);
  day = mix(day, vec3(.80, .97, .45), clamp(glow * .62 + halo * .3 + glow * dust * .25, 0., 1.));
  day = mix(day, vec3(.35, .39, .28), wall.x * clamp(.24 + glow * .6, 0., 1.));
  day = mix(day, vec3(.77, .96, .35), wall.y * above * (.22 + glow * .4));
  day = mix(day, vec3(.2, .25, .1), wall.z * above * (.2 + glow * .6));
  day = mix(day, mix(vec3(1., .998, .98), lime, clamp(heat * 1.1, 0., 1.)), plate * .92);
  day = mix(day, vec3(.125, .137, .11), outline);
  day = mix(day, vec3(.125, .137, .11), letters * read);

  vec3 shade = mix(day, night, dark);
  // Glass: bright rims, a soft body and a moving reflection.
  float rim = smoothstep(.80, .985, abs(lens)) * inside, along = dot(p - center, vec2(-across.y, across.x));
  float streak = smoothstep(.12, 0., abs(lens + .45)) * (.5 + .5 * sin(along * .006 + time * .8));
  shade += inside * lime * mix(.03, .10, dark) * power;
  shade = mix(shade, mix(vec3(.30, .43, .06), vec3(.93, 1., .72), dark), rim * .85 * power);
  shade += inside * streak * mix(.25, .34, dark) * power;
  float line = exp(-abs(d) / 2.2) * power;
  shade = mix(shade, mix(vec3(.36, .55, .02), vec3(.96, 1., .8), dark), line * .75);
  color = vec4(shade + (hash(gl_FragCoord.xy) - .5) / 160., 1.);
}`;

export function glass(canvas, { hero, closing }) {
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false });
  if (!gl) return null;
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = gl.createShader(type); gl.shaderSource(shader, source); gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program); gl.useProgram(program); gl.bindVertexArray(gl.createVertexArray());
  const at = Object.fromEntries(['size', 'ratio', 'time', 'turn', 'scroll', 'dark', 'width', 'power', 'center', 'form', 'history'].map(name => [name, gl.getUniformLocation(program, name)]));
  gl.uniform1i(at.form, 0); gl.uniform1i(at.history, 1);
  const texture = unit => {
    gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    for (const [key, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, key, value);
  };
  texture(0); texture(1);
  root.classList.add('gl');

  const CELLS = 512, read = new Float32Array(CELLS), heat = new Float32Array(CELLS), bytes = new Uint8Array(CELLS * 2);
  let width = 0, height = 0, ratio = 1, dirty = true, clock = 0, last = -80, x = -80;
  if (still.matches) read.fill(1);

  /** Draws outlines in red, letters in green and field interiors in blue. */
  function drawForm() {
    const sheet = document.createElement('canvas'), scale = Math.min(devicePixelRatio, 2); sheet.width = width * scale; sheet.height = height * scale;
    const pen = sheet.getContext('2d'), page = scrollY; pen.scale(scale, scale); pen.fillStyle = '#000'; pen.fillRect(0, 0, width, height); pen.globalCompositeOperation = 'lighter';
    for (const slot of hero.querySelectorAll('.slot')) {
      const box = slot.getBoundingClientRect(), text = slot.firstElementChild, style = getComputedStyle(text), y = box.top + page;
      pen.beginPath(); pen.roundRect(box.left, y, box.width, box.height, 12); pen.fillStyle = '#00f'; pen.fill(); pen.lineWidth = 2.5; pen.strokeStyle = '#f00'; pen.stroke();
      pen.fillStyle = '#0f0'; pen.font = `${style.fontWeight} ${style.fontSize} "Bricolage Grotesque"`; pen.letterSpacing = style.letterSpacing; pen.textAlign = 'center'; pen.textBaseline = 'alphabetic';
      const metrics = pen.measureText('Hx'), size = parseFloat(style.fontSize);
      pen.fillText(text.textContent, box.left + box.width / 2 + parseFloat(style.letterSpacing) / 2, y + box.height / 2 + metrics.actualBoundingBoxAscent / 2 - size * .02);
    }
    gl.activeTexture(gl.TEXTURE0); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sheet);
  }
  new ResizeObserver(() => { dirty = true; }).observe(hero);
  onTheme(dark => gl.uniform1f(at.dark, dark ? 1 : 0));
  const mouse = pointer();

  return loop(canvas, (_, delta) => {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (w !== width || h !== height || dirty) {
      width = w; height = h; dirty = false; ratio = Math.min(devicePixelRatio, w * h > 1.6e6 ? 1 : 1.5);
      canvas.width = w * ratio; canvas.height = h * ratio; gl.viewport(0, 0, canvas.width, canvas.height); drawForm();
    }
    clock += delta; mouse.step(delta);
    const box = hero.getBoundingClientRect(), end = closing.getBoundingClientRect(), view = innerHeight;
    const leave = clamp(-box.top / (view * .62)), back = clamp((view * .62 - end.top) / (view * .55)), flat = still.matches ? (scrollY > 40 ? 1 : 0) : smooth(0, 1, leave) * (1 - smooth(0, 1, back));

    // One full pass types the headline, then the bar idles or follows the pointer.
    const pass = clamp((clock - .25) / 1.75), eased = pass < .5 ? 2 * pass * pass : 1 - (2 - 2 * pass) ** 2 / 2;
    const idle = w * (.5 + .49 * Math.cos((clock - 2) * .42)), free = mix(idle, mouse.x, mouse.on);
    const goal = pass < 1 ? mix(-80, w + 60, eased) : free;
    x = still.matches ? w * .93 : pass < 1 ? goal : x + (goal - x) * (1 - Math.exp(-delta * (mouse.on > .5 ? 9 : 2.4)));

    if (flat < .5) for (let cell = 0, from = Math.min(last, x) - 6, to = Math.max(last, x) + 6; cell < CELLS; cell++) { const place = (cell + .5) / CELLS * w; if (place >= from && place <= to) { read[cell] = 1; heat[cell] = 1; } }
    last = x; const cool = Math.exp(-delta * 1.5);
    for (let cell = 0; cell < CELLS; cell++) { heat[cell] *= cool; bytes[cell * 2] = read[cell] * 255; bytes[cell * 2 + 1] = heat[cell] * 255; }
    gl.activeTexture(gl.TEXTURE1); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG8, CELLS, 1, 0, gl.RG, gl.UNSIGNED_BYTE, bytes);

    gl.uniform2f(at.size, w, h); gl.uniform1f(at.ratio, ratio); gl.uniform1f(at.time, clock); gl.uniform1f(at.turn, flat * Math.PI / 2);
    gl.uniform1f(at.scroll, Math.max(0, scrollY)); gl.uniform1f(at.width, mix(w < 700 ? 26 : 46, 17, flat)); gl.uniform1f(at.power, 1);
    gl.uniform2f(at.center, mix(x, w / 2, flat), mix(h / 2, view * .82, flat));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  });
}
