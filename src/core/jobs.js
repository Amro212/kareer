import { gmGet, gmSet } from './storage.js';
import { STORAGE_KEYS } from './constants.js';
import { isVisible, visibleText } from './pageClassifier.js';
import { detectAdapter } from './adapters/index.js';
import { logger } from './debug.js';
import { countryCode, countryNames, countryCodes } from './adapters/canonical.js';
import { jobPageEvidence, findJobPosting } from './jobDetection.js';

const JOB_HYDRATION_TIMEOUT_MS = 5000;
const capturedJobs = new WeakMap();
const APPLICATION_STEP_HEADING = /^(?:apply|job application|application(?:\s*[·:—-]\s*.+)?|application questions|my (?:information|experience|education)|personal (?:information|details)|contact (?:information|details)|education|work experience|voluntary disclosures|review(?: your)? application|final review|review and submit|application (?:submitted|received)|submission (?:confirmed|received)|thank you(?: for (?:your )?(?:interest|applying|application))?)$/i;

// Match the job's route before stripping an application suffix. The resulting
// fetch is always same-origin and preserves locale parameters.
const postingRoutes = [
  [/(?:^|\.)lever\.co$/, /^(\/.+)\/apply(?:\/.*)?$/],
  [/^apply\.workable\.com$/, /^(\/[^/]+\/j\/[^/]+)\/apply\/?$/],
  [/(?:^|\.)breezy\.hr$/, /^(\/p\/[^/]+)\/apply\/?$/],
  [/(?:^|\.)jobs\.personio\.(?:com|de)$/, /^(\/job\/\d+)\/apply\/?$/],
  [/^ats\.rippling\.com$/, /^(\/(?:[^/]+\/)?[^/]+\/jobs\/[^/]+)\/apply\/?$/],
  [/(?:^|\.)pinpointhq\.com$/, /^(\/(?:[^/]+\/)?postings\/[^/]+)\/applications\/new\/?$/],
  [/(?:^|\.)teamtailor\.com$/, /^(\/(?:[^/]+\/)?jobs\/[^/]+)\/applications\/new\/?$/],
  [/(?:^|\.)clearcompany\.com$/, /^(\/careers\/jobs\/[^/]+)\/apply\/?$/],
];
const CLEARCOMPANY_HOST = /(?:^|\.)clearcompany\.com$/;
const CLEARCOMPANY_JOB = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;

function parentPosting(location) {
  if (!location?.href) return '';
  const url = new URL(location.href);
  const path = postingRoutes.find(([host]) => host.test(url.hostname))?.[1].exec(url.pathname)?.[1];
  if (!path) return '';
  url.pathname = path;
  url.hash = '';
  if (/(?:^|\.)lever\.co$/.test(url.hostname)) url.search = '';
  if (url.hostname === 'ats.rippling.com') url.searchParams.delete('step');
  return url.href;
}

function vendorPosting(doc, host) {
  if (host === 'ats.rippling.com') {
    try {
      const data = JSON.parse(doc.querySelector('#__NEXT_DATA__')?.textContent).props.pageProps.apiData;
      const job = data.jobPost;
      if (job?.name) return { title: job.name, description: job.description, hiringOrganization: { name: job.companyName || data.jobBoard?.companyName } };
    } catch { /* A hydrating document may not expose a posting payload. */ }
  }
  return null;
}

function countryName(value) {
  const name = typeof value === 'object' ? value?.name || value?.['@id'] : value;
  const code = countryCode(String(name || ''));
  return code ? countryNames.of(code) : String(name || '').trim();
}

