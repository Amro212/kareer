import { getDocument, PasswordException, PDFWorker, VerbosityLevel } from 'pdfjs-dist/legacy/build/pdf.mjs';
import InlinePdfWorker from 'pdfjs-dist/legacy/build/pdf.worker.mjs?worker&inline';
import type { PDFPageProxy, TextContent } from 'pdfjs-dist/types/src/display/api';
import { hasReadableText, maxResumeCharacters, ReaderError, type Finding, type ResumeDocument, type ResumeLine } from './analysis';

const maxPages = 20;
const maxPageItems = 25_000;
type Box = NonNullable<ResumeLine['boxes']>[number];

function pageLines(items: TextContent['items'], page: number, point: (x: number, y: number) => number[]) {
  const lines: ResumeLine[] = [];
  let text = '';
  let boxes: Box[] = [];
  function flush() {
    if (text.trim()) {
      const previous = lines.at(-1)?.boxes?.[0];
      const first = boxes[0];
      // A soft wrap advances one line with roughly the same left margin.
      // A jump between columns must never create a multi-word match.
      const height = Math.max(first.height, previous?.height ?? 0);
      const startsBlock = !previous || first.y <= previous.y || first.y - previous.y > 2 * height ||
        Math.abs(first.x - previous.x) > 4 * height;
      lines.push({ text: text.trim(), boxes, page, startsBlock });
    }
    text = '';
    boxes = [];
  }
  for (const item of items) {
    if (!('str' in item)) continue;
    if (item.str.trim()) {
      const [x, y] = point(item.transform[4], item.transform[5]);
      const box = { x, y, width: item.width, height: item.height || 10 };
      const last = boxes.at(-1);
      if (last) {
        const gap = x - last.x - last.width;
        if (Math.abs(last.y - y) > Math.max(2, box.height / 2) || x < last.x - 3 || gap > 48) flush();
        else if (gap > Math.max(1.2, box.height * 0.14) && !text.endsWith(' ')) text += ' ';
      }
      text += item.str;
      boxes.push(box);
    } else if (text && item.str && !text.endsWith(' ')) text += ' ';
    if (item.hasEOL) flush();
  }
  flush();
  return lines;
}

function interleavedColumns(lines: ResumeLine[], width: number) {
  // Right-aligned employment dates can resemble a second text column.
  const dateLabel = /^(?:[a-z]{3,9}\.?\s+)?(?:19|20)\d{2}(?:\s*(?:[-–—]|to)\s*(?:[a-z]{3,9}\.?\s+)?(?:(?:19|20)\d{2}|present|current|now))?$/i;
  const segments = lines.flatMap((line, index) => {
    const box = line.boxes?.[0];
    const last = line.boxes?.at(-1);
    if (!box || !last || !hasReadableText(line.text) || dateLabel.test(line.text)) return [];
    const end = last.x + last.width;
    if (box.x < width * 0.38 && end < width * 0.62) return [{ side: 'left', y: box.y, index }];
    if (box.x > width * 0.41 && box.x < width * 0.78) return [{ side: 'right', y: box.y, index }];
    return [];
  });
  const switches = segments.filter((segment, index) => index > 0 && segments[index - 1].side !== segment.side);
  if (switches.length < 4) return undefined;
  // Require three distinct pairs, even on pages with closely spaced rows.
  const left = segments.filter(segment => segment.side === 'left').sort((a, b) => a.y - b.y);
  const right = segments.filter(segment => segment.side === 'right').sort((a, b) => a.y - b.y);
  let paired = 0;
  let index = 0;
  for (const segment of left) {
    while (index < right.length && right[index].y < segment.y - 12) index++;
    if (index >= right.length) break;
    if (right[index].y > segment.y + 12) continue;
    index++;
    paired++;
    if (paired === 3) return switches[0].index;
  }
  return undefined;
}

