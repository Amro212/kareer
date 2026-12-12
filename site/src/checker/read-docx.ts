import { BlobReader, ERR_ENCRYPTED, ERR_ENCRYPTED_CENTRAL_DIRECTORY, ZipReader, type FileEntry } from '@zip.js/zip.js/index-native.js';
import { maxResumeCharacters, ReaderError, type ResumeDocument, type ResumeLine } from './analysis';

const standard = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const strict = 'http://purl.oclc.org/ooxml/wordprocessingml/main';
const compatibility = 'http://schemas.openxmlformats.org/markup-compatibility/2006';
const packageRels = 'http://schemas.openxmlformats.org/package/2006/relationships';
const relIds = [
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
  'http://purl.oclc.org/ooxml/officeDocument/relationships',
];
const main = 'word/document.xml';
const relations = 'word/_rels/document.xml.rels';
const types = '[Content_Types].xml';
const maxXmlPart = 1_048_576;
const maxXmlTotal = 3 * maxXmlPart;
const maxEntries = 1024;
const compoundFileSignature = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const tooLarge = () => new ReaderError('This Word file is too complex to read here. Try exporting a simpler DOCX or paste the text.');
const invalidWord = () => new ReaderError('This file could not be read as a DOCX. Save a new .docx copy or paste your résumé.');

function parseXml(bytes: Uint8Array, expectedRoot: string, allowedNamespaces: string[]) {
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' :
    bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
  const source = new TextDecoder(encoding, { fatal: true }).decode(bytes);
  if (/<!DOCTYPE|<!ENTITY/i.test(source)) throw invalidWord();
  const root = new DOMParser().parseFromString(source, 'application/xml').documentElement;
  if (root.localName !== expectedRoot || !root.namespaceURI || !allowedNamespaces.includes(root.namespaceURI)) throw invalidWord();
  return root;
}

function appendText(root: Element, resume: ResumeDocument, region?: ResumeLine['region']) {
  const { lines, findings } = resume;
  const ns = root.namespaceURI;
  // Word stores modern drawings and their legacy fallback side by side.
  // Keep just the first representation with extractable Word text.
  for (const alternate of Array.from(root.getElementsByTagNameNS(compatibility, 'AlternateContent')).reverse()) {
    const branches = [...alternate.children];
    const selected = branches.find(branch => branch.getElementsByTagNameNS(ns, 't').length);
    for (const branch of branches) if (branch !== selected) branch.remove();
  }
  // Skip entire revision subtrees, including paragraphs within moved content.
  for (const tag of ['del', 'moveFrom']) {
    for (const node of Array.from(root.getElementsByTagNameNS(ns, tag))) node.remove();
  }
  for (const flag of Array.from(root.getElementsByTagNameNS(ns, 'vanish'))) {
    const run = flag.parentElement?.parentElement;
    if (run?.localName === 'r' && !/^(?:0|false|off)$/.test(flag.getAttributeNS(ns, 'val') ?? '')) run.remove();
  }
  const paragraphs = root.getElementsByTagNameNS(ns, 'p');
  let characters = 0;
  const firstCells = new Map<Element, Element>();
  for (const p of paragraphs) {
    const firstLine = lines.length;
    const walker = document.createTreeWalker(p, NodeFilter.SHOW_ELEMENT, node => {
      const element = node as Element;
      if (element.namespaceURI !== ns) return NodeFilter.FILTER_SKIP;
      if (['p', 'del', 'moveFrom'].includes(element.localName)) return NodeFilter.FILTER_REJECT;
      return ['t', 'tab', 'br', 'cr', 'noBreakHyphen'].includes(element.localName) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
    });
    // List formatting is separate from Word's run text.
    const listItem = [...p.children].some(child => child.localName === 'pPr' && child.getElementsByTagNameNS(ns, 'numPr').length);
    let line = listItem ? '• ' : '';
    let startsBlock = true;
    const flush = () => {
      const text = line.trim();
      if (text && text !== '•') {
        characters += text.length + 1;
        if (characters > maxResumeCharacters) throw tooLarge();
        lines.push({ text, region, startsBlock });
        startsBlock = false;
      }
      line = '';
    };
    for (let node = walker.nextNode() as Element; node; node = walker.nextNode() as Element) {
      if (node.localName === 't') line += node.textContent;
      else if (node.localName === 'tab') line += '  ';
      else if (node.localName === 'noBreakHyphen') line += '-';
      else {
        flush();
        const type = node.getAttributeNS(ns, 'type');
        if (type === 'page' || type === 'column') startsBlock = true;
      }
    }
    flush();
    if (lines.length === firstLine) continue;
    if (p.closest('*|txbxContent') && !findings.some(item => item.code === 'word-box')) {
      findings.push({
        code: 'word-box', label: 'Text in a Word text box', line: firstLine,
        detail: 'Check where this text appears in the extracted lines. Move it into the main document if it reads out of order.',
      });
    }
    const cell = p.closest('*|tc');
    const row = cell?.closest('*|tr');
    if (cell && row && !findings.some(item => item.code === 'word-table')) {
      if (!firstCells.has(row)) firstCells.set(row, cell);
      else if (firstCells.get(row) !== cell) findings.push({
        code: 'word-table', label: 'Text in adjacent table cells', line: firstLine,
        detail: 'Word tables are read one row at a time. Check that dates, titles and descriptions stay together.',
      });
    }
  }
}

