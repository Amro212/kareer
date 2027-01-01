import { useEffect, useState, type ReactNode } from 'react';
import { Icon } from '@/components/site-icon';
import privacySections from './privacy-content.json';
import securitySections from './security-content.json';
import termsSections from './terms-content.json';
import offers from '../../src/core/offers.json';
import credits from '../../src/core/credits.json';
import { creditCount, pricingPlans, requestCosts } from './pricing';
import { Compatibility, SimplifyComparison, TailoringGuide } from './guides';
import { chromeStore, firefoxStore } from './browser-stores';

const github = 'https://github.com/Amro212/kareer';
const setup = '/setup/';

function Brand() {
  return <a className="brand" href="/" aria-label="Kareer home"><svg viewBox="0 0 100 100" aria-hidden="true"><path fillRule="evenodd" d="M41.1 12.3 29.7 12.2 28.8 12.5 9.8 31 9.2 32.1 9 36.8V81.8L9.3 83.6 10.1 85.2 11.4 86.6 13 87.5 14.2 87.8H40.6L41.2 87.6 41.8 86.9 41.9 13.2ZM36 16.1V28.5L35.9 31.7H14.7L14.5 31.5 30.6 16ZM68.6 31.8 42.6 58 69.5 87.4H90.2L64.9 57.8 91 31.8Z"/></svg><span>kareer</span></a>;
}

function Header() {
  return <>
    <a className="skip" href="#main">Skip to content</a>
    <header className="nav">
      <Brand />
      <nav aria-label="Page"><a href="/#demo">Demo</a><a href="/#documents">Résumés</a><a href="/#pricing">Pricing</a><a href="/#faq">FAQ</a></nav>
      <div className="nav-end">
        <button className="theme" type="button" data-theme-toggle aria-label="Use dark theme"><svg viewBox="0 0 24 24" aria-hidden="true"><mask id="moon"><rect width="24" height="24" fill="#fff"/><circle className="moon-bite" cx="25" cy="3" r="8" fill="#000"/></mask><circle className="sun" cx="12" cy="12" r="5" mask="url(#moon)"/><g className="rays"><path d="M12 1.5v2.6M12 19.9v2.6M1.5 12h2.6M19.9 12h2.6M4.6 4.6l1.8 1.8M17.6 17.6l1.8 1.8M4.6 19.4l1.8-1.8M17.6 6.4l1.8-1.8"/></g></svg></button>
        <a className="button small nav-install" data-install href={setup}>Get Kareer free</a>
      </div>
    </header>
    <canvas className="backdrop" id="storm" aria-hidden="true"></canvas>
  </>;
}

function Footer({ showVersion }: { showVersion: boolean }) {
  const [version, setVersion] = useState('');
  useEffect(() => {
    if (!showVersion) return;
    const controller = new AbortController();
    fetch('/version.json', { signal: controller.signal }).then(response => response.ok ? response.json() : null).then(data => { if (typeof data?.version === 'string') setVersion(data.version); }).catch(() => { });
    return () => controller.abort();
  }, [showVersion]);
  return <footer className="footer" id="open-source">
    <nav aria-label="Kareer"><a href={chromeStore}>Chrome Web Store</a><a href={firefoxStore}>Firefox Add-ons</a><a href={setup}>Setup guide</a><a href="/compatibility/">Compatibility</a><a href="/pricing/">Pricing</a><a href="/privacy/">Privacy</a><a href="/security/">Security</a><a href="/terms/">Terms</a><a href={github}>GitHub</a></nav>
    <nav className="site-footer-extra" aria-label="More Kareer pages"><a href="/tools/ats-resume-checker/">ATS Resume Checker</a><a href="/compare/simplify-alternative/">Kareer vs. Simplify</a><a href="/guides/tailor-resume-and-cover-letter/">Tailoring guide</a><a href="/llms.txt">AI site index</a><a href={`${github}/issues`}>Report a bug</a></nav>
    <p className="footer-note">Source available · FSL-1.1-MIT{version ? ` · v${version}` : ''}</p>
  </footer>;
}

