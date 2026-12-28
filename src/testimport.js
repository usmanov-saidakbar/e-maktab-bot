// Turns a .docx / .pdf / .txt test into questions. The expected layout is what the
// "AI prompt" button in the admin panel asks ChatGPT / Claude to produce.
import JSZip from 'jszip';
import path from 'node:path';

const unxml = (s) =>
  s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, '&');

/** Word hides automatic list numbers/letters from the text, so we rebuild them. */
async function docxText(buffer) {
  const zip = await JSZip.loadAsync(buffer);
  const doc = await zip.file('word/document.xml')?.async('string');
  if (!doc) throw new Error('not a docx file');
  const numbering = (await zip.file('word/numbering.xml')?.async('string')) || '';
  const formats = {}; // abstractNumId -> {level: format}
  for (const [, id, body] of numbering.matchAll(/<w:abstractNum [^>]*w:abstractNumId="(\d+)"[^>]*>([\s\S]*?)<\/w:abstractNum>/g)) {
    formats[id] = {};
    for (const [, level, lvl] of body.matchAll(/<w:lvl [^>]*w:ilvl="(\d+)"[^>]*>([\s\S]*?)<\/w:lvl>/g))
      formats[id][level] = /<w:numFmt w:val="(\w+)"/.exec(lvl)?.[1];
  }
  const nums = {}; // numId -> abstractNumId
  for (const [, id, abs] of numbering.matchAll(/<w:num [^>]*w:numId="(\d+)"[^>]*>[\s\S]*?<w:abstractNumId w:val="(\d+)"/g))
    nums[id] = abs;
  const counters = {};
  const lines = [];
  for (const [p] of doc.matchAll(/<w:p[ >/][\s\S]*?(?:<\/w:p>|\/>(?=<w:p[ >/]|<\/w:body>|<\/w:tc>))/g)) {
    let text = '';
    for (const m of p.matchAll(/<(?:w|m):t(?: [^>]*)?>([^<]*)<\/(?:w|m):t>|<w:(br|tab|cr)\b[^>]*\/>/g))
      text += m[2] ? (m[2] === 'tab' ? ' ' : '\n') : unxml(m[1]);
    const numId = /<w:numId w:val="(\d+)"/.exec(p)?.[1];
    if (numId && numId !== '0' && text.trim()) {
      const level = Number(/<w:ilvl w:val="(\d+)"/.exec(p)?.[1] ?? 0);
      const format = formats[nums[numId]]?.[level] || 'decimal';
      const c = (counters[numId] ||= []);
      c[level] = (c[level] || 0) + 1;
      c.length = level + 1; // restart deeper levels
      if (/letter/i.test(format)) text = `${'ABCDEFGHIJ'[(c[level] - 1) % 10]}) ${text}`;
      else if (format === 'bullet') text = `- ${text}`;
      else text = `${c[level]}. ${text}`;
    }
    lines.push(text);
  }
  return lines.join('\n');
}

export async function extractText(buffer, filename) {
  const ext = path.extname(filename).toLowerCase();
  if (ext === '.docx') return docxText(buffer);
  if (ext === '.pdf') {
    const { extractText: pdfText, getDocumentProxy } = await import('unpdf');
    const { text } = await pdfText(await getDocumentProxy(new Uint8Array(buffer)), { mergePages: false });
    return text.join('\n');
  }
  if (ext === '.txt' || ext === '.md') return buffer.toString('utf8');
  throw new Error('unsupported file type');
}

const LOOKALIKE = { A: 'А', B: 'В', C: 'С', E: 'Е' };
const QUESTION = /^(\d{1,3})\s*[.)]\s*(?!\d)(.+)$/;
const OPTION = /^([*+✓✅]\s*)?(?:\(?([A-HА-ЗЕ])\s*[).]|([-•–]))\s+(.+)$/i;
const ANSWER = /^(?:correct answers?|answers?|to['‘’ʻ]?g['‘’ʻ]?ri javob|javob|правильный ответ|ответ)\s*[:\-–—]\s*(.+)$/i;
const KEY_HEADER = /^(?:answer key|answers|javoblar|kalit|ответы|ключ(?: ответов)?)\s*:?$/i;
const TITLE = /^(?:title|test|mavzu|nomi|тема|название)\s*:\s*(.+)$/i;
const POINTS = /\s*[([]\s*(\d+(?:[.,]\d+)?)\s*(?:points?|pts?|ball?|балл?(?:а|ов)?)\s*[)\]]\s*$/i;
const MARKED = /\s*(?:\*|✓|✅|\((?:correct|to['‘’ʻ]?g['‘’ʻ]?ri|верно|правильно)\))\s*$/i;

