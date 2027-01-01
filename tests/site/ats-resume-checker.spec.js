import { expect, test } from '@playwright/test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const JSZip = createRequire(require.resolve('mammoth/package.json'))('jszip');
const PDFDocument = createRequire(require.resolve('pdfmake/package.json'))('pdfkit');

const route = '/tools/ats-resume-checker/';
const posting = 'Required: React\nPreferred: Docker';
const canary = 'qa-only@example.com';
const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aYioAAAAASUVORK5CYII=', 'base64');

function pdfFixture(kind) {
  const pdf = new PDFDocument({
    autoFirstPage: false, margin: 32,
    ...(kind === 'encrypted' ? { userPassword: 'fixture-password', ownerPassword: 'fixture-owner' } : {}),
  });
  const data = [];
  const result = new Promise((resolve, reject) => {
    pdf.on('data', chunk => data.push(chunk));
    pdf.on('end', () => resolve({ name: 'example.pdf', mimeType: 'application/pdf', buffer: Buffer.concat(data) }));
    pdf.on('error', reject);
  });
  const body = () => {
    pdf.fontSize(11).text('Taylor Grant', 42, 40).text(canary).moveDown().text('Experience');
    pdf.text('Frontend Developer, Fictional Team | 2021 - Present');
    pdf.text('Built admin panels in React.js and TypeScript.');
  };
  pdf.addPage();
  if (kind === 'image') pdf.image(pixel, 60, 80, { width: 200 });
  else if (kind === 'short-columns') {
    pdf.fontSize(11).text('Skills', 42, 40);
    for (const [index, [left, right]] of [['React', 'Native speaker'], ['Python', 'French'], ['SQL', 'Spanish']].entries()) {
      pdf.text(left, 42, 100 + index * 16);
      pdf.text(right, 305, 100 + index * 16);
    }
  } else if (kind === 'dates') {
    pdf.fontSize(11).text('Experience', 42, 40);
    for (const [index, dates] of ['Jan 2023 – Present', '2020 - 2022', 'May 2018 to May 2019'].entries()) {
      pdf.text('Financial analyst', 42, 100 + index * 20);
      pdf.text(dates, 380, 100 + index * 20);
    }
    pdf.text('Financial', 42, 180).text('reporting');
  } else if (kind === 'column' || kind === 'ordered-columns') {
    pdf.fontSize(11).text('Taylor Grant', 42, 40).text('Experience');
    const left = ['Built services with React', 'Worked with a design team', 'Added accessible form controls'];
    const right = ['Managed local release notes', 'Maintained weekly checklists', 'Created a component library'];
    const printRows = (rows, x) => rows.forEach((text, index) => pdf.text(text, x, 145 + index * 24));
    if (kind === 'column') {
      left.forEach((text, index) => {
        pdf.text(text, 42, 145 + index * 24);
        pdf.text(right[index], 305, 145 + index * 24);
      });
    } else {
      printRows(left, 42);
      printRows(right, 305);
    }
  } else body();
  if (kind === 'mixed') pdf.addPage().image(pixel, 60, 80, { width: 200 });
  if (kind === 'long') for (let page = 2; page <= 21; page++) pdf.addPage();
  pdf.end();
  return result;
}

