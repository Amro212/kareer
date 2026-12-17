import { detectAdapter } from './adapters/index.js';
import { isVisible, controlLabel as actionLabel, UTILITY_FORM_NAME } from './pageClassifier.js';
import { accessibleRoots, FORM_CONTROLS, isKareerElement } from './domRoots.js';

export const JOB_HEADINGS = 'h1,h2,h3,h4,h5,h6,legend,[role="heading"]';
const APPLICATION_INTENT = /\b(?:job|employment) application\b|apply for (?:an? |this |the )?(?:job|role|position)|\beasy apply\b|\bsubmit (?:my |your |the )?application\b/i;
const JOB_PATH = /(?:^|[/.])(?:careers?|jobs|openings)(?:[/.]|$)/i;
const ATS_APPLY_PATH = /(?:^|\/)(?:apply|applications?)(?:\/|$)/i;
const APPLICATION_FORM_HEADING = /^application(?:\s*[·:—-]\s*.+)?$/i;
const APPLICATION_CONTACT_HEADING = /^application\s*[·:—-]\s*(?:contact|personal)\b/i;
const APPLICATION_UPLOAD_ACTION = /\b(?:upload|attach|choose|browse)\b.*\b(?:resume|curriculum vitae|cv|cover letter)\b/i;
const FORM_SCOPE = 'form,[role="form"]';

export function findJobPosting(doc, roots = accessibleRoots(doc)) {
  const visit = value => {
    if (!value || typeof value !== 'object') return null;
    if ([value['@type']].flat().includes('JobPosting')) return value;
    for (const child of Object.values(value)) {
      const result = Array.isArray(child) ? child.map(visit).find(Boolean) : visit(child);
      if (result) return result;
    }
    return null;
  };
  for (const root of roots) for (const script of root.querySelectorAll('script[type="application/ld+json"]')) {
    if (isKareerElement(script)) continue;
    try { const posting = visit(JSON.parse(script.textContent)); if (posting) return posting; } catch { /* Unrelated malformed metadata. */ }
  }
  return null;
}

function associatedForm(element) {
  return element.form?.localName === 'form' ? element.form : element.closest(FORM_SCOPE);
}

function controlScope(element) {
  return associatedForm(element) || element.closest('section,fieldset,main,[role="main"],[role="dialog"]') || element.getRootNode();
}

function isUtilityForm(element) {
  const form = associatedForm(element);
  if (!form) return false;
  const identity = [form.id, form.getAttribute('name'), form.getAttribute('aria-label')].join(' ').replace(/[_-]+/g, ' ');
  return UTILITY_FORM_NAME.test(identity);
}

function controlLabel(element) {
  const root = element.getRootNode();
  const referenced = (element.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean).map(id => root.getElementById?.(id)?.textContent || '').join(' ');
  const labels = [...(element.labels || [])].map(label => label.textContent).join(' ');
  const heading = element.closest('fieldset,section,.form-section')?.querySelector(JOB_HEADINGS)?.textContent || '';
  return [element.getAttribute('aria-label'), element.getAttribute('label'), referenced, labels,
    element.querySelector('[slot="label-content"]')?.textContent,
    element.matches('button,[role="button"]') ? element.textContent : '',
    element.getAttribute('autocomplete'), element.name, element.id,
    element.matches('spl-dropzone,input[type="file"]') ? heading : ''].filter(Boolean).join(' ').replace(/[_-]+/g, ' ');
}

