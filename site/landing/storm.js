import { clamp, themeWipe, loop, onTheme, pointer, smooth, still } from './page.js';

const PAGES = [
  ['Job application', 'First name', 'Last name', 'Email', 'Phone', 'Street address'],
  ['Work history', 'Employer', 'Job title', 'Start date', 'End date', 'Reason for leaving'],
  ['Education', 'School', 'Degree', 'Field of study', 'Graduation year', 'GPA'],
  ['About you', 'Full name', 'Full name, again', 'City', 'Postal code', 'Country'],
  ['A few questions', 'Why do you want to work here?', 'What is your notice period?', 'How did you hear about us?', 'Expected salary', 'Website'],
  ['Create account', 'Email', 'Confirm email', 'Password', 'Confirm password', 'Security question'],
  ['Résumé upload', 'Now type it all again', 'Employer', 'Job title', 'Responsibilities', 'Skills'],
  ['References', 'Name', 'Relationship', 'Company', 'Phone', 'Email'],
];
const ANSWERS = ['Alex Morgan', 'alex.morgan@example.com', 'Toronto', 'Harbor Transit Software', 'Software Engineer', '+1 416 555 0142'];

function atlas() {
  const canvas = document.createElement('canvas'); canvas.width = 2048; canvas.height = 1324;
  const pen = canvas.getContext('2d');
  PAGES.forEach(([title, ...fields], index) => {
    pen.save(); pen.translate(index % 4 * 512, Math.floor(index / 4) * 662);
    const lime = index === 3, ink = index === 5;
    pen.fillStyle = lime ? '#c5f55a' : ink ? '#2b3024' : '#fffefa'; pen.fillRect(0, 0, 512, 662);
    pen.strokeStyle = ink ? '#8b957a' : '#20231c'; pen.lineWidth = 5; pen.strokeRect(2.5, 2.5, 507, 657);
    pen.fillStyle = ink ? '#fffefa' : '#20231c'; pen.font = '800 58px "Bricolage Grotesque"'; pen.letterSpacing = '-3px'; pen.fillText(title, 38, 88);
    fields.forEach((field, row) => {
      const y = 128 + row * 101;
      pen.fillStyle = ink ? '#fffefa' : '#20231c'; pen.font = '650 24px "DM Sans"'; pen.letterSpacing = '0px'; pen.fillText(field, 40, y + 22);
      pen.lineWidth = 3; pen.strokeStyle = ink ? '#8b957a' : '#5f6655'; pen.fillStyle = ink ? '#3b4231' : '#ffffff';
      pen.beginPath(); pen.roundRect(38, y + 34, 436, 48, 8); pen.fill(); pen.stroke();
      if ((row + index) % 3) { pen.fillStyle = ink ? '#c5f55a' : '#3c4a1c'; pen.font = '500 24px "Geist Mono"'; pen.fillText(ANSWERS[(row * 2 + index) % ANSWERS.length], 54, y + 67); }
    });
    pen.restore();
  });
  return canvas;
}

