import test from 'node:test';
import assert from 'node:assert/strict';
import { exportMaterial, MATERIAL_TEMPLATE_VERSION } from '../../src/targets/extension/materials/export.js';
import { buildMaterialSource, validateMaterial } from '../../src/core/materials-model.js';
import { formatContactRuns } from '../../src/targets/extension/materials/document-format.js';
import mammoth from 'mammoth';
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import JSZip from 'jszip';

test('export keeps the editable model cloneable and Word contains ordinary paragraphs', async () => {
  const source = buildMaterialSource({ fullName: 'Test Applicant', workExperiences: [{ id: 'role', title: 'Engineer', company: 'Acme', description: 'Built APIs. Reduced latency by 20%.' }] });
  const exported = await exportMaterial(source, { company: 'Acme' });
  assert.deepEqual(structuredClone(exported.model), source);
  assert.equal(exported.pages, 1);
  assert.equal(new TextDecoder().decode(exported.files.pdf.buffer.slice(0, 5)), '%PDF-');
  const word = await mammoth.extractRawText({ buffer: Buffer.from(exported.files.docx.buffer) });
  assert.match(word.value, /Engineer[\s\S]*Acme/);
  assert.match(word.value, /Built APIs/);
  const loading = getDocument({ data: new Uint8Array(exported.files.pdf.buffer.slice(0)), isEvalSupported: false, useWasm: false });
  const pdf = await loading.promise;
  assert.equal(pdf.numPages, 1);
  assert.match((await (await pdf.getPage(1)).getTextContent()).items.map(i => i.str).join(' '), /Built APIs/);
  await loading.destroy();
});

test('one-page fitting removes content with readable type and two-page export retains more', async () => {
  const source = buildMaterialSource({ fullName: 'Test Applicant', workExperiences: Array.from({ length: 6 }, (_, i) => ({ id: `role${i}`, title: 'Engineer', company: `Company ${i}`, description: Array.from({ length: 12 }, () => 'Built reliable APIs and improved documentation for delivery across the engineering team, coordinating releases and troubleshooting production integrations with partner teams.').join('\n') })) });
  const one = await exportMaterial(source, { company: 'Acme' }, 1);
  const two = await exportMaterial(source, { company: 'Acme' }, 2);
  assert.equal(one.pages, 1);
  assert.equal(two.pages, 2);
  assert.ok(JSON.stringify(two.model).length > JSON.stringify(one.model).length);
  assert.deepEqual(structuredClone(one.model), one.model);
});

test('overflow drops weaker experience before reducing stronger older evidence and keeps skills', async () => {
  const description = Array.from({ length: 4 }, (_, i) => `Delivered integration ${i + 1} with Python and SQL, documented client requirements, tested API workflows and explained results to customer teams; `.repeat(12)).join('\n');
  const source = buildMaterialSource({ fullName: 'Test Applicant', skills: ['Python', 'SQL'], workExperiences: [
    { id: 'recent', title: 'Assistant', company: 'Recent Company', description },
    { id: 'strong', title: 'Engineer', company: 'Earlier Company', description },
  ] });
  source.sections[0].relevance = 1; source.sections[1].relevance = 3;
  assert.ok((await exportMaterial(source, {}, 1, { fit: false })).pages > 1);
  const exported = await exportMaterial(source, {}, 1);
  assert.equal(exported.pages, 1);
  assert.deepEqual(exported.model.sections.map(s => s.id), ['strong', 'skills']);
  assert.equal(exported.model.sections[0].bullets.length, 4);
  assert.deepEqual(exported.model.sections[1].bullets, ['Python', 'SQL']);
  assert.equal(source.sections.length, 3);
});

