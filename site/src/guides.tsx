import offers from '../../src/core/offers.json';
import { creditCount } from './pricing';

const compatibility = [
  ['Workday', 'Fills profile fields, commits searchable choices, and completes existing work and education rows without duplicating them.', 'Check rows with similar employers or schools and review each step before continuing.'],
  ['Greenhouse', 'Fills saved fields on hosted and embedded forms, and attaches a saved résumé on tested file controls.', 'Some forms keep the cover letter upload manual. Check that the site accepted the résumé.'],
  ['Lever', 'Fills profile fields on hosted applications, including tested university selectors and custom checkboxes.', 'Review employer-specific questions and any required choice Kareer could not match.'],
  ['Ashby', 'Fills saved fields on hosted and embedded forms, and verifies accepted résumé uploads on tested layouts.', 'Check custom fields and attachments before submitting, especially when the form refreshes after parsing.'],
  ['SmartRecruiters', 'Fills profile fields, screening questions, résumé uploads, and work and education rows on one-click applications without duplicating existing entries.', 'Review screening questions, attachments, and saved experience or education cards before continuing.'],
  ['Generic forms', 'Fills standard web fields on recognized job applications, including tested embedded forms.', 'Custom widgets and multi-step controls vary by employer. Complete anything marked unresolved.'],
] as const;

export function Compatibility() {
  return <div className="reading-page wrap">
    <div className="reading-intro">
      <a className="back-link" href="/">← Back to Kareer</a>
      <h1>Job application autofill compatibility</h1>
      <p>Kareer autofills tested Workday, Greenhouse, Lever, Ashby, SmartRecruiters, and standard web forms. Exact fields and steps depend on the employer’s application.</p>
    </div>
    <div className="table-scroll" role="region" aria-label="Application platform coverage" tabIndex={0}>
      <table className="comparison-table">
        <caption>Tested application workflows and limits</caption>
        <thead><tr><th scope="col">Platform</th><th scope="col">What Kareer can fill</th><th scope="col">What to check</th></tr></thead>
        <tbody>{compatibility.map(([platform, tested, limits]) => <tr key={platform}>
          <th scope="row">{platform}</th><td>{tested}</td><td>{limits}</td>
        </tr>)}</tbody>
      </table>
    </div>
    <article className="reading-content guide-content">
      <section>
        <h2>Review a filled application</h2>
        <p>Open the application, launch Kareer, and choose Autofill. Review the answer sources and resolve any gaps. Auto Submit is off by default. You can control Auto Continue and Auto Submit in Settings.</p>
        <p><a href="/setup/">Install Kareer and fill your first application</a> or <a href="/#demo">try the fictional demo</a>. See the <a href="/security/">security page</a> for how Kareer handles application data.</p>
      </section>
    </article>
  </div>;
}

export function TailoringGuide() {
  return <div className="reading-page wrap">
    <div className="reading-intro">
      <a className="back-link" href="/">← Back to Kareer</a>
      <h1>Tailor a résumé and cover letter with Kareer</h1>
      <p>Use your saved experience and the job description to create a résumé and cover letter for the same role. Review both drafts before exporting them.</p>
    </div>
    <article className="reading-content guide-content">
      <section>
        <h2>Start with a saved profile and a job posting</h2>
        <p>In this fictional example, Alex Morgan applies for a Frontend Developer role at Harbor Health. The posting asks for accessibility and experience with reusable components. Alex’s saved profile says they built a campus resource directory, audited its keyboard and screen reader support, and turned fixes into reusable components.</p>
        <p>Save your own work and project details in Kareer’s Profile. Open the job posting or application, then use <strong>Tailor resume</strong> and <strong>Generate cover letter</strong> in the Kareer panel. These actions use optional <a href="/pricing/">Kareer AI credits</a> in the official extension.</p>
      </section>
      <section>
        <h2>Use the same experience in two ways</h2>
        <h3>Résumé bullet</h3>
        <blockquote>Audited keyboard and screen reader support for a campus resource directory and turned fixes into reusable components.</blockquote>
        <h3>Cover letter paragraph</h3>
        <blockquote>While building a campus resource directory, I audited keyboard and screen reader support and turned fixes into reusable components. I’d bring that same approach to making Harbor Health’s frontend easier to use.</blockquote>
        <p>The résumé makes the work easy to scan. The cover letter connects that work to the role. Both examples use the facts Alex saved.</p>
      </section>
      <section>
        <h2>Review and export both documents</h2>
        <ol>
          <li>Check the employer and role names, dates, tools, and claims against the posting and your profile. Remove anything you cannot verify.</li>
          <li>Open each document in the Kareer workspace and edit the draft. Use the PDF preview to check page breaks and alignment.</li>
          <li>Choose <strong>Download PDF</strong> or <strong>Download Word</strong> from the Download menu. Use PDF or Word (.docx) based on the application’s requirements.</li>
        </ol>
        <p>Check the exported résumé against the posting with the <a href="/tools/ats-resume-checker/">free ATS Resume Checker</a>.</p>
        <p><a href="/#documents">Try the fictional document preview</a> or <a href="/setup/">install Kareer</a>. The <a href="/privacy/#ai-transmission">privacy policy</a> explains what context is sent for optional AI.</p>
      </section>
    </article>
  </div>;
}

