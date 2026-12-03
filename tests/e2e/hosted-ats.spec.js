import { test, expect } from './support/fixtures.js';
import { readFileSync } from 'node:fs';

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

test('Workable scans and autofills the captured Saalex application', async ({ kr }) => {
  const longAnswer = 'I am looking for a role where I can apply my technical experience and contribute to a team. '.repeat(3);
  await kr.seed({ profile: {
    ...profile,
    streetAddress: '123 Example Street', addressLine2: 'Unit 2',
    city: 'Ridgecrest', stateProvince: 'CA', country: 'United States', postalCode: '93555',
    birthDate: '1995-02-01',
    expectedSalary: '85000', salaryCurrency: 'USD', salaryPeriod: 'Annual',
    startDate: '2027-01-15',
    workEligibilities: [{ country: 'United States', workAuthorization: 'Yes' }],
    savedAnswers: {
      'Type of Employment Desired': 'Full-Time',
      'Do you have a minimum of 5 years of experience in electronics testing, troubleshooting, repair, maintenance, or related technical support functions?': 'no',
      'Do you have the ability to read and interpret technical drawings, schematics, wiring diagrams, and technical documentation?': 'yes',
    },
  }, settings: { autoSubmit: false } });

  kr.openrouter.handler = request => {
    const fields = JSON.parse(request.messages.at(-1).content).fieldsToFill;
    const answers = fields.flatMap(field => {
      const value = {
        CA_31134: 'No',
        CA_31142: longAnswer,
        CA_31170: 'Yes',
        input_CA_42078_input: 'I do not want to answer',
        input_CA_42079_input: 'I do not wish to answer',
        QA_12663010: 'No',
      }[field.fieldId];
      return value ? [{ fieldId: field.fieldId, value }] : [];
    });
    return { choices: [{ message: { content: JSON.stringify({ answers }) } }] };
  };
  const page = await kr.context.newPage();
  const url = 'https://apply.workable.com/saalex/j/EB068A3143/apply/';
  const body = readFileSync(new URL('../../fixtures/workable-saalex-2026-12-03-captured.html', import.meta.url), 'utf8');
  const replay = readFileSync(new URL('./support/workable-saalex-replay.js', import.meta.url), 'utf8');
  await page.route('**/*', route => route.request().url() === url
    ? route.fulfill({ contentType: 'text/html', body: body + '<script>' + replay + '</script>' })
    : route.abort());
  await page.goto(url);
  await page.locator('#kr-autofill-btn').click();

  await expect(page.locator('input[name="CA_31132"][value="300032"]')).toBeChecked();
  await expect(page.locator('[data-ui="CA_31133"] label:has([aria-checked="true"])')).toContainText('Yes');
  await expect(page.locator('[data-ui="CA_31134"] label:has([aria-checked="true"])')).toContainText('No');
  await expect(page.locator('[data-ui="CA_31138"] label:has([aria-checked="true"])')).toContainText('Full-Time');
  await expect(page.locator('[data-ui="CA_31170"] input:checked')).toHaveCount(1);
  await expect(page.locator('[data-ui="QA_12663010"] [aria-checked="true"]')).toContainText('NO');
  await expect(page.locator('[data-ui="QA_12663008"] [aria-checked="true"]')).toContainText('NO');
  await expect(page.locator('[data-ui="QA_12663009"] [aria-checked="true"]')).toContainText('YES');
  await expect(page.locator('#CA_49608')).toHaveValue('123 Example Street');
  await expect(page.locator('#CA_31139')).toHaveValue('85000 USD Annual');
  await expect(page.locator('#input_CA_49611_input')).toHaveValue('CA');
  await expect(page.locator('#input_CA_42078_input')).toHaveValue('I do not want to answer');
  await expect(page.locator('#input_CA_42079_input')).toHaveValue('I do not wish to answer');
  await expect(page.locator('#CA_31137')).toHaveValue('01/15/2027');
  const today = await page.evaluate(() => new Date().toLocaleDateString('en-US', { month: '2-digit', day: '2-digit', year: 'numeric' }));
  await expect(page.locator('#CA_31168')).toHaveValue(today);
  await expect(page.locator('#CA_31169')).toHaveValue(today);
  await expect(page.locator('#CA_31142')).toHaveValue(/^[\s\S]{1,127}$/);
  await expect(page.locator('#CA_31142')).not.toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#CA_31316')).toHaveValue('');
  const tracked = id => page.locator('.kr-review-item').filter({ has: page.locator(`[data-field-id="${id}"]`) });
  await expect(tracked('QA_12663008')).toContainText('VERIFIED');
  await expect(tracked('QA_12663009')).toContainText('VERIFIED');
  await expect(tracked('QA_12663008').locator('.kr-review-value')).toHaveText('NO');
  await expect(tracked('QA_12663009').locator('.kr-review-value')).toHaveText('YES');
  await expect(tracked('CA_31316')).toContainText('NEEDS INPUT');
  await expect(page.locator('[data-input-type="select"] input[aria-expanded="true"]')).toHaveCount(0);
  await expect(page.locator('form[data-ui="application-form"]')).not.toHaveAttribute('data-submitted', 'true');

  const fields = JSON.parse(kr.openrouter.requests[0].body.messages.at(-1).content).fieldsToFill;
  expect(fields.find(field => field.fieldId === 'CA_31134').options.map(option => option.label)).toEqual(['Yes', 'No']);
  expect(fields.filter(field => field.type === 'radio').flatMap(field => field.options.map(option => option.label)).join(' ')).not.toContain('SVGs not supported');
  expect(fields.find(field => field.fieldId === 'input_CA_42078_input').required).toBe(true);
  expect(fields.find(field => field.fieldId === 'input_CA_42079_input').required).toBe(true);
  expect(fields.find(field => field.fieldId === 'CA_31142').constraints.maxLength).toBe(127);
  expect(fields.find(field => field.fieldId === 'CA_31316').required).toBe(true);
  await page.locator('#CA_31316').fill('Pat Example, Team Lead');
  await expect(tracked('CA_31316')).toContainText('VERIFIED');
  await expect(tracked('CA_31316')).toContainText('MANUAL');
});