test('project keywords render beside the protected title in PDF and Word', async () => {
  const source = buildMaterialSource({ fullName: 'Test Applicant', projects: [{ id: 'cad', name: 'Mechanical design', role: 'Team member', startDate: '2022-01', endDate: '2022-05', url: 'https://example.org/cad', description: 'Reconstructed components using SolidWorks and AutoCAD.' }] });
  source.sections[0].keywords = ['SolidWorks', 'AutoCAD'];
  const exported = await exportMaterial(source, {});
  const word = await mammoth.extractRawText({ buffer: Buffer.from(exported.files.docx.buffer) });
  assert.match(word.value, /Mechanical design \| SolidWorks, AutoCAD/);
  const loading = getDocument({ data: new Uint8Array(exported.files.pdf.buffer.slice(0)), isEvalSupported: false, useWasm: false });
  try {
    const { items } = await (await (await loading.promise).getPage(1)).getTextContent();
    assert.match(items.map(i => i.str).join(' '), /Mechanical design \| SolidWorks, AutoCAD/);
    assert.ok(Math.abs(items.find(i => i.str.includes('Mechanical design')).transform[5] - items.find(i => i.str === '2022-01 – 2022-05').transform[5]) < 1);
  } finally { await loading.destroy(); }
});

test('multiword and wrapped project titles each have one complete PDF and Word hyperlink', async () => {
  const names = ['Transformer Training Optimization / ACA Project', 'A detailed engineering project title with enough saved tools and technical context to wrap naturally across several lines without covering the dates or losing any words'.repeat(2)];
  const source = buildMaterialSource({ fullName: 'Test Applicant', projects: names.map((name, i) => ({ id: `project${i}`, name, url: 'https://example.org/shared-project', startDate: '2024-01', endDate: '2024-12', description: 'Built a prototype.' })) });
  const exported = await exportMaterial(source, {});
  const loading = getDocument({ data: new Uint8Array(exported.files.pdf.buffer.slice(0)), isEvalSupported: false, useWasm: false });
  try {
    const page = await (await loading.promise).getPage(1), links = (await page.getAnnotations()).filter(a => a.url === 'https://example.org/shared-project');
    assert.equal(links.length, 2, 'one annotation per title, even when URLs match');
    const { items } = await page.getTextContent();
    for (const title of names) assert.ok(items.map(i => i.str).join(' ').replace(/\s+/g, ' ').includes(title));
    for (const item of items.filter(i => i.str.trim() && i.str !== '-' && !/2024-|Built a prototype|Projects|Test Applicant/.test(i.str))) {
      const centerX = item.transform[4] + item.width / 2, centerY = item.transform[5] + item.height / 2;
      assert.ok(links.some(a => centerX >= a.rect[0] && centerX <= a.rect[2] && centerY >= a.rect[1] && centerY <= a.rect[3]), `annotation covers title text: ${item.str}`);
      const dates = items.filter(i => i.str.includes('2024-') && Math.abs(i.transform[5] - item.transform[5]) < 1);
      assert.ok(item.transform[4] + item.width <= 587.52, 'wrapped title stays inside page margin');
      if (dates.length) assert.ok(item.transform[4] + item.width < Math.min(...dates.map(i => i.transform[4])), 'title does not overlap dates on its line');
    }
  } finally { await loading.destroy(); }
  const zip = await JSZip.loadAsync(exported.files.docx.buffer), xml = await zip.file('word/document.xml').async('string');
  assert.equal((xml.match(/<w:hyperlink /g) || []).length, 2);
});

