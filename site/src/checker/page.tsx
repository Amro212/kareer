import { useDeferredValue, useEffect, useMemo, useRef, useState, type FormEvent, type RefObject } from 'react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Icon } from '@/components/site-icon';
import { chromeStore, firefoxStore } from '../browser-stores';
import { analyzeResume, maxFileBytes, maxPostingCharacters, maxResumeCharacters, plainTextDocument, ReaderError, type DetectedField, type ResumeAnalysis, type ResumeDocument } from './analysis';
import { samplePosting, sampleResume } from './sample';
import { vocabularyVersion } from './skills';
import './checker.css';

type Reader = (file: File, signal: AbortSignal) => Promise<ResumeDocument>;
type Mode = 'file' | 'text';
type ReportData = { document: ResumeDocument; analysis: ResumeAnalysis; hasPosting: boolean; delta?: number; sample?: boolean };
const readerModules = { pdf: () => import('./read-pdf'), docx: () => import('./read-docx') };
const campaign = '?utm_source=kareer.itsamro.me&utm_medium=website&utm_campaign=ats-resume-checker';
const tailoring = '/guides/tailor-resume-and-cover-letter/';
const reportColumns = '(min-width: 760px)';
const maxLines = 3000;

function sourceLabel(document: ResumeDocument, line: number) {
  const source = document.lines[line];
  if (source.page) return `Page ${source.page}, line ${line + 1}`;
  if (source.region) return `Word ${source.region}, line ${line + 1}`;
  return `Line ${line + 1}`;
}

function highlight(text: string, term: string) {
  // Avoid marking the wrong occurrence when a line mentions the skill twice.
  const start = text.indexOf(term);
  if (start < 0 || start !== text.lastIndexOf(term)) return text;
  return <>{text.slice(0, start)}<mark>{term}</mark>{text.slice(start + term.length)}</>;
}

function makeReport(document: ResumeDocument, posting: string, ignored: string[] = []): ReportData {
  if (document.lines.length > maxLines) throw new ReaderError('This résumé contains too many lines. Choose a shorter copy.');
  return { document, analysis: analyzeResume(document, posting, ignored), hasPosting: Boolean(posting.trim()) };
}

function Meter({ value, demo = false }: { value: number; demo?: boolean }) {
  return <div className="checker-meter">
    <svg viewBox="0 0 100 100" aria-hidden="true">
      <circle cx="50" cy="50" r="45" />
      <circle cx="50" cy="50" r="45" pathLength="100" strokeDasharray={value + ' 100'} />
    </svg>
    <span key={value} className={demo ? 'checker-demo-score' : 'checker-score'}>{value}%</span>
  </div>;
}

function Sample({ active, onTry }: { active: boolean; onTry: (resume: string) => void }) {
  const [extras, setExtras] = useState<string[]>([]);
  const text = sampleResume.replace('Postgres, Git', ['Postgres', 'Git', ...extras].join(', '));
  const result = useMemo(() => analyzeResume(plainTextDocument(text), samplePosting), [text]);
  return <section aria-label="Interactive example" className="checker-demo" data-complete={result.coverage === 100}>
    <div className="checker-demo-head">
      <span><Icon name="briefcase" size={16} /> Front-end developer</span>
      <small>Example</small>
    </div>
    <div className="checker-demo-body">
      <div className="checker-demo-meter" aria-live="polite" aria-atomic="true">
        <Meter value={result.coverage!} demo />
        <span>Skill coverage</span>
      </div>
      <div>
        <strong>{result.matched} of {result.requirements.length} skills matched</strong>
        <p>{extras.length === 2 ? 'All sample skills matched' : 'Try adding a missing skill'}</p>
        <div className="checker-extras">
          {['Docker', 'Kubernetes'].map(skill => {
            const included = extras.includes(skill);
            return <button key={skill} type="button" aria-pressed={included} disabled={!active}
              onClick={() => setExtras(included ? extras.filter(item => item !== skill) : [...extras, skill])}>
              <Icon name={included ? 'check' : 'plus'} size={15} /> {skill}
            </button>;
          })}
        </div>
      </div>
    </div>
    <button type="button" className="checker-try" onClick={() => onTry(text)} disabled={!active}>
      <Icon name="play" size={15} /> Try a sample <Icon name="arrow" size={16} />
    </button>
  </section>;
}

