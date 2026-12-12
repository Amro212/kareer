import { skills } from './skills.ts';

export const maxFileBytes = 10_000_000;
export const maxResumeCharacters = 100_000;
export const maxPostingCharacters = 40_000;

export class ReaderError extends Error {}

export type ResumeLine = {
  text: string;
  page?: number;
  region?: 'header' | 'footer';
  boxes?: { x: number; y: number; width: number; height: number }[];
};
export type Finding = { code: string; label: string; detail: string; line?: number };
export type ResumeDocument = {
  format: 'pdf' | 'docx' | 'text';
  lines: ResumeLine[];
  findings: Finding[];
  partial?: boolean;
};
export type DetectedField = { label: string; value: string; line: number };
type Section = 'Contact' | 'Experience' | 'Education' | 'Skills' | 'Projects' | 'Summary' | 'Other';
type Evidence = {
  line: number;
  endLine?: number;
  term: string;
  wording: 'Exact wording' | 'Recognized alias';
  context?: 'Experience or project example' | 'Skills-list mention';
};
type Requirement = {
  skill: string;
  wording: string;
  excerpt: string;
  weight: number;
  evidence: Evidence[];
};

const headings: Record<string, Section> = {
  contact: 'Contact', 'contact details': 'Contact', 'contact information': 'Contact',
  experience: 'Experience', 'work experience': 'Experience', 'professional experience': 'Experience',
  employment: 'Experience', 'employment history': 'Experience', 'work history': 'Experience',
  'relevant experience': 'Experience', 'professional background': 'Experience', 'career history': 'Experience',
  'professional history': 'Experience', 'professional work experience': 'Experience', 'industry experience': 'Experience',
  education: 'Education', 'education and training': 'Education', 'academic background': 'Education',
  skills: 'Skills', 'technical skills': 'Skills', 'core competencies': 'Skills',
  'core skills': 'Skills', 'key skills': 'Skills', 'skills and tools': 'Skills', 'technical expertise': 'Skills',
  'skills and technologies': 'Skills', technologies: 'Skills', 'technical proficiencies': 'Skills',
  projects: 'Projects', 'selected projects': 'Projects', 'personal projects': 'Projects',
  summary: 'Summary', 'professional summary': 'Summary', profile: 'Summary', objective: 'Summary',
  credentials: 'Other', certifications: 'Other', awards: 'Other', languages: 'Other',
  publications: 'Other', 'volunteer experience': 'Other', references: 'Other',
};
const bullet = /^(?:[-*•▪◦]|\d+[.)])\s*/;
const email = /(?<![\w.%+-])[\w.%+-]+@[\w.-]+\.[a-z]{2,}/i;
const phone = /(?<!\w)(?:\+[1-9](?:[ .()-]{0,3}\d){7,14}|(?:1[ .-]?)?(?:\(\d{3}\)|\d{3})[ .-]?\d{3}[ .-]?\d{4})(?!\d)/;
const location = /^(?:[A-Z][\p{L}.'’-]+(?:\s+[\p{L}.'’-]+){0,3}),\s*(?:[A-Z]{2}|Ontario|Quebec|Alberta|British Columbia)(?:\s|$)/u;
const link = /(?:https?:\/\/[^\s|<>]+|(?:www\.|(?:linkedin|github)\.com\/)[^\s|<>]+)/i;
const dateRange = /\b(?:19|20)\d{2}\s*(?:[-–—]|to)\s*(?:(?:[a-z]{3,9}\.?\s+|(?:0?[1-9]|1[0-2])[/.])?(?:19|20)\d{2}|present|current|now|ongoing)\b/i;
const degree = /\b(?:bachelor|master|doctorate|diploma|associate degree|ph\.?\s*d\.?|b\.?sc\.?|m\.?sc\.?|mba|b\.?a\.|b\.?s\.|m\.?a\.)\b/i;
const school = /\b(?:university|college|polytechnic|institute|school)\b/i;
const role = /\b(?:analyst|assistant|associate|clerk|consultant|coordinator|designer|developer|director|electrician|engineer|intern|lead|machinist|manager|nurse|operator|specialist|supervisor|technician|welder)\b/i;
const name = /^(?:\p{Lu}[\p{L}.'’-]*)(?:\s+\p{Lu}[\p{L}.'’-]*){1,3}$/u;

export function plainTextDocument(text: string): ResumeDocument {
  return { format: 'text', findings: [], lines: text.split(/\r\n?|\n/).map(line => ({ text: line.trim() })).filter(line => line.text) };
}