test('Workable settles a parsed form, saves dated rows and fills the separate availability date', async ({ kr }) => {
  await kr.seed({ profile: {
    ...profile,
    startDate: '2027-01-15',
    education: [{ id: 'edu-1', institution: 'Fixture University' }],
    workExperiences: [{ id: 'work-1', title: 'Technician', company: 'Fixture Company', startDate: '2023-05', endDate: '2024-07' }],
  }, apiKey: '', settings: { autoSubmit: true, overwriteExisting: true }, resume: {
    name: 'casey-resume.pdf', type: 'application/pdf', contents: '%PDF-1.4 fictional test file',
  } });
  const page = await kr.context.newPage();
  const url = 'https://apply.workable.com/fixture/j/123/apply';
  const body = readFileSync(new URL('../../fixtures/workable-hosted-sections-replay.html', import.meta.url), 'utf8');
  await page.route('https://apply.workable.com/**', route => route.request().url() === url
    ? route.fulfill({ contentType: 'text/html', body }) : route.fulfill({ status: 404 }));
  await page.goto(url);
  await page.locator('#kr-autofill-btn').click();
  await expect(page.locator('#firstname')).toHaveValue('Casey');
  await expect(page.locator('#source')).toHaveValue('linkedin');
  await expect(page.locator('[data-ui="experience"] dd[data-ui="start_date"]')).toHaveText('05/2023');
  await expect(page.locator('[data-ui="experience"] dd[data-ui="end_date"]')).toHaveText('07/2024');
  await expect(page.locator('#CA_31137')).toHaveValue('01/15/2027');
  const today = await page.evaluate(() => new Date().toLocaleDateString('en-US', { month: '2-digit', day: '2-digit', year: 'numeric' }));
  await expect(page.locator('#CA_31168')).toHaveValue(today);
  await expect(page.locator('.react-datepicker')).toHaveCount(0);
  await expect(page.locator('[data-ui="education"] [data-ui="group"]')).toHaveCount(1);
  await expect(page.locator('body')).toHaveAttribute('data-resume-count', '1');
  await expect(page.locator('#missing')).toHaveValue('');
  await expect(page.locator('#kr-main-panel')).toContainText('AI is unavailable');
  await expect(page.locator('body')).not.toHaveAttribute('data-submitted', 'true');
});