function DraftPreview({ posting, resume, ready, report, ignored }: {
  posting: string; resume: string; ready: boolean; report?: ReportData; ignored: string[];
}) {
  const job = useDeferredValue(posting);
  const text = useDeferredValue(resume);
  const preview = useMemo(() => {
    if (report) return report.analysis;
    if (!job.trim() || job.length > maxPostingCharacters || text.length > maxResumeCharacters) return;
    const document = plainTextDocument(text);
    if (document.lines.length <= maxLines) return analyzeResume(document, job, ignored);
  }, [job, text, report, ignored]);
  const score = preview?.coverage ?? null;
  const skills = preview?.requirements ?? [];
  return <section className="checker-draft" aria-label="Check preview" data-scored={score !== null}>
    <div className="checker-draft-body">
      {score !== null && <Meter value={score} demo />}
      <div aria-live="polite" aria-atomic="true">
        <strong>{score !== null ? (report ? 'Posting coverage' : 'Live skill coverage') :
          ready ? 'Résumé ready' : 'Add your résumé'}</strong>
        <p>{score !== null && <span className="sr-only">{score}% · </span>}
          <span>{skills.length ? skills.length + (skills.length === 1 ? ' skill recognized' : ' skills recognized') :
            ignored.length ? 'All recognized skills excluded' : job.trim() ? 'No preview available' : 'Add a posting to compare skills'}</span>
        </p>
      </div>
    </div>
    {skills.length > 0 && <ul>{skills.slice(0, 6).map(item => {
      const found = item.evidence.length > 0;
      return <li key={item.skill} data-match={score === null ? undefined : found ? 'matched' : 'missing'}>
        {score !== null && <><Icon name={found ? 'check' : 'minus'} size={14} /><span className="sr-only">{found ? 'Matched' : 'Missing'} </span></>}
        {item.skill}
      </li>;
    })}
      {skills.length > 6 && <li>+{skills.length - 6} more</li>}</ul>}
    {report && <a href="#checker-report-title">View report <Icon name="arrow" size={16} /></a>}
  </section>;
}