test('reference formatting keeps compact resume type, section order and embedded Word fonts', async () => {
  const source = buildMaterialSource({ fullName: 'Test Applicant', email: 'test@example.com',
    workExperiences: [{ id: 'role', title: 'Engineer', company: 'Acme', location: 'Toronto', startDate: '2024-01', current: true, description: 'Built reliable APIs.' }],
    education: [{ id: 'degree', degree: 'BSc', institution: 'University' }],
    projects: [{ id: 'project', name: 'API project', description: 'Built a useful integration.' }], skills: ['Languages: JavaScript, Python', 'Tools: Git'],
  }, { summary: 'Engineer focused on API integrations.' });
  const exported = await exportMaterial(source, {});
  const loading = getDocument({ data: new Uint8Array(exported.files.pdf.buffer.slice(0)), isEvalSupported: false, useWasm: false });
  try {
    const page = await (await loading.promise).getPage(1), { items } = await page.getTextContent();
    const text = items.map(i => i.str).join(' ');
    assert.ok(text.indexOf('Technical Skills') < text.indexOf('Professional Experience'));
    assert.ok(text.indexOf('Projects') < text.indexOf('Education'));
    assert.ok(items.find(i => i.str === 'Languages: JavaScript, Python').transform[5] > items.find(i => i.str === 'Tools: Git').transform[5]);
    assert.equal(items.find(i => i.str.includes('Built reliable APIs.')).height, 8);
    assert.equal(items.find(i => i.str === 'Test Applicant').height, 25);
    assert.ok(items.find(i => i.str === '2024-01 – Present').transform[4] > 400);
  } finally { await loading.destroy(); }
  const zip = await JSZip.loadAsync(exported.files.docx.buffer);
  const xml = await zip.file('word/document.xml').async('string');
  assert.match(xml, /w:left="490"/);
  assert.match(xml, /w:sz w:val="16"/);
  assert.match(xml, /w:pBdr/);
  assert.equal(Object.keys(zip.files).filter(name => /word\/fonts\/.*\.odttf$/.test(name)).length, 4);
});

test('cover letter has distinct serif stationery and right-aligned closing without losing text', async () => {
  const model = { kind: 'coverLetter', name: 'Test Applicant', contact: 'test@example.com', paragraphs: ['Dear Hiring Team,', 'I build reliable APIs.', 'I would welcome a conversation.', 'Sincerely,\nTest Applicant'] };
  const exported = await exportMaterial(model, { company: 'Acme' });
  assert.equal(exported.pages, 1);
  const loading = getDocument({ data: new Uint8Array(exported.files.pdf.buffer.slice(0)), fontExtraProperties: true, isEvalSupported: false, useWasm: false });
  try {
    const pdf = await loading.promise, page = await pdf.getPage(1);
    const operators = await page.getOperatorList();
    assert.equal(operators.argsArray[operators.fnArray.indexOf(OPS.setFillRGBColor)][0], '#e1e1e1');
    const band = operators.argsArray[operators.fnArray.indexOf(OPS.constructPath)][2];
    assert.deepEqual([...band].slice(0, 3), [0, 0, 612]);
    assert.ok(Math.abs(band[3] - 93.6) < 0.001, 'full-width 93.6pt stationery band');
    const { items } = await page.getTextContent();
    for (const item of items.filter(i => i.str.trim())) assert.match(page.commonObjs.get(item.fontName).name, /Charter/);
    const name = items.find(i => i.str === model.name && i.height === 28);
    assert.ok(Math.abs(name.transform[4] + name.width / 2 - 306) < 0.1, '28pt name centered on Letter paper');
    assert.equal(items.find(i => i.str === model.contact).height, 9);
    assert.equal(items.filter(i => i.str === model.contact).length, 1);
    const first = items.find(i => i.str === model.paragraphs[1]), next = items.find(i => i.str === model.paragraphs[2]);
    assert.equal(first.height, 12); assert.equal(first.transform[4], 72); assert.equal(next.transform[4], 96);
    const closing = items.find(i => i.str === 'Sincerely,');
    assert.ok(Math.abs(closing.transform[4] + closing.width - 540) < 0.1);
    assert.ok(next.transform[5] - closing.transform[5] < 70, 'closing follows body without a detached footer');
    assert.ok(name.transform[5] > 698.4, 'letterhead inside 93.6pt header band');
    assert.equal(exported.templateVersion, MATERIAL_TEMPLATE_VERSION);
  } finally { await loading.destroy(); }
  const zip = await JSZip.loadAsync(exported.files.docx.buffer);
  const text = await mammoth.extractRawText({ buffer: Buffer.from(exported.files.docx.buffer) });
  assert.match(text.value, /Acme/);
  assert.match(text.value, /I build reliable APIs/);
  const header = await zip.file('word/header1.xml').async('string');
  assert.match(header, /E1E1E1/);
  assert.match(header, /Charter/);
  assert.match(await zip.file('word/document.xml').async('string'), /w:jc w:val="right"/);
  assert.match(await zip.file('word/document.xml').async('string'), /w:br/);
  assert.doesNotMatch(header + await zip.file('word/document.xml').async('string'), /Roboto/);
});