test('Breezy waits for parsed rows, completes their dates and adds only missing records', async ({ kr }) => {
  await kr.seed({ profile: {
    ...profile,
    workExperiences: [
      { id: 'work-1', company: 'Fixture Labs', title: 'Technician', startDate: '2020-06-15', endDate: '2022-04-30' },
      { id: 'work-2', company: 'Another Company', title: 'Developer', startDate: '2022-06-01', current: true },
    ],
    education: [{ id: 'edu-1', institution: 'Fixture University', degree: 'B.Sc.', startDate: '2016-09-05', endDate: '2020-05-15' }],
  }, apiKey: '', settings: { autoSubmit: false }, resume: {
    name: 'fixture.pdf', type: 'application/pdf', contents: '%PDF-1.4 fictional resume',
  } });
  const page = await kr.context.newPage();
  const url = 'https://fixture.breezy.hr/p/example/apply';
  const body = readFileSync(new URL('../../fixtures/breezy-application-history-captured.html', import.meta.url), 'utf8');
  await page.route(url, route => route.fulfill({ contentType: 'text/html', body }));
  await page.goto(url);
  await page.evaluate(() => {
    const work = document.querySelector('li[ng-repeat*="candidatePosition"]');
    const school = document.querySelector('li[ng-repeat*="candidateSchool"]');
    const capture = [work, school].map(row => [row.cloneNode(true), row.parentElement]);
    work.remove();
    school.remove();
    const append = (index, values = {}) => {
      const [template, list] = capture[index];
      const row = template.cloneNode(true);
      for (const input of row.querySelectorAll('[ng-model]')) {
        const key = input.getAttribute('ng-model').split('.').at(-1);
        if (Object.hasOwn(values, key)) input.value = values[key];
        if (input.type === 'date') input.addEventListener('change', () => { input.dataset.committed = input.value; });
      }
      list.append(row);
      return row;
    };
    const upload = document.querySelector('a[ng-disabled="uploadingResume"]');
    document.querySelector('input[name="cResume"]').addEventListener('change', () => {
      upload.setAttribute('disabled', '');
      setTimeout(() => {
        append(0, { company_name: 'Fixture Labs', title: 'Technician', date_start: '2020-06-15' }).dataset.parsed = 'true';
        append(0, { company_name: 'Another Company', title: 'Intern' }).dataset.parsed = 'true';
        append(1, { school_name: 'Fixture University' }).dataset.parsed = 'true';
        upload.removeAttribute('disabled');
      }, 3700);
    });
    for (const [index, method] of ['addPosition', 'addEducation'].entries()) {
      document.querySelector(`a[ng-click*="${method}"]`).addEventListener('click', () => {
        if (upload.hasAttribute('disabled')) document.body.dataset.addedDuringParse = 'true';
        append(index);
      });
    }
  });
  await page.locator('#kr-autofill-btn').click();

  const jobs = page.locator('li[ng-repeat*="candidatePosition"]');
  const schools = page.locator('li[ng-repeat*="candidateSchool"]');
  await expect(jobs.nth(0).locator('[ng-model$=".date_end"]')).toHaveValue('2022-04-30');
  await expect(jobs.nth(0).locator('[ng-model$=".date_end"]')).toHaveAttribute('data-committed', '2022-04-30');
  await expect(jobs.nth(1).locator('[ng-model$=".title"]')).toHaveValue('Intern');
  await expect(jobs.nth(2).locator('[ng-model$=".date_start"]')).toHaveValue('2022-06-01');
  await expect(jobs.nth(2).locator('[ng-model$=".date_end"]')).toHaveValue('');
  await expect(schools.nth(0).locator('[ng-model$=".date_start"]')).toHaveValue('2016-09-05');
  await expect(schools.nth(0).locator('[ng-model$=".date_end"]')).toHaveAttribute('data-committed', '2020-05-15');
  await expect(schools.nth(0).locator('[ng-model$=".summary"]')).toHaveValue('B.Sc.');
  await expect(page.locator('body')).not.toHaveAttribute('data-added-during-parse', 'true');
  await expect(jobs).toHaveCount(3);
  await expect(schools).toHaveCount(1);
});

