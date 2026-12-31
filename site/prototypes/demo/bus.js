import pdfWorker from 'pdfjs-dist/legacy/build/pdf.worker.mjs?url';

const fonts = import.meta.glob('../.generated/fonts/*.ttf', { eager: true, query: '?url', import: 'default' });
// Files the extension fetches by path; the site build gives them hashed names.
const assets = { 'materials/pdf.worker.mjs': pdfWorker, ...Object.fromEntries(Object.entries(fonts).map(([file, url]) => [`materials/fonts/${file.split('/').pop()}`, url])) };

/**
 * An in-page stand-in for the parts of chrome.* that Kareer uses. Each frame
 * gets its own object, and messages are cloned and routed the way the browser
 * routes them between the service worker, content scripts and extension pages.
 */
const EXTENSION = `${location.origin}/prototypes/demo/extension/`;
const contexts = new Set();
const areas = { local: new Map(), session: new Map() };
const clone = value => value === undefined ? undefined : structuredClone(value);

export const browserModel = { tabs: [], openTab: null, closePopup: null };

function event(context, name) {
  const listeners = context.listeners[name] ||= new Set();
  return { addListener: fn => listeners.add(fn), removeListener: fn => listeners.delete(fn), hasListener: fn => listeners.has(fn) };
}

export function emit(name, ...args) {
  for (const context of contexts) for (const fn of context.listeners[name] || []) fn(...args);
}

function dispatch(from, targets, message, callback) {
  const receivers = targets.flatMap(context => [...context.listeners['runtime.onMessage'] || []]);
  const payload = clone(message);
  const { page, tabId, frameId } = from;
  const tab = tabId && page === 'content' ? { id: tabId, url: from.window.location.href } : undefined;
  const sender = { id: 'kareer-demo', url: from.window.location.href, ...(tab ? { tab, frameId } : {}) };
  return new Promise((resolve, reject) => {
    let settled = false, waiting = false;
    const finish = (response, error) => {
      if (settled) return;
      settled = true;
      if (!callback) { if (error) reject(new Error(error)); else resolve(response); return; }
      from.chrome.runtime.lastError = error ? { message: error } : undefined;
      try { if (contexts.has(from)) callback(response); } finally { from.chrome.runtime.lastError = undefined; }
      resolve(response);
    };
    queueMicrotask(() => {
      for (const receive of receivers) {
        if (receive(payload, sender, response => finish(clone(response))) === true) waiting = true;
      }
      if (!waiting && !settled) finish(undefined, receivers.length ? undefined : 'Could not establish connection. Receiving end does not exist.');
    });
  });
}

function storage(name) {
  const area = areas[name];
  return {
    async get(keys) {
      const wanted = keys == null ? [...area.keys()] : [keys].flat();
      return Object.fromEntries(wanted.filter(key => area.has(key)).map(key => [key, clone(area.get(key))]));
    },
    async set(items) {
      const changes = {};
      for (const [key, value] of Object.entries(items)) {
        changes[key] = { oldValue: clone(area.get(key)), newValue: clone(value) };
        area.set(key, clone(value));
      }
      emit('storage.onChanged', changes, name);
    },
    async remove(keys) {
      const changes = {};
      for (const key of [keys].flat()) if (area.has(key)) { changes[key] = { oldValue: area.get(key) }; area.delete(key); }
      if (Object.keys(changes).length) emit('storage.onChanged', changes, name);
    },
    async setAccessLevel() {},
  };
}

const reply = (value, callback) => callback ? void queueMicrotask(() => callback(value)) : Promise.resolve(value);
const publicTab = tab => ({ id: tab.id, url: tab.frame?.contentWindow?.location.href || tab.url, active: tab.active, lastAccessed: tab.lastAccessed });