const vertex = `#version 300 es
precision highp float;
layout(location=0) in vec2 corner;
layout(location=1) in vec4 seed;
layout(location=2) in float order;
uniform float time, aspect, intro, narrow, gather, release, regroup;
uniform vec2 eye; uniform vec4 target; uniform vec4 mouse;
out vec2 uv; out float shade, haze, back, rim, flatness; flat out float tile;
const float T = .41421;
mat3 turn(vec3 a) {
  vec3 c = cos(a), s = sin(a);
  return mat3(c.z,s.z,0,-s.z,c.z,0,0,0,1) * mat3(c.y,0,-s.y,0,1,0,s.y,0,c.y) * mat3(1,0,0,0,c.x,s.x,0,-s.x,c.x);
}
float late(float value) { return smoothstep(order * .5, order * .5 + .5, value); }
void main() {
  // The storm: sheets circle an empty eye while they fly toward the reader.
  float trip = fract(seed.x + time * .022), depth = mix(13., .85, trip);
  float turned = seed.y * 6.2832 + time * (.1 + .05 * seed.w) + trip * 1.6;
  float reach = 1. + (.06 + seed.z * .34) * trip * 2. + 1.1 * seed.z * seed.z / depth + pow(trip, 6.) * 1.4;
  vec2 at = vec2(cos(turned), sin(turned)) * eye * reach * mix(.02, 1., intro);
  vec3 spin = vec3(seed.w * 6. + time * (.25 + seed.x * .3), seed.z * 6. + time * .3, seed.x * 6. + turned * .5);
  float size = smoothstep(13., 11.3, depth) * mix(.72, 1., seed.w);

  // The pile: the same sheets land behind the demo window.
  float near = late(gather) * (1. - late(release));
  float pileDepth = 6. - order * .16;
  float span = mod(order * 97.31, 1.) - .5;
  vec2 pile = target.xy + vec2(span * target.z * 1.62, (seed.w - .5) * target.w * .14);
  vec3 flatSpin = vec3(0., 0., (seed.z - .5) * .5);
  float pileSize = target.w * pileDepth * T * 2. * .93;

  // The drift: a few sheets fall past the margins while the reader is busy.
  float side = seed.y < .5 ? -1. : 1.;
  float fall = fract(seed.x - time * (.012 + seed.w * .012));
  vec2 drift = vec2(side * (aspect * (.9 + seed.z * .16) + sin(time * .5 + seed.w * 9.) * .03), (fall - .5) * 3.4);
  float driftDepth = 5. + seed.w * 4.;
  float driftSize = narrow > .5 ? 0. : step(order, .3);

  float away = late(release) * (1. - late(regroup));
  at = mix(mix(at, pile, near), drift, away);
  depth = mix(mix(depth, pileDepth, near), driftDepth, away);
  size = mix(mix(size, pileSize, near), driftSize, away);
  spin = mix(spin, flatSpin, near);

  vec2 apart = at - mouse.xy; float push = exp(-dot(apart, apart) * 9.) * mouse.z * (1. - near);
  at += normalize(apart + .0001) * push * .34;
  spin += vec3(apart.y, -apart.x, 0.) * push * 4.;

  float loose = mix(1., .06, near), wave = time * 2.2 + seed.x * 30.;
  vec2 p = corner * vec2(.774, 1.);
  float bend = .11 * loose * (1. + push * 2.);
  vec3 local = vec3(p, bend * sin(p.y * 4.2 + wave) + bend * 1.6 * p.x * p.x);
  vec3 normal = normalize(vec3(-bend * 3.2 * p.x, -bend * 4.2 * cos(p.y * 4.2 + wave), 1.));
  mat3 rotation = turn(spin);
  vec3 world = rotation * (local * size);
  normal = rotation * normal;
  float z = depth - world.z;
  vec2 xy = at * depth * T + world.xy;
  gl_Position = vec4(xy.x / (T * aspect), xy.y / T, (z * 1.004 - .2), z);
  if (z < .1) gl_Position = vec4(2., 2., 2., 1.);
  back = normal.z < 0. ? 1. : 0.;
  shade = abs(dot(normal, normalize(vec3(-.35, .65, .75))));
  rim = exp(-dot(at, at) * .55);
  haze = smoothstep(5.5, 13., depth);
  flatness = near;
  tile = floor(seed.w * 7.999);
  uv = (vec2(corner.x + .5, .5 - corner.y) + vec2(mod(tile, 4.), floor(tile / 4.))) / vec2(4., 2.);
}`;
const fragment = `#version 300 es
precision highp float;
uniform sampler2D forms; uniform vec3 wipe; uniform float dark;
in vec2 uv; in float shade, haze, back, rim, flatness; flat in float tile;
out vec4 color;
void main() {
  vec3 paper = texture(forms, uv).rgb;
  if (!gl_FrontFacing) paper = tile == 3. ? vec3(.72, .9, .3) : tile == 5. ? vec3(.17, .19, .14) : vec3(.93, .93, .87);
  float light = mix(.72 + .34 * shade, .97, flatness);
  vec3 day = paper * light;
  vec3 night = paper * (.2 + .34 * shade + .3 * flatness) * vec3(.9, .95, .8) + paper * vec3(.62, .85, .22) * rim * .55 * shade;
  float mode = dark;
  if (wipe.z >= 0. && distance(gl_FragCoord.xy, wipe.xy) > wipe.z) mode = 1. - dark;
  vec3 ground = mix(vec3(.863, .863, .796), vec3(.063, .075, .047), mode);
  // Premultiplied alpha keeps white artwork subdued behind dark-mode text.
  float alpha = mix(1., .28, mode);
  color = vec4(mix(mix(day, night, mode), ground, haze * .82) * alpha, alpha);
}`;

