import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { observeJobPage } from '../../src/core/jobObserver.js';
import { accessibleRoots } from '../../src/core/domRoots.js';

const flush = () => new Promise(resolve => setTimeout(resolve, 30));

test('hidden passive work is coalesced and pageshow revalidates cached evidence', async t => {
  const { window } = new JSDOM('<main><h3>Videos</h3></main>');
  const doc = window.document;
  let state = 'hidden', changes = 0;
  Object.defineProperty(doc, 'visibilityState', { get: () => state });
  const subscription = observeJobPage(doc, () => changes++, { passive: () => true });
  t.after(() => { subscription.disconnect(); window.close(); });
  assert.equal(subscription.evidence().eligible, false);
  doc.querySelector('h3').textContent = 'Job application';
  await flush();
  doc.querySelector('main').insertAdjacentHTML('beforeend', '<input type=email>');
  await flush();
  assert.equal(changes, 0);
  state = 'visible';
  doc.dispatchEvent(new window.Event('visibilitychange'));
  assert.equal(changes, 1);
  assert.equal(subscription.evidence().eligible, true);
  window.dispatchEvent(new window.PageTransitionEvent('pageshow', { persisted: true }));
  assert.equal(changes, 2);
});

test('late listing containers and linked accessible labels invalidate negative evidence', async t => {
  const { window } = new JSDOM('<a>Apply now</a><section><input aria-label="Name"><input type="file" aria-labelledby="file-label"><span id="file-label">Attachment</span></section>');
  const doc = window.document;
  const subscription = observeJobPage(doc, () => {});
  t.after(() => { subscription.disconnect(); window.close(); });
  assert.equal(subscription.evidence().eligible, false);
  doc.body.append(doc.createElement('article'));
  await flush();
  assert.equal(subscription.evidence().eligible, true);
  doc.querySelector('article').remove();
  await flush();
  assert.equal(subscription.evidence().eligible, false);
  doc.querySelector('span').textContent = 'Resume';
  await flush();
  assert.equal(subscription.evidence().eligible, true);
});

test('decorative transforms of a container with controls stay cheap but hiding it updates evidence', async t => {
  const { window } = new JSDOM('<div><h2>Job application</h2><input type=email></div>');
  const doc = window.document;
  let changes = 0;
  const subscription = observeJobPage(doc, () => changes++);
  t.after(() => { subscription.disconnect(); window.close(); });
  assert.equal(subscription.evidence().eligible, true);
  const container = doc.querySelector('div');
  container.style.transform = 'translateY(50px)';
  await flush();
  assert.equal(changes, 0);
  container.style.display = 'none';
  await flush();
  assert.equal(subscription.evidence().eligible, false);
});

test('panel and agent share discovery and ignore unrelated feed changes', async t => {
  const { window } = new JSDOM('<main><div id="player"><button>Play</button></div></main>');
  const doc = window.document;
  let walks = 0, panel = 0, agent = 0;
  const query = doc.querySelectorAll.bind(doc);
  doc.querySelectorAll = selector => { if (selector === '*') walks++; return query(selector); };
  const first = observeJobPage(doc, () => panel++);
  const second = observeJobPage(doc, () => agent++);
  t.after(() => { first.disconnect(); second.disconnect(); window.close(); });
  const player = doc.querySelector('#player');
  for (let i = 0; i < 25; i++) {
    player.className = 'playing-' + i;
    player.style.transform = 'translateX(' + i + 'px)';
    player.firstChild.setAttribute('aria-label', 'Pause ' + i);
    player.insertAdjacentHTML('afterend', '<article><h3>Video</h3><a>Channel</a><button>Like</button></article>');
    await Promise.resolve();
  }
  await flush();
  assert.deepEqual({ walks, panel, agent }, { walks: 1, panel: 0, agent: 0 });
  first.disconnect();
  player.nextElementSibling.querySelector('h3').textContent = 'Job application';
  await flush();
  assert.equal(panel, 0);
  assert.ok(agent > 0);
});

test('moved, detached and replaced open roots stay current without retaining stale evidence', async t => {
  const { window } = new JSDOM('<main></main>');
  const doc = window.document;
  let changes = 0;
  const subscription = observeJobPage(doc, () => changes++);
  t.after(() => { subscription.disconnect(); window.close(); });
  const host = doc.createElement('candidate-form');
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = '<h2>Job application</h2>';
  doc.body.append(host);
  await flush();
  assert.ok(changes);
  assert.deepEqual(accessibleRoots(doc), [doc, shadow]);
  doc.querySelector('main').append(host);
  await flush();
  assert.deepEqual(accessibleRoots(doc), [doc, shadow]);
  host.remove();
  await flush();
  const before = changes;
  assert.deepEqual(accessibleRoots(doc), [doc]);
  shadow.querySelector('h2').textContent = 'Contact';
  await flush();
  assert.equal(changes, before);
  doc.body.append(host);
  await flush();
  shadow.querySelector('h2').textContent = 'Job application';
  await flush();
  assert.ok(changes > before);
});