export function hasReadableText(text: string) {
  return /\p{L}[\p{L}\p{N}]|\bC(?:\+\+|#)|^R$/u.test(text);
}

function detectFields(lines: ResumeLine[]) {
  const fields: { contact: DetectedField[]; headings: DetectedField[]; work: DetectedField[]; education: DetectedField[] } = {
    contact: [], headings: [], work: [], education: [],
  };
  const sections: (Section | undefined)[] = [];
  const regionOnly: number[] = [];
  const firstBody = lines.findIndex(line => !line.region && hasReadableText(line.text));
  const contacts = new Set<string>();
  let section: Section | undefined;
  for (const [line, source] of lines.entries()) {
    const { text, region } = source;
    const title = text.split(':', 1)[0].trim();
    const key = title.toLowerCase().replace(/\s+/g, ' ').replace(/ ?& ?/g, ' and ');
    const heading = Object.hasOwn(headings, key) ? headings[key] : undefined;
    if (!region && heading) {
      section = heading;
      fields.headings.push({ label: heading, value: title, line });
    }
    sections.push(region ? undefined : section);
    const firstPart = text.split(/[|•]/, 1)[0].trim();
    if (line === firstBody && !heading && !role.test(firstPart) && name.test(firstPart)) {
      fields.contact.push({ label: 'Likely name', value: firstPart, line });
    }
    if (region || section === 'Contact' || (!section && line < firstBody + 8)) {
      for (const [label, expression] of [['Email', email], ['Phone', phone], ['Location', location], ['Link', link]] as const) {
        if (label === 'Email' && !text.includes('@')) continue;
        const snippet = label === 'Location' ? text.split(/[|•]/).map(part => part.trim()).find(part => expression.test(part)) : text;
        if (!snippet) continue;
        for (const match of snippet.matchAll(new RegExp(expression, expression.flags + 'g'))) {
          const value = match[0].trim().replace(/[.,;]+$/, '');
          const id = label === 'Phone' ? value.replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '') : value.toLowerCase();
          if (contacts.has(id)) continue;
          contacts.add(id);
          if (region && label !== 'Location') regionOnly.push(line);
          fields.contact.push({ label, value, line });
        }
      }
    }
    if (heading || region || bullet.test(text)) continue;
    if (section === 'Experience') {
      if (dateRange.test(text)) fields.work.push({ label: 'Work history dates', value: text, line });
      else if (text.length < 115 && role.test(text)) fields.work.push({ label: 'Possible role', value: text, line });
    }
    if (section === 'Education' && (degree.test(text) || school.test(text) || /^(?:19|20)\d{2}$/.test(text))) {
      fields.education.push({ label: 'Education detail', value: text, line });
    }
  }
  return { fields, sections, regionOnly };
}