function Setup() {
  return <div className="reading-page wrap"><div className="reading-intro"><a href="/" className="back-link">← Back to Kareer</a><h1>Install and use Kareer</h1><p>Install Kareer for desktop Chrome or Firefox. Save your profile to autofill applications for free, then review and edit your answers before you submit.</p></div><div className="reading-layout"><aside className="reading-toc"><span>GET UP AND RUNNING</span><a href="#browser">Install Kareer</a><a href="#profile">Save your profile</a><a href="#first-run">Fill your first application</a><a href="#key">Activate optional AI</a><a href="#costs">Understand costs</a><a href="#troubleshooting">Need a hand?</a></aside><article className="reading-content">
    <section id="browser">
      <h2>Install the browser extension</h2>
      <p>Choose your desktop browser. Kareer is available on both official extension stores.</p>
      <div className="browser-install-grid">
        <div className="browser-install-card">
          <h3>Google Chrome</h3>
          <p>Open the Chrome Web Store, choose Add to Chrome, then pin Kareer to your toolbar.</p>
          <a className="button" href={chromeStore}>Add to Chrome</a>
          <p className="helper-text">Chrome Web Store · automatic updates</p>
        </div>
        <div className="browser-install-card">
          <h3>Mozilla Firefox</h3>
          <p>Open Mozilla Add-ons, choose Add to Firefox, confirm the permissions prompt, then pin Kareer to your toolbar.</p>
          <a className="button" href={firefoxStore}>Add to Firefox</a>
          <p className="helper-text">Mozilla Add-ons · automatic updates</p>
        </div>
      </div>
      <details>
        <summary>Build Kareer from source</summary>
        <p>Clone <a href={github}>the Kareer repository</a> to build a local copy under the <a href={github + "/blob/master/LICENSE"}>project license</a>.</p>
        <ol>
          <li>From the repository folder, run <code>npm ci</code>, then <code>npm run build:extension</code>.</li>
          <li><strong>Chrome:</strong> Open <code>chrome://extensions</code>, enable Developer mode, and choose <strong>Load unpacked</strong>. Select <code>dist/chrome</code>.</li>
          <li><strong>Firefox:</strong> Open <code>about:debugging#/runtime/this-firefox</code>, choose <strong>Load Temporary Add-on</strong>, and select <code>dist/firefox/manifest.json</code>.</li>
        </ol>
        <a className="text-link" href={github + "#build-kareer-from-source"}>Read the source build guide <Icon name="diagonal" size={16} /></a>
      </details>
    </section>
    <section id="profile"><h2>Save your profile</h2><p>Open <strong>Profile</strong> and add your contact details, education, work experience, projects, and other relevant facts. Save your changes. More useful context means fewer fields to fix later.</p><p>Keep your structured profile records current. The <a href="/guides/tailor-resume-and-cover-letter/">résumé and cover letter guide</a> shows how to use and review those facts in a draft.</p></section>
    <section id="first-run"><h2>Fill your first job application</h2><ol><li>Open a job application and launch Kareer.</li><li>Choose <strong>Autofill</strong>. Kareer scans the form and resolves its fields.</li><li>Review the answers and their source labels. Edit anything that needs attention.</li><li>Continue or submit when you’re ready. Auto Continue and Auto Submit are settings you control.</li></ol><p>Check <a href="/compatibility/">tested application platforms</a> or <a href="/#demo">try the fictional demo</a> first.</p></section>
    <section id="key"><h2>Activate optional AI</h2><p>Local profile filling works immediately. For AI, open <strong>Settings</strong> in the extension and find <strong>Kareer AI</strong>.</p><ol><li>Choose <strong>Start free trial</strong> to get {credits.trial.credits} credits that last {credits.trial.days} days. No payment needed.</li><li>When you want more, choose a plan right there (see <a href="/pricing/">pricing</a>). Stripe’s secure checkout opens for it.</li><li>Pay on Stripe’s checkout. Kareer activates on its own once the payment is confirmed. If you close Settings, it activates the next time you open it within 24 hours.</li><li>Choose <strong>Show key</strong> and keep your Kareer key somewhere safe. Paste it into Activate key on another browser to share the same credits.</li></ol><p>There is no Kareer registration and keys are never emailed. Use Manage billing to cancel or update your card. Lost your key? Email <a href="mailto:support@kareer.cc">support@kareer.cc</a>. Removing the extension does not cancel a subscription.</p><details><summary>Building Kareer yourself?</summary><p>Copies you build from source for personal use can also connect your own OpenRouter key instead of Kareer AI. See the <a href={`${github}#installation`}>GitHub guide</a>. Provider charges are separate.</p></details><div className="reading-callout"><Icon name="lock" /><p>Enter credentials only in Kareer’s extension settings or the userscript’s own settings. Never enter a key into a job application or this website.</p></div></section>
    <section id="costs">
      <h2>Understand AI request costs</h2>
      <p>See <a href="/pricing/#request-costs">Kareer pricing and credit costs</a> for current plans and the cost per completed request. Automatic follow-ups count separately. A single autofill run may use multiple credits.</p>
      <p>Oversized inputs are rejected without a charge. Provider errors, timeouts, truncated or malformed completions release their reservation. A validated and settled request remains charged if delivery fails or the application rejects the answer. We do not store completed answers on the server. An explicit retry is a new request and may consume another credit.</p>
      <p>Check your balance in Settings. Local filling remains available during outages or credit exhaustion. See the <a href="/terms/">Terms of Service</a> for billing and refunds.</p>
    </section>
    <section id="troubleshooting"><h2>Troubleshoot Kareer</h2><details><summary>My Kareer key won’t activate<Icon name="plus" size={18} /></summary><p>Open Already purchased? in Settings and paste the key from Show key in your other browser. If the service is temporarily unavailable, retry activation later; local filling still works. For a payment problem, open Manage billing. Lost or disabled key? Email <a href="mailto:support@kareer.cc">support@kareer.cc</a>. Don’t share your key in a bug report.</p></details><details><summary>My own OpenRouter key returns “Unauthorized” (self-built copies)<Icon name="plus" size={18} /></summary><p>Check that the correct OpenRouter key was saved. Confirm it hasn’t been revoked and that your OpenRouter account can use the selected model.</p></details><details><summary>A field didn’t fill correctly<Icon name="plus" size={18} /></summary><p>Review the field, check your saved profile and the available choices, and adjust the answer. To refill after editing documents, use Rescan and enable Overwrite Existing if you want to replace filled values. If the problem persists, report the application platform and symptoms on GitHub. Remove applicant details and credentials from anything you share.</p></details><p><a className="text-link" href={`${github}/issues`}>Report a bug on GitHub <Icon name="diagonal" size={16} /></a></p></section>
  </article></div></div>;
}