function locationCountries(text) {
  const normalized = ` ${String(text || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ')} `;
  const found = [];
  for (const code of countryCodes) {
    const name = countryNames.of(code);
    if (normalized.includes(` ${name.toLowerCase()} `)) found.push(name);
  }
  if (/\b(?:usa|u s a|united states of america)\b/i.test(normalized) || /(?:^|[;,\s-])US(?:$|[;,\s])/u.test(text)) found.push('United States');
  if (/\b(?:uk|u k)\b/i.test(normalized)) found.push('United Kingdom');
  // Named subnational regions can establish a work country. Bare CA and city
  // names remain ambiguous rather than being interpreted as residence/country.
  if (/\b(?:Alabama|Alaska|Arizona|Arkansas|California|Colorado|Connecticut|Delaware|Florida|Georgia|Hawaii|Idaho|Illinois|Indiana|Iowa|Kansas|Kentucky|Louisiana|Maine|Maryland|Massachusetts|Michigan|Minnesota|Mississippi|Missouri|Montana|Nebraska|Nevada|New Hampshire|New Jersey|New Mexico|New York|North Carolina|North Dakota|Ohio|Oklahoma|Oregon|Pennsylvania|Rhode Island|South Carolina|South Dakota|Tennessee|Texas|Utah|Vermont|Virginia|Washington|West Virginia|Wisconsin|Wyoming)\b/i.test(text) || /,\s*(?:NY|WA|TX|MA|IL|FL|OH|NJ|PA|CO|NC|VA|AZ|GA)(?:\b)/.test(text)) found.push('United States');
  if (/\b(?:Ontario|Quebec|Québec|British Columbia|Alberta|Manitoba|Saskatchewan|Nova Scotia|New Brunswick|Newfoundland|Prince Edward Island|Nunavut|Yukon)\b/i.test(text) || /,\s*(?:ON|QC|BC|AB|MB|SK|NS|NB|NL|PE)(?:\b)/.test(text)) found.push('Canada');
  return [...new Set(found)];
}

const manualPages = new WeakMap();

export function activateJobPage(doc = document) {
  manualPages.set(doc, doc.location?.href || '');
}

export function detectJobPage(doc = document, hasRestorableSession = false) {
  const url = doc.location?.href || '';
  if (manualPages.get(doc) === url) return { eligible: true, reasons: ['manual-activation'] };
  manualPages.delete(doc);
  const captured = capturedJobs.get(doc)?.job;
  const continuity = hasRestorableSession || Boolean(captured && (captured.listingUrl === url || captured.applicationUrl === url));
  return jobPageEvidence(doc, { continuity, stepHeading: APPLICATION_STEP_HEADING });
}

export function isJobPage(doc = document, hasRestorableSession = false) {
  return detectJobPage(doc, hasRestorableSession).eligible;
}

export function safeUrl(value, base = window.location.href) {
  try { const url = new URL(value, base); return /^https?:$/.test(url.protocol) ? url.href : ''; } catch { return ''; }
}

export async function hydrateJob(job, doc = document) {
  if (!job) return job;
  const postingUrl = parentPosting(doc.location);
  if (postingUrl && typeof fetch === 'function') {
    const workable = doc.location.hostname === 'apply.workable.com' &&
      /^\/([\w-]+)\/j\/([A-Za-z0-9]+)$/.exec(new URL(postingUrl).pathname);
    const fetchUrl = workable
      ? new URL(`/api/v2/accounts/${workable[1]}/jobs/${workable[2]}`, postingUrl).href
      : postingUrl;
    const controller = new AbortController();
    let timer;
    try {
      logger.info(`Hydrating job description from parent posting: ${postingUrl}`);
      // Bound both the request and body read; late results cannot mutate the fallback job.
      const { res, html } = await Promise.race([
        (async () => {
          const res = await fetch(fetchUrl, { signal: controller.signal });
          return { res, html: res.ok ? await res.text() : '' };
        })(),
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            controller.abort();
            reject(new Error('Parent job posting timed out after 5 seconds. Using captured job.'));
          }, JOB_HYDRATION_TIMEOUT_MS);
        }),
      ]);
      if (res.ok) {
        if (parentPosting(doc.location) !== postingUrl) return job;
        const DOMParserClass = doc.defaultView?.DOMParser || globalThis.DOMParser;
        let markup = html;
        if (workable) {
          const data = JSON.parse(html);
          const structured = { '@type': 'JobPosting', title: data.title, description: [data.description, data.requirements, data.benefits].filter(Boolean).join(' ') };
          markup = `<script type="application/ld+json">${JSON.stringify(structured).replace(/</g, '\\u003c')}</script>`;
        }
        const postingDoc = DOMParserClass ? new DOMParserClass().parseFromString(markup, 'text/html') : null;
        if (postingDoc) {
          const parentJob = captureJob(postingDoc, { location: new URL(postingUrl), persist: false });
          if (parentJob.description && parentJob.description.length > (job.description?.length || 0)) {
            job.description = parentJob.description;
          }
          if (parentJob.company && (job.companyUncertain || !job.company)) {
            job.company = parentJob.company;
            job.companyUncertain = false;
          }
          if (parentJob.title && (!job.title || job.title === doc.title || job.applicationStep)) {
            job.title = parentJob.title;
          }
          if (parentJob.location && !job.location) {
            job.location = parentJob.location;
          }
          if (parentJob.workCountries?.length && !job.workCountries?.length) {
            job.workCountries = parentJob.workCountries;
            job.workCountry = parentJob.workCountry;
            job.locationAmbiguous = parentJob.locationAmbiguous;
          }
          gmSet(STORAGE_KEYS.JOB, job);
          logger.info(`Successfully hydrated job: "${job.title}" at "${job.company}" (${(job.description || '').length} chars)`);
        }
      } else {
        logger.warn(`Failed to fetch parent job posting (HTTP ${res.status}): ${postingUrl}`);
      }
    } catch (err) {
      logger.warn(`Job hydration failed: ${err?.message || err}`);
    } finally {
      clearTimeout(timer);
    }
  }
  return job;
}