const requiredCue = /\b(?:must(?: have| know)?|required|requirements?|minimum|essential|mandatory|need(?:ed)? to have)\b/i;
const preferredCue = /\b(?:prefer(?:red|able|ence)?|nice[- ]to[- ]have|bonus|desirable|a plus|optional|advantage|helpful|not (?:essential|required|mandatory) but)\b/i;
const qualificationCue = /\b(?:experience|proficien(?:t|cy)|knowledge|familiarity|familiar with|strong|hands[- ]on|skilled in|qualified|qualification|competenc(?:y|ies)|skills?|ability|expertise|background|certifi(?:ed|cation)|licen[cs]ed|degree)\b/i;
const manualCue = /\b(?:(?:at least\s+)?(?:\d+(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten)\+?\s*(?:(?:to|[-–])\s*\d+\s*)?(?:years?|months?)|bachelor(?:'s)?|master(?:'s)?|associate degree|degree|diploma|doctorate|ph\.?\s*d\.?|certifi(?:cation|ed|cate)|licen[cs](?:e|ed|ure)|registration|credential|(?:eligible|legally able|entitled|authori[sz]ed) to work|right to work|work (?:authori[sz]ation|permit|sponsorship)|visa sponsorship|employment sponsorship|without sponsorship|citizenship|(?:based|located|reside|residency|on[- ]?site|in[- ]office|relocat\w*|commut\w*)\b|(?:fluency|fluent|bilingual|proficien(?:t|cy))\s+(?:(?:in|with)\s+)?(?:English|French|Spanish|German|Mandarin)|(?:English|French|Spanish|German|Mandarin)\s+(?:required|fluency|language|proficiency)|CPR|BLS|ACLS|CPA|PMP|Journeyperson|Red Seal)\b/i;
const alternatives = /\b(?:or|and\/or|equivalent|one of|either)\b/i;
const negativeBefore = /\b(?:(?:no|without|lack(?:ing|s)?|never|not)\s+(?:(?:any|prior|previous|professional|hands-on|practical|direct|working|used|using)\s+)*(?:(?:skills?|experience|knowledge|familiarity|familiar|experienced|proficient|worked)\s+(?:with|in|using|of)\s+)?|(?:do(?:es)? not|did not|don['’]t|doesn['’]t|haven['’]t|have not)\s+(?:require|use|used|know|worked with|have experience with)\s+)$/i;
const negativeAfter = /^\s*(?:experience\s+)?(?:(?:is|are|was|were)\s+)?(?:not\s+|isn['’]t\s+|aren['’]t\s+)(?:required|necessary|needed|mandatory|essential)\b/i;
const sectionHeading = /^(?:(?<preferred>preferred(?: qualifications| skills| requirements| experience)?|nice[- ]to[- ]have(?:s)?|bonus(?: points)?|optional(?: skills)?|desirable(?: skills)?)|(?<required>(?:(?:key|job|technical|core|position) )?requirements?|(?:minimum|required|essential|mandatory|basic)(?: qualifications| skills| requirements| experience)?|must[- ]haves?|what you(?:['’]ll)? need(?: to (?:bring|succeed))?)|(?<standard>(?:other )?qualifications|(?:technical |key )?skills|what you['’]ll bring|what you bring|what we['’]re looking for|about you|(?:key )?responsibilities|what you['’]ll do|what you will do|the role|about the role)|(?<skip>benefits(?: and perks)?|perks(?: and benefits)?|what we offer|compensation(?: and benefits)?|about (?:us|the company)|who we are|equal opportunity|how to apply))$/i;
const credential = /\b(?:certifi(?:cation|ed|cate)|licen[cs](?:e|ed|ure)|degree|diploma|bachelor|master)\b/i;
const listJoin = /^(?:[,/&]|\band\b|\bor\b|\bnor\b|\bplus\b|\s)+$/i;

const escapePattern = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const normalized = (text: string) => text.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
const aliases = new Map<string, { skill: string; context?: RegExp }>();
for (const { label, aliases: names = [], context } of skills) {
  for (const name of [label, ...names]) {
    aliases.set(normalized(name), { skill: label, context: name === label ? context : undefined });
  }
}
const phrases = [...aliases.keys()].sort((a, b) => b.length - a.length).map(key => {
  const phrase = escapePattern(key).replaceAll(' ', '[ -]');
  if (key === 'c++') return phrase + '(?:98|03|11|14|17|20|23|26)?';
  return phrase;
});
const terms = new RegExp('(?<![\\p{L}\\p{N}\\p{M}_])(?:' + phrases.join('|') + ')(?![\\p{L}\\p{N}\\p{M}_]|[.+#][\\p{L}\\p{N}\\p{M}])', 'giu');

function searchable(text: string) {
  return text.normalize('NFKC').replace(/[\0\u00ad\u200b]/g, '').replace(/[‐‑]/g, '-')
    .replace(/\s+/g, ' ').replace(/\S+/g, token => token.includes('@') || link.test(token) ? ' ' : token);
}

function mentions(input: string) {
  const found = [...input.matchAll(terms)].flatMap(match => {
    const wording = match[0];
    const key = normalized(wording).replace(/^c\+\+\d{2}$/, 'c++');
    const entry = aliases.get(key) ?? aliases.get(key.replaceAll('-', ' '));
    if (!entry) return [];
    const start = match.index;
    const end = start + wording.length;
    const before = input.slice(Math.max(0, start - 100), start);
    const after = input.slice(end, end + 70);
    if (entry.context) {
      const inList = /(?:^|[,|/:])\s*$/.test(before) && /^\s*(?:$|[,|/.]|and\b|is required\b)/i.test(after);
      if ((!inList && !entry.context.test(before + wording + after)) || (['Go', 'R'].includes(entry.skill) && wording !== entry.skill)) return [];
    }
    if (key === 'r' && /^\s*&\s*D\b/.test(after)) return [];
    if (key === 'go' && /^\s+(?:live|to|ahead|beyond|through|out|back)\b/i.test(after)) return [];
    if (key === 'react' && /^\s+(?:to|quickly|promptly|appropriately|calmly)\b/i.test(after)) return [];
    if (key === 'excel' && (/^\s+(?:in|at|as)\b/i.test(after) && !/\b(?:using|with|MS|Microsoft)\s+$/i.test(before) ||
      (wording !== 'Excel' && !/\b(?:spreadsheet|pivot|Microsoft|formulas?)\b/i.test(before + after) && !/^\s*(?:$|[,|/])/.test(after)))) return [];
    return [{ skill: entry.skill, wording, start, end, negated: negativeBefore.test(before), negativeSuffix: negativeAfter.test(after) }];
  });
  // Scope a shared denial to adjacent list items only. A new verb breaks the chain.
  for (let i = 0; i < found.length;) {
    let j = i + 1;
    while (j < found.length && listJoin.test(input.slice(found[j - 1].end, found[j].start))) j++;
    const denied = found[i].negated || found[j - 1].negativeSuffix;
    for (; i < j; i++) found[i].negated ||= denied || found[i].negativeSuffix;
  }
  return found;
}

function clauseParts(text: string) {
  return text.replace(/\s+/g, ' ').split(/;|[•▪◦]| (?:but|however)[,:]? |(?<=[.!?]) (?=[A-Z])/i).map(part => part.trim()).filter(Boolean);
}

function requirementsFrom(posting: string) {
  const requirements = new Map<string, Requirement>();
  const manual = new Set<string>();
  let area = 0;
  for (const raw of posting.split(/\r\n?|\n/)) {
    const line = raw.trim().replace(bullet, '').replace(/(?:,|\band)\s+(?=(?:preferred|required|optional|must[- ]have|nice[- ]to[- ]have)\s*:)/gi, ';');
    for (const part of clauseParts(line)) {
      const colon = part.indexOf(':');
      const title = (colon < 0 ? part : part.slice(0, colon)).trim().replace(/\s+/g, ' ').replace(/ ?& ?/g, ' and ').replace(/^salary\b/i, 'compensation');
      const heading = title.match(sectionHeading)?.groups;
      if (heading) area = heading.skip ? -1 : heading.preferred ? 1 : heading.required ? 3 : 2;
      if (area === -1 || (heading && colon < 0)) continue;
      const clause = heading ? part.slice(colon + 1).trim() : part;
      if (!clause) continue;
      const input = searchable(clause);
      const all = mentions(input);
      const bareList = all.length > 0 && all.every((item, i) => i === 0 ? item.start === 0 :
        listJoin.test(input.slice(all[i - 1].end, item.start))) && /^[.!]?$/.test(input.slice(all.at(-1)!.end));
      const mixedList = all.length >= 2 && input.includes(',') &&
        input.split(',').every(piece => /^[\p{L}\p{N}+#./ -]{1,35}$/u.test(piece) && piece.trim().split(' ').length <= 3);
      const relevant = area > 0 || bareList || mixedList || requiredCue.test(clause) || preferredCue.test(clause) || qualificationCue.test(clause);
      if (manualCue.test(clause) && (relevant || /\b(?:must|only|sponsorship|eligible|relocat\w*)\b/i.test(clause))) manual.add(clause);
      if (!relevant) continue;
      if (!all.length || all.some(item => item.negated) || alternatives.test(clause)) manual.add(clause);
      if (!all.length) continue;

      // Mask known phrases so a comma or "and" inside a skill cannot split it.
      // Each marker maps back to one original mention in document order.
      let cursor = 0;
      let masked = '';
      for (const item of all) {
        masked += input.slice(cursor, item.start) + '\0';
        cursor = item.end;
      }
      masked += input.slice(cursor);
      if (/\b(?:one of|either)\b|,\s*(?:or|and\/or)\b/i.test(masked)) continue;
      const mixed = (area === 3 || requiredCue.test(masked)) && (area === 1 || preferredCue.test(masked));
      const split = mixed || credential.test(masked) || alternatives.test(masked);
      const groups = masked.split(/,\s*(?:and\s+)?/i);
      let index = 0;
      for (const group of split ? groups : [masked]) {
        const pieces = group.split(/,\s*(?:and\s+)?|\s+(?:and|plus|&)\s+/i);
        if (!bareList && (pieces.length > 1 || groups.length > 1) && pieces.some(piece => piece.length <= 60 &&
            !piece.includes('\0') && !/^(?:a plus|preferred|required|or more)\b/i.test(piece))) manual.add(clause);
        // Preserve a shared modifier in "SQL and Python are required".
        const separate = !alternatives.test(group) && (credential.test(group) ||
          (mixed && !/\b(?:are|both)\s+(?:required|preferred|a plus)\b/i.test(group) &&
            !(groups.length > 1 && (requiredCue.test(group) || preferredCue.test(group)))));
        for (const piece of separate ? pieces : [group]) {
          const weight = preferredCue.test(piece) ? 1 : requiredCue.test(piece) ? 3 : area > 0 ? area : 2;
          const excluded = credential.test(piece) || alternatives.test(piece);
          for (const _ of piece.matchAll(/\0/g)) {
            const { skill, wording, negated } = all[index++];
            if (negated || excluded) continue;
            if ((requirements.get(skill)?.weight ?? 0) < weight) requirements.set(skill, { skill, wording, excerpt: clause, weight, evidence: [] });
          }
        }
      }
    }
  }
  return { requirements: [...requirements.values()].sort((a, b) => b.weight - a.weight || a.skill.localeCompare(b.skill, 'en')), manual: [...manual] };
}

export function analyzeResume(document: ResumeDocument, posting: string) {
  const { fields, sections, regionOnly } = detectFields(document.lines);
  const findings = [...document.findings];
  const readable = document.lines.some(line => !line.region && hasReadableText(line.text));
  if (!readable && !findings.some(finding => finding.code === 'unreadable')) {
    findings.push({ code: 'unreadable', label: 'No usable résumé text', detail: 'Try a text-based copy or paste your résumé directly.' });
  }
  if (readable && !fields.headings.length) {
    findings.push({ code: 'headings', label: 'No standard section headings detected', detail: 'Check whether headings such as Experience, Education or Skills appear in the extracted text.' });
  }
  if (regionOnly.length) {
    findings.push({ code: 'header-contact', label: 'Contact details found only in a Word header or footer', detail: 'Consider moving these details into the document body.', line: regionOnly[0] });
  }
  const { requirements, manual } = requirementsFrom(posting);
  if (readable && requirements.length) {
    const bySkill = new Map<string, Omit<Evidence, 'wording'>[]>();
    const headings = new Set(fields.headings.map(field => field.line));
    const clauses = document.lines.map(source => clauseParts(source.text).map(searchable));
    let continuation = 0;
    for (const [line, source] of document.lines.entries()) {
      const section = sections[line];
      const context = section === 'Skills' ? 'Skills-list mention' :
        (section === 'Experience' || section === 'Projects') && bullet.test(source.text) ? 'Experience or project example' : undefined;
      const next = document.lines[line + 1];
      const mayWrap = next && !headings.has(line + 1) && !headings.has(line) && !bullet.test(next.text) &&
        next.page === source.page && next.region === source.region && /[\p{L}\p{N}]$/u.test(source.text);
      for (const [i, clause] of clauses[line].entries()) {
        const current = clause.slice(continuation);
        continuation = 0;
        const suffix = mayWrap && i === clauses[line].length - 1 ? clauses[line + 1][0] : '';
        if (suffix && negativeBefore.test(current + ' ')) {
          // Carry a denial over a soft wrap without changing the displayed source.
          clauses[line + 1][0] = 'No ' + suffix;
        }
        // Adjacent lines only supply context for a phrase crossing the break.
        const crossing = suffix && mentions(current + ' ' + suffix.slice(0, 80)).find(item =>
          item.start < current.length && item.end > current.length);
        const matchesHere = mentions(current);
        if (crossing) {
          while (matchesHere.length && matchesHere.at(-1)!.start >= crossing.start) matchesHere.pop();
          matchesHere.push(crossing);
        }
        for (const { skill, wording, negated, end } of matchesHere) {
          const wrapped = end > current.length;
          if (wrapped) continuation = end - current.length - 1;
          if (negated) continue;
          const matches = bySkill.get(skill) ?? [];
          matches.push({ term: wording, line, endLine: wrapped ? line + 1 : undefined, context });
          bySkill.set(skill, matches);
        }
      }
    }
    for (const requirement of requirements) {
      const matches = bySkill.get(requirement.skill) ?? [];
      const exact = matches.find(match => normalized(match.term) === normalized(requirement.wording));
      const example = matches.find(match => match.context === 'Experience or project example');
      const selected = exact ?? example ?? matches[0];
      requirement.evidence = (selected ? [selected, ...(example && example.line !== selected.line && selected.context !== example.context ? [example] : [])] : [])
        .map(match => ({ ...match, wording: normalized(match.term) === normalized(requirement.wording) ? 'Exact wording' : 'Recognized alias' }));
    }
  }
  const matched = requirements.filter(requirement => requirement.evidence.length);
  const totalWeight = requirements.reduce((sum, requirement) => sum + requirement.weight, 0);
  const matchedWeight = matched.reduce((sum, requirement) => sum + requirement.weight, 0);
  return {
    readable, findings, fields, requirements, manual, matched: matched.length, matchedWeight, totalWeight,
    coverage: readable && totalWeight ? Math.round(100 * matchedWeight / totalWeight) : null,
    missingRequired: readable ? requirements.filter(requirement => requirement.weight === 3 && !requirement.evidence.length) : [],
  };
}
export type ResumeAnalysis = ReturnType<typeof analyzeResume>;