function Privacy() {
  return <div className="reading-page wrap"><div className="reading-intro"><a href="/" className="back-link">← Back to Kareer</a><h1>Kareer Privacy Policy</h1><p>What stays in your browser. What goes to AI providers.<br />And who has access to what.</p><span className="policy-date">Privacy policy · November 21, 2026 · Version 2.4</span></div><div className="reading-layout"><aside className="reading-toc"><span>THE PRIVACY POLICY</span>{privacySections.map(section => <a href={`#${section.id}`} key={section.id}>{section.title}</a>)}</aside><article className="reading-content policy-content">{privacySections.map(section => <section key={section.id} id={section.id}><h2>{section.title}</h2><div dangerouslySetInnerHTML={{ __html: section.html }} /></section>)}</article></div></div>;
}

function CreditEstimator() {
  const [apps, setApps] = useState(40);
  const low = apps * credits.costs.autofill, high = low * 3;
  const fit = high <= offers.pack.credits ? `A ${offers.pack.price} Credit Pack covers even the high end, and pack credits never expire.`
    : high <= offers.monthly.credits ? 'Kareer Monthly covers even the high end.'
    : 'Kareer Monthly covers the low end. At the high end, add a Credit Pack.';
  return <section className="estimator" aria-labelledby="estimator-title">
    <div className="estimator-copy"><h2 id="estimator-title">Estimate your credits.</h2><p>Compare one to three completed autofill AI requests per application. A form your saved profile fully answers uses no AI credits.</p></div>
    <div className="estimator-card">
      <label htmlFor="estimator-apps"><span>Applications with AI help each month</span><output htmlFor="estimator-apps">{apps}</output></label>
      <input id="estimator-apps" type="range" min={5} max={500} step={5} value={apps} onChange={event => setApps(Number(event.target.value))} style={{ '--fill': `${(apps - 5) / 4.95}%` } as React.CSSProperties} />
      <div className="estimate" aria-live="polite"><strong>{low.toLocaleString('en-US')}–{high.toLocaleString('en-US')}</strong><span>estimated credits a month</span></div>
      <p className="estimate-fit">{fit}</p>
      <p className="estimator-note">Each tailored résumé or cover letter adds {creditCount(credits.costs.document)}. Automatic follow-ups count separately.</p>
    </div>
  </section>;
}

