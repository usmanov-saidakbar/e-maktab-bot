// Joins a student's photos and PDFs, in the order sent, into one PDF.
import { readFile } from 'node:fs/promises';
import { PDFDocument } from 'pdf-lib';
import { fullPath } from './files.js';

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
        out.addPage([width, height]).drawImage(image, { x: 0, y: 0, width, height });
      }
    } catch (err) {
      console.error(`pdf: skipped ${file.name}: ${err.message}`);
    }
  }
  return out.getPageCount() ? Buffer.from(await out.save()) : null;
}
