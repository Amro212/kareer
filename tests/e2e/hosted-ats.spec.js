import { test, expect } from './support/fixtures.js';

const profile = {
  firstName: 'Casey',
  lastName: 'Morgan',
  fullName: 'Casey Morgan',
  email: 'casey@example.com',
  phone: '+14165550123',
  savedAnswers: { 'Why this role?': 'I enjoy improving applicant workflows.' },
};

// Reduced fixtures preserve the vendor-supplied control markers while using
// fictional labels, paths, and applicant data. Every route is intercepted.
const vendors = [
  {
    label: 'Workable', host: 'apply.workable.com', form: '<form data-ui="application-form">',
    name: '<input data-ui="firstname" id="name">', email: '<input id="email" name="email" type="email">',
    resume: '<input id="resume" data-ui="resume" type="file">',
    auxiliary: '<input id="auxiliary" name="city" aria-hidden="true">',
  },
  {
    label: 'Recruitee', host: 'sample.recruitee.com', form: '<form id="offer-application-form">',
    name: '<input id="name" name="candidate.name">', email: '<input id="email" name="candidate.email" type="email">',
    resume: '<input id="resume" name="candidate.cv" type="file">', fullName: true,
  },
  {
    label: 'Breezy HR', host: 'sample.breezy.hr', form: '<form ng-controller="FormWithQuestionnaireCtrl">',
    name: '<input id="name" name="cName">', email: '<input id="email" name="cEmail" type="email">',
    resume: '<input id="resume" name="cResume" type="file" style="display:none">', fullName: true,
    auxiliary: '<label for="auxiliary">Email</label><input id="auxiliary" name="hp_demo">',
  },
  {
    label: 'Personio', host: 'sample.jobs.personio.com', form: '<form>',
    name: '<input id="field-first_name" name="first_name"><input id="field-last_name" name="last_name">',
    email: '<input id="field-email" name="email" type="email">', nameSelector: '#field-first_name', emailSelector: '#field-email',
    resume: '<input id="resume" name="documents.cv" type="file">',
  },
  {
    label: 'Rippling', host: 'ats.rippling.com', form: '<form>',
    name: '<input id="name" data-input="first_name" name="mNfJkdY" aria-labelledby="name-label">',
    email: '<input id="email" data-input="email" name="crGqziZ" aria-labelledby="email-label">',
    resume: '<input id="resume" data-testid="input-resume" type="file">',
    auxiliary: '<input id="auxiliary" data-input="select-search-input" aria-label="Search" role="combobox">',
  },
  {
    label: 'Pinpoint', host: 'sample.pinpointhq.com', form: '<form id="application-form">',
    name: '<input id="name" name="application_form[application][first_name]">',
    email: '<input id="email" name="application_form[application][email]">',
    resume: '<input id="resume" name="application_form[application][cv]" type="file">',
  },
  {
    label: 'Teamtailor', host: 'sample.teamtailor.com',
    form: '<form id="job-application-form" data-controller="careersite--form careersite--messenger-token">',
    name: '<input id="name" name="candidate[first_name]" autocomplete="given-name">',
    email: '<input id="email" name="candidate[email]" autocomplete="email">',
    resume: '<input id="candidate_resume_remote_url" type="file">',
    resumeSelector: 'input#candidate_resume_remote_url[type=file]',
    auxiliary: '<input id="auxiliary" disabled data-forms--inputs--upload-preview-target="urlInput">',
  },
  {
    label: 'ClearCompany', host: 'sample.clearcompany.com', before: '<div class="form-page-holder">', after: '</div>',
    form: '<form class="section-form" role="form">',
    name: '<div class="form-field"><label for="cc-first">First Name *</label><input id="cc-first" name="StringKey"></div>', nameSelector: '#cc-first',
    email: '<div class="form-field"><input id="email" name="StringKey" validationtype="email"></div>',
  },
];