function Pricing() {
  return <div className="reading-page wrap">
    <div className="reading-intro">
      <a href="/" className="back-link">← Back to Kareer</a>
      <h1>Kareer pricing and AI credits</h1>
      <p>Autofill from your saved profile is free. For AI drafts, pay {offers.pack.price} once for {creditCount(offers.pack.credits)} or {offers.monthly.price} a month for {creditCount(offers.monthly.credits)}. You can review and edit every draft before you apply.</p>
    </div>
    <div className="table-scroll" role="region" aria-label="Kareer plans" tabIndex={0}>
      <table className="comparison-table">
        <caption>Compare Kareer plans</caption>
        <thead><tr><th scope="col">Plan</th><th scope="col">Price</th><th scope="col">AI credits</th><th scope="col">How it works</th></tr></thead>
        <tbody>{pricingPlans.map(([name, price, allowance, terms]) => <tr key={name}>
          <th scope="row">{name}</th><td>{price}</td><td>{allowance}</td><td>{terms}</td>
        </tr>)}</tbody>
      </table>
    </div>
    <div className="comparison-actions">
      <a className="button" href={setup}>Get Kareer</a>
      <a className="text-link" href="/compare/simplify-alternative/">Compare with Simplify+</a>
      <a className="text-link" href="/pricing.md">Pricing in Markdown</a>
    </div>
    <div className="reading-content guide-content">
      <section id="request-costs">
        <h2>Cost per completed AI request</h2>
        <dl className="request-costs">{requestCosts.map(([label, cost]) => <div key={label}><dt>{label}</dt><dd>{creditCount(cost)}</dd></div>)}</dl>
        <p>One autofill run can make multiple requests. Kareer returns a credit when it confirms that a form-filling request fixed no fields. Eligible credits that expire soonest are used first.</p>
      </section>
    </div>
    <CreditEstimator />
    <article className="reading-content pricing-notes">
      <section id="buy-in-extension">
        <h2>Buy credits in the extension</h2>
        <ol><li><a href={setup}>Install Kareer</a> for Chrome or Firefox and open <strong>Settings → Kareer AI</strong>.</li><li>Start the trial with {credits.trial.credits} free credits, or choose a paid plan to open Stripe checkout.</li><li>Kareer activates when payment is confirmed. Use Show key in Settings to access the same credits in another browser.</li></ol>
        <p>Paid prices are in USD. Taxes may apply. Credits have no cash value.</p>
        <p>All sales are final except where the law requires a refund. See the <a href="/terms/">Terms of Service</a>. For questions or a lost key, email <a href="mailto:support@kareer.cc">support@kareer.cc</a>.</p>
      </section>
    </article>
  </div>;
}