/** Returns only fixed reason codes, never field values or applicant data. */
export function jobPageEvidence(doc, { continuity = false, stepHeading = null, applicationOnly = false } = {}) {
  const yes = reason => ({ eligible: true, reasons: [reason] });
  const no = { eligible: false, reasons: ['insufficient-application-evidence'] };
  const loc = doc.location || doc.defaultView?.location || {hostname:'',href:''};
  const adapter = detectAdapter(loc, doc);
  if (!applicationOnly && adapter.id !== 'generic') return yes('ats-adapter');
  const roots = accessibleRoots(doc);
  if (!applicationOnly && findJobPosting(doc, roots)) return yes('job-posting-schema');
  const styles = new WeakMap();
  const visible = element => !isKareerElement(element) && isVisible(element, styles);
  const candidates = selector => roots.flatMap(root => [...root.querySelectorAll(selector)]);
  const all = selector => candidates(selector).filter(visible);
  const headingElements = all(JOB_HEADINGS);
  const headings = headingElements.map(el => el.textContent.trim());
  const titles = [doc.title || '', ...headings];
  if (continuity && headings.some(text => stepHeading?.test(text))) return yes('application-continuity');
  const buttons = candidates('button,[role="button"],input[type="submit"]');
  const controls = [...candidates(FORM_CONTROLS), ...buttons.filter(el =>
    !el.matches(FORM_CONTROLS) && APPLICATION_UPLOAD_ACTION.test(controlLabel(el)))].filter(el =>
    !el.matches('input[type="hidden"],input[type="search"],input[type="submit"],input[type="button"],input[type="reset"]') &&
    !el.closest('header,nav,footer,[role="navigation"]') &&
    !isUtilityForm(el) &&
    visible(el));
  const recognizedUpload = applicationOnly && adapter.id === 'workday' && roots.some(root =>
    [...root.querySelectorAll('input[type="file"]')].some(el => !visible(el) && visible(el.parentElement) && adapter.fieldMetadata(el)?.ats?.canonicalKey === 'resume'));
  if (applicationOnly && !controls.length && !recognizedUpload) return no;
  if (titles.some(text => /^(?:job|employment) application\b/i.test(text))) return yes('application-heading');
  if ((!applicationOnly || adapter.id !== 'generic') && headings.some(text => /^review(?: your)? application$/i.test(text))) return yes('application-review');
  if (!applicationOnly && titles.some(text => /job description|about (?:the|this) (?:role|job)/i.test(text))) return yes('job-description');
  const forms = all(FORM_SCOPE).filter(form => !isUtilityForm(form));
  if (forms.some(form => /(?:^|[\s_-])(?:job|employment)[_-]application(?:$|[\s_-])/i.test(`${form.id} ${form.getAttribute('name') || ''}`))) return yes('application-form');
  const groups = new Map();
  for (const control of controls) {
    const scope = controlScope(control);
    if (!groups.has(scope)) groups.set(scope, new Set());
    const semantics = groups.get(scope);
    const label = controlLabel(control);
    if (control.matches('spl-input,spl-phone-field') || control.matches('input') && ['text', 'email', 'tel'].includes(control.type)) {
      if (/\b(?:email|e mail)\b/i.test(label) || control.type === 'email') semantics.add('email');
      if (/\bname\b/i.test(label)) semantics.add('name');
      if (/\b(?:phone|tel|telephone|mobile)\b/i.test(label) || control.type === 'tel') semantics.add('phone');
    }
    if ((control.matches('input[type="file"],spl-dropzone') && /\b(?:resume|curriculum vitae|cover letter|cv)\b/i.test(label)) ||
        (control.matches('button,[role="button"]') && APPLICATION_UPLOAD_ACTION.test(label))) semantics.add('resume');
  }
  const hasCandidateContacts = keys => keys.size >= (keys.has('resume') ? 3 : 2);
  const hasContact = keys => keys.has('name') || keys.has('email') || keys.has('phone');
  const hasResumeAndContact = keys => keys.has('resume') && hasContact(keys);
  const candidateGroup = [...groups.values()].some(hasCandidateContacts);
  const resumeGroup = [...groups.values()].some(hasResumeAndContact);
  const intent = titles.some(text => !/^(?:how to|guide to|tips for)\b/i.test(text) && APPLICATION_INTENT.test(text));
  const direct = titles.some(text => /^(?:job|employment) application\b|^apply for (?:an? |this |the )?(?:job|role|position)\b/i.test(text));
  const employerApply = titles.some(text => /^apply to\s+\S/i.test(text));
  const jobUrl = JOB_PATH.test(`${loc.hostname || ''}${loc.pathname || ''}`);
  const roleAndCompanyTitle = /^easy apply\s*[-|:]\s*.+\s[-|:]\s*.+/i.test(doc.title || '');
  const submitApplication = groups.size && buttons.some(el => {
    if (!visible(el)) return false;
    if (!/\b(?:submit|send|finish|complete) (?:my |your |the )?application\b/i.test(actionLabel(el))) return false;
    const scope = controlScope(el);
    const keys = groups.get(scope);
    const form = scope.matches?.(FORM_SCOPE);
    if (direct || jobUrl) {
      return Boolean(keys) || !form && [...groups].some(([section, contacts]) =>
        scope.contains(section) && !section.matches?.(FORM_SCOPE) && hasContact(contacts));
    }
    if (!keys) return false;
    if (hasResumeAndContact(keys)) return true;
    if (applicationOnly) return Boolean(form && employerApply && hasContact(keys));
    return hasCandidateContacts(keys) || Boolean(form && keys.size);
  });
  if (submitApplication) return yes('application-action-controls');
  if (intent && controls.length && (direct || resumeGroup || jobUrl || (roleAndCompanyTitle && candidateGroup))) return yes('application-intent-controls');
  if (resumeGroup) return yes('resume-candidate-controls');
  if (forms.length && headings.some(text => APPLICATION_FORM_HEADING.test(text) &&
    (jobUrl || !applicationOnly && candidateGroup && APPLICATION_CONTACT_HEADING.test(text)))) return yes('application-form-context');
  if (applicationOnly) {
    if (adapter.id !== 'generic' &&
      (adapter.detect({ hostname: '' }, doc) || candidateGroup && ATS_APPLY_PATH.test(loc.pathname || ''))) return yes('ats-application-controls');
    return no;
  }
  if (headings.some(text => /\bcareers?\b/i.test(text)) && jobUrl) return yes('career-page');
  if (candidates('a,button').some(el => /^apply(?: now| for (?:this )?(?:job|position))?$/i.test(el.textContent.trim()) && visible(el)) &&
      candidates('article,.job-description,[itemprop="description"]').some(visible)) return yes('listing-apply-control');
  for (const frame of all('iframe')) {
    try {
      if (detectAdapter(new URL(frame.src, loc.href), null).id !== 'generic') return yes('embedded-ats');
      if (frame.contentDocument && jobPageEvidence(frame.contentDocument).eligible) return yes('embedded-application');
    } catch { /* Cross-origin evidence is supplied by the frame host. */ }
  }
  return no;
}
