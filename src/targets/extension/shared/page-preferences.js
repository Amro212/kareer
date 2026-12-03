export const DISABLED_PAGES_KEY = 'kr:disabled-pages';

export function pageKey(url) {
  if (typeof url !== 'string') return '';
  try {
    const page = new URL(url);
    if (page.protocol === 'https:' || page.protocol === 'http:') {
      return `${page.origin}${page.pathname}${page.search}${page.hash}`;
    }
  } catch { /* Unsupported tab URL. */ }
  return '';
}

export function isPageDisabled(pages, url) {
  const key = pageKey(url);
  return Boolean(key && Array.isArray(pages) && pages.includes(key));
}