function CreditTerms() {
  return <>
    <p>Filling forms from your saved profile is free. Kareer AI is optional. New users can start a free trial in Settings. Trial credits expire {credits.trial.days} days after activation and have no cash value. See <a href="/pricing/">current pricing</a> for the trial allowance. The monthly plan is {offers.monthly.price} per month and adds {creditCount(offers.monthly.credits)} each paid month. Unused monthly credits expire when that month ends. The credit pack is {offers.pack.price} once for {creditCount(offers.pack.credits)} that do not expire. Taxes may apply. Payment is handled by Stripe.</p>
    <p>Credits are usage units for Kareer AI with no cash value. They cannot be transferred, exchanged or redeemed for cash. See <a href="/pricing/#request-costs">the credit cost per completed request</a>. One autofill run can make several requests. Failed or invalid results use no credit. Kareer returns the credit when it confirms that a form-filling request fixed no fields. Requests that fix a field or whose outcome could not be confirmed still count. Kareer may add bonus credits to existing grants.</p>
  </>;
}

function Terms() {
  return <div className="reading-page wrap"><div className="reading-intro"><a href="/" className="back-link">← Back to Kareer</a><h1>Kareer Terms of Service</h1><p>What Kareer does, what credits are,<br />and what happens when you cancel. See <a href="/pricing/">current pricing</a>.</p><span className="policy-date">Terms of Service · November 21, 2026 · Version 1.2</span></div><div className="reading-layout"><aside className="reading-toc"><span>THE TERMS OF SERVICE</span>{termsSections.map(section => <a href={`#${section.id}`} key={section.id}>{section.title}</a>)}</aside><article className="reading-content policy-content">{termsSections.map(section => <section key={section.id} id={section.id}><h2>{section.title}</h2>{section.id === 'credits' ? <CreditTerms /> : <div dangerouslySetInnerHTML={{ __html: section.html ?? '' }} />}</section>)}</article></div></div>;
}

function Security() {
  return <div className="reading-page wrap">
    <div className="reading-intro">
      <a href="/" className="back-link">← Back to Kareer</a>
      <h1>Kareer Security</h1>
      <p>How Kareer handles application data, protects credentials, and receives vulnerability reports.</p>
    </div>
    <div className="reading-layout">
      <nav className="reading-toc" aria-label="On this page">
        <span>ON THIS PAGE</span>
        {securitySections.map(section => <a href={`#${section.id}`} key={section.id}>{section.title}</a>)}
      </nav>
      <article className="reading-content policy-content">
        {securitySections.map(section => <section key={section.id} id={section.id}>
          <h2>{section.title}</h2>
          <div dangerouslySetInnerHTML={{ __html: section.html }} />
        </section>)}
      </article>
    </div>
  </div>;
}

export function App({ page = 'setup', children }: { page?: string; children?: ReactNode }) {
  useEffect(() => { void import('./storm-shell'); }, []);
  return <><Header /><main id="main">{page === 'ats-resume-checker' ? children : page === 'setup' ? <Setup /> : page === 'privacy' ? <Privacy /> : page === 'security' ? <Security /> : page === 'terms' ? <Terms /> : page === 'pricing' ? <Pricing /> : page === 'compatibility' ? <Compatibility /> : page === 'tailoring' ? <TailoringGuide /> : page === 'simplify-comparison' ? <SimplifyComparison /> : <section className="not-found"><h1>This page went<br />off-script.</h1><p>Let’s get you back to something useful.</p><a className="button" href="/">Back to Kareer</a></section>}</main><Footer showVersion={page !== 'ats-resume-checker'} /></>;
}