export function SimplifyComparison() {
  return <div className="reading-page wrap">
    <div className="reading-intro">
      <a className="back-link" href="/">← Back to Kareer</a>
      <h1>Kareer vs. Simplify Copilot</h1>
      <p>Both extensions offer free job application autofill. With Kareer, you can review each answer on the employer’s form and buy AI credits for {offers.pack.price} whenever you need help writing. Simplify bundles AI writing with other tools in its Simplify+ subscription.</p>
    </div>
    <div className="table-scroll" role="region" aria-label="Kareer and Simplify comparison" tabIndex={0}>
      <table className="comparison-table">
        <caption>Compare job application autofill</caption>
        <thead><tr><th scope="col">Feature</th><th scope="col">Kareer</th><th scope="col">Simplify Copilot</th></tr></thead>
        <tbody>
          <tr><th scope="row">Basic autofill</th><td>Free with a profile stored in your browser. No account required.</td><td>Free with a Simplify account.</td></tr>
          <tr><th scope="row">Desktop browsers</th><td>Official Chrome and Firefox extensions.</td><td>Chrome and other Chromium browsers. Simplify describes Firefox support as beta.</td></tr>
          <tr><th scope="row">Review and submission</th><td>Review and edit answers. Auto Submit is off by default.</td><td>Review and submit in Copilot, or enable automatic submission. Simplify also offers a separate Autopilot workflow.</td></tr>
          <tr>
            <th scope="row">One-time AI purchase</th>
            <td>{offers.pack.price} for {creditCount(offers.pack.credits)} that never expire.</td>
            <td>Simplify+ offers recurring weekly, monthly and quarterly plans.</td>
          </tr>
          <tr>
            <th scope="row">Monthly plan</th>
            <td>{offers.monthly.price} for {creditCount(offers.monthly.credits)} to draft answers, tailor résumés and write cover letters.</td>
            <td>US$39.99 for Simplify+ on the web. Includes AI writing, résumé tailoring, referral tools and Autopilot credits.</td>
          </tr>
        </tbody>
      </table>
    </div>
    <article className="reading-content guide-content">
      <section>
        <h2>Check the forms you apply on</h2>
        <p>Both tools cover Workday, Greenhouse, Lever, and Ashby. Employer-specific questions, uploads, and multi-step forms vary. See Kareer’s <a href="/compatibility/">tested workflows and limits</a>.</p>
      </section>
      <section>
        <h2>Consider what you need from AI</h2>
        <p>Kareer’s basic autofill runs locally. If you use Kareer AI, relevant profile and application context goes through Kareer’s gateway to OpenRouter and its AI provider. See <a href="/pricing/">Kareer pricing</a> and the <a href="/privacy/#ai-transmission">AI data disclosure</a>.</p>
        <p>Monthly prices are before tax. Simplify promotions and app store prices can vary. Comparison checked December 12, 2026 against Simplify’s <a href="https://feedback.simplify.jobs/en/help/articles/1749022-install-and-set-up-copilot">Copilot setup guide</a> and <a href="https://feedback.simplify.jobs/en/help/articles/5623502-whats-included-in-simplify-features-and-pricing">Simplify+ plan guide</a>.</p>
        <p><a href="/setup/">Install Kareer</a> or <a href="/#demo">try autofill with fictional data</a>.</p>
      </section>
    </article>
  </div>;
}