for (const vendor of vendors) {
  test(`${vendor.label} recognizes and fills its own public form controls`, async ({ kr }) => {
    await kr.seed({ profile, apiKey: '', settings: { autoSubmit: false }, resume: {
      name: 'casey-resume.pdf', type: 'application/pdf', contents: '%PDF-1.4 fictional test file',
    } });
    const page = await kr.context.newPage();
    const url = `https://${vendor.host}/fixture`;
    await page.route(`${url}/listing`, route => route.fulfill({
      contentType: 'text/html', body: '<h1>Open roles</h1><form id="newsletter"><input type="email"></form>',
    }));
    await page.route(`${url}/apply`, route => route.fulfill({
      contentType: 'text/html',
      body: `<h1>Support Engineer</h1>
        <form id="newsletter"><label>Email<input id="unrelated" type="email"></label></form>
        ${vendor.before || ''}${vendor.form}
        <span id="name-label">First name</span><span id="email-label">Email</span>
        ${vendor.name}${vendor.email}${vendor.auxiliary || ''}
        <label for="question">Why this role?</label><textarea id="question"></textarea>
        <label for="extra">Additional document</label><input id="extra" type="file">
        ${vendor.resume || ''}
        <button type="submit">Submit application</button>
        </form>${vendor.after || ''}
        <script>document.addEventListener('submit', event => {
          event.preventDefault();
          document.body.dataset.submitted = 'true';
        });</script>`,
    }));

    await Promise.all([
      page.waitForEvent('console', message => message.text().includes('[Kareer:INFO] Page detection')),
      page.goto(`${url}/listing`),
    ]);
    await expect(page.locator('#kareer-root')).toHaveCount(0);
    await page.goto(`${url}/apply`);
    await expect(page.locator('#kr-main-panel')).toContainText(`${vendor.label} adapter`);
    await page.locator('#kr-autofill-btn').click();
    await expect(page.locator(vendor.nameSelector || '#name')).toHaveValue(vendor.fullName ? 'Casey Morgan' : 'Casey');
    await expect(page.locator(vendor.emailSelector || '#email')).toHaveValue('casey@example.com');
    await expect(page.locator('#question')).toHaveValue('I enjoy improving applicant workflows.');
    await expect(page.locator('#unrelated')).toHaveValue('');
    if (vendor.auxiliary) await expect(page.locator('#auxiliary')).toHaveValue('');
    if (vendor.resume) {
      await expect.poll(() => page.locator(vendor.resumeSelector || '#resume').evaluate(input => input.files[0]?.name)).toBe('casey-resume.pdf');
    }
    await expect(page.locator('#kr-autofill-btn')).toBeEnabled();
    await expect.poll(() => page.locator('#extra').evaluate(input => input.files.length)).toBe(0);
    await expect(page.locator('body')).not.toHaveAttribute('data-submitted', 'true');
    expect(kr.openrouter.requests).toHaveLength(0);
  });
}

test('a hosted application can fill inside an employer iframe', async ({ kr }) => {
  await kr.seed({ profile, apiKey: '', settings: { autoSubmit: false } });
  const page = await kr.context.newPage();
  const parent = 'https://example.org/fixture/role';
  const child = 'https://apply.workable.com/fixture/apply';
  await page.route(parent, route => route.fulfill({
    contentType: 'text/html',
    body: `<h1>Support Engineer</h1><iframe title="Application" src="${child}"></iframe>`,
  }));
  await page.route(child, route => route.fulfill({
    contentType: 'text/html',
    body: '<form data-ui="application-form"><label for="email">Email</label><input id="email" name="email" type="email"></form>',
  }));

  await page.goto(parent);
  await kr.openPanel(page);
  await page.locator('#kr-autofill-btn').click();
  await expect(page.frameLocator('iframe').locator('#email')).toHaveValue('casey@example.com');
  await expect(page.locator('#kr-main-panel')).toContainText('embedded');
  expect(kr.openrouter.requests).toHaveLength(0);
});
