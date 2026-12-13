import type { ResumeLine, Section } from './analysis.ts';

// An Experience heading or bullet alone is a poor signal. Look for work
// someone describes doing, then keep any measured scope on that same example.
const actions = new Set([
  'built', 'created', 'designed', 'developed', 'maintained', 'implemented', 'managed', 'delivered',
  'led', 'launched', 'improved', 'reduced', 'cut', 'increased', 'grew', 'saved',
  'automated', 'migrated', 'optimized', 'deployed', 'shipped', 'tested', 'scaled', 'refactored',
  'integrated', 'configured', 'orchestrated', 'streamlined', 'spearheaded', 'architected', 'established', 'programmed',
  'converted', 'coached', 'instructed', 'evaluated', 'scheduled', 'facilitated', 'trained', 'audited',
  'negotiated', 'presented', 'secured', 'generated', 'sold', 'exceeded', 'reported', 'authored',
  'wrote', 'used', 'analyzed', 'analysed', 'prepared', 'reconciled', 'coordinated', 'supported',
  'mentored', 'collaborated', 'partnered', 'conducted', 'oversaw', 'owned', 'resolved', 'handled',
  'processed', 'provided', 'assessed', 'administered', 'documented', 'monitored', 'performed', 'operated',
  'installed', 'repaired', 'inspected', 'fabricated', 'welded', 'build', 'design', 'develop',
  'manage', 'lead', 'implement', 'maintain', 'use', 'support', 'operate', 'assess',
  'administer', 'monitor', 'provide', 'prepare', 'perform', 'read', 'educate',
]);

function startsWithAction(text: string) {
  const sentence = text.toLowerCase().replace(/^(?:i|we)\s+/, '');
  const verb = sentence.split(/\s+/, 1)[0];
  return actions.has(verb) || sentence.startsWith('responsible for ');
}

const metric = /(?:\bfrom (?!(?:19|20)\d{2} to (?:19|20)\d{2}\b)\d[\d,.]* to \d[\d,.]*\b|[$€£]\s*\d[\d,.]*[kmb]?|\b\d[\d,.]*\s*(?:%|×|x\b)|\b\d[\d,]*\+?\s+(?:users?|requests?|patients?|clients?|customers?|accounts?|reports?|teams?|people|employees?|sites?|tickets?|orders?|units?|projects?|stores?|transactions?|records?|machines?|hours?|days?|weeks?|months?|minutes?|seconds?|ms)\b)/i;
const timeframe = /\b(?:in|within|over|under|per|every|for)\s+(?:\d+\s+)?(?:days?|weeks?|months?|years?|hours?|minutes?|seconds?)\b|\b(?:daily|weekly|monthly|annually)\b/i;

export type Example = {
  line: number;
  endLine: number;
  roleLine?: number;
  metric?: string;
  timeframe?: string;
  skills: Set<string>;
};

export function workExamples(lines: ResumeLine[], sections: (Section | undefined)[], dates: Set<number>, bullet: RegExp) {
  const examples: Example[] = [];
  const byLine = new Map<number, Example>();
  let roleLine: number | undefined;
  for (const [line, source] of lines.entries()) {
    const section = sections[line];
    if (section !== 'Experience' || /^experience:?$/i.test(source.text)) roleLine = undefined;
    if (section !== 'Experience' && section !== 'Projects') continue;
    if (dates.has(line)) {
      roleLine = line;
      continue;
    }
    const text = source.text.replace(bullet, '').trim();
    const previous = byLine.get(line - 1);
    let example: Example;
    if (startsWithAction(text) && /\s+\S/.test(text) &&
        !/^(?:lead|support|design) (?:[\w.+#-]+ ){0,3}(?:engineer|developer|analyst|designer|architect|technician|nurse|specialist)\b/i.test(text)) {
      example = { line, endLine: line, roleLine, skills: new Set() };
      examples.push(example);
    } else if (previous && !source.startsBlock && !bullet.test(source.text) &&
        source.page === lines[line - 1].page && sections[line - 1] === section &&
        !/[.!?]$/.test(lines[line - 1].text) && /^(?:[a-z]|\d|[$€£])/.test(text)) {
      example = previous;
      example.endLine = line;
    } else continue;
    example.metric ??= text.match(metric)?.[0];
    example.timeframe ??= text.match(timeframe)?.[0];
    byLine.set(line, example);
  }
  return { examples, byLine };
}
