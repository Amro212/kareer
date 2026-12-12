import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeResume, plainTextDocument } from '../../site/src/checker/analysis.ts';
import { corpus } from '../fixtures/ats-checker-corpus.js';
import { skills } from '../../site/src/checker/skills.ts';

test('checker corpus covers each launch sector and keeps a separate holdout', () => {
  assert.ok(corpus.length >= 30);
  assert.deepEqual([...new Set(corpus.filter(entry => entry.group === 'holdout').map(entry => entry.sector))].sort(),
    ['business', 'healthcare', 'tech', 'trades']);
});

for (const fixture of corpus) {
  test(`checker corpus: ${fixture.sector} / ${fixture.name}`, () => {
    const document = plainTextDocument(fixture.resume);
    const result = analyzeResume(document, fixture.posting);
    const evidence = result.requirements.flatMap(requirement =>
      requirement.evidence.map(match => `${requirement.skill}:${match.wording}:${match.line + 1}`));
    assert.equal(result.coverage, fixture.score);
    assert.deepEqual(evidence, fixture.match);
    assert.deepEqual(result.missingRequired.map(requirement => requirement.skill), fixture.missing);
    if (fixture.manual) assert.ok(result.manual.some(clause => clause.includes(fixture.manual)), 'original manual-review wording');
    assert.equal(result.fields.headings[0].value, document.lines[0].text);
    assert.deepEqual(result.findings, []);
  });
}

test('readiness findings retain their source even when coverage is complete', () => {
  const result = analyzeResume({
    format: 'docx', findings: [],
    lines: [
      { text: 'Taylor Grant' },
      { text: 'Experience' },
      { text: 'Engineer, Example Co | 2020–Present' },
      { text: '• Shipped services with Docker.' },
      { text: 'Education' },
      { text: 'Example University' },
      { text: 'taylor.grant@example.com', region: 'header' },
    ],
  }, 'Docker is required');
  assert.equal(result.coverage, 100);
  assert.deepEqual(result.fields.contact.map(field => [field.label, field.line]), [['Likely name', 0], ['Email', 6]]);
  assert.equal(result.fields.work[0].line, 2);
  assert.equal(result.fields.education[0].line, 5);
  assert.equal(result.requirements[0].evidence[0].context, 'Experience or project example');
  assert.deepEqual(result.findings.map(finding => [finding.code, finding.line]), [['header-contact', 6]]);
});

test('unreadable input and an omitted job posting each withhold coverage', () => {
  const unreadable = analyzeResume(plainTextDocument(''), 'Required: Docker');
  assert.equal(unreadable.coverage, null);
  assert.deepEqual(unreadable.findings.map(finding => finding.code), ['unreadable']);
  assert.deepEqual(unreadable.missingRequired, []);
  assert.equal(analyzeResume(plainTextDocument('Skills\nDocker'), '').coverage, null);
});

test('negation applies to the nearby skill and a Word footer keeps its source', () => {
  const doc = plainTextDocument('Experience\n• Shipped with no outages using Docker.\nSkills\nNo knowledge of SQL');
  doc.format = 'docx';
  doc.lines.push({ text: 'Microsoft Excel', region: 'footer' });
  const result = analyzeResume(doc, 'Docker, SQL, and Excel are required.');
  assert.equal(result.coverage, 67);
  assert.deepEqual(result.missingRequired.map(item => item.skill), ['SQL']);
  assert.equal(result.requirements.find(item => item.skill === 'Microsoft Excel').evidence[0].line, 4);
});

test('explicit required and preferred cues keep their own weight within one posting line', () => {
  const result = analyzeResume(plainTextDocument('Skills\nPython'), 'Required qualifications: Python and Docker preferred');
  assert.equal(result.coverage, 75);
  assert.deepEqual(result.requirements.map(({ skill, weight }) => [skill, weight]), [['Python', 3], ['Docker', 1]]);
});

const compare = (resume, posting) => analyzeResume(plainTextDocument(resume), posting);

test('URLs, email addresses, common verbs and R&D cannot be skill evidence', () => {
  const result = compare('react@example.com | github.com/docker/python\nExperience\n• React to alerts and excel in R&D using Python.', 'Required: React, Docker, Excel, R programming, Python');
  assert.deepEqual(result.requirements.filter(item => item.evidence.length).map(item => item.skill), ['Python']);
  assert.equal(result.requirements.find(item => item.skill === 'Python').evidence[0].line, 2);
});