export function AtsResumeCheckerPage() {
  const [active, setActive] = useState(false);
  const [mode, setMode] = useState<Mode>('file');
  const [file, setFile] = useState<File>();
  const [resume, setResume] = useState('');
  const [posting, setPosting] = useState('');
  const [ignored, setIgnored] = useState<string[]>([]);
  const [reader, setReader] = useState<Reader>();
  const [report, setReport] = useState<ReportData>();
  const [error, setError] = useState('');
  const [readerError, setReaderError] = useState('');
  const [scanning, setScanning] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [readyMessage, setReadyMessage] = useState('');
  const picker = useRef<HTMLInputElement>(null);
  const reportHeading = useRef<HTMLHeadingElement>(null);
  const sourceId = useRef(0);
  const pending = useRef<AbortController | null>(null);
  const previousScore = useRef<number | null>(null);

  useEffect(() => {
    setActive(true);
    return () => { sourceId.current++; pending.current?.abort(); };
  }, []);
  useEffect(() => {
    if (report) {
      reportHeading.current?.focus({ preventScroll: true });
      reportHeading.current?.scrollIntoView({ block: 'start', behavior: 'instant' });
    }
  }, [report?.document]);

  function invalidateReport() {
    pending.current?.abort();
    pending.current = null;
    setError('');
    setScanning(false);
    setReport(undefined);
  }

  function changePosting(value: string) {
    setIgnored([]);
    previousScore.current = null;
    setPosting(value);
  }

  function adjustSkills(skills: string[]) {
    if (!report) return;
    const next = makeReport(report.document, posting, skills);
    setIgnored(skills);
    previousScore.current = next.analysis.coverage;
    setReport({ ...next, sample: report.sample });
  }

  function replaceSource() {
    invalidateReport();
    previousScore.current = null;
    setReaderError('');
    sourceId.current++;
    if (picker.current) picker.current.value = '';
    setFile(undefined);
    setReader(undefined);
    setReadyMessage('');
    setResume('');
  }

  async function selectFile(next?: File, multiple = false) {
    invalidateReport();
    setReaderError('');
    const id = ++sourceId.current;
    setFile(undefined);
    setReader(undefined);
    setReadyMessage('');
    if (multiple) {
      setError('Choose one file at a time.');
      return;
    }
    if (!next) return;
    const extension = next.name.match(/\.(pdf|docx)$/i)?.[1].toLowerCase();
    if (extension !== 'pdf' && extension !== 'docx') {
      if (picker.current) picker.current.value = '';
      setError('Choose a PDF or DOCX file. You can also paste your résumé.');
      return;
    }
    if (next.size > maxFileBytes || next.size === 0) {
      if (picker.current) picker.current.value = '';
      setError('Choose a non-empty file of 10 MB or less.');
      return;
    }
    setFile(next);
    setReadyMessage('Preparing the local file reader…');
    try {
      const module = await readerModules[extension]();
      if (id !== sourceId.current) return;
      setReader(() => module.readFile);
      setReadyMessage(`${extension.toUpperCase()} reader ready. You can check this file offline.`);
    } catch {
      if (id !== sourceId.current) return;
      setReadyMessage('');
      setReaderError('The file reader could not load. Reload the page while online, or paste the résumé text.');
    }
  }

  async function check(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canCheck || tooLong) return;
    invalidateReport();
    const controller = new AbortController();
    pending.current = controller;
    setScanning(true);
    try {
      const result = mode === 'file' && file && reader ? await reader(file, controller.signal) : plainTextDocument(resume);
      if (pending.current === controller) {
        const next = makeReport(result, posting, ignored);
        const score = next.analysis.coverage;
        if (score !== null && previousScore.current !== null) next.delta = score - previousScore.current;
        previousScore.current = score;
        setReport(next);
      }
    } catch (failure) {
      if (pending.current === controller) {
        setError(failure instanceof ReaderError ? failure.message :
          'This file could not be read. Export a fresh PDF or DOCX copy, or paste your résumé.');
      }
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setScanning(false);
      }
    }
  }

  function showSample(text: string) {
    replaceSource();
    setMode('text');
    setResume(text);
    changePosting(samplePosting);
    const sample = makeReport(plainTextDocument(text), samplePosting);
    previousScore.current = sample.analysis.coverage;
    setReport({ ...sample, sample: true });
  }

  function startOwnResume() {
    replaceSource();
    changePosting('');
    setMode('file');
    requestAnimationFrame(() => {
      picker.current?.focus({ preventScroll: true });
      picker.current?.scrollIntoView({ block: 'center', behavior: 'instant' });
    });
  }

  const tooLong = posting.length > maxPostingCharacters || (mode === 'text' && resume.length > maxResumeCharacters);
  const wordCount = posting.match(/\S+/g)?.length ?? 0;
  const canCheck = active && !scanning && (mode === 'text' ? Boolean(resume.trim()) : Boolean(file && reader));
  const hasDraft = Boolean(file || resume || posting || error);
  const message = mode === 'file' ? readerError || error : error;
  const input = () => mode === 'file' ? picker.current : document.getElementById('checker-resume');
  return <>
    <section className="wrap checker-hero" aria-labelledby="checker-title">
      <div className="checker-intro">
        <h1 id="checker-title">Free ATS <br />Resume <span>Checker</span></h1>
        <p>See what’s readable, spot missing skills, and check your edits against the job.</p>
      </div>
      <form className="checker-form" onSubmit={check} autoComplete="off">
        <div className="checker-inputs">
          <div className="checker-input">
            <Tabs value={mode} onValueChange={next => { invalidateReport(); setDragging(false); setMode(next === 'text' ? 'text' : 'file'); }}>
              <div className="checker-input-head">
                <h2>Your résumé</h2>
                <TabsList aria-label="Résumé input">
                  <TabsTrigger value="file"><Icon name="file" size={16} /> Choose a file</TabsTrigger>
                  <TabsTrigger value="text"><Icon name="clipboard" size={16} /> Paste text</TabsTrigger>
                </TabsList>
              </div>
              <TabsContent value="file" forceMount hidden={mode !== 'file'}>
                <div className="checker-drop" data-dragging={dragging} data-filled={Boolean(file)}
                  onDragOver={event => { event.preventDefault(); setDragging(true); }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={event => {
                    event.preventDefault();
                    setDragging(false);
                    const files = event.dataTransfer.files;
                    if (!files.length || !active) return;
                    if (picker.current) picker.current.value = '';
                    void selectFile(files[0], files.length > 1);
                  }}>
                  <input id="checker-file" ref={picker} type="file" accept=".pdf,.docx" aria-label="Résumé file"
                    aria-describedby="checker-file-help" disabled={!active} onChange={event => void selectFile(event.currentTarget.files?.[0])} />
                  {file ? <span className="checker-upload"><Icon name={reader ? 'check' : 'file'} size={25} /></span> :
                    <svg className="checker-illustration" aria-hidden="true" viewBox="0 0 242 156" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M15 118h28m119 17h60M22 126h12M180 23l8-10m2 21 15-4M42 36l-10-6m7 17H24" />
                      <g transform="rotate(9 114 80)">
                        <rect x="78" y="16" width="91" height="119" rx="8" fill="var(--lime)" />
                      </g>
                      <g transform="rotate(-8 101 78)">
                        <rect x="57" y="22" width="94" height="118" rx="7" fill="currentColor" />
                        <rect x="53" y="18" width="94" height="118" rx="7" fill="#fffef9" />
                        <circle cx="78" cy="43" r="12" fill="var(--lime)" stroke="none" />
                        <circle cx="78" cy="40" r="4" fill="currentColor" stroke="none" />
                        <path d="M71 51q7-13 14 0Z" fill="currentColor" />
                        <path d="M99 39h33m-33 8h21M68 65h62m-62 9h48m-48 22h62m-62 10h32m-32 10h50" />
                        <path d="M68 87h36" stroke="var(--lime)" strokeWidth="8" />
                        <path d="M68 87h36" />
                      </g>
                      <path d="m181 104 29 25" strokeWidth="14" /><path d="m183 104 28 24" strokeWidth="8" stroke="var(--lime)" />
                      <circle cx="158" cy="86" r="34" fill="currentColor" />
                      <circle cx="156" cy="83" r="34" fill="var(--lime)" />
                      <circle cx="156" cy="83" r="26" fill="#fffef9" />
                      <path d="m143 84 9 9 18-21" strokeWidth="5" />
                    </svg>}
                  {file ? <><strong>{file.name}</strong><span id="checker-file-help">{Math.ceil(file.size / 1000).toLocaleString('en')} KB · <u>Replace file</u></span></> :
                    <><strong>{dragging ? 'Release to select' : 'Drop your résumé here'}</strong>
                      <span id="checker-file-help">PDF or DOCX up to 10&nbsp;MB. PDFs up to 20&nbsp;pages.</span></>}
                </div>
              </TabsContent>
              <TabsContent value="text" forceMount hidden={mode !== 'text'}>
                <textarea id="checker-resume" aria-label="Résumé text" value={resume} spellCheck={false} autoCorrect="off"
                  aria-invalid={resume.length > maxResumeCharacters}
                  placeholder="Paste your résumé, including section headings and dates…" onChange={event => { invalidateReport(); setResume(event.currentTarget.value); }} />
              </TabsContent>
            </Tabs>
          </div>
          <div className="checker-input">
            <div className="checker-input-head">
              <h2><label htmlFor="checker-posting">Job description <span>Optional</span></label></h2>
              {wordCount > 0 && <span className="checker-count">{wordCount.toLocaleString('en')} {wordCount === 1 ? 'word' : 'words'}</span>}
            </div>
            <textarea id="checker-posting" value={posting} spellCheck={false} autoCorrect="off" aria-invalid={posting.length > maxPostingCharacters}
              placeholder="Paste a job posting to compare skills…" onChange={event => { invalidateReport(); changePosting(event.currentTarget.value); }} />
          </div>
        </div>
        <p className="checker-status" role="status">{scanning ? 'Reading your résumé in this tab…' : mode === 'file' ? readyMessage : ''}</p>
        {tooLong ? <p className="checker-error" role="alert">{posting.length > maxPostingCharacters ? 'Shorten the job description to 40,000 characters or fewer.' : 'Shorten your résumé to 100,000 characters or fewer.'}</p> :
          message && <p className="checker-error" role="alert">{message}</p>}
        <div className="checker-actions">
          {mode === 'file' && !file && !tooLong ?
            <Button type="button" size="lg" className="lime-button" disabled={!active} onClick={() => picker.current?.click()}>
              <Icon name="upload" size={19} /> Select résumé
            </Button> :
            <Button type="submit" size="lg" className="lime-button" disabled={!canCheck || tooLong}>{scanning ? 'Checking…' : 'Check résumé'} <Icon name="arrow" size={18} /></Button>}
          {hasDraft && <button type="button" className="checker-clear" onClick={() => { replaceSource(); changePosting(''); input()?.focus(); }}>Clear</button>}
        </div>
        <p className="checker-privacy"><Icon name="lock" size={15} /> Stays in this tab. No uploads or sign-up.</p>
        <noscript><p className="checker-help">Enable JavaScript to run the checker in your browser.</p></noscript>
      </form>
      <div className="checker-preview">
        {hasDraft ? <DraftPreview ignored={ignored} posting={posting} resume={mode === 'text' ? resume : ''} ready={canCheck && !tooLong && !error} report={report} /> :
          <Sample active={active} onTry={showSample} />}
      </div>
    </section>
    {report && <Report onAdjust={adjustSkills} report={report} heading={reportHeading} onStart={startOwnResume} onEdit={() => {
      input()?.focus({ preventScroll: true });
      input()?.scrollIntoView({ block: 'center', behavior: 'instant' });
    }} />}
    <section className="wrap checker-method" aria-labelledby="checker-method">
      <h2 id="checker-method">How it works</h2>
      <div>
        <details>
          <summary><h3>Check the reading order</h3></summary>
          <p>Follow the extracted lines from top to bottom. If columns get mixed up, try a single column. For a scan with no text layer, paste the text or export a text-based PDF.</p>
        </details>
        <details>
          <summary><h3>Compare the wording with the posting</h3></summary>
          <p>Select a skill to see the lines behind it. Kareer recognizes common aliases such as React.js for React. Use the posting’s wording when it accurately describes your work.</p>
        </details>
        <details>
          <summary><h3>Understand the coverage percentage</h3></summary>
          <p>Each recognized skill counts once. Required skills earn 3 points, other qualifications earn 2, and preferred skills earn 1. Coverage is the share of available points found in your résumé.</p>
          <p>Repeated mentions add no extra points. Exclude an irrelevant skill to recalculate coverage for this posting. You can restore it in the coverage panel. Kareer looks for action-led examples under Experience and Projects, then flags measures such as percentages, amounts and counts. Check the linked lines for context. Title wording, examples and clauses marked for review are separate from coverage.</p>
        </details>
        <details>
          <summary><h3>Sources and licenses</h3></summary>
        <p className="checker-help">English skills vocabulary v{vocabularyVersion}. This service uses the ESCO classification of the European Commission. Kareer adapted terms and aliases from the <a href="https://www.onetcenter.org/database.html">O*NET® 31.0 Database</a> by the U.S. Department of Labor, Employment and Training Administration (USDOL/ETA) under <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>. O*NET® is a trademark of USDOL/ETA. Kareer is responsible for the adaptations. <a href="https://esco.ec.europa.eu/en/use-esco/download/privacy-statement">ESCO reuse terms</a> · <a href="/assets/licenses/pdfjs-LICENSE.txt">PDF.js license</a> · <a href="/assets/licenses/zip-js-LICENSE.txt">zip.js license</a></p>
        </details>
      </div>
    </section>
  </>;
}