async function docxFixture({ oversized = false, extra = '' } = {}) {
  const zip = new JSZip();
  const ns = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  zip.file('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  zip.file('word/_rels/document.xml.rels', `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="contact" Type="${rel}/header" Target="header1.xml"/><Relationship Id="external" Type="${rel}/footer" Target="https://example.invalid/should-never-load" TargetMode="External"/></Relationships>`);
  zip.file('word/header1.xml', `<w:hdr xmlns:w="${ns}"><w:p><w:r><w:t>${canary}</w:t></w:r></w:p></w:hdr>`);
  zip.file('word/header2.xml', `<w:hdr xmlns:w="${ns}"><w:p><w:r><w:t>unreferenced@example.com</w:t></w:r></w:p></w:hdr>`);
  zip.file('word/document.xml', `<w:document xmlns:w="${ns}" xmlns:r="${rel}"><w:body>
    <w:p><w:r><w:t>Taylor Grant</w:t></w:r></w:p>
    <w:p><w:r><w:t>Experience</w:t></w:r></w:p>
    <w:p><w:pPr><w:numPr><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>Built admin panels with </w:t></w:r><w:r><w:t>React.js</w:t></w:r></w:p>
    <w:p><w:r><w:t>${oversized ? 'A'.repeat(1_100_000) : 'Education'}</w:t></w:r></w:p>
    <w:p><w:r><w:t>Example University</w:t></w:r></w:p>
    ${extra}
    <w:sectPr><w:headerReference r:id="contact"/><w:footerReference r:id="external"/></w:sectPr>
    </w:body></w:document>`);
  return {
    name: 'example.docx',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    buffer: await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }),
  };
}

async function selectFile(page, fixture) {
  const picker = page.getByLabel('Résumé file');
  await expect(picker).toBeEnabled();
  await picker.setInputFiles(fixture);
  await expect(page.getByRole('status')).toContainText('reader ready');
}