test('negated lists and lack of experience do not earn points, with positive clauses preserved', () => {
  const result = compare('Skills\nNo experience with React, Java or Docker, but proficient in Python.\nI have never used AWS and SQL.\nI am not familiar with Git.', 'Required: React, Java, Docker, Python, AWS, SQL, Git');
  assert.equal(result.coverage, 14);
  assert.equal(result.missingRequired.length, 6);
});

test('negation following a skill list stays out of the denominator', () => {
  const result = compare('Skills\nSQL', 'Required skills: SQL. Java and Python experience is not required. No prior knowledge of React or Docker necessary.');
  assert.deepEqual(result.requirements.map(item => item.skill), ['SQL']);
  assert.equal(result.manual.length, 2);
});

test('scoped posting headings resume after boilerplate and keep weights local', () => {
  const result = compare('Skills: Python', 'About us\nWe love Java.\nWhat you’ll need:\n• Python, SQL and Docker\nNice to have:\n• Kubernetes\nBenefits:\nFree AWS training.');
  assert.deepEqual(result.requirements.map(item => [item.skill, item.weight]), [['Docker', 3], ['Python', 3], ['SQL', 3], ['Kubernetes', 1]]);
  assert.equal(result.coverage, 30);
  assert.deepEqual(result.findings, []);
  assert.equal(result.requirements[1].evidence[0].context, 'Skills-list mention');
});

test('multiple inline priorities and unrecognized terms remain visible', () => {
  const result = compare('Skills\nSQL, Python', 'Required: CustomSuite, SQL, Python. Preferred: AWS and Docker. Required: Java');
  assert.deepEqual(result.requirements.map(item => [item.skill, item.weight]), [['Java', 3], ['Python', 3], ['SQL', 3], ['AWS', 1], ['Docker', 1]]);
  assert.ok(result.manual.some(item => item.includes('CustomSuite')));
});

test('versioned languages, nonbreaking hyphens and common tools match without double counting', () => {
  const result = compare('Skills\nPython 3.12, CI/CD, github actions, RESTful APIs, HTML5, CSS3, C++17, Vue.js, React Native', 'Must have: Python, continuous integration and continuous delivery, GitHub Actions, REST API, HTML, CSS, C++, VueJS, React Native, React');
  assert.deepEqual(result.missingRequired.map(item => item.skill), ['React']);
  assert.equal(result.matched, 9);
  assert.equal(compare('Skills\nMachine‑learning', 'Required: machine learning').coverage, 100);
});

test('partial requirements stay visible for manual review with unscored alternatives and credentials', () => {
  const result = compare('Skills\nSQL', 'Requirements:\nSQL, AWS or Azure\nPython and a bachelor’s degree\nDocker or Kubernetes');
  assert.deepEqual(result.requirements.map(item => item.skill), ['Python', 'SQL']);
  assert.equal(result.manual.length, 3);
});

test('field detection handles inline contact details, common headings and numeric dates', () => {
  const result = compare('Sam Li | sam@example.com | 416-555-0191 | Toronto, ON | github.com/sam | linkedin.com/in/sam\nRelevant Experience\nDeveloper | 01/2021 – 04/2024\nCore Skills: SQL\nEDUCATION & TRAINING\nBSc Computer Science', 'Required: SQL');
  assert.deepEqual(result.fields.contact.map(item => item.value), ['Sam Li', 'sam@example.com', '416-555-0191', 'Toronto, ON', 'github.com/sam', 'linkedin.com/in/sam']);
  assert.equal(result.fields.work[0].label, 'Work history dates');
  assert.equal(result.fields.education[0].line, 5);
  assert.equal(result.requirements[0].evidence[0].context, 'Skills-list mention');
});

test('bare skill lists and explicit alternatives are distinguished from company prose', () => {
  const result = compare('Skills\nSQL', 'Our platform runs on AWS.\nPython, SQL, JavaScript\nExperience with Docker or Kubernetes.');
  assert.equal(result.coverage, 33);
  assert.deepEqual(result.manual, ['Experience with Docker or Kubernetes.']);
});

test('a priority label applies to the full list that follows it', () => {
  const result = compare('Skills\nPython, SQL', 'Required: Python and SQL, preferred: Docker and Git');
  assert.deepEqual(result.requirements.map(item => [item.skill, item.weight]), [['Python', 3], ['SQL', 3], ['Docker', 1], ['Git', 1]]);
  assert.equal(result.coverage, 75);
});