export function parseTest(source) {
  const questions = [];
  let title = '';
  let q = null;
  let inKey = false;
  const keys = [];

  for (const raw of source.split(/\r?\n/)) {
    const line = raw.replace(/\*\*|__/g, '').replace(/^\s*#{1,6}\s+/, '').replace(/```.*$/, '').trim();
    if (!line) continue;
    let m;
    if (KEY_HEADER.test(line)) { inKey = true; continue; }
    if (inKey) {
      for (const k of line.matchAll(/(\d{1,3})\s*[.)\-–:]\s*([A-HА-ЗЕ](?![\p{L}])(?:\s*,\s*[A-HА-ЗЕ](?![\p{L}]))*|[^,;]+)/giu))
        keys.push([Number(k[1]), k[2].trim()]);
      continue;
    }
    if ((m = TITLE.exec(line)) && !q) { title = m[1].trim(); continue; }
    if ((m = QUESTION.exec(line))) {
      q = { number: Number(m[1]), text: m[2].trim(), labels: [], options: [], correct: [], answer: '', points: 1 };
      questions.push(q);
      continue;
    }
    if (!q) { if (!title) title = line; continue; }
    if ((m = ANSWER.exec(line))) { q.answer = m[1].trim(); continue; }
    if ((m = OPTION.exec(line))) {
      let text = m[4].trim();
      let marked = Boolean(m[1]);
      if (MARKED.test(text)) { marked = true; text = text.replace(MARKED, '').trim(); }
      if (marked) q.correct.push(q.options.length);
      q.labels.push((m[2] || '').toUpperCase());
      q.options.push(text);
      continue;
    }
    // A wrapped line belongs to whatever came last.
    if (q.options.length) q.options[q.options.length - 1] += ` ${line}`;
    else q.text += `\n${line}`;
  }

  for (const [number, answer] of keys) {
    const target = questions.find((x) => x.number === number);
    if (target && !target.answer) target.answer = answer;
  }

  return {
    title,
    questions: questions.map((x) => {
      let text = x.text;
      const p = POINTS.exec(text);
      if (p) { x.points = Number(p[1].replace(',', '.')); text = text.replace(POINTS, ''); }
      if (!x.options.length) {
        return { type: 'text', text, options: [], correct: x.answer ? x.answer.split('|').map((s) => s.trim()) : [], points: x.points };
      }
      if (x.answer && !x.correct.length) {
        for (const part of x.answer.split(/\s*(?:,|;|\bva\b|\band\b|\sи\s)\s*/i)) {
          const letter = /^\(?([A-HА-ЗЕ])(?:[).]|$)/i.exec(part)?.[1]?.toUpperCase();
          let index = letter ? x.labels.indexOf(letter) : -1;
          if (index < 0 && letter) index = x.labels.indexOf(LOOKALIKE[letter]);
          if (index < 0) index = x.options.findIndex((o) => o.toLowerCase() === part.toLowerCase());
          if (index >= 0 && !x.correct.includes(index)) x.correct.push(index);
        }
      }
      return { type: x.correct.length > 1 ? 'multi' : 'single', text, options: x.options, correct: x.correct.sort(), points: x.points };
    }),
  };
}

/** A small example .docx the teacher can download and copy. */
export async function templateDocx() {
  const lines = [
    'Mavzu: Namuna test', '',
    '1. 7 × 8 nechaga teng?', 'A) 54', '*B) 56', 'C) 64', '',
    '2. Qaysi sonlar juft? (2 ball)', '*A) 2', 'B) 3', '*C) 4', '',
    '3. O‘zbekiston poytaxti qaysi shahar?', 'Javob: Toshkent | Tashkent',
  ];
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${lines
    .map((l) => `<w:p><w:r><w:t xml:space="preserve">${esc(l)}</w:t></w:r></w:p>`).join('')}</w:body></w:document>`);
  return zip.generateAsync({ type: 'nodebuffer' });
}