test('legacy letter exports split body blocks and remove the repeated contact signature', async () => {
  const model = { kind: 'coverLetter', name: 'Test Applicant', contact: 'test@example.com', paragraphs: [
    'Dear Hiring Team,\r\n\r\nI supported 10 services.\r\n\r\nI welcome a conversation.', 'Test Applicant\r\ntest@example.com',
  ] };
  const result = await exportMaterial(model, { company: 'Acme' });
  assert.deepEqual(result.model.paragraphs, ['Dear Hiring Team,', 'I supported 10 services.', 'I welcome a conversation.', 'Test Applicant']);
  const loading = getDocument({ data: new Uint8Array(result.files.pdf.buffer.slice(0)), isEvalSupported: false, useWasm: false });
  try {
    const { items } = await (await (await loading.promise).getPage(1)).getTextContent();
    assert.equal(items.filter(i => i.str === model.contact).length, 1);
    const signature = items.find(i => i.str === model.name && i.height === 12);
    const lastBody = items.find(i => i.str === 'I welcome a conversation.');
    assert.ok(lastBody.transform[5] - signature.transform[5] < 90);
    assert.ok(Math.abs(signature.transform[4] + signature.width - 540) < 0.1);
  } finally { await loading.destroy(); }
});

test('short standard and detailed letters use balanced readable spacing without padding text', async () => {
  const sentence = 'I designed and tested embedded systems, documented results, and explained engineering tradeoffs to project teams.';
  for (const repeat of [4, 7, 10]) {
    const model = { kind: 'coverLetter', name: 'Test Applicant', contact: 'test@example.com', paragraphs: ['Dear Hiring Team,', ...Array.from({ length: 3 }, () => Array(repeat).fill(sentence).join(' ')), 'Sincerely,\nTest Applicant'] };
    const result = await exportMaterial(model, { company: 'Acme' });
    assert.equal(result.pages, 1);
    assert.deepEqual(result.model.paragraphs, model.paragraphs);
    const loading = getDocument({ data: new Uint8Array(result.files.pdf.buffer.slice(0)), isEvalSupported: false, useWasm: false });
    try {
      const { items } = await (await (await loading.promise).getPage(1)).getTextContent();
      const body = items.filter(i => i.height === 12 && i.str.startsWith('I designed'));
      const signature = items.find(i => i.str === model.name && i.height === 12);
      assert.ok(signature.transform[5] < 300 && signature.transform[5] > 54, 'chosen lengths occupy the page without overflowing');
      const lastBody = items.filter(i => i.str && i.height === 12 && i.str !== 'Sincerely,' && i.str !== model.name).at(-1);
      assert.ok(lastBody.transform[5] - signature.transform[5] < 90, 'signature remains with the letter');
      assert.ok(body.length >= 3);
      const bodyLines = items.filter(i => i.height === 12 && i.str.trim() && i.transform[5] <= body[0].transform[5] && i.str !== 'Sincerely,' && i.str !== model.name);
      for (let i = 1; i < bodyLines.length; i++) assert.ok(bodyLines[i - 1].transform[5] - bodyLines[i].transform[5] >= 12, '12pt body text has at least 12pt baseline separation');
    } finally { await loading.destroy(); }
    const zip = await JSZip.loadAsync(result.files.docx.buffer), xml = await zip.file('word/document.xml').async('string');
    assert.match(xml, /w:lineRule="auto"/);
  }
});