test('aliases inside multiword terms survive mixed priority wording', () => {
  const result = compare('Skills\nCI/CD', 'Required: continuous integration and continuous deployment, Docker preferred');
  assert.equal(result.coverage, 75);
  assert.deepEqual(result.manual, []);
});

test('an unknown item anywhere in a mixed list is preserved even after a conjunction', () => {
  const result = compare('Skills\nSQL', 'Requirements: SQL, Docker, and CustomSuite');
  assert.deepEqual(result.manual, ['SQL, Docker, and CustomSuite']);
});

test('mixed priority sentences keep lists grouped on both sides of a comma', () => {
  const result = compare('Skills\nSQL, Python', 'Experience with SQL and Python is required, Docker and Kubernetes are a plus.');
  assert.equal(result.coverage, 75);
});

test('requirements alongside alternatives count independently in either order', () => {
  for (const list of ['Python or Java, SQL and Docker', 'SQL, Docker, and Python or Java']) {
    const result = compare('Skills\nSQL', 'Must have: ' + list);
    assert.deepEqual(result.requirements.map(item => item.skill), ['Docker', 'SQL']);
    assert.deepEqual(result.manual, [list]);
  }
  assert.equal(compare('Skills\nSQL', 'Required: SQL, Python, or Java').coverage, null);
});

test('skill cues are recognized without headers and salary sections end scoring', () => {
  const result = compare('Skills\nAWS, SQL', 'Familiar with AWS\nStrong SQL\nSalary and benefits\nExperience with Docker is rewarded.');
  assert.equal(result.coverage, 100);
  assert.equal(result.matched, 2);
});

test('wrapped phrases use a second line only when a single phrase spans the break', () => {
  const result = compare('Work Experience\n• Used Microsoft\n  Excel for forecasting and financial\n  reporting.\n• Provided customer\n• Service desk assistant', 'Required: Financial reporting, Microsoft Excel, Customer service');
  assert.deepEqual(result.missingRequired.map(item => item.skill), ['Customer service']);
  assert.deepEqual(result.requirements.find(item => item.skill === 'Financial reporting').evidence.map(item => [item.line, item.endLine]), [[2, 3]]);
});

test('contact sections after other headings support international numbers and repeated header details', () => {
  const doc = plainTextDocument('Skills\nReact\nContact information\nalex@example.com | +44 20 7946 0123');
  doc.lines.push({ text: 'alex@example.com | +44 20 7946 0123', region: 'header' });
  const result = analyzeResume(doc, '');
  assert.deepEqual(result.fields.contact.map(field => [field.value, field.line]), [['alex@example.com', 3], ['+44 20 7946 0123', 3]]);
  assert.deepEqual(result.findings, []);
});

test('a negation on the previous line cannot be lost at a soft line break', () => {
  assert.equal(compare('Experience\n• No prior experience with\nDocker or SQL', 'Required: Docker, SQL').coverage, 0);
});

test('short terms and punctuation-only skills are readable without counting numbers alone as a résumé', () => {
  assert.equal(compare('C++', 'Required: C++').coverage, 100);
  assert.equal(compare('123 456 7890', 'Required: React').coverage, null);
});

test('each vocabulary spelling resolves to its own concept in both directions', () => {
  for (const { label, aliases = [] } of skills) {
    for (const spelling of [label, ...aliases]) {
      for (const [resume, posting] of [[label, spelling], [spelling, label]]) {
        const result = compare('Skills\n' + resume, 'Required: ' + posting);
        assert.deepEqual(result.requirements.map(item => item.skill), [label], posting);
        assert.equal(result.coverage, 100, resume);
        assert.deepEqual(result.manual, [], posting);
      }
    }
  }
});

test('short pasted skill lists with unknown tools still surface the terms requiring review', () => {
  const result = compare('Skills\nReact', 'React, CustomSuite, Docker');
  assert.deepEqual(result.manual, ['React, CustomSuite, Docker']);
  assert.equal(result.coverage, 50);
});

test('a separate unmarked skill line cannot change the meaning of a recognized skill', () => {
  const result = compare('Skills\nGo\nSQL\nReact\nTo deliver results', 'Required: Golang, SQL, React');
  assert.equal(result.coverage, 100);
});
