// Joins a student's photos and PDFs, in the order sent, into one PDF.
import { readFile } from 'node:fs/promises';
import { PDFDocument, degrees } from 'pdf-lib';
import { fullPath } from './files.js';

/** Phones store a photo lying on its side plus a note on how to turn it; a PDF ignores that note. */
export function jpegRotation(b) {
  try {
    for (let p = 2; b[p] === 0xff && b[p + 1] !== 0xda; p += 2 + b.readUInt16BE(p + 2)) {
      if (b[p + 1] !== 0xe1 || b.toString('latin1', p + 4, p + 8) !== 'Exif') continue;
      const start = p + 10;
      const little = b.toString('latin1', start, start + 2) === 'II';
      const u16 = (at) => (little ? b.readUInt16LE(at) : b.readUInt16BE(at));
      const list = start + (little ? b.readUInt32LE(start + 4) : b.readUInt32BE(start + 4));
      for (let i = 0; i < u16(list); i++) {
        const entry = list + 2 + i * 12;
        if (u16(entry) === 0x0112) return { 3: 180, 6: 90, 8: 270 }[u16(entry + 8)] ?? 0;
      }
      return 0;
    }
  } catch { /* a damaged header: leave the photo as it is */ }
  return 0;
}

export async function mergeToPdf(files) {
  const out = await PDFDocument.create();
  for (const file of files) {
    try {
      const bytes = await readFile(fullPath(file.path));
      // Go by the content, not the name: phones and chat apps mislabel files.
      const kind = bytes.subarray(0, 4).toString('latin1');
      if (kind === '%PDF') {
        const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
        for (const page of await out.copyPages(src, src.getPageIndices())) out.addPage(page);
      } else if (kind === '\x89PNG' || kind.startsWith('\xFF\xD8')) {
        const image = kind === '\x89PNG' ? await out.embedPng(bytes) : await out.embedJpg(bytes);
        const scale = Math.min(1, 1200 / Math.max(image.width, image.height));
        const { width, height } = image.scale(scale);
        const page = out.addPage([width, height]);
        page.drawImage(image, { x: 0, y: 0, width, height });
        if (kind !== '\x89PNG') page.setRotation(degrees(jpegRotation(bytes)));
      }
    } catch (err) {
      console.error(`pdf: skipped ${file.name}: ${err.message}`);
    }
  }
  return out.getPageCount() ? Buffer.from(await out.save()) : null;
}
