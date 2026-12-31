import CREDITS from '../../../src/core/credits.json';

/** Canned replies for the Kareer AI gateway. Nothing in the demo leaves the page. */
const GATEWAY = KAREER_GATEWAY_URL;
let balance = CREDITS.trial.credits;
export const resetGateway = () => { balance = CREDITS.trial.credits; };

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const status = () => ({ state: balance > 0 ? 'ready' : 'outOfCredits', monthly: 0, purchased: 0, trial: balance, total: balance,
  trialExpiresAt: new Date(Date.now() + CREDITS.trial.days * 864e5).toISOString(), subscriptions: [] });

const why = 'I build scheduling software for transit depots, so forecasting for small grids feels close to home. In both, someone makes a real decision at 6 a.m. from what the system says. I like that the posting talks about explaining a forecast, and I want to work on that part.';
const reliable = 'Our nightly schedule build was one long job. If it failed at 3 a.m., depot managers had no shifts in the morning. I split it into small steps that can retry on their own, then added tracing so on-call can see which step broke. Failures still happen, but they stay small.';
const rewrites = [
  'I broke our nightly schedule build into small steps that retry on their own. Before that, one failure at 3 a.m. meant depot managers had no shifts by morning. I also added tracing, so whoever is on call can go straight to the step that broke.',
  'Depot managers used to wake up to missing shifts when our nightly build failed. I split the build into retryable steps and added tracing, so a bad step gets caught and rerun before anyone needs the schedule.',
];
let rewriteIndex = 0;

function answer(field) {
  const label = field.label || '';
  const pick = pattern => field.options?.find(option => pattern.test(option.label));
  const choice = pattern => { const option = pick(pattern); return option && (field.type === 'combobox' ? option.label : option.value); };
  if (/why/i.test(label)) return [why, 'inferred'];
  if (/reliable/i.test(label)) return [reliable, 'inferred'];
  if (/python/i.test(label)) return [field.options?.length ? choice(/^3/) : '5', 'inferred'];
  if (/on-call|on call/i.test(label)) return [choice(/^yes/i) || 'Yes', 'guessed'];
  if (/start/i.test(label)) return [field.options?.length ? choice(/two|2/i) : 'Two weeks after an offer', 'inferred'];
  return null;
}

const summaries = [
  'Software engineer with five years of experience in Python services and the tools around them. Currently own a scheduling system that depot managers rely on every morning.',
  'Python engineer who makes scheduled systems dependable and easy to explain. Five years across transit and clinic software.',
];
const bullets = {
  work_harbor: ['Own the Python scheduling service depot managers use to plan each day.', 'Split nightly schedule builds into small, retryable steps so one failure no longer blocks the morning.', 'Added tracing and alerts that point the on-call engineer to the failed step.'],
  work_lumen: ['Built booking and reminder features in Python and React.', 'Replaced a manual spreadsheet process with an import tool.'],
  edu_lakeside: [],
  proj_routes: ['Turns open city data into low-traffic cycling routes on a small public map.'],
  skills: ['Python', 'PostgreSQL', 'AWS', 'Terraform', 'TypeScript', 'React'],
};
const letter = [
  'Dear Northstar Labs team,',
  'I work on scheduling software for transit depots. Every night my service builds the plan people act on in the morning, so I think a lot about what happens when a system is late, wrong or hard to explain.',
  'When I took over that service, the nightly build was a single long job. I split it into steps that can retry on their own and added tracing. Now a failure points to one step and on-call can act on it.',
  'Your posting describes forecasts that grid operators need to trust and question. That is the kind of problem I want to keep working on, and I would be glad to talk through how I have approached it so far.',
  'Alex Morgan',
];

function document({ kind, source, rewrite, currentDocument }) {
  if (kind === 'coverLetter') {
    const paragraphs = rewrite ? [...currentDocument.paragraphs] : [...letter];
    const index = Number(/^paragraph:(\d+)$/.exec(rewrite?.path)?.[1]);
    if (index >= 0) paragraphs[index] = 'My current work is a scheduling service for transit depots. It runs overnight, and people act on the result first thing in the morning, so being late or unclear is a real problem.';
    return { paragraphs };
  }
  return {
    summary: summaries[rewrite ? 1 : 0],
    sections: source.sections.map(section => ({ id: section.id, bullets: bullets[section.id] || section.bullets, relevance: 3,
      ...(section.category === 'Projects' ? { keywords: ['Python', 'Open data', 'Maps'] } : {}) })),
  };
}

async function reply(path, body) {
  if (path === '/v1/status') return Response.json(status());
  if (path === '/v1/ai/outcome') { balance += CREDITS.costs.autofill; return Response.json({ refunded: true, credits: status() }); }
  if (path !== '/v1/ai') return Response.json({ code: 'SALES_DISABLED', error: true }, { status: 409 });
  const { id, operation, input } = body;
  const cost = CREDITS.costs[operation] || 1;
  if (balance < cost) return Response.json({ code: 'NO_CREDITS', error: true }, { status: 402 });
  await wait(operation === 'document' ? 1900 : 1300);
  let content;
  if (operation === 'fieldRewrite') content = rewrites[rewriteIndex++ % rewrites.length];
  else if (/^document/.test(operation)) content = JSON.stringify(document(input));
  else content = JSON.stringify({ answers: (input.fieldsToFill || []).flatMap(field => {
    const found = answer(field);
    return found && found[0] ? [{ fieldId: field.fieldId, value: found[0], provenance: found[1] }] : [];
  }) });
  balance -= cost;
  return new Response(`${JSON.stringify({ type: 'result', id, content, credits: status(), refundUntil: Date.now() + 600000 })}\n`,
    { headers: { 'Content-Type': 'application/x-ndjson' } });
}

const network = window.fetch.bind(window);
window.fetch = (input, init) => {
  const url = String(input?.url || input);
  return url.startsWith(GATEWAY) ? reply(url.slice(GATEWAY.length), init?.body && JSON.parse(init.body)) : network(input, init);
};
