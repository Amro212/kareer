/** Shared contact/link presentation for the editor, PDF and Word. */
export const skillsAreCategorized = values => values.some(value => /^[^:]+:/.test(value));

const splitContact = contact => String(contact || '').split(/\s*[·•|\n]\s*/).map(value => value.trim()).filter(Boolean);

function webLink(value) {
  const explicit = /^https?:\/\//i.test(value);
  const bareDomain = /^(?:[a-z0-9-]+\.)+[a-z]{2,}(?:[/?#][^\s]*)?$/i.test(value);
  if (!explicit && !bareDomain) return null;
  try {
    const link = explicit ? value : `https://${value}`;
    const url = new URL(link);
    return { link, url };
  } catch { return null; }
}

export function recoverContactFields(contact, configuredFields) {
  const candidates = configuredFields.filter(field => field.label && webLink(field.value));
  return splitContact(contact).map(value => {
    const target = webLink(value)?.url.href;
    const index = target ? candidates.findIndex(field => webLink(field.value).url.href === target) : -1;
    return index < 0 ? { value } : { value, label: candidates.splice(index, 1)[0].label };
  });
}

export function formatContactRuns(contact, fields = splitContact(contact).map(value => ({ value }))) {
  const runs = [];
  const destinations = new Set();
  let genericLinks = 0;
  for (const { value, label } of fields) {
    let run = { text: value };
    const website = webLink(value);
    if (website) {
      if (destinations.has(website.url.href)) continue;
      destinations.add(website.url.href);
      const host = website.url.hostname;
      const service = Object.entries({
        'linkedin.com': 'LinkedIn', 'github.com': 'GitHub', 'twitter.com': 'Twitter',
        'x.com': 'Twitter', 'behance.net': 'Behance', 'dribbble.com': 'Dribbble',
      }).find(([domain]) => host === domain || host.endsWith(`.${domain}`))?.[1];
      const text = label || service || `Link ${++genericLinks}`;
      run = { text, link: website.link, decoration: 'underline' };
    } else if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
      run = { text: value, link: `mailto:${value}`, decoration: 'underline' };
    }
    if (runs.length) runs.push({ text: ' · ' });
    runs.push(run);
  }
  return runs;
}

export function formatRightLink(loc) {
  if (!loc) return null;
  const textLoc = String(loc).trim();
  if (/github\.com/i.test(textLoc)) {
    return { text: 'GitHub', link: /^https?:\/\//i.test(textLoc) ? textLoc : `https://${textLoc}` };
  }
  if (/linkedin\.com/i.test(textLoc)) {
    return { text: 'LinkedIn', link: /^https?:\/\//i.test(textLoc) ? textLoc : `https://${textLoc}` };
  }
  if (/^https?:\/\//i.test(textLoc) || /^(?:www\.)?[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+(?:[/?#]\S*)?$/i.test(textLoc)) {
    return { text: 'Website', link: /^https?:\/\//i.test(textLoc) ? textLoc : `https://${textLoc}` };
  }
  return { text: textLoc };
}