test('standard, detailed and overflowing letters retain all text with the closing on the final page', async () => {
  const sentence = 'I build reliable APIs and maintain production systems for engineering teams.';
  for (const [repeat, pages] of [[8, 1], [14, 1], [20, 2]]) {
    const paragraphs = ['Dear Hiring Team,', ...Array.from({ length: 3 }, () => Array(repeat).fill(sentence).join(' ')), 'Sincerely,\nTest Applicant'];
    const result = await exportMaterial({ kind: 'coverLetter', name: 'Test Applicant', contact: 'test@example.com', paragraphs }, { company: 'Acme' });
    assert.equal(result.pages, pages);
    const loading = getDocument({ data: new Uint8Array(result.files.pdf.buffer.slice(0)), fontExtraProperties: true, isEvalSupported: false, useWasm: false });
    try {
      const pdf = await loading.promise;
      let body = '';
      for (let number = 1; number <= pdf.numPages; number++) {
        const page = await pdf.getPage(number); await page.getOperatorList();
        const { items } = await page.getTextContent();
        for (const item of items.filter(i => i.str.trim())) assert.match(page.commonObjs.get(item.fontName).name, /Charter/);
        const signature = items.find(i => i.str === 'Sincerely,');
        assert.equal(Boolean(signature), number === pdf.numPages);
        if (signature) assert.ok(signature.transform[5] > 54);
        const content = items.filter(i => i.height === 12 && i.str && i.transform[5] >= 54);
        for (const item of content) assert.ok(item.transform[4] >= 72 && item.transform[4] + item.width <= 540.1, 'body stays inside horizontal margins');
        body += content.map(i => i.str).join(' ') + ' ';
      }
      assert.equal((body.match(/I build reliable APIs/g) || []).length, repeat * 3);
      const extracted = (await mammoth.extractRawText({ buffer: Buffer.from(result.files.docx.buffer) })).value;
      assert.equal((extracted.match(/I build reliable APIs/g) || []).length, repeat * 3);
    } finally { await loading.destroy(); }
  }
});

test('cancelled generation stops export without changing the existing model', async () => {
  const controller = new AbortController(); controller.abort('Generation timed out.');
  const source = buildMaterialSource({ fullName: 'Test Applicant' });
  await assert.rejects(exportMaterial(source, {}, 1, { signal: controller.signal }), /timed out/);
  assert.equal(source.name, 'Test Applicant');
});

test('resume exports hyperlinks for contact and projects with clean readable labels', async () => {
  const source = buildMaterialSource({
    fullName: 'Amro AbedMoosa',
    email: 'amro@example.com',
    phone: '9054621004',
    city: 'Milton',
    stateProvince: 'Ontario',
    country: 'Canada',
    linkedin: 'https://linkedin.com/in/amro-abedmoosa',
    github: 'https://github.com/Amro212',
    portfolio: 'https://amro.dev',
    website: 'https://amro-personal.org',
    workExperiences: [{ id: 'role', title: 'Engineer', company: 'Acme', location: 'https://acme.org', description: 'Built APIs.' }],
    projects: [
      { id: 'p1', name: 'Kareer', role: 'Lead', url: 'https://github.com/Amro212/kareer', description: 'Autofill extension.' },
      { id: 'p2', name: 'Generic Proj', role: 'Dev', url: 'https://github.com', description: 'Bare github url.' },
      { id: 'p3', name: 'FlowMesh', role: 'Distributed Workflow Engine', url: 'https://github.com/arivera/flowmesh', startDate: '2023-01', current: true, description: 'Workflow engine.' }
    ]
  });
  const exported = await exportMaterial(source, { company: 'Acme' });
  assert.equal(exported.pages, 1);

  // PDF verification
  const loading = getDocument({ data: new Uint8Array(exported.files.pdf.buffer.slice(0)), isEvalSupported: false, useWasm: false });
  try {
    const page = await (await loading.promise).getPage(1);
    const annotations = await page.getAnnotations();
    const urls = annotations.map(a => a.url);
    assert.ok(urls.includes('mailto:amro@example.com'));
    assert.ok(urls.includes('https://linkedin.com/in/amro-abedmoosa'));
    assert.ok(urls.includes('https://github.com/Amro212'));
    assert.ok(urls.some(u => u.startsWith('https://amro.dev')));
    assert.ok(urls.some(u => u.startsWith('https://amro-personal.org')));
    assert.ok(urls.some(u => u.startsWith('https://github.com/Amro212/kareer')));
    assert.ok(urls.some(u => u.startsWith('https://github.com')));
    assert.ok(urls.some(u => u.includes('github.com/arivera/flowmesh')));

    const { items } = await page.getTextContent();
    const text = items.map(i => i.str).join(' ');
    assert.match(text, /LinkedIn/);
    assert.match(text, /GitHub/);
    assert.match(text, /Portfolio/);
    assert.match(text, /Website/);
    assert.match(text, /amro@example\.com/);
    assert.doesNotMatch(text, /https:\/\/linkedin\.com/);
    assert.doesNotMatch(text, /https:\/\/github\.com/);
    assert.doesNotMatch(text, /https:\/\/amro\.dev/);
    assert.doesNotMatch(text, /https:\/\/amro-personal\.org/);
    assert.doesNotMatch(text, /github\.com\/arivera\/flowmesh/);

    // Verify project titles are hyperlinked annotations
    const kareerItem = items.find(i => i.str === 'Kareer');
    assert.ok(kareerItem, 'Project title Kareer exists');
    const flowMeshItem = items.find(i => i.str === 'FlowMesh');
    assert.ok(flowMeshItem, 'Project title FlowMesh exists');
  } finally { await loading.destroy(); }

  // Word verification
  const word = await mammoth.extractRawText({ buffer: Buffer.from(exported.files.docx.buffer) });
  assert.match(word.value, /LinkedIn · GitHub · Portfolio · Website/);
  assert.match(word.value, /Lead/);
  assert.match(word.value, /Distributed Workflow Engine/);
  assert.match(word.value, /- Built APIs/);
  assert.doesNotMatch(word.value, /https:\/\/amro\.dev/);
  assert.doesNotMatch(word.value, /github\.com\/arivera\/flowmesh/);

  const zip = await JSZip.loadAsync(exported.files.docx.buffer);
  const xml = await zip.file('word/document.xml').async('string');
  const rels = await zip.file('word/_rels/document.xml.rels').async('string');
  assert.match(xml, /w:hyperlink/);
  assert.match(rels, /https:\/\/github\.com\/Amro212\/kareer/);
  assert.match(rels, /https:\/\/amro\.dev/);
  assert.match(rels, /github\.com\/arivera\/flowmesh/);
});