for (const vendor of [
  {
    name: 'Rippling', host: 'ats.rippling.com', form: 'form',
    fields: '<input data-input="first_name"><input data-input="email">',
    container: 'data-testid="field"',
    picker: '<div data-testid="location"><input id="location" aria-labelledby="location-label" aria-autocomplete="list"></div>',
    place: 'data-input="externalPlaceId"', menu: '<ul id="locations" role="listbox" hidden></ul>',
    option: '<li data-selectable="true">Toronto, ON, Canada</li>',
  },
  {
    name: 'Teamtailor', host: 'fixture.teamtailor.com',
    form: 'form id="job-application-form" data-controller="careersite--form"',
    fields: '<input name="candidate[first_name]"><input name="candidate[email]"><input type="tel" name="candidate[phone]">',
    container: 'data-controller="forms--inputs--location"',
    picker: '<input id="location" name="candidate[location][query]" role="combobox" aria-autocomplete="list" aria-controls="locations">',
    place: 'data-forms--inputs--location-target="placeIdInput"', menu: '<div id="locations" role="listbox" hidden></div>',
    option: '<div role="option">Toronto, ON, Canada</div>',
  },
]) {
  test(`${vendor.name} commits a location in the owning widget`, async ({ kr }) => {
    await kr.seed({ profile: { ...profile, phone: '416 555 0123', phoneCountry: 'CA', location: 'Toronto, Ontario, Canada' }, apiKey: '' });
    const page = await kr.context.newPage();
    const url = `https://${vendor.host}/fixture/apply`;
    await page.route(url, route => route.fulfill({ contentType: 'text/html', body: `
      <h1>Support Engineer</h1><${vendor.form}>${vendor.fields}
      <div ${vendor.container}><label id="location-label" for="location">${vendor.name === 'Teamtailor' ? 'Address' : 'Location'}</label>
        ${vendor.picker}<input type="hidden" id="place-id" ${vendor.place}>${vendor.menu}
      </div>
      <button type="submit">Submit application</button></form>
      <script>
        const input = document.querySelector('#location');
        const place = document.querySelector('#place-id');
        const menu = document.querySelector('#locations');
        input.addEventListener('input', () => {
          place.value = '';
          menu.hidden = input.value !== 'Toronto';
          menu.innerHTML = menu.hidden ? '' : ${JSON.stringify(vendor.option)};
        });
        menu.addEventListener('click', event => {
          if (event.target === menu) return;
          input.value = event.target.textContent;
          place.value = 'fixture-place';
          menu.hidden = true;
        });
      </script>` }));
    await page.goto(url);
    await page.locator('#kr-autofill-btn').click();
    await expect(page.locator('#place-id')).toHaveValue('fixture-place');
    await expect(page.locator('#location')).toHaveValue('Toronto, ON, Canada');
    if (vendor.name === 'Teamtailor') await expect(page.locator('input[type="tel"]')).toHaveValue('416 555 0123');
    expect(kr.openrouter.requests).toHaveLength(0);
  });
}
