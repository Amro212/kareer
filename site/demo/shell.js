import { browserModel, connect, disconnect, emit, resetStorage } from './bus.js';
import { resetGateway } from './gateway.js';
import { seed } from './seed.js';
import { createDirector } from './director.js';

const EXTENSION = '/demo/extension/';
const APPLY = '/demo/apply/';
const $ = selector => document.querySelector(selector);
const stage = $('.stage'), address = $('.address'), extensionButton = $('.extension');
const settle = ms => new Promise(resolve => setTimeout(resolve, ms));
let nextId = 1, popup = null, theme = new URLSearchParams(location.search).get('theme') || 'light';

const tell = (type, detail = {}) => parent.postMessage({ source: 'kareer-demo', type, ...detail }, location.origin);

function paintTheme() {
  document.documentElement.dataset.theme = theme;
  for (const tab of browserModel.tabs) {
    if (tab.kind === 'apply' && tab.frame.contentDocument) tab.frame.contentDocument.documentElement.dataset.theme = theme;
  }
}

function paintTabs() {
  $('.tabs').replaceChildren(...browserModel.tabs.map(tab => {
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'tab'; button.setAttribute('role', 'tab'); button.setAttribute('aria-selected', String(tab.active));
    if (tab.kind !== 'apply') button.dataset.kareer = '';
    const label = document.createElement('span'); label.textContent = tab.title;
    const compact = document.createElement('span');
    compact.textContent = { apply: 'Job', materials: 'Docs', options: 'Profile' }[tab.kind];
    button.append(document.createElement('i'), label, compact);
    button.onclick = () => activate(tab);
    return button;
  }));
  const active = browserModel.tabs.find(tab => tab.active);
  address.textContent = active?.kind === 'apply' ? 'careers.northstar-labs.example/apply (fictional)' : `Kareer extension · ${active?.title || ''}`;
}

function activate(tab) {
  for (const item of browserModel.tabs) { item.active = item === tab; item.frame.hidden = item !== tab; }
  tab.lastAccessed = Date.now();
  paintTabs();
}

function openTab(url) {
  const target = new URL(url, location.origin);
  const kind = target.pathname.startsWith(APPLY) ? 'apply' : target.pathname.includes('/materials/') ? 'materials' : 'options';
  // Profile is the default route. A native fragment jump also scrolls the outer page.
  if (kind === 'options' && target.hash === '#profile') target.hash = '';
  let tab = browserModel.tabs.find(item => item.kind === kind);
  if (!tab) {
    tab = { id: nextId++, kind, title: { apply: 'Northstar Labs', materials: 'Applications', options: 'Profile' }[kind], frame: document.createElement('iframe') };
    tab.frame.title = { apply: 'Fictional job application with the Kareer panel', materials: 'Kareer applications and documents', options: 'Kareer profile and settings' }[kind];
    tab.loaded = new Promise(resolve => { tab.frame.addEventListener('load', () => {
      if (tab.frame.contentWindow.location.href === 'about:blank') return;
      if (kind === 'apply') emit('webNavigation.onCommitted', { tabId: tab.id, frameId: 0, url: tab.frame.contentWindow.location.href });
      watch(tab.frame.contentWindow);
      paintTheme();
      resolve();
    }); });
    browserModel.tabs.push(tab);
    stage.append(tab.frame);
    tab.frame.src = target.href;
  } else if (tab.frame.contentWindow.location.href !== target.href) tab.frame.contentWindow.location.assign(target.href);
  activate(tab);
  return tab;
}
browserModel.openTab = openTab;

browserModel.closePopup = () => {
  if (popup) { disconnect(popup.contentWindow); popup.remove(); popup = null; }
  extensionButton.setAttribute('aria-expanded', 'false');
};
extensionButton.onclick = () => {
  if (popup) { browserModel.closePopup(); return; }
  popup = document.createElement('iframe');
  popup.className = 'popup-frame'; popup.title = 'Kareer toolbar menu'; popup.src = `${EXTENSION}popup/index.html`;
  popup.onload = () => {
    watch(popup?.contentWindow);
    const fit = () => { if (popup) popup.style.height = `${popup.contentDocument.body.scrollHeight + 2}px`; };
    fit(); setTimeout(fit, 250);
  };
  $('.browser').append(popup);
  extensionButton.setAttribute('aria-expanded', 'true');
};

async function clearFiles() {
  await new Promise(resolve => {
    const request = indexedDB.deleteDatabase('kareer');
    request.onsuccess = request.onerror = request.onblocked = resolve;
  });
}

async function reset() {
  browserModel.closePopup();
  for (const tab of browserModel.tabs) { disconnect(tab.frame.contentWindow); tab.frame.remove(); emit('tabs.onRemoved', tab.id); }
  browserModel.tabs.length = 0;
  await clearFiles();
  await settle(30);
  resetGateway(); resetStorage(seed());
  const tab = openTab(`${location.origin}${APPLY}`);
  await tab.loaded;
  return tab;
}

const director = createDirector({ model: browserModel, reset, activate, tell, cursor: $('.cursor'), root: $('.browser') });

// The first real input ends the script and leaves the visitor in control.
function watch(win) {
  if (!win) return;
  for (const type of ['pointerdown', 'keydown']) win.addEventListener(type, event => {
    if (event.isTrusted && director.stop()) tell('handover');
    if (popup && win !== popup.contentWindow && !(win === window && event.target.closest('.extension'))) browserModel.closePopup();
  }, true);
}
watch(window);

$('.reload').onclick = () => { void reset().then(() => tell('reset')); };
window.kareerDemo = { connect: (win, page) => { watch(win); connect(win, page); }, submitted: () => tell('submitted'), director };

window.addEventListener('message', ({ origin, source, data }) => {
  if (origin !== location.origin || source !== parent || data?.source !== 'kareer-landing') return;
  if (data.type === 'theme') { theme = data.theme; paintTheme(); }
  if (data.type === 'scene') void director.play(data.scene);
  if (data.type === 'reset') { director.stop(); void reset().then(() => tell('reset')); }
});

resetStorage(seed());
connect(window, 'background');
paintTheme();
await import('../../src/targets/extension/background/index.js');
await reset();
tell('ready');
if (parent === window) void director.play('fill');