function Report({ report, heading, onEdit, onStart, onAdjust }: {
  onAdjust: (skills: string[]) => void;
  report: ReportData; heading: RefObject<HTMLHeadingElement | null>; onEdit: () => void; onStart: () => void;
}) {
  const { document, analysis, hasPosting } = report;
  const [filter, setFilter] = useState('All');
  const visible = analysis.requirements.filter(item => filter === 'All' || Boolean(item.evidence.length) === (filter === 'Matched'));
  const [selected, setSelected] = useState('');
  const requirement = visible.find(item => item.skill === selected) ?? visible.find(item => item.evidence.length) ?? visible[0];
  const missing = analysis.requirements.length - analysis.matched;
  const measured = analysis.examples.filter(example => example.metric).length;
  const weak = analysis.examples.find(example => !example.metric && example.skills.size) ??
    analysis.examples.find(example => !example.metric);
  const [desktop, setDesktop] = useState(() => window.matchMedia(reportColumns).matches);
  const [tab, setTab] = useState('lines');
  const [target, setTarget] = useState<{ line: number }>();
  useEffect(() => {
    const query = window.matchMedia(reportColumns);
    const update = () => setDesktop(query.matches);
    query.addEventListener('change', update);
    update();
    return () => query.removeEventListener('change', update);
  }, []);
  useEffect(() => {
    if (!target || tab !== 'lines') return;
    const line = window.document.getElementById(`checker-line-${target.line + 1}`);
    line?.focus({ preventScroll: true });
    line?.scrollIntoView({ block: 'nearest' });
  }, [tab, target, desktop]);

  const evidenceLink = (line: number) => <a className="checker-evidence-link" href={`#checker-line-${line + 1}`} onClick={event => {
    event.preventDefault();
    setTab('lines');
    setTarget({ line });
  }}>{sourceLabel(document, line)}</a>;
  const groups: [string, DetectedField[]][] = [
    ['Contact', analysis.fields.contact], ['Sections', analysis.fields.headings],
    ['Work history', analysis.fields.work], ['Education', analysis.fields.education],
  ];
  const extracted = <div className="checker-inspector">
    <h3>Extracted text</h3>
    {document.lines.length ? <ol className="checker-lines" aria-label="Extracted résumé lines">
      {document.lines.map((line, index) => <li key={index} id={`checker-line-${index + 1}`} tabIndex={-1}
        className={target?.line === index ? 'checker-line-selected' : undefined}>
        <span className="checker-line-number" aria-hidden="true">{index + 1}</span>
        <div>{(line.page || line.region) && (index === 0 || line.page !== document.lines[index - 1].page || line.region !== document.lines[index - 1].region) &&
          <small>{line.page ? `Page ${line.page}` : `Word ${line.region}`}</small>}{line.text}</div>
      </li>)}
    </ol> : <p>No text was extracted.</p>}
  </div>;
  const detected = <div className="checker-inspector">
    <h3>Detected fields</h3>
    {groups.map(([name, fields]) => <section className="checker-fields" key={name}>
      <h4>{name}</h4>
      {fields.length ? <ul>{fields.map(field => <li key={`${field.line}-${field.label}-${field.value}`}>
        <span>{field.label}</span><strong>{field.value}</strong>{evidenceLink(field.line)}
      </li>)}</ul> : <p>None detected.</p>}
    </section>)}
  </div>;
  const coverageMessage = !hasPosting ? 'Add a job description to check coverage.' :
    !analysis.readable ? 'Coverage needs readable résumé text.' :
    analysis.ignored.length ? 'All recognized skills excluded.' : 'Kareer found no scorable skills in this posting.';
  return <section className="wrap checker-report" aria-labelledby="checker-report-title">
    <div className="checker-report-head">
      <h2 id="checker-report-title" ref={heading} tabIndex={-1}>Your résumé report</h2>
      <div className="checker-next-actions">
        <button type="button" className="checker-clear" onClick={onEdit}><Icon name="arrow-up" size={16} /> {report.sample ? 'Edit sample' : 'Edit inputs'}</button>
        {report.sample && <Button type="button" className="lime-button" onClick={onStart}>Use my résumé <Icon name="arrow" size={16} /></Button>}
      </div>
    </div>
    <div className="checker-result-grid">
      <section className="checker-result">
        <h3>File readiness</h3>
        <Badge appearance="tag" variant={!analysis.readable ? 'danger' : analysis.findings.length ? 'yellow' : 'olive'}>
          {!analysis.readable ? 'No readable text' : analysis.findings.length ? 'Text found · Review suggested' : 'Text found'}
        </Badge>
        {document.format === 'text' && <p>File layout is unavailable for pasted text.</p>}
        {analysis.findings.length > 0 && <ul className="checker-findings">{analysis.findings.map(finding => <li key={finding.code}>
          <strong>{finding.label}</strong><p>{finding.detail}</p>{finding.line !== undefined && evidenceLink(finding.line)}
        </li>)}</ul>}
        {analysis.readable && <>
          <ul className="checker-contact">
            {['Email', 'Phone'].map(label => {
              const detected = analysis.fields.contact.some(item => item.label === label);
              return <li key={label} data-detected={detected}><Icon name={detected ? 'check' : 'alert'} size={16} />
                {label} {detected ? 'detected' : 'not detected'}
              </li>;
            })}
          </ul>
          <a className="checker-jump" href="#checker-source">Inspect text and fields <Icon name="arrow" size={15} /></a>
        </>}
      </section>
      <section className="checker-result checker-coverage">
        <div className="checker-score-row">
          {analysis.coverage !== null && <Meter value={analysis.coverage} />}
          <div>
            <h3>Posting coverage</h3>
            {analysis.coverage === null ? <p>{!hasPosting ? <a href="#checker-posting">{coverageMessage}</a> : coverageMessage}</p> : <>
              <p>{analysis.matched} of {analysis.requirements.length} recognized skills found</p>
              <p>{analysis.matchedWeight} of {analysis.totalWeight} weighted points{document.partial ? ' on extracted pages' : ''}</p>
              {report.delta !== undefined && <strong className="checker-delta">{report.delta === 0 ? 'No change' :
                (report.delta > 0 ? '+' : '') + report.delta + (Math.abs(report.delta) === 1 ? ' point' : ' points')} since last check</strong>}
            </>}
          </div>
        </div>
        {analysis.ignored.length > 0 && <div className="checker-excluded">
          Excluded from coverage
          {analysis.ignored.map(skill => <button type="button" key={skill} onClick={() => {
            setFilter('All');
            setSelected(skill);
            onAdjust(analysis.ignored.filter(name => name !== skill));
          }}>Restore {skill}</button>)}
        </div>}
        {analysis.missingRequired.length > 0 && <>
          <h4>Missing required skills</h4>
          <ul className="checker-missing">{analysis.missingRequired.map(item => <li key={item.skill}>
            <a href="#skill-evidence" onClick={() => { setFilter('Missing'); setSelected(item.skill); }}>{item.skill}</a>
          </li>)}</ul>
        </>}
        {analysis.coverage !== null && <p className="checker-note">Coverage measures skill mentions only.{analysis.manual.length > 0 && <> <a href="#checker-review">Review {analysis.manual.length} unscored {analysis.manual.length === 1 ? 'clause' : 'clauses'}</a></>}</p>}
      </section>
    </div>
    {analysis.readable && <section className="checker-detail checker-examples" aria-labelledby="checker-examples-title">
      <h3 id="checker-examples-title">Work and project evidence</h3>
      {analysis.title && <p>Target title <strong>{analysis.title.title}</strong> · {analysis.title.line === undefined
        ? 'No matching title found. If accurate, use this wording in your summary.'
        : <>Wording found on {evidenceLink(analysis.title.line)}</>}</p>}
      {analysis.matched > 0 && <p><strong>{analysis.supported} of {analysis.matched}</strong> matched skills appear in work or project examples.</p>}
      {analysis.mentionOnly.length > 0 && <p className="checker-mentions">Show how you used {analysis.mentionOnly.map(item =>
        <a key={item.skill} href="#skill-evidence" onClick={() => { setFilter('Matched'); setSelected(item.skill); }}>{item.skill}</a>)}</p>}
      {analysis.examples.length ? <>
        <p>Examples with a measurable result or scope · {measured} of {analysis.examples.length}.
          {weak && <> {evidenceLink(weak.line)} could include {weak.timeframe ? 'the volume of work or the change you achieved' : 'a count, time saved or a before-and-after figure'} if you have one.</>}</p>
        <details>
          <summary>Review {analysis.examples.length === 1 ? 'the example' : 'examples'} by role or project</summary>
          <ul>{analysis.examples.map((example, index) => <li key={example.line}>
            {example.roleLine !== undefined && example.roleLine !== analysis.examples[index - 1]?.roleLine &&
              <strong>{document.lines[example.roleLine].text}</strong>}
            <div>{evidenceLink(example.line)} {document.lines.slice(example.line, example.endLine + 1).map(line => line.text).join(' ')}</div>
            <small>{[...example.skills, example.metric, example.timeframe].filter(Boolean).join(' · ') || 'No matched skill or measure detected'}</small>
          </li>)}</ul>
        </details>
      </> : <p>Kareer found no action-led examples under Experience or Projects. Start with what you did, name the tools you used and describe the outcome.</p>}
    </section>}
    {analysis.readable && requirement && <section className="checker-detail" id="skill-evidence" tabIndex={-1}>
      <div className="checker-report-head">
        <h3>Explore skills</h3>
        <div className="checker-filters" role="group" aria-label="Filter skills">
          {Object.entries({ All: analysis.requirements.length, Missing: missing, Matched: analysis.matched }).map(([name, count]) =>
            <button key={name} type="button" aria-pressed={filter === name} disabled={!count} onClick={() => {
              setFilter(name);
              setSelected('');
            }}>{name} <span>{count}</span></button>)}
        </div>
      </div>
      <div className="checker-requirements">
        <div className="checker-skills" role="group" aria-label="Select a skill">
          {visible.map(item => <h4 key={item.skill}>
            <button type="button" aria-pressed={item === requirement} aria-controls="checker-evidence"
              aria-describedby={'skill-state-' + analysis.requirements.indexOf(item)}
              onClick={() => setSelected(item.skill)}>
              <span data-found={Boolean(item.evidence.length)}><Icon name={item.evidence.length ? 'check' : 'minus'} size={15} /></span>
              {item.skill}
              <Icon name="chevron-right" size={16} />
            </button>
            <span className="sr-only" id={'skill-state-' + analysis.requirements.indexOf(item)}>{item.evidence.length ? 'Matched' : 'Missing'}</span>
          </h4>)}
        </div>
        <div id="checker-evidence" aria-live="polite">
          <div key={requirement.skill}>
            <div className="checker-requirement-title">
              <strong>{requirement.skill}</strong>
              <span>{requirement.weight === 3 ? 'Required' : requirement.weight === 1 ? 'Preferred' : 'Stated qualification'} · {requirement.weight} {requirement.weight === 1 ? 'point' : 'points'}</span>
            </div>
            <blockquote><small>{requirement.postingCount} {requirement.postingCount === 1 ? 'mention' : 'mentions'} in the posting · {requirement.resumeCount} in your résumé</small>{highlight(requirement.excerpt, requirement.wording)}</blockquote>
            {requirement.evidence.length ? requirement.evidence.map(evidence => <div className="checker-quote" key={evidence.line}>
              <div><Badge appearance="tag" variant={evidence.wording === 'Exact wording' ? 'olive' : 'blue'}>{evidence.wording}</Badge>
              {evidenceLink(evidence.line)}{evidence.endLine !== undefined && evidenceLink(evidence.endLine)}</div>
              <p>{highlight(document.lines.slice(evidence.line, (evidence.endLine ?? evidence.line) + 1).map(line => line.text).join(' '), evidence.term)}</p>
              {evidence.context && <span>{evidence.context}</span>}
              {evidence.example?.metric && <span> · Measured scope or result ({evidence.example.metric})</span>}
            </div>) : <div className="checker-no-match">
              <div className="checker-gap"><Icon name="search" size={16} /> Missing from résumé</div>
              <p>If you’ve used {requirement.skill}, describe what you did and the result.</p>
              <button type="button" className="checker-clear" onClick={onEdit}>
                {document.format === 'text' ? 'Edit résumé' : 'Choose a revised file'} <Icon name="arrow-up" size={15} />
              </button>
            </div>}
            {analysis.mentionOnly.includes(requirement) && <p className="checker-advice">Add a work or project example showing what you did with {requirement.skill} and what changed.</p>}
            <button type="button" className="checker-clear" onClick={() => {
              setFilter('All');
              setSelected('');
              onAdjust([...analysis.ignored, requirement.skill]);
            }}>Exclude {requirement.skill} from coverage</button>
          </div>
        </div>
      </div>
    </section>}
    {analysis.manual.length > 0 && <section id="checker-review" className="checker-detail checker-review">
      <h3><Icon name="alert" size={19} /> Review manually ({analysis.manual.length})</h3>
      <ul className="checker-manual">{analysis.review.map(({ clause, related, hint }) => <li key={clause}>
        <span>{clause}</span>
        {related.length > 0 && <div>Related text {related.map(([label, line]) =>
          <span key={label}>{label} {evidenceLink(line)}</span>)}</div>}
        {hint && <p>{hint}</p>}
      </li>)}</ul>
    </section>}
    <aside className="checker-next">
      <div>
        <h3>Autofill your next application for free</h3>
        <p>Save your details in the Kareer extension. Review and edit each answer before you submit.</p>
      </div>
      <div className="checker-next-actions">
        <Button asChild className="lime-button"><a href={chromeStore + campaign}>Get for Chrome</a></Button>
        <Button asChild variant="outline"><a href={firefoxStore + campaign}>Get for Firefox</a></Button>
        <a href={tailoring}>Read the tailoring guide</a>
      </div>
    </aside>
    <div id="checker-source" tabIndex={-1}>
      {desktop ? <div className="checker-source-grid">{extracted}{detected}</div> :
        <Tabs value={tab} onValueChange={setTab} className="checker-source-tabs">
          <TabsList aria-label="Résumé report views"><TabsTrigger value="lines">Extracted text</TabsTrigger><TabsTrigger value="fields">Detected fields</TabsTrigger></TabsList>
          <TabsContent value="lines">{extracted}</TabsContent><TabsContent value="fields">{detected}</TabsContent>
        </Tabs>}
    </div>
  </section>;
}
