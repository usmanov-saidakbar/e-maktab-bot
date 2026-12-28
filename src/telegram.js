// Minimal Telegram Bot API client: calls, file up/download, long polling and a rate-limited send queue.
import { readFile } from 'node:fs/promises';
import { config } from './config.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const retryOptions = { callMs: 1000, queueMs: 15_000, queueTries: 20 }; // the queue waits out ~5 minutes

// No code: the request never reached Telegram. A timeout has one, and is not repeated: it may have been delivered.
const isTemporary = (err) => !err.code || err.code >= 500;

export async function api(method, params = {}, { signal } = {}) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await call(method, params, signal);
    } catch (err) {
      if (signal || attempt >= 3 || !isTemporary(err)) throw err;
      await sleep(retryOptions.callMs * attempt);
    }
  }
}

async function call(method, params, signal) {
  const url = `${config.telegramApi}/bot${config.botToken}/${method}`;
  for (let attempt = 0; ; attempt++) {
    let body;
    let headers;
    if (params instanceof FormData) body = params;
    else {
      body = JSON.stringify(params);
      headers = { 'content-type': 'application/json' };
    }
    const res = await fetch(url, { method: 'POST', body, headers, signal: signal ?? AbortSignal.timeout(120_000) });
    const json = await res.json().catch(() => ({ error_code: res.status, description: 'not a Telegram answer' }));
    if (json.ok) return json.result;
    if (json.error_code === 429 && attempt < 4) {
      await sleep(((json.parameters?.retry_after ?? 1) + 0.5) * 1000);
      continue;
    }
    const err = new Error(`Telegram ${method}: ${json.description}`);
    err.code = json.error_code;
    throw err;
  }
}

export const send = (chatId, text, extra = {}) =>
  api('sendMessage', { chat_id: chatId, text, link_preview_options: { is_disabled: true }, ...extra });

/** Sends a stored file. Returns Telegram's file_id so the next student doesn't need a new upload. */
export async function sendFile(chatId, { filePath, name, fileId }) {
  if (fileId) {
    await api('sendDocument', { chat_id: chatId, document: fileId });
    return fileId;
  }
  const form = new FormData();
  form.set('chat_id', String(chatId));
  form.set('document', new Blob([await readFile(filePath)]), name);
  form.set('disable_content_type_detection', 'true'); // otherwise audio and video come back without a document id
  const msg = await api('sendDocument', form);
  return msg.document?.file_id;
}

/** Sends a picture from disk; returns its file_id when Telegram gives one. */
export async function sendPhoto(chatId, { filePath, fileId, caption }) {
  if (fileId) {
    await api('sendPhoto', { chat_id: chatId, photo: fileId, caption });
    return fileId;
  }
  const form = new FormData();
  form.set('chat_id', String(chatId));
  form.set('caption', caption);
  form.set('photo', new Blob([await readFile(filePath)]), 'chortoq.png');
  const msg = await api('sendPhoto', form);
  return msg.photo?.at(-1)?.file_id;
}

export async function downloadFile(fileId) {
  const file = await api('getFile', { file_id: fileId });
  const res = await fetch(`${config.telegramApi}/file/bot${config.botToken}/${file.file_path}`, {
    signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok) throw new Error(`Telegram file download failed: ${res.status}`);
  return { buffer: Buffer.from(await res.arrayBuffer()), filePath: file.file_path };
}

// Mass messages go through one queue, ~20 per second, so Telegram doesn't throttle the bot.
let queue = Promise.resolve();
let waiting = 0;

async function deliver(job) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await job();
    } catch (err) {
      if (err.code === 403) return; // the student blocked the bot; nothing to do
      if (!isTemporary(err) || attempt >= retryOptions.queueTries) return console.error('not delivered:', err.message);
      await sleep(retryOptions.queueMs);
    }
  }
}

/** One job = one message, so a retry never repeats a message that already arrived. */
export function enqueue(job) {
  waiting++;
  queue = queue.then(() => deliver(job)).then(() => sleep(50)).finally(() => waiting--);
  return queue;
}
export const flushQueue = () => queue;
export const queueLength = () => waiting;

export async function startPolling(handle, signal) {
  let offset = 0;
  const chains = new Map(); // one chat at a time, different chats in parallel
  while (!signal.aborted) {
    try {
      const updates = await api(
        'getUpdates',
        { offset, timeout: 30, allowed_updates: ['message', 'callback_query'] },
        { signal: AbortSignal.any([signal, AbortSignal.timeout(45_000)]) },
      );
      const batch = [];
      for (const update of updates) {
        offset = update.update_id + 1;
        const key = update.message?.chat.id ?? update.callback_query?.from.id;
        const next = (chains.get(key) ?? Promise.resolve())
          .then(() => handle(update))
          .catch((err) => console.error('update failed:', err));
        chains.set(key, next);
        batch.push(next);
      }
      // Finish saving files before Telegram is told (via offset) that we have them.
      await Promise.all(batch);
      chains.clear();
    } catch (err) {
      if (signal.aborted) break;
      console.error('polling:', err.message);
      await sleep(3000);
    }
  }
}