async function textItems(page: PDFPageProxy, remaining: number, signal: AbortSignal) {
  const reader = page.streamTextContent().getReader();
  const items: TextContent['items'] = [];
  try {
    for (;;) {
      signal.throwIfAborted();
      const { value, done } = await reader.read();
      if (done) return items;
      for (const item of (value as TextContent).items) {
        if ('str' in item) remaining -= item.str.length;
        if (remaining < 0 || items.length >= maxPageItems) {
          throw new ReaderError('This PDF contains too much text or complex formatting. Try a shorter copy.');
        }
        items.push(item);
      }
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
}

export async function readFile(file: File, signal: AbortSignal): Promise<ResumeDocument> {
  const data = new Uint8Array(await file.arrayBuffer());
  signal.throwIfAborted();
  if (!new TextDecoder().decode(data.subarray(0, 1024)).includes('%PDF-')) {
    throw new ReaderError('This file does not look like a PDF. Choose a PDF or paste the résumé text.');
  }
  const port = new InlinePdfWorker();
  const worker = PDFWorker.create({ port, verbosity: VerbosityLevel.ERRORS });
  const task = getDocument({ data, worker, verbosity: VerbosityLevel.ERRORS, disableFontFace: true, useWorkerFetch: false, useWasm: false });
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cancel: (() => void) | undefined;
  let failed = false;
  const interrupted = new Promise<never>((_, reject) => {
    cancel = () => reject(signal.reason);
    signal.addEventListener('abort', cancel, { once: true });
    timer = setTimeout(() => reject(new ReaderError('This PDF took too long to read. Try a simpler PDF or paste the text.')), 12_000);
  });
  const extraction = async (): Promise<ResumeDocument> => {
    const pdf = await task.promise;
    if (pdf.numPages > maxPages) throw new ReaderError('Choose a PDF with 20 pages or fewer.');
    const findings: Finding[] = [];
    const lines: ResumeLine[] = [];
    const unreadable: number[] = [];
    let characters = 0;
    for (let number = 1; number <= pdf.numPages; number++) {
      signal.throwIfAborted();
      let page: PDFPageProxy | undefined;
      try {
        page = await pdf.getPage(number);
        const viewport = page.getViewport({ scale: 1 });
        const items = await textItems(page, maxResumeCharacters - characters, signal);
        const extracted = pageLines(items, number, (x, y) => viewport.convertToViewportPoint(x, y));
        if (!extracted.some(line => hasReadableText(line.text))) unreadable.push(number);
        const columnLine = interleavedColumns(extracted, viewport.width);
        if (columnLine !== undefined && !findings.some(finding => finding.code === 'reading-order')) {
          findings.push({
            code: 'reading-order', label: 'Possible reading-order issue',
            detail: `Text may alternate between columns on page ${number}. Read the extracted lines in order to check.`,
            line: lines.length + columnLine,
          });
        }
        for (const line of extracted) {
          characters += line.text.length + 1;
          if (characters > maxResumeCharacters) throw new ReaderError('This PDF contains too much text. Try a shorter copy.');
          lines.push(line);
        }
      } catch (error) {
        if (signal.aborted || error instanceof ReaderError) throw error;
        unreadable.push(number);
      } finally {
        page?.cleanup();
      }
    }
    const partial = unreadable.length > 0 && unreadable.length < pdf.numPages;
    if (partial) findings.push({
      code: 'partial', label: 'Some PDF pages had no readable text',
      detail: `Check pages ${unreadable.join(', ')} in the original. Coverage uses the extracted pages.`,
    });
    if (unreadable.length === pdf.numPages) findings.push({
      code: 'unreadable', label: 'No readable PDF text',
      detail: 'An image-only scan may have no text layer. Export a text-based PDF or paste your résumé.',
    });
    return { format: 'pdf', lines, findings, partial };
  };
  try {
    return await Promise.race([extraction(), interrupted]);
  } catch (error) {
    failed = true;
    if (error instanceof PasswordException) {
      throw new ReaderError('This PDF is password protected. Use an unlocked copy or paste the résumé text.');
    }
    throw error;
  } finally {
    clearTimeout(timer);
    if (cancel) signal.removeEventListener('abort', cancel);
    const cleanup = task.destroy().catch(() => {}).finally(() => { worker.destroy(); port.terminate(); });
    if (failed) {
      // A failed or timed-out worker may never acknowledge destruction.
      worker.destroy();
      port.terminate();
    } else await cleanup;
  }
}
