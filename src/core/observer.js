import { observeJobPage } from './jobObserver.js';

let subscription, timer;
let paused = false;

export function pauseFormObserver() {
  paused = true;
  clearTimeout(timer);
  timer = null;
}

export function resumeFormObserver() { paused = false; }

export function startFormObserver(callback) {
  stopFormObserver();
  subscription = observeJobPage(document, change => {
    if (paused || timer || !change.fields) return;
    timer = setTimeout(() => {
      timer = null;
      callback();
    }, 600);
  });
}

export function stopFormObserver() {
  subscription?.disconnect();
  subscription = null;
  paused = false;
  clearTimeout(timer);
  timer = null;
}