function linkedParts(body: Element, relationships: Element) {
  const parts = new Map<string, ResumeLine['region']>();
  for (const [element, region] of [['headerReference', 'header'], ['footerReference', 'footer']] as const) {
    const ids = new Set(Array.from(body.getElementsByTagNameNS(body.namespaceURI, element), reference =>
      relIds.map(ns => reference.getAttributeNS(ns, 'id')).find(Boolean)).filter(Boolean));
    for (const relationship of relationships.getElementsByTagNameNS(packageRels, 'Relationship')) {
      if (!ids.has(relationship.getAttribute('Id')) || relationship.getAttribute('TargetMode') === 'External' ||
          !relationship.getAttribute('Type')?.endsWith(`/${region}`)) continue;
      const target = relationship.getAttribute('Target');
      if (!target) continue;
      const url = new URL(target, 'https://local.invalid/word/document.xml');
      const path = decodeURIComponent(url.pathname.slice(1));
      if (url.origin === 'https://local.invalid' && !url.search && !url.hash && /^word\/[\w./-]+\.xml$/i.test(path) && !path.includes('..')) {
        parts.set(path, region);
      }
    }
  }
  return parts;
}

export async function readFile(file: File, signal: AbortSignal): Promise<ResumeDocument> {
  const signature = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  signal.throwIfAborted();
  if (compoundFileSignature.every((byte, i) => signature[i] === byte)) {
    throw new ReaderError('This file may be password protected or use the older .doc format. Use an unlocked .docx copy or paste the text.');
  }
  if (signature[0] !== 0x50 || signature[1] !== 0x4b) throw invalidWord();
  const reader = new ZipReader(new BlobReader(file), { useWebWorkers: false, useCompressionStream: true, strictness: 'strict' });
  let total = 0;
  try {
    const files = new Map<string, FileEntry>();
    let count = 0;
    for await (const entry of reader.getEntriesGenerator()) {
      signal.throwIfAborted();
      if (++count > maxEntries) throw tooLarge();
      if (entry.directory) continue;
      if (files.has(entry.filename)) throw invalidWord();
      files.set(entry.filename, entry);
    }
    async function xml(path: string, root: string, namespaces: string[]) {
      const entry = files.get(path);
      if (!entry) throw invalidWord();
      if (entry.encrypted) throw new ReaderError('This Word file is password protected. Use an unlocked copy or paste the text.');
      if (entry.uncompressedSize > maxXmlPart || total + entry.uncompressedSize > maxXmlTotal) throw tooLarge();
      const output = new Uint8Array(entry.uncompressedSize);
      let offset = 0;
      const stream = new WritableStream<Uint8Array>({ write(chunk) {
        if (offset + chunk.byteLength > output.byteLength || total + chunk.byteLength > maxXmlTotal) throw tooLarge();
        output.set(chunk, offset);
        offset += chunk.byteLength;
        total += chunk.byteLength;
      } });
      await entry.getData(stream, { signal, checkSignature: true });
      if (offset !== output.byteLength) throw invalidWord();
      return parseXml(output, root, namespaces);
    }
    const contentTypes = await xml(types, 'Types', ['http://schemas.openxmlformats.org/package/2006/content-types']);
    if (![...contentTypes.children].some(type => type.getAttribute('PartName') === '/word/document.xml' &&
      type.getAttribute('ContentType') === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml')) throw invalidWord();
    const word = await xml(main, 'document', [standard, strict]);
    const body = [...word.children].find(node => node.namespaceURI === word.namespaceURI && node.localName === 'body');
    if (!body) throw invalidWord();
    const resume: ResumeDocument = { format: 'docx', lines: [], findings: [] };
    appendText(body, resume);
    if (files.has(relations)) {
      const relationships = await xml(relations, 'Relationships', [packageRels]);
      for (const [path, region] of linkedParts(body, relationships)) {
        const part = await xml(path, region === 'header' ? 'hdr' : 'ftr', [standard, strict]);
        appendText(part, resume, region);
      }
    }
    if (resume.lines.reduce((sum, line) => sum + line.text.length + 1, 0) > maxResumeCharacters) throw tooLarge();
    return resume;
  } catch (error) {
    if (error instanceof Error && [ERR_ENCRYPTED, ERR_ENCRYPTED_CENTRAL_DIRECTORY].includes(error.message)) {
      throw new ReaderError('This Word file is password protected. Use an unlocked copy or paste the text.');
    }
    throw error;
  } finally {
    await reader.close();
  }
}