export function captureJob(doc = document, { location = doc.location, persist = true } = {}) {
  const host = location?.hostname || '';
  const posting = findJobPosting(doc) || vendorPosting(doc, host);
  const postingUrl = parentPosting(location);
  const meta = key => doc.querySelector(`meta[property="og:${key}"]`)?.content?.trim() || '';
  const plain = html => {
    const el = doc.createElement ? doc.createElement('div') : document.createElement('div');
    el.innerHTML = String(html || '');
    return el.textContent.replace(/\s+/g, ' ').trim().slice(0, 30000);
  };
  const apply = detectAdapter(location, doc).applyControl?.(doc) || Array.from(doc.querySelectorAll('a[href]')).find(el => isVisible(el) && /^(?:apply|apply now|apply for (?:this )?(?:job|position)|start application)$/i.test(visibleText(el)));
  const logo = doc.querySelector('main img[alt$=" Logo"], .company-logo img[alt]');
  const workableTitle = host === 'apply.workable.com' ? meta('title').split(' - ') : [];
  const clearCompany = CLEARCOMPANY_HOST.test(host);
  const clearListingTitle = host === 'apply.clearcompany.com' ? /^(.+) at (.+)$/.exec(meta('title')) : null;
  const clearCompanyName = clearCompany ? clearListingTitle?.[2] || /^Apply for a job at (.+)$/i.exec(doc.title)?.[1] : '';
  const clearJobId = clearCompany ? (host === 'apply.clearcompany.com'
    ? new URL(location.href).searchParams.get('jobId')
    : /^\/careers\/jobs\/([^/]+)/.exec(location.pathname)?.[1]) : '';
  const company = posting?.hiringOrganization?.name || doc.querySelector('[itemprop=hiringOrganization], .ashby-job-posting-header a p, .posting-company, [data-testid="company-name"]')?.textContent?.trim() ||
    logo?.getAttribute('alt')?.replace(/\s+Logo$/i, '') || (workableTitle.length > 1 ? workableTitle.pop() : '') || clearCompanyName || '';
  const addresses = [posting?.jobLocation].flat().filter(Boolean).map(place => place.address).filter(Boolean);
  const locationHeading = Array.from(doc.querySelectorAll('.ashby-job-posting-left-pane h2, [data-automation-id="locations"] h2, main h2')).find(el => /^location$/i.test(el.textContent.trim()));
  const locationElement = Array.from(doc.querySelectorAll('[itemprop="jobLocation"], .job__location, .job-location, .posting-categories .location, [data-automation-id="locations"], [data-testid="job-location"]')).find(el => !el.closest('form, .ashby-application-form-container'));
  const locations = addresses.map(address => typeof address === 'string' ? address : [address.addressLocality, address.addressRegion, countryName(address.addressCountry)].filter(Boolean).join(', '));
  const domLocation = locationElement?.textContent.trim() || locationHeading?.nextElementSibling?.textContent.trim() || '';
  if (domLocation && !locations.includes(domLocation)) locations.push(domLocation);
  const workCountries = [...new Set([
    ...addresses.map(address => countryName(address.addressCountry)).filter(Boolean),
    ...[posting?.applicantLocationRequirements].flat().filter(Boolean).map(country => countryName(country.name || country.address?.addressCountry)).filter(Boolean),
    ...locationCountries(locations.join('; ')),
  ])];

  const descEl = doc.querySelector('[itemprop=description],.job__description,.job-description,#job-description,.ashby-job-posting-description,.posting-page .content,[data-ui="job-description"],.cc-job-description-text');
  const metaDesc = doc.querySelector('meta[property="og:description"],meta[name="twitter:description"]')?.content?.trim() || '';
  const scopedDescription = descEl && !descEl.closest('form') ? visibleText(descEl) : '';
  const lever = /(?:^|\.)lever\.co$/.test(host);
  const rawDescription = posting?.description || scopedDescription ||
    (postingUrl ? host === 'apply.workable.com' || lever ? metaDesc : '' : metaDesc || visibleText(doc.querySelector('article,main') || doc.body));
  const rawHeading = doc.querySelector('h1, .posting-header h2, .js-apply-header-message > p')?.textContent?.trim() || '';
  const heading = host === 'ats.rippling.com' ? rawHeading.replace(/^Application:\s*/i, '') : rawHeading;
  const title = posting?.title || clearListingTitle?.[1] || (heading && !APPLICATION_STEP_HEADING.test(heading) ? heading.replace(/^Application:\s*/i, '') : '') ||
    workableTitle.join(' - ') || meta('title') || heading || doc.title;

  const job = {
    title: plain(title),
    company: plain(company), companyUncertain: !company,
    location: plain(locations.join('; ')),
    workCountries,
    workCountry: workCountries.length === 1 ? workCountries[0] : '',
    locationAmbiguous: workCountries.length !== 1,
    jobId: plain(posting?.identifier?.value || (typeof posting?.identifier === 'string' ? posting.identifier : '') ||
      (CLEARCOMPANY_JOB.test(clearJobId || '') ? clearJobId.toLowerCase() : '')),
    description: plain(rawDescription),
    listingUrl: postingUrl || location?.href || '',
    applicationUrl: postingUrl ? location.href : (apply ? safeUrl(apply.getAttribute('href'), location?.href || '') : ''),
    capturedAt: new Date().toISOString(),
  };
  // Application steps often omit listing details. Only carry context whose
  // recorded URL/identity belongs to this application; never borrow another job.
  if (!persist) return job;
  const previous = gmGet(STORAGE_KEYS.JOB);
  const stepHeading = !posting?.title && APPLICATION_STEP_HEADING.test(job.title);
  job.applicationStep = stepHeading;
  if (previous && stepHeading && (previous.listingUrl === job.listingUrl || previous.applicationUrl === doc.location?.href)) job.title = previous.title || job.title;
  const sameListing = previous?.listingUrl === job.listingUrl && previous?.title === job.title && !(previous?.jobId && job.jobId && previous.jobId !== job.jobId);
  const applicationTransition = previous?.listingUrl !== job.listingUrl && previous?.applicationUrl === doc.location?.href;
  const clearListingTransition = Boolean(clearCompany && postingUrl && job.jobId && previous?.jobId === job.jobId &&
    safeUrl(previous.listingUrl, location.href) && new URL(previous.listingUrl, location.href).hostname === 'apply.clearcompany.com');
  if (previous && (sameListing || applicationTransition || clearListingTransition)) {
    if (clearListingTransition) job.listingUrl = previous.listingUrl;
    const missingLocation = !job.location;
    for (const key of ['company', 'location', 'jobId']) if (!job[key] && previous[key]) job[key] = previous[key];
    if (missingLocation && !job.workCountries.length && previous.workCountries?.length) {
      job.workCountries = previous.workCountries;
      job.workCountry = previous.workCountry;
      job.locationAmbiguous = previous.locationAmbiguous;
    }
    if (previous.description?.length > job.description.length && !posting?.description) job.description = previous.description;
    if (!company && job.company) job.companyUncertain = previous.companyUncertain;
  }
  const signature = JSON.stringify({ ...job, capturedAt: undefined });
  const cached = capturedJobs.get(doc);
  if (cached?.signature === signature) return cached.job;
  capturedJobs.set(doc, { signature, job });
  gmSet(STORAGE_KEYS.JOB, job);
  if (postingUrl && !posting?.description && typeof fetch === 'function') {
    // Runtime coordination only: storage and extension messages must contain plain job data.
    Object.defineProperty(job, 'pendingHydration', { value: hydrateJob(job, doc) });
  }
  return job;
}
