const reduced = matchMedia('(prefers-reduced-motion: reduce)');

/** Plays scenes by operating the real controls. It never submits the form. */
export function createDirector({ model, reset, activate, tell, cursor, root }) {
  let run = null, position = { x: root.clientWidth * .5, y: root.clientHeight * .7 };

  const place = () => { cursor.style.transform = `translate(${position.x}px, ${position.y}px)`; };
  const check = token => { if (run !== token) throw new DOMException('Stopped', 'AbortError'); };
  const wait = async (token, ms) => { await new Promise(resolve => setTimeout(resolve, ms)); check(token); };

  async function until(token, find, timeout = 20000) {
    const deadline = performance.now() + timeout;
    for (;;) {
      check(token);
      const value = find();
      if (value) return value;
      if (performance.now() > deadline) throw new Error(`The demo could not find its next control: ${find}`);
      await new Promise(resolve => setTimeout(resolve, 80));
    }
  }

  const tab = kind => model.tabs.find(item => item.kind === kind);
  const page = kind => tab(kind)?.frame.contentDocument;
  const panel = () => page('apply')?.querySelector('#kareer-root')?.shadowRoot;
  const inPanel = selector => { const node = panel()?.querySelector(selector); return node?.getClientRects().length ? node : null; };

  function point(element) {
    const frame = element.ownerDocument.defaultView.frameElement?.getBoundingClientRect() || { left: 0, top: 0 };
    const box = element.getBoundingClientRect();
    return { x: frame.left + box.left + Math.min(box.width * .55, box.width - 8), y: frame.top + box.top + Math.min(box.height * .55, 60) };
  }

  async function move(token, element) {
    const from = position, to = point(element);
    cursor.classList.add('on');
    if (!reduced.matches) {
      const distance = Math.hypot(to.x - from.x, to.y - from.y), length = 280 + Math.min(620, distance * .8), start = performance.now();
      const bend = Math.min(70, distance * .14);
      for (let t = 0; t < 1;) {
        await new Promise(resolve => { const id = setTimeout(resolve, 50); requestAnimationFrame(() => { clearTimeout(id); resolve(); }); });
        check(token);
        t = Math.min(1, (performance.now() - start) / length);
        const e = 1 - (1 - t) ** 3, arc = Math.sin(e * Math.PI) * bend;
        position = { x: from.x + (to.x - from.x) * e + arc * .4, y: from.y + (to.y - from.y) * e - arc };
        place();
      }
    }
    position = point(element); place();
  }

  async function click(token, element) {
    element.scrollIntoView({ block: 'nearest' });
    await move(token, element);
    await wait(token, 160);
    cursor.classList.remove('press'); void cursor.offsetWidth; cursor.classList.add('press');
    const view = element.ownerDocument.defaultView, at = element.getBoundingClientRect();
    const init = { bubbles: true, composed: true, cancelable: true, clientX: at.left + at.width / 2, clientY: at.top + at.height / 2, button: 0 };
    element.dispatchEvent(new view.PointerEvent('pointerdown', init)); element.dispatchEvent(new view.MouseEvent('mousedown', init));
    element.dispatchEvent(new view.PointerEvent('pointerup', init)); element.dispatchEvent(new view.MouseEvent('mouseup', init));
    element.click();
    await wait(token, 220);
  }

  const say = text => tell('caption', { text });

  async function ensurePanel(token) {
    activate(tab('apply'));
    await until(token, () => panel());
    if (!inPanel('.kr-content')) (await until(token, () => panel().querySelector('#kr-pebble-toggle-btn'))).click();
    await until(token, () => inPanel('.kr-content'));
    const run = inPanel('.kr-tab-btn[data-tab="home"]');
    if (run && run.getAttribute('aria-selected') !== 'true' && !run.classList.contains('active')) await click(token, run);
    inPanel('.kr-content').scrollTop = 0;
  }

  const isFilled = () => Boolean(page('apply')?.querySelector('#reliable')?.value && page('apply').querySelector('#why').value);

  async function fill(token) {
    if (isFilled() || !page('apply')?.querySelector('#application_form')) { await reset(); check(token); }
    await ensurePanel(token);
    say('Alex opened this application. Kareer found the form.');
    await wait(token, 700);
    say('One click starts the fill.');
    await click(token, await until(token, () => inPanel('#kr-autofill-btn')));
    say('Saved details go in first. AI drafts what is left.');
    await until(token, isFilled, 30000);
    await until(token, () => /submit/i.test(inPanel('#kr-autofill-btn')?.textContent || ''), 20000);
    await wait(token, 500);
    const form = page('apply');
    // Dismiss the floating rewrite toolbar left by the last autofilled textarea.
    form.activeElement?.blur();
    inPanel('.kr-content').scrollTop = 0;
    const behavior = reduced.matches ? 'auto' : 'smooth';
    if (root.clientWidth <= 1024) {
      const application = form.querySelector('.application');
      // Keep the heading in the document throughout autofill, even as captions wrap.
      const start = application.clientHeight < 156 ? form.querySelector('.pair') : form.querySelector('form');
      application.scrollBy({ top: start.getBoundingClientRect().top - 6, behavior });
    } else {
      form.querySelector('#why').scrollIntoView({ block: 'center', behavior });
    }
    say('Filled and waiting. Nothing is sent until Alex submits it.');
  }

  async function ensureFilled(token) {
    if (!isFilled()) { await fill(token); await wait(token, 700); }
    await ensurePanel(token);
  }

  async function review(token) {
    await ensureFilled(token);
    say('Every answer shows where it came from.');
    const guess = await until(token, () => [...panel().querySelectorAll('.kr-locate-field-btn')].find(node => /on-call/i.test(node.closest('[class*="item"],[class*="row"],li')?.textContent || node.getAttribute('aria-label') || '')));
    guess.scrollIntoView({ block: 'center', behavior: reduced.matches ? 'auto' : 'smooth' });
    await wait(token, 700);
    say('This one is a guess. Find it on the form.');
    await click(token, guess);
    await wait(token, 1100);
    const field = page('apply').querySelector('#on_call');
    await move(token, field);
    say('Alex can change it right on the page.');
  }

  async function rewrite(token) {
    await ensureFilled(token);
    const area = page('apply').querySelector('#reliable'), before = area.value;
    area.scrollIntoView({ block: 'center', behavior: reduced.matches ? 'auto' : 'smooth' });
    await wait(token, 600);
    say('Not quite right? Click into the answer.');
    await click(token, area); area.focus({ preventScroll: true });
    const button = await until(token, () => { const node = page('apply').querySelector('#kareer-inline-rewrite')?.shadowRoot?.querySelector('.kr-rewrite-btn'); return node?.getClientRects().length ? node : null; });
    // Leave room above the field for the real toolbar, which wraps on small phones.
    const application = area.closest('.application');
    const toolbar = page('apply').querySelector('#kareer-inline-rewrite');
    const revealAnswer = () => {
      if (application.scrollHeight <= application.clientHeight) return;
      const gap = Math.max(toolbar.offsetHeight + 14, (application.clientHeight - area.offsetHeight) / 2);
      application.scrollBy(0, area.getBoundingClientRect().top - gap);
    };
    revealAnswer();
    await wait(token, 400);
    say('Ask for another version, or just type over it.');
    await click(token, button);
    await until(token, () => area.value !== before);
    revealAnswer();
    say('A new draft, ready to edit.');
  }

  async function profile(token) {
    await ensurePanel(token);
    say('It all comes from one saved profile.');
    await click(token, await until(token, () => inPanel('.kr-tab-btn[data-tab="profile"]')));
    await wait(token, 900);
    await click(token, await until(token, () => inPanel('#kr-open-full-profile-btn')));
    const work = await until(token, () => { const node = page('options')?.querySelector('[data-profile-section="work"]'); return node?.getClientRects().length && node.querySelector('.profile-summary-row') ? node : null; });
    say('Work, education, skills, eligibility. Fill it in once.');
    await wait(token, 1300);
    work.scrollIntoView({ block: 'start', behavior: reduced.matches ? 'auto' : 'smooth' });
    await wait(token, 1200);
    say('Kareer keeps it in the browser.');
  }

  async function documents(token) {
    await ensurePanel(token);
    say('Kareer can shape a résumé around this job.');
    const open = () => inPanel('[data-material-open="resume"]');
    if (!open()) {
      const tailor = await until(token, () => inPanel('#kr-tailor-resume'));
      tailor.scrollIntoView({ block: 'center' });
      await wait(token, 400);
      await click(token, tailor);
      say('It works from the saved profile and the job post.');
    }
    const ready = await until(token, open, 45000);
    await wait(token, 500);
    await click(token, ready);
    await until(token, () => page('materials')?.querySelector('#document-editor')?.textContent.length > 100, 30000);
    say('Edit it here, then download a PDF or Word file.');
    await wait(token, 900);
    const summary = page('materials').querySelector('#document-editor p');
    if (summary) {
      if (root.clientWidth <= 1024) summary.closest('.document-stage').scrollIntoView({ block: 'start' });
      await move(token, summary);
    }
  }

  const scenes = { fill, review, rewrite, profile, documents };

  function stop() {
    if (!run) return false;
    run = null;
    cursor.classList.remove('on');
    return true;
  }

  async function play(name) {
    if (!scenes[name]) return;
    const token = run = {};
    tell('scene', { scene: name });
    place();
    try {
      await scenes[name](token);
      await wait(token, 900);
      cursor.classList.remove('on');
      run = null;
      tell('done', { scene: name });
    } catch (error) {
      if (error.name === 'AbortError') return;
      console.error(error);
      if (run === token) { stop(); tell('failed', { scene: name }); }
    }
  }
  return { play, stop };
}