test('checker html and discovery links are available without scripts', async ({ browser, baseURL, request }) => {
  const context = await browser.newContext({ baseURL, javaScriptEnabled: false });
  try {
    const page = await context.newPage();
    await page.goto(route);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Free ATS Resume Checker');
    await expect(page.getByRole('heading', { name: 'Check the reading order' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Understand the coverage percentage' })).toBeVisible();
    await expect(page.locator('link[rel=canonical]')).toHaveAttribute('href', `https://kareer.cc${route}`);
    await expect(page.getByRole('contentinfo').getByRole('link', { name: 'ATS Resume Checker' })).toHaveAttribute('href', route);
    await page.goto('/guides/tailor-resume-and-cover-letter/');
    await expect(page.getByRole('main').getByRole('link', { name: 'free ATS Resume Checker' })).toHaveAttribute('href', route);
  } finally {
    await context.close();
  }
  expect(await (await request.get('/sitemap.xml')).text()).toContain(`<loc>https://kareer.cc${route}</loc>`);
});

test('checker highlight follows the word when the heading wraps', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(route);
  await page.evaluate(() => document.fonts.ready);
  for (const width of [1661, 1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const heading = page.getByRole('heading', { level: 1 });
    for (const size of ['auto', '5em']) {
      const offset = await heading.evaluate((title, size) => {
        title.style.width = size;
        const span = title.querySelector('span');
        const style = getComputedStyle(span, '::after');
        const range = document.createRange();
        range.selectNodeContents(span);
        range.setStart(span.firstChild, span.textContent.indexOf('Checker'));
        const word = range.getBoundingClientRect();
        const right = span.getBoundingClientRect().right - parseFloat(style.right);
        return Math.abs(right - parseFloat(style.width) / 2 - (word.left + word.width / 2));
      }, size);
      expect(offset, 'highlight center at ' + width + 'px, heading width ' + size).toBeLessThan(3);
    }
  }
});

test('checker homepage and initial tool load leave file parsers unloaded', async ({ page, context }) => {
  const requested = [];
  context.on('request', request => requested.push(request.url()));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Stop retyping your life.' })).toBeVisible();
  expect(requested.filter(url => /\/assets\/(?:read-pdf|read-docx|atsResumeChecker)/.test(url))).toEqual([]);
  await page.goto(route);
  await expect(page.getByRole('button', { name: 'Try a sample' })).toBeEnabled();
  expect(requested.filter(url => /\/assets\/(?:read-pdf|read-docx)/.test(url))).toEqual([]);
});

test('checker sample, evidence navigation, clearing and paste work on a narrow screen', async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(route);
  const sample = page.getByRole('button', { name: 'Try a sample' });
  await expect(sample).toBeEnabled();
  await page.evaluate(() => document.fonts.ready);
  await context.setOffline(true);
  const requests = [];
  context.on('request', request => requests.push(request.url()));
  await sample.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Your résumé report' })).toBeFocused();
  await expect(page.locator('.checker-score')).toHaveText('64%');
  await expect(page.getByText('Docker', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Applicants must be authorized to work in Canada.', { exact: true })).toBeVisible();
  const reportTabs = page.getByRole('tablist', { name: 'Résumé report views' });
  await reportTabs.getByRole('tab', { name: 'Extracted text' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(reportTabs.getByRole('tab', { name: 'Detected fields' })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('link', { name: 'Line 1', exact: true }).click();
  await expect(page.locator('#checker-line-1')).toBeFocused();
  await expect(page.getByRole('link', { name: 'Get for Chrome' })).toHaveAttribute('href', /utm_campaign=ats-resume-checker$/);
  await page.getByRole('button', { name: 'Clear' }).click();
  await expect(page.getByRole('heading', { name: 'Your résumé report' })).toHaveCount(0);
  await expect(page.getByLabel('Résumé text')).toHaveValue('');
  await expect(page.getByLabel('Job description')).toHaveValue('');
  await page.getByLabel('Résumé text').fill(`Taylor Grant\n${canary}\nSkills\nReact`);
  await page.getByRole('button', { name: 'Check résumé' }).click();
  await expect(page.getByText('Add a job description to check coverage.')).toBeVisible();
  await expect(page.getByText('File layout is unavailable for pasted text.')).toBeVisible();
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))).not.toContain(canary);
  expect(requests.filter(url => /^(?:https?|wss?):/.test(url))).toEqual([]);
});

test('interactive example runs the checker and carries its edits into the sample report', async ({ page, context }) => {
  await page.goto(route);
  const demo = page.getByRole('region', { name: 'Interactive example' });
  const docker = demo.getByRole('button', { name: 'Docker' });
  await expect(docker).toBeEnabled();
  await context.setOffline(true);
  await expect(demo).toContainText('64%');
  await docker.click();
  await expect(docker).toHaveAttribute('aria-pressed', 'true');
  await expect(demo).toContainText('91%');
  await demo.getByRole('button', { name: 'Kubernetes' }).click();
  await expect(demo).toContainText('100%');
  await docker.press('Space');
  await expect(demo).toContainText('73%');
  await page.getByRole('button', { name: 'Try a sample' }).click();
  await expect(page.locator('.checker-score')).toHaveText('73%');
  await expect(page.getByLabel('Résumé text')).toHaveValue(/Kubernetes/);
  await page.getByRole('button', { name: 'Use my résumé' }).click();
  await expect(page.getByLabel('Résumé file')).toBeFocused();
  await expect(page.getByLabel('Job description')).toHaveValue('');
  await expect(demo).toContainText('64%');
});

test('selecting a skill reveals its source and rechecks compare only the same posting', async ({ page }) => {
  await page.goto(route);
  await page.getByRole('tab', { name: 'Paste text' }).click();
  const resume = page.getByLabel('Résumé text');
  const job = page.getByLabel('Job description');
  await resume.fill('Skills: React');
  await job.fill(posting);
  await expect(page.getByText('2 skills recognized')).toBeVisible();
  const preview = page.getByRole('region', { name: 'Check preview' });
  await expect(preview).toContainText('75%');
  await expect(preview.getByText('Docker')).toHaveAttribute('data-match', 'missing');
  const check = page.getByRole('button', { name: 'Check résumé' });
  await check.click();
  await page.getByRole('button', { name: 'Docker', exact: true }).click();
  await expect(page.getByText('Missing from résumé')).toBeVisible();
  await page.getByRole('button', { name: 'React', exact: true }).click();
  await expect(page.getByText('Missing from résumé')).toHaveCount(0);
  await expect(page.locator('.checker-quote mark')).toHaveText('React');
  await resume.fill('Skills: React, Docker');
  await expect(preview).toContainText('100%');
  await expect(preview.getByText('Docker')).toHaveAttribute('data-match', 'matched');
  await check.click();
  await expect(page.getByText('+25 points since last check')).toBeVisible();
  await job.fill('Required: React, Java');
  await expect(preview).toContainText('50%');
  await check.click();
  await expect(page.getByText(/since last check/)).toHaveCount(0);
  await expect(page.locator('.checker-score')).toHaveText('50%');
});

test('checker reads a mixed PDF offline and keeps coverage independent from file readiness', async ({ page, context }) => {
  await page.goto(route);
  await page.getByLabel('Job description').fill(posting);
  await selectFile(page, await pdfFixture('mixed'));
  await page.evaluate(() => document.fonts.ready);
  await context.setOffline(true);
  const requests = [];
  context.on('request', request => requests.push(request.url()));
  await page.getByRole('button', { name: 'Check résumé' }).click();
  await expect(page.getByText('Some PDF pages had no readable text')).toBeVisible();
  await expect(page.locator('.checker-score')).toHaveText('75%');
  await expect(page.getByText(/weighted points on extracted pages/)).toBeVisible();
  await expect(page.getByText('Recognized alias', { exact: true })).toBeVisible();
  await expect(page.locator('.checker-quote').getByRole('link', { name: /^Page 1, line / })).toBeVisible();
  expect(requests.filter(url => /^(?:https?|wss?):/.test(url))).toEqual([]);
});

test('checker reads a bounded DOCX offline and shows contact found only in its referenced header', async ({ page, context }) => {
  await page.goto(route);
  await page.getByLabel('Job description').fill(posting);
  await selectFile(page, await docxFixture());
  await page.evaluate(() => document.fonts.ready);
  await context.setOffline(true);
  const requests = [];
  context.on('request', request => requests.push(request.url()));
  await page.getByRole('button', { name: 'Check résumé' }).click();
  await expect(page.getByText('Contact details found only in a Word header or footer')).toBeVisible();
  await expect(page.getByText('Experience or project example')).toBeVisible();
  await expect(page.locator('.checker-score')).toHaveText('75%');
  await expect(page.getByText('unreferenced@example.com')).toHaveCount(0);
  await page.getByLabel('Résumé file').setInputFiles(await docxFixture({ oversized: true }));
  await expect(page.getByRole('heading', { name: 'Your résumé report' })).toHaveCount(0);
  await expect(page.getByRole('status')).toContainText('reader ready');
  await page.getByRole('button', { name: 'Check résumé' }).click();
  await expect(page.getByRole('alert')).toContainText('too complex');
  await selectFile(page, { name: 'broken.docx', mimeType: 'application/octet-stream', buffer: Buffer.from('PK malformed archive') });
  await page.getByRole('button', { name: 'Check résumé' }).click();
  await expect(page.getByRole('alert')).toContainText('This file could not be read');
  expect(requests.filter(url => /^(?:https?|wss?):/.test(url))).toEqual([]);
});

test('checker excludes hidden and deleted Word text from evidence', async ({ page }) => {
  await page.goto(route);
  await page.getByLabel('Job description').fill(posting);
  await selectFile(page, await docxFixture({ extra: '<w:p><w:r><w:rPr><w:vanish/></w:rPr><w:t>Docker</w:t></w:r></w:p><w:moveFrom><w:p><w:r><w:t>Docker</w:t></w:r></w:p></w:moveFrom>' }));
  await page.getByRole('button', { name: 'Check résumé' }).click();
  await expect(page.locator('.checker-score')).toHaveText('75%');
  await expect(page.getByLabel('Extracted résumé lines')).not.toContainText('Docker');
});

test('checker reads Word text boxes once and keeps table cells separate from soft wraps', async ({ page }) => {
  await page.goto(route);
  await page.getByLabel('Job description').fill('Required: React Native, Financial reporting, Docker');
  await selectFile(page, await docxFixture({ extra: `
    <w:p><w:r><mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">
      <mc:Choice Requires="w"><w:drawing><w:txbxContent><w:p><w:r><w:t>Built dashboards</w:t></w:r></w:p></w:txbxContent></w:drawing></mc:Choice>
      <mc:Fallback><w:pict><w:txbxContent><w:p><w:r><w:t>Built dashboards with Docker</w:t></w:r></w:p></w:txbxContent></w:pict></mc:Fallback>
    </mc:AlternateContent></w:r></w:p>
    <w:tbl><w:tr>
      <w:tc><w:p><w:r><w:t>React</w:t></w:r></w:p></w:tc>
      <w:tc><w:p><w:r><w:t>Native speaker</w:t></w:r></w:p></w:tc>
    </w:tr></w:tbl>
    <w:p><w:r><w:t>Financial</w:t><w:br/><w:t>reporting</w:t></w:r></w:p>` }));
  await page.getByRole('button', { name: 'Check résumé' }).click();
  await expect(page.getByText('Text in a Word text box')).toBeVisible();
  await expect(page.getByText('Text in adjacent table cells')).toBeVisible();
  const lines = page.getByLabel('Extracted résumé lines');
  await expect(lines.getByText(/Built dashboards/)).toHaveCount(1);
  await expect(lines).not.toContainText('Docker');
  await expect(page.locator('.checker-score')).toHaveText('33%');
});

test('checker flags short interleaved PDF columns and avoids matches across the gutter', async ({ page }) => {
  await page.goto(route);
  await page.getByLabel('Job description').fill('Required: React Native, Python');
  await selectFile(page, await pdfFixture('short-columns'));
  await page.getByRole('button', { name: 'Check résumé' }).click();
  await expect(page.getByText('Possible reading-order issue')).toBeVisible();
  await expect(page.locator('.checker-score')).toHaveText('50%');
  await page.getByLabel('Job description').fill('Required: Financial reporting');
  await selectFile(page, await pdfFixture('dates'));
  await page.getByRole('button', { name: 'Check résumé' }).click();
  await expect(page.locator('.checker-score')).toHaveText('100%');
  await expect(page.getByText('Possible reading-order issue')).toHaveCount(0);
});

test('checker preserves drafts across input switches, filters gaps and supports a second check', async ({ page }) => {
  await page.goto(route);
  await selectFile(page, await pdfFixture('mixed'));
  await page.getByRole('tab', { name: 'Paste text' }).click();
  const resume = page.getByLabel('Résumé text');
  await resume.fill('Core skills: React');
  await page.getByLabel('Job description').fill(posting);
  await page.getByRole('tab', { name: 'Choose a file' }).click();
  await expect(page.getByText('example.pdf')).toBeVisible();
  await page.getByRole('tab', { name: 'Paste text' }).click();
  await expect(resume).toHaveValue('Core skills: React');
  await page.getByRole('button', { name: 'Check résumé' }).click();
  await page.getByRole('button', { name: 'Missing 1' }).click();
  await expect(page.getByRole('heading', { name: 'Docker' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'React' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Edit inputs' }).click();
  await expect(resume).toBeFocused();
  await resume.fill('Core skills: React, Docker');
  await page.getByRole('button', { name: 'Check résumé' }).click();
  await expect(page.locator('.checker-score')).toHaveText('100%');
  await expect(page.getByRole('heading', { name: 'React' })).toBeVisible();
});

test('checker drop target accepts one file and reports rejected input without stale evidence', async ({ page }) => {
  await page.goto(route);
  const file = await pdfFixture('body');
  const drop = async count => {
    const transfer = await page.evaluateHandle(({ bytes, count }) => {
      const data = new DataTransfer();
      for (let i = 0; i < count; i++) data.items.add(new File([new Uint8Array(bytes)], 'dropped.pdf', { type: 'application/pdf' }));
      return data;
    }, { bytes: [...file.buffer], count });
    await page.getByLabel('Résumé file').dispatchEvent('drop', { dataTransfer: transfer });
    await transfer.dispose();
  };
  await expect(page.getByLabel('Résumé file')).toBeEnabled();
  await drop(1);
  await expect(page.getByRole('status')).toContainText('reader ready');
  await page.getByRole('button', { name: 'Check résumé' }).click();
  await expect(page.getByText('Text found', { exact: true })).toBeVisible();
  await drop(2);
  await expect(page.getByRole('alert')).toContainText('one file');
  await expect(page.getByRole('heading', { name: 'Your résumé report' })).toHaveCount(0);
});

test('checker cites wrapped evidence, reports contact gaps and never silently truncates a posting', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto(route);
  await page.getByRole('tab', { name: 'Paste text' }).click();
  await page.getByLabel('Résumé text').fill('Experience\n• Managed financial\nreporting for clients.');
  await page.getByLabel('Job description').fill('A'.repeat(40001));
  await expect(page.getByRole('alert')).toContainText('40,000');
  await expect(page.getByRole('button', { name: 'Check résumé' })).toBeDisabled();
  await page.getByLabel('Job description').fill('Required: Financial reporting');
  await page.getByRole('button', { name: 'Check résumé' }).click();
  await expect(page.getByText('Email not detected')).toBeVisible();
  await expect(page.locator('.checker-quote mark')).toHaveText('financial reporting');
  await expect(page.getByRole('link', { name: 'Line 3', exact: true })).toBeVisible();
  await expect(page.locator('.checker-score')).toHaveText('100%');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('reader load failures remain actionable after a posting edit and stay isolated from pasted drafts', async ({ page }) => {
  await page.route('**/assets/read-pdf-*.js', route => route.abort());
  await page.goto(route);
  await page.getByLabel('Résumé file').setInputFiles(await pdfFixture('body'));
  await expect(page.getByRole('alert')).toContainText('reader could not load');
  await page.getByLabel('Job description').fill(posting);
  await expect(page.getByRole('alert')).toContainText('reader could not load');
  await page.getByRole('tab', { name: 'Paste text' }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.getByLabel('Résumé text').fill('Skills: React');
  await page.getByRole('button', { name: 'Check résumé' }).click();
  await expect(page.locator('.checker-score')).toHaveText('75%');
  await page.getByRole('tab', { name: 'Choose a file' }).click();
  await expect(page.getByRole('alert')).toContainText('reader could not load');
});

test('checker discards a scan when the applicant replaces its source', async ({ page }) => {
  await page.goto(route);
  await selectFile(page, await pdfFixture('mixed'));
  await page.evaluate(() => {
    const read = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = function () {
      File.prototype.arrayBuffer = read;
      window.releaseFixture = undefined;
      return new Promise(resolve => { window.releaseFixture = () => resolve(read.call(this)); });
    };
  });
  await page.getByRole('button', { name: 'Check résumé' }).click();
  await expect(page.getByRole('status')).toContainText('Reading your résumé');
  await selectFile(page, await pdfFixture('image'));
  await page.evaluate(() => window.releaseFixture());
  await page.getByRole('button', { name: 'Check résumé' }).click();
  await expect(page.getByText('No readable PDF text')).toBeVisible();
  await expect(page.getByText('Some PDF pages had no readable text')).toHaveCount(0);
});

test('checker distinguishes interleaved columns from readable column order and diagnoses bad PDFs', async ({ page }) => {
  await page.goto(route);
  await page.getByLabel('Job description').fill(posting);
  const check = page.getByRole('button', { name: 'Check résumé' });
  for (const [kind, expected] of [
    ['column', 'Possible reading-order issue'],
    ['ordered-columns', 'Text found'],
    ['image', 'No readable PDF text'],
    ['encrypted', 'This PDF is password protected.'],
    ['long', 'Choose a PDF with 20 pages or fewer.'],
  ]) {
    await test.step(kind, async () => {
      await selectFile(page, await pdfFixture(kind));
      await check.click();
      await expect(page.getByText(expected, { exact: kind === 'ordered-columns' })).toBeVisible();
      if (kind === 'image') await expect(page.locator('.checker-score')).toHaveCount(0);
    });
  }
  await selectFile(page, { name: 'bad.pdf', mimeType: 'application/pdf', buffer: Buffer.from('not a PDF') });
  await check.click();
  await expect(page.getByRole('alert')).toContainText('does not look like a PDF');
});

test('posting exclusions recalculate the preview and report and reset with the posting', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(route);
  await page.getByRole('tab', { name: 'Paste text' }).click();
  const resume = page.getByLabel('Résumé text');
  const job = page.getByLabel('Job description');
  await resume.fill('Sam Lee\nSkills\nSQL, Python\nExperience\nData Analyst | 2021–2024\n• Built SQL dashboards for 40 users.');
  await job.fill('Data Analyst\nRequired: Python, SQL, Docker\n3 years of SQL experience');
  await page.getByRole('button', { name: 'Check résumé' }).click();
  const panel = page.getByRole('region', { name: 'Work and project evidence' });
  await expect(panel).toContainText('1 of 2 matched skills');
  await panel.getByText(/Review the example/).click();
  await expect(panel.locator('small')).toContainText('SQL · 40 users');
  await panel.getByRole('link', { name: 'Python' }).click();
  await expect(page.locator('#checker-evidence')).toContainText('Skills-list mention');
  await page.getByRole('button', { name: 'Exclude Python from coverage' }).click();
  await expect(page.locator('.checker-score')).toHaveText('50%');
  await expect(page.getByRole('region', { name: 'Check preview' })).toContainText('50%');
  await page.getByRole('button', { name: 'Restore Python' }).click();
  await expect(page.locator('.checker-score')).toHaveText('67%');
  await page.getByRole('button', { name: 'Exclude Python from coverage' }).click();
  await resume.fill('Skills\nSQL, Python, Docker');
  await page.getByRole('button', { name: 'Check résumé' }).click();
  await expect(page.locator('.checker-score')).toHaveText('100%');
  await expect(page.locator('.checker-delta')).toContainText('+50 points');
  await job.fill('Required: Python');
  await page.getByRole('button', { name: 'Check résumé' }).click();
  await expect(page.locator('.checker-score')).toHaveText('100%');
  await page.getByRole('button', { name: 'Exclude Python from coverage' }).click();
  await expect(page.locator('.checker-coverage')).toContainText('All recognized skills excluded');
  await page.getByRole('button', { name: 'Restore Python' }).click();
  await expect(page.locator('.checker-score')).toHaveText('100%');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('dark theme keeps checker inputs and the sample report readable', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(route + '?theme=dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.addScriptTag({ path: require.resolve('axe-core/axe.min.js') });
  const checkContrast = async () => {
    const failures = await page.evaluate(async () => {
      const { violations } = await window.axe.run({ runOnly: ['color-contrast'] });
      return violations.flatMap(rule => rule.nodes.map(node => [node.target, node.failureSummary]));
    });
    expect(failures).toEqual([]);
  };
  await page.locator('.nav-install').hover();
  await checkContrast();
  await page.getByRole('button', { name: 'Try a sample' }).click();
  await expect(page.locator('.checker-score')).toBeVisible();
  await checkContrast();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('tab', { name: 'Detected fields' }).click();
  await checkContrast();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.getByRole('button', { name: 'Use light theme' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await checkContrast();
});