export function storm(canvas, { hero, frame, closing }) {
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: true, powerPreference: 'high-performance' });
  if (!gl) return null;
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = gl.createShader(type); gl.shaderSource(shader, source); gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program); gl.useProgram(program);
  const at = Object.fromEntries(['time', 'aspect', 'intro', 'narrow', 'gather', 'release', 'regroup', 'eye', 'target', 'mouse', 'wipe', 'dark'].map(name => [name, gl.getUniformLocation(program, name)]));

  const columns = 6, rows = 9, grid = [], count = innerWidth < 700 ? 110 : 230;
  for (let y = 0; y < rows; y++) for (let x = 0; x < columns; x++) for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [0, 1], [1, 0], [1, 1]]) grid.push((x + dx) / columns - .5, (y + dy) / rows - .5);
  let state = 7; const random = () => { state = (state * 16807) % 2147483647; return state / 2147483647; };
  const sheets = Array.from({ length: count }, (_, index) => [random(), random(), random(), random(), index / count]).flat();
  const buffer = (data, layout) => { gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW); layout(); };
  buffer(grid, () => { gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); });
  buffer(sheets, () => { [[1, 4, 0], [2, 1, 16]].forEach(([slot, length, offset]) => { gl.enableVertexAttribArray(slot); gl.vertexAttribPointer(slot, length, gl.FLOAT, false, 20, offset); gl.vertexAttribDivisor(slot, 1); }); });

  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas());
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  const sharp = gl.getExtension('EXT_texture_filter_anisotropic'); if (sharp) gl.texParameterf(gl.TEXTURE_2D, sharp.TEXTURE_MAX_ANISOTROPY_EXT, 8);
  gl.enable(gl.DEPTH_TEST);

  const mouse = pointer(); let clock = 40, intro = still.matches ? 1 : 0, width = 0, height = 0;
  onTheme(dark => gl.uniform1f(at.dark, dark ? 1 : 0));

  return loop(canvas, (_, delta) => {
    const ratio = Math.min(devicePixelRatio, 1.75), w = canvas.clientWidth, h = canvas.clientHeight;
    if (w !== width || h !== height) { width = w; height = h; canvas.width = w * ratio; canvas.height = h * ratio; gl.viewport(0, 0, canvas.width, canvas.height); }
    const box = (frame || canvas).getBoundingClientRect(), end = (closing || canvas).getBoundingClientRect();
    const gather = frame ? clamp((h * .86 - box.top) / (h * .68)) : 0, release = frame ? clamp((h * .5 - box.bottom) / (h * .55)) : 0, regroup = closing ? clamp((h * .95 - end.top) / (h * .8)) : 0;
    const eyeHost = regroup > .02 ? closing : hero;
    const eyeBox = eyeHost?.querySelector('.eye')?.getBoundingClientRect() ?? { width: Math.min(w * .72, 720), height: Math.min(h * .42, 360) };
    intro += (1 - intro) * (1 - Math.exp(-delta * 2.1));
    clock += delta * (1 + (1 - smooth(0, .95, intro)) * 9 + Math.min(4, Math.hypot(mouse.vx, mouse.vy) * .05)) * (regroup > .5 ? .6 : 1);
    mouse.step(delta);
    // Follow the same eased circle as the page, in bottom-left drawing-buffer coordinates.
    if (themeWipe) {
      const { x, y, radius, animation } = themeWipe;
      const progress = animation?.effect.getComputedTiming().progress ?? 0;
      gl.uniform3f(at.wipe, x * ratio, (h - y) * ratio, radius * progress * ratio);
    } else gl.uniform3f(at.wipe, 0, 0, -1);
    gl.uniform1f(at.time, clock); gl.uniform1f(at.aspect, w / h); gl.uniform1f(at.intro, intro); gl.uniform1f(at.narrow, w < 1240 ? 1 : 0);
    gl.uniform1f(at.gather, gather); gl.uniform1f(at.release, release); gl.uniform1f(at.regroup, regroup);
    gl.uniform2f(at.eye, Math.max(.62 * w / h, eyeBox.width / h * 1.16), Math.max(.8, eyeBox.height / h * 1.2));
    gl.uniform4f(at.target, (box.left + box.width / 2 - w / 2) / h * 2, (h / 2 - box.top - box.height / 2) / h * 2, box.width / h, box.height / h);
    gl.uniform4f(at.mouse, (mouse.x - w / 2) / h * 2, (h / 2 - mouse.y) / h * 2, mouse.on, 0);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, grid.length / 2, count);
  });
}
