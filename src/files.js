import { randomBytes } from 'node:crypto';
import { writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { uploadDir } from './config.js';

const MIME = {
  '.pdf': 'application/pdf', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
  '.gif': 'image/gif', '.webp': 'image/webp', '.heic': 'image/heic', '.txt': 'text/plain',
  '.doc': 'application/msword', '.zip': 'application/zip',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

export const mimeOf = (name) => MIME[path.extname(name).toLowerCase()] || 'application/octet-stream';

/** Saves bytes under a random name. The original name is only stored in the database. */
export async function saveFile(buffer, originalName) {
  const ext = path.extname(originalName).toLowerCase().replace(/[^.a-z0-9]/g, '').slice(0, 10);
  const stored = randomBytes(16).toString('hex') + ext;
  await writeFile(path.join(uploadDir, stored), buffer);
  return { path: stored, name: originalName.slice(0, 200), mime: mimeOf(originalName), size: buffer.length };
}

export const fullPath = (stored) => path.join(uploadDir, path.basename(stored));
export const removeFiles = (rows) => Promise.all(rows.map((r) => rm(fullPath(r.path), { force: true })));