function createChrome(context) {
  const on = name => event(context, name);
  const background = () => [...contexts].filter(item => item.page === 'background' && item !== context);
  const extensionPages = () => [...contexts].filter(item => !['content', 'background'].includes(item.page) && item !== context);
  return {
    runtime: {
      id: 'kareer-demo',
      lastError: undefined,
      onMessage: on('runtime.onMessage'), onInstalled: on('runtime.onInstalled'), onStartup: on('runtime.onStartup'),
      getURL: path => assets[path] ? new URL(assets[path], location.origin).href : EXTENSION + path,
      getManifest: () => ({ version: __APP_VERSION__ }),
      openOptionsPage: () => browserModel.openTab(`${EXTENSION}options/index.html`),
      sendMessage: (message, callback) => dispatch(context, [...background(), ...extensionPages()], message, callback),
    },
    storage: { local: storage('local'), session: storage('session'), onChanged: on('storage.onChanged') },
    tabs: {
      query: (filter, callback) => reply(browserModel.tabs.filter(tab => !filter.active || tab.active).map(publicTab), callback),
      get: (id, callback) => reply(publicTab(browserModel.tabs.find(tab => tab.id === id) || {}), callback),
      getCurrent: callback => reply(undefined, callback),
      create: ({ url }, callback) => { browserModel.openTab(url); return reply({}, callback); },
      sendMessage(tabId, message, options, callback) {
        if (typeof options === 'function') { callback = options; options = {}; }
        const targets = [...contexts].filter(item => item.tabId === tabId && item.page === 'content');
        return dispatch(context, targets, message, callback).catch(() => undefined);
      },
      onRemoved: on('tabs.onRemoved'),
    },
    webNavigation: {
      onCommitted: on('webNavigation.onCommitted'), onHistoryStateUpdated: on('webNavigation.onHistoryStateUpdated'),
      onReferenceFragmentUpdated: on('webNavigation.onReferenceFragmentUpdated'),
    },
    alarms: { get: async () => undefined, create: async () => {}, clear: async () => true, onAlarm: on('alarms.onAlarm') },
    action: { onClicked: on('action.onClicked') },
    commands: { onCommand: on('commands.onCommand') },
  };
}

/**
 * Chrome keeps an extension's focus and scrolling inside its own tab. In a
 * same-origin iframe both would also move the landing page.
 */
function containScrolling(win) {
  const focus = win.HTMLElement.prototype.focus;
  win.HTMLElement.prototype.focus = function (options) {
    focus.call(this, { ...options, preventScroll: true });
    if (!options?.preventScroll) this.scrollIntoView({ block: 'nearest' });
  };
  win.Element.prototype.scrollIntoView = function (options) {
    const behavior = options?.behavior === 'smooth' ? 'smooth' : 'auto';
    const nearest = options?.block === 'nearest' || options?.block === undefined && typeof options === 'object';
    for (let node = this.parentElement || this.getRootNode().host; node; node = node.parentElement || node.getRootNode().host) {
      const root = node === win.document.documentElement;
      if (node === win.document.body && !root) continue;
      if (node.scrollHeight <= node.clientHeight + 1 || !root && !/auto|scroll/.test(win.getComputedStyle(node).overflowY)) continue;
      const box = this.getBoundingClientRect(), view = root ? { top: 0, height: win.innerHeight } : node.getBoundingClientRect();
      const top = box.top - view.top, bottom = top + box.height;
      if (nearest && top >= 0 && bottom <= view.height) continue;
      const offset = options?.block === 'start' || options === true ? top - 16 : top - (view.height - Math.min(box.height, view.height)) / 2;
      node.scrollBy({ top: offset, behavior });
    }
  };
}

export function connect(win, page, tabId = browserModel.tabs.find(tab => tab.frame?.contentWindow === win)?.id) {
  for (const old of contexts) if (old.window === win) contexts.delete(old);
  const context = { window: win, page, tabId, frameId: 0, listeners: {} };
  context.chrome = createChrome(context);
  contexts.add(context);
  Object.defineProperty(win, 'chrome', { value: context.chrome, configurable: true, writable: true });
  if (page === 'background') return;
  containScrolling(win);
  win.close = () => page === 'popup' && browserModel.closePopup();
  win.document.addEventListener('click', click => {
    const link = click.target.closest?.('a[href]');
    if (!link) return;
    if (link.href.startsWith(EXTENSION)) {
      if (link.target !== '_blank') return;
      click.preventDefault();
      browserModel.openTab(link.href);
    } else if (/^https?:/.test(link.href)) link.target = '_blank';
  }, true);
}

export function disconnect(win) {
  for (const context of contexts) if (context.window === win) contexts.delete(context);
}

export function resetStorage(data) {
  for (const area of Object.values(areas)) area.clear();
  for (const [key, value] of Object.entries(data)) areas.local.set(key, clone(value));
}