test('resume and cover letter link each contact label to its profile field on a shared domain', async () => {
  const profile = { fullName: 'Jordan Avery', email: 'jordan.avery@example.com', skills: ['JavaScript'],
    linkedin: 'https://example.com/jordan-avery/linkedin', github: 'https://example.com/jordan-avery/github',
    portfolio: 'https://example.com/jordan-avery',
  };
  const cases = [
    [{}, []],
    [{ website: profile.portfolio, additionalUrl: 'example.com/jordan-avery' }, []],
    [{ website: 'https://example.com/about', additionalUrl: 'https://example.com/work' },
      [['Website', 'https://example.com/about'], ['Additional link', 'https://example.com/work']]],
  ];
  for (const [extra, extraLinks] of cases) {
    const source = buildMaterialSource({ ...profile, ...extra });
    const expected = [[profile.email, `mailto:${profile.email}`], ['LinkedIn', profile.linkedin],
      ['GitHub', profile.github], ['Portfolio', profile.portfolio], ...extraLinks];
    for (const kind of ['resume', 'coverLetter']) {
      const model = validateMaterial(kind, { sections: source.sections, paragraphs: ['Dear Hiring Team,', 'I build APIs.'] }, source);
      const exported = await exportMaterial(model, {});
      const loading = getDocument({ data: new Uint8Array(exported.files.pdf.buffer), isEvalSupported: false, useWasm: false });
      try {
        const page = await (await loading.promise).getPage(1);
        const { items } = await page.getTextContent();
        const header = expected.map(([label]) => label).join(' · ');
        const line = items.find(item => item.str === header);
        assert.ok(line, `Expected the contact line to read ${header}`);
        const links = await page.getAnnotations();
        const { fnArray, argsArray } = await page.getOperatorList();
        const linkedLabels = new Map();
        let x, y;
        for (const [i, op] of fnArray.entries()) {
          if (op === OPS.setTextMatrix) [x, y] = argsArray[i][0].slice(4);
          if (op !== OPS.showText || Math.abs(y - line.transform[5]) > 0.01) continue;
          const word = argsArray[i][0].map(glyph => glyph.unicode || '').join('').trim();
          if (!word) continue;
          const centerY = y + line.height / 2;
          const link = links.find(({ rect }) => x >= rect[0] - 0.05 && x < rect[2] && centerY >= rect[1] && centerY < rect[3]);
          if (link) linkedLabels.set(link.url, [linkedLabels.get(link.url), word].filter(Boolean).join(' '));
        }
        assert.deepEqual([...linkedLabels].map(([url, label]) => [label, url]), expected);
        if (!extraLinks.length) assert.equal(links.length, expected.length);
      } finally { await loading.destroy(); }

      const zip = await JSZip.loadAsync(exported.files.docx.buffer);
      const part = kind === 'resume' ? 'document' : 'header1';
      const xml = await zip.file(`word/${part}.xml`).async('string');
      const rels = await zip.file(`word/_rels/${part}.xml.rels`).async('string');
      const links = [...xml.matchAll(/<w:hyperlink\b[^>]*\br:id="([^"]+)"[^>]*>[\s\S]*?<w:t\b[^>]*>([^<]+)<\/w:t>[\s\S]*?<\/w:hyperlink>/g)];
      assert.deepEqual(links.map(([, id, label]) => [label, rels.match(new RegExp(`Id="${id}"[^>]*Target="([^"]+)"`))?.[1]]), expected);
    }
  }
});

