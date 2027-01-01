import type { ReactNode } from 'react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import { App } from './app';
import '../landing/base.css';
import '../landing/chrome.css';
import './storm-pages.css';

export function mountSite(content?: ReactNode) {
  const root = document.getElementById('root')!;
  const app = <App page={document.documentElement.dataset.page}>{content}</App>;
  if (root.dataset.rendered) hydrateRoot(root, app);
  else createRoot(root).render(app);
}