test('unrecognized legacy contact URLs keep distinct labels and destinations', () => {
  const links = ['https://example.com/profile/github', 'https://example.com/profile/portfolio'];
  assert.deepEqual(formatContactRuns([...links, links[1]].join(' · ')).filter(run => run.link), [
    { text: 'Link 1', link: links[0], decoration: 'underline' },
    { text: 'Link 2', link: links[1], decoration: 'underline' },
  ]);
});

test('resume and cover letter hyperlinks are visibly underlined in PDF and Word', async () => {
  const source = buildMaterialSource({ fullName: 'Test Applicant', email: 'test@example.com', linkedin: 'https://linkedin.com/in/test',
    workExperiences: [{ id: 'role', title: 'Engineer', company: 'Acme', location: 'https://acme.org', description: 'Built APIs.' }],
    projects: [{ id: 'project', name: 'Linked project title', url: 'https://example.org/project', startDate: '2024-01', current: true, description: 'Built a prototype.' }],
  });
  for (const model of [source, { kind: 'coverLetter', name: source.name, contact: source.contact, paragraphs: ['Dear Hiring Team,', 'I build reliable APIs.', 'Sincerely,\nTest Applicant'] }]) {
    const exported = await exportMaterial(model, {});
    const zip = await JSZip.loadAsync(exported.files.docx.buffer);
    for (const path of ['word/document.xml', 'word/header1.xml']) {
      if (!zip.file(path)) continue;
      const xml = await zip.file(path).async('string');
      for (const link of xml.matchAll(/<w:hyperlink\b[\s\S]*?<\/w:hyperlink>/g)) assert.match(link[0], /<w:u w:val="single"\/>/);
    }
    const loading = getDocument({ data: new Uint8Array(exported.files.pdf.buffer.slice(0)), isEvalSupported: false, useWasm: false });
    try {
      const page = await (await loading.promise).getPage(1), operators = await page.getOperatorList();
      const thinRects = operators.argsArray.filter((_, i) => operators.fnArray[i] === OPS.constructPath).map(args => args[2]).filter(rect => rect && rect[2] - rect[0] > 5 && rect[3] - rect[1] > 0 && rect[3] - rect[1] < 1);
      assert.ok(thinRects.length >= (model.kind === 'resume' ? 4 : 2), 'visible underline strokes for contact, location and project links');
      if (model.kind === 'resume') assert.equal((await page.getAnnotations()).filter(a => a.url === 'https://example.org/project').length, 1);
    } finally { await loading.destroy(); }
  }
});
