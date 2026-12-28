// End to end against a fake Telegram: nothing leaves this computer.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { PDFDocument, StandardFonts } from 'pdf-lib';

const dataDir = mkdtempSync(path.join(os.tmpdir(), 'school-bot-test-'));
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpVHwAAAABJRU5ErkJggg==', 'base64');

const sent = []; // everything the bot sent: {method, ...params}
const telegramFiles = new Map();
let networkDown = 0; // how many of the next requests never get an answer
const fake = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  if (networkDown > 0) { networkDown--; return req.socket.destroy(); }
  const body = Buffer.concat(chunks);
  if (req.url.startsWith('/file/')) return res.end(telegramFiles.get(req.url.split('/').pop()) ?? PNG);
  const method = req.url.split('/').pop();
  let params = {};
  if (req.headers['content-type']?.startsWith('application/json')) params = JSON.parse(body);
  else if (body.length) {
    const form = await new Response(body, { headers: { 'content-type': req.headers['content-type'] } }).formData();
    params = Object.fromEntries([...form].map(([k, v]) => [k, typeof v === 'string' ? v : { name: v.name, size: v.size }]));
  }
  sent.push({ method, ...params });
  const result = method === 'getFile' ? { file_path: `x/${params.file_id}` }
    : method === 'sendDocument' ? { document: { file_id: `tg-${sent.length}` } }
    : method === 'getMe' ? { username: 'test_bot' } : { message_id: sent.length };
  res.end(JSON.stringify({ ok: true, result }));
});

let base, server, bot, quiz, database, telegram;

before(async () => {
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  Object.assign(process.env, {
    NO_ENV_FILE: '1', BOT_TOKEN: 'test', ADMIN_PASSWORD: 'root-password', DATA_DIR: dataDir,
    TELEGRAM_API: `http://127.0.0.1:${fake.address().port}`, PUBLIC_URL: 'http://school.test',
  });
  const { syncRootAccount } = await import('../src/auth.js');
  const { createApp } = await import('../src/app.js');
  bot = await import('../src/bot.js');
  quiz = await import('../src/quiz.js');
  database = await import('../src/db.js');
  telegram = await import('../src/telegram.js');
  bot.botOptions.replyDelayMs = 20;
  if (telegram.retryOptions) Object.assign(telegram.retryOptions, { callMs: 1, queueMs: 5 });
  syncRootAccount();
  server = createApp().listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server.close();
  fake.close();
  server.closeAllConnections();
  fake.closeAllConnections();
  rmSync(dataDir, { recursive: true, force: true });
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const settle = async () => { await sleep(80); await telegram.flushQueue(); };
const textsTo = (chat, from = 0) => sent.slice(from).filter((m) => String(m.chat_id) === String(chat)).map((m) => m.text ?? m.method);

let updateId = 0;
/** Sends a message as a user and returns its message_id. */
const say = async (id, extra) => {
  const messageId = ++updateId;
  await bot.handleUpdate({ update_id: messageId, message: { message_id: messageId, chat: { id, type: 'private' }, from: { id }, ...extra } });
  return messageId;
};
const press = (id, data) => bot.handleUpdate({ update_id: ++updateId, callback_query: { id: String(updateId), from: { id }, data } });
const photo = (id, key) => say(id, { photo: [{ file_id: key, file_unique_id: key, file_size: 100 }] });

async function web(cookie, url, { method = 'GET', body, raw } = {}) {
  const isForm = body instanceof FormData;
  const res = await fetch(base + url, {
    method,
    headers: { ...(cookie && { cookie }), ...(body && !isForm && { 'content-type': 'application/json' }) },
    body: isForm ? body : body && JSON.stringify(body),
  });
  if (raw) return res;
  return { status: res.status, ...{ data: await res.json() } };
}
const signIn = async (username, password) => {
  const res = await web(null, '/api/admin/login', { method: 'POST', body: { username, password }, raw: true });
  assert.equal(res.status, 200);
  return res.headers.get('set-cookie').split(';')[0];
};

const STUDENT5 = 501;
const STUDENT7 = 701;
let root, teacher, class5, class7, math, physics, homeworkId, testId;

async function register(id, phone, name, classId) {
  await say(id, { text: '/start' });
  await say(id, { contact: { user_id: id, phone_number: phone } });
  await say(id, { text: name });
  await press(id, `class:${classId}`);
}

test('root creates a teacher limited to math in grade 5', async () => {
  root = await signIn('admin', 'root-password');
  const me = (await web(root, '/api/admin/me')).data;
  [class5, class7] = ['5', '7'].map((n) => me.classes.find((c) => c.name === n).id);
  [math, physics] = ['Matematika', 'Fizika'].map((n) => me.subjects.find((s) => s.name === n).id);
  const made = await web(root, '/api/admin/teachers', {
    method: 'POST',
    body: { name: 'Dilnoza Karimova', username: 'dilnoza', password: 'teacher-pass', access: [{ class_id: class5, subject_id: math }] },
  });
  assert.equal(made.status, 200);
  teacher = await signIn('dilnoza', 'teacher-pass');
  assert.deepEqual((await web(teacher, '/api/admin/me')).data.classes.map((c) => c.name), ['5']);
  assert.equal((await web(teacher, '/api/admin/teachers')).status, 403);
  assert.equal((await web(null, '/api/admin/students')).status, 401);
});

test('students register in Telegram with their own phone, name and class', async () => {
  await say(STUDENT5, { text: '/start' });
  await say(STUDENT5, { contact: { user_id: 999, phone_number: '+998901112233' } }); // someone else's contact
  assert.match(textsTo(STUDENT5).at(-2), /o‘zingizning raqamingizni/);
  await say(STUDENT5, { contact: { user_id: STUDENT5, phone_number: '998901112233' } });
  await say(STUDENT5, { text: 'Ali Valiyev' });
  await press(STUDENT5, `class:${class5}`);
  assert.match(textsTo(STUDENT5).at(-1), /Ro‘yxatdan o‘tdingiz: Ali Valiyev, 5-sinf/);
  await register(STUDENT7, '+998907654321', 'Lola Karimova', class7);

  const names = async (cookie) => (await web(cookie, '/api/admin/students')).data.map((s) => s.name).sort();
  assert.deepEqual(await names(teacher), ['Ali Valiyev']);
  assert.deepEqual(await names(root), ['Ali Valiyev', 'Lola Karimova']);
});

test('a student the teacher added is recognised by phone number', async () => {
  const added = await web(teacher, '/api/admin/students', { method: 'POST', body: { name: 'Bek Toshev', phone: '90 555 00 11', class_id: class5 } });
  assert.equal(added.status, 200);
  await say(502, { text: '/start' });
  await say(502, { contact: { user_id: 502, phone_number: '+998905550011' } });
  assert.match(textsTo(502).at(-1), /Bek Toshev, 5-sinf/);
});

test('homework reaches only the chosen class, within the teacher’s rights', async () => {
  const form = (classId, subjectId) => {
    const body = new FormData();
    body.set('title', 'Kasrlar');
    body.set('subject_id', subjectId);
    body.append('class_ids', classId);
    body.append('files', new Blob(['%PDF-1.4']), 'вазифа.pdf');
    return body;
  };
  assert.equal((await web(teacher, '/api/admin/homework', { method: 'POST', body: form(class7, math) })).status, 403);
  assert.equal((await web(teacher, '/api/admin/homework', { method: 'POST', body: form(class5, physics) })).status, 403);
  const from = sent.length;
  const made = await web(teacher, '/api/admin/homework', { method: 'POST', body: form(class5, math) });
  assert.equal(made.data.notified, 2);
  homeworkId = made.data.id;
  await settle();
  assert.ok(sent.slice(from).some((m) => m.method === 'sendDocument' && m.chat_id === String(STUDENT5) && m.document.name === 'вазифа.pdf'));
  assert.deepEqual(textsTo(STUDENT7, from), []);
  assert.ok(textsTo(STUDENT5, from).some((x) => x.includes('⏰ Muddat: belgilanmagan')));
});

test('the message carries the deadline when there is one', async () => {
  const from = sent.length;
  const due = new Date(Date.now() + 3 * 86_400_000).toISOString();
  const made = await web(teacher, '/api/admin/homework', {
    method: 'POST', body: { title: 'Muddatli', description: 'x', subject_id: math, due_at: due, class_ids: [class5] },
  });
  await settle();
  assert.match(textsTo(STUDENT5, from).join('\n'), /⏰ Muddat: \d\d\.\d\d\.\d{4}, \d\d:\d\d/);
  await web(teacher, `/api/admin/homework/${made.data.id}`, { method: 'DELETE' });
});

test('photos and files sent one by one become one answer', async () => {
  const pdf = await PDFDocument.create();
  pdf.addPage([200, 200]);
  telegramFiles.set('doc1', Buffer.from(await pdf.save()));

  await press(STUDENT5, `collect:${homeworkId}`);
  const from = sent.length;
  await photo(STUDENT5, 'p1');
  await photo(STUDENT5, 'p2');
  await photo(STUDENT5, 'p2'); // the same photo twice
  await say(STUDENT5, { document: { file_id: 'doc1', file_unique_id: 'doc1', file_size: 500, file_name: 'javob.pdf' } });
  await settle();
  assert.equal(textsTo(STUDENT5, from).filter((x) => /Saqlandi/.test(x)).length, 1, 'one reply, not one per file');
  await say(STUDENT5, { text: '✅ Tayyor' });
  assert.match(textsTo(STUDENT5).at(-1), /topshirildi\. Fayllar: 3/);

  const detail = (await web(teacher, `/api/admin/homework/${homeworkId}`)).data;
  const row = detail.students.find((s) => s.name === 'Ali Valiyev');
  assert.equal(row.status, 'submitted');
  assert.equal(row.files.length, 3);
  const merged = await web(teacher, `/api/admin/submissions/${row.submission_id}/pdf`, { raw: true });
  assert.equal((await PDFDocument.load(await merged.arrayBuffer())).getPageCount(), 3);

  const graded = await web(teacher, `/api/admin/submissions/${row.submission_id}`, { method: 'PATCH', body: { grade: 5, comment: 'Barakalla' } });
  assert.equal(graded.status, 200);
  await settle();
  assert.match(textsTo(STUDENT5).at(-1), /baholandi: 5\nIzoh: Barakalla/);
  await press(STUDENT5, `collect:${homeworkId}`);
  assert.match(textsTo(STUDENT5).at(-1), /allaqachon baholangan/);
});

test('a photo sent before choosing homework is kept and attached after', async () => {
  await photo(502, 'early');
  await settle();
  assert.match(textsTo(502).at(-1), /qaysi vazifa uchun/);
  await press(502, `pick:${homeworkId}`);
  assert.match(textsTo(502).at(-1), /Jami fayllar: 1/);
  await say(502, { text: '✅ Tayyor' });
});

test('test import: plain text with an answer key, and Word automatic lists', async () => {
  const { parseTest, extractText } = await import('../src/testimport.js');
  const keyed = parseTest('1. 2+2?\nA) 3\nB) 4\n\n2. Poytaxt?\n\nJavoblar:\n1-B, 2. Toshkent');
  assert.deepEqual(keyed.questions.map((q) => [q.type, q.correct]), [['single', [1]], ['text', ['Toshkent']]]);

  const cyrillic = parseTest('1. Сколько? (2 балла)\nА) 1\nБ) 2\nВ) 3\nОтвет: В\n');
  assert.deepEqual([cyrillic.questions[0].correct, cyrillic.questions[0].points], [[2], 2]);

  const p = (text, level) => `<w:p><w:pPr><w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>${text}</w:t></w:r></w:p>`;
  const zip = new JSZip();
  zip.file('word/document.xml', `<w:document><w:body>${p('Juft sonni tanlang', 0)}${p('3', 1)}${p('*4', 1)}</w:body></w:document>`);
  zip.file('word/numbering.xml', '<w:numbering><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl><w:lvl w:ilvl="1"><w:numFmt w:val="upperLetter"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>');
  const listed = parseTest((await extractText(await zip.generateAsync({ type: 'nodebuffer' }), 'a.docx')).replace('B) *4', '*B) 4'));
  assert.equal(listed.questions.length, 1);
  assert.deepEqual(listed.questions[0].options, ['3', '4']);
  assert.deepEqual(listed.questions[0].correct, [1], 'a * typed inside a Word list still marks the answer');

  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage();
  ['1. Pick', 'A) no', '*B) yes'].forEach((line, i) => page.drawText(line, { x: 50, y: 700 - 20 * i, size: 12, font }));
  const fromPdf = parseTest(await extractText(Buffer.from(await doc.save()), 'a.pdf'));
  assert.deepEqual(fromPdf.questions[0].correct, [1]);
});

test('upload a test document, send it, solve it from the link, see the result', async () => {
  const template = await (await web(teacher, '/api/admin/tests/template.docx', { raw: true })).arrayBuffer();
  const body = new FormData();
  body.set('file', new Blob([template]), 'test.docx');
  const imported = await web(teacher, '/api/admin/tests/import', { method: 'POST', body });
  assert.equal(imported.data.questions.length, 3);
  assert.deepEqual(imported.data.problems, []);

  testId = (await web(teacher, '/api/admin/tests', {
    method: 'POST', body: { title: imported.data.title, subject_id: math, time_limit_min: 30, questions: imported.data.questions },
  })).data.id;
  assert.equal((await web(teacher, `/api/admin/tests/${testId}/send`, { method: 'POST', body: { class_ids: [class7] } })).status, 403);
  const from = sent.length;
  assert.equal((await web(teacher, `/api/admin/tests/${testId}/send`, { method: 'POST', body: { class_ids: [class5] } })).data.notified, 2);
  await settle();
  const message = sent.slice(from).find((m) => m.chat_id === STUDENT5 && m.reply_markup?.inline_keyboard);
  const link = message.reply_markup.inline_keyboard[0][0].url;
  const api = `/api/t/${link.split('/').pop()}`;

  const ready = (await web(null, api)).data;
  assert.equal(ready.status, 'ready');
  assert.equal(ready.student, 'Ali Valiyev', 'the link identifies the student');
  assert.equal(ready.questions, undefined);
  const running = (await web(null, `${api}/start`, { method: 'POST' })).data;
  assert.ok(running.seconds_left > 1700);
  assert.doesNotMatch(JSON.stringify(running), /correct/);

  const [q1, q2, q3] = running.questions;
  await web(null, `${api}/answers`, { method: 'PUT', body: { answers: { [q1.id]: [1] } } });
  const done = (await web(null, `${api}/finish`, { method: 'POST', body: { answers: { [q1.id]: [1], [q2.id]: [0, 2], [q3.id]: 'toshkentt' } } })).data;
  assert.deepEqual(done.result, { score: 3, max: 4 });
  assert.equal((await web(null, `${api}/answers`, { method: 'PUT', body: { answers: {} } })).status, 409);
  await settle();
  assert.match(textsTo(STUDENT5).at(-1), /Natija: 3\/4/);

  const results = (await web(teacher, `/api/admin/tests/${testId}/results`)).data;
  const row = results.students.find((s) => s.name === 'Ali Valiyev');
  assert.equal(row.score, 3);
  await web(teacher, `/api/admin/attempts/${row.attempt_id}/points`, { method: 'POST', body: { question_id: q3.id, points: 1 } });
  assert.equal((await web(teacher, `/api/admin/tests/${testId}/results`)).data.students.find((s) => s.name === 'Ali Valiyev').score, 4);
  const csv = await (await web(teacher, `/api/admin/tests/${testId}/results.csv`, { raw: true })).text();
  assert.match(csv, /Ali Valiyev;5;4;4;100;/, 'semicolons: Excel with Uzbek or Russian settings splits the columns');

  const stats = (await web(teacher, '/api/admin/students')).data.find((s) => s.name === 'Ali Valiyev');
  assert.deepEqual([stats.submitted, stats.assigned, stats.avg_grade, stats.avg_test], [1, 1, 5, 100]);
});

test('an unfinished test closes itself when time runs out', async () => {
  const attempt = database.get('SELECT * FROM attempts WHERE student_id=(SELECT id FROM students WHERE tg_id=502)');
  database.run('UPDATE attempts SET started_at=? WHERE id=?', new Date(Date.now() - 3600_000).toISOString(), attempt.id);
  const closed = [];
  quiz.finishExpired((a) => closed.push(a.id));
  assert.deepEqual(closed, [attempt.id]);
});

test('teachers cannot see each other’s work', async () => {
  await web(root, '/api/admin/teachers', {
    method: 'POST', body: { name: 'Sardor Aliyev', username: 'sardor', password: 'teacher-pass', access: [{ class_id: class5, subject_id: physics }] },
  });
  const other = await signIn('sardor', 'teacher-pass');
  assert.deepEqual((await web(other, '/api/admin/homework')).data, []);
  assert.equal((await web(other, `/api/admin/homework/${homeworkId}`)).status, 404);
  assert.equal((await web(other, `/api/admin/tests/${testId}`)).status, 404);
  assert.equal((await web(other, '/api/admin/files/submission/1', { raw: true })).status, 404);
  const ali = (await web(other, '/api/admin/students')).data.find((s) => s.name === 'Ali Valiyev');
  assert.equal(ali.assigned, 0, 'another teacher’s homework is not counted');
  assert.equal((await web(root, '/api/admin/homework')).data.length, 1);
});

test('answering a homework that was just deleted gets a clear reply', async () => {
  const body = new FormData();
  body.set('title', 'Vaqtinchalik');
  body.set('subject_id', math);
  body.set('description', 'x');
  body.append('class_ids', class5);
  const { id } = (await web(teacher, '/api/admin/homework', { method: 'POST', body })).data;
  await press(STUDENT5, `collect:${id}`);
  await web(teacher, `/api/admin/homework/${id}`, { method: 'DELETE' });
  await photo(STUDENT5, 'late-photo');
  assert.match(textsTo(STUDENT5).at(-1), /o‘chirilgan/);
});

test('delete takes back only the last thing, and removes it from the chat', async () => {
  const body = new FormData();
  body.set('title', 'O‘chirish sinovi');
  body.set('subject_id', math);
  body.set('description', 'x');
  body.append('class_ids', class5);
  const { id } = (await web(teacher, '/api/admin/homework', { method: 'POST', body })).data;
  const mine = async () => (await web(teacher, `/api/admin/homework/${id}`)).data.students.find((s) => s.name === 'Ali Valiyev');
  const deletedMessages = (from) => sent.slice(from).filter((m) => m.method === 'deleteMessage').map((m) => m.message_id);
  const undo = async (label = '🗑 Oxirgisini o‘chirish') => {
    const from = sent.length;
    await say(STUDENT5, { text: label });
    return deletedMessages(from);
  };

  const early = await photo(STUDENT5, 'a'); // before choosing the homework
  await press(STUDENT5, `pick:${id}`);
  const second = await photo(STUDENT5, 'b');
  const note = await say(STUDENT5, { text: 'ikkinchi betga qarang' });

  assert.deepEqual(await undo(), [note]);
  assert.equal((await mine()).note, '');
  assert.equal((await mine()).files.length, 2);

  assert.deepEqual(await undo('🗑 O‘chirish'), [second], 'the old button label still works');
  assert.equal((await mine()).files.length, 1);

  const again = await photo(STUDENT5, 'a'); // the same photo sent twice
  assert.deepEqual(await undo(), [again]);
  assert.equal((await mine()).files.length, 1, 'the first copy stays');

  assert.deepEqual(await undo(), [early]);
  assert.equal((await mine()).files.length, 0);
  assert.equal((await mine()).status, 'draft');

  assert.deepEqual(await undo(), []);
  assert.match(textsTo(STUDENT5).at(-1), /O‘chiradigan narsa yo‘q/);
  await say(STUDENT5, { text: '⬅️ Orqaga' });
});

for (const mode of ['legacy', 'auto']) {
  test(`Claude connection (${mode} protocol): create a test and send it to grade 5`, async () => {
    const { Client, StreamableHTTPClientTransport } = await import('@modelcontextprotocol/client');
    const { token } = (await web(teacher, '/api/admin/token', { method: 'POST' })).data;
    assert.equal((await web(null, '/mcp', { method: 'POST', body: {} })).status, 401);

    const client = new Client({ name: 'test', version: '1' }, { versionNegotiation: { mode } });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
    const call = async (name, args = {}) => {
      const r = await client.callTool({ name, arguments: args });
      return { error: r.isError, text: r.content[0].text };
    };
    assert.ok((await client.listTools()).tools.length >= 10);
    assert.deepEqual(JSON.parse((await call('get_my_info')).text).subjects, [{ subject: 'Matematika', classes: ['5'] }]);

    const args = {
      title: 'Claude testi', subject: 'matematika', send_to_classes: ['5-sinf'],
      questions: [{ text: '1+1?', options: [{ text: '2', correct: true }, { text: '3', correct: false }] }, { text: 'Pi?', accepted_answers: ['3,14'] }],
    };
    const from = sent.length;
    const made = JSON.parse((await call('create_test', args)).text);
    assert.equal(made.students_notified, 2);
    await settle();
    assert.ok(textsTo(STUDENT5, from).some((x) => /Claude testi/.test(x)));
    assert.match((await call('create_test', { ...args, send_to_classes: ['7'] })).text, /unknown_class/);
    assert.equal((await call('create_test', { ...args, subject: 'Fizika' })).error, true);
    await client.close();

    // The same key in the address, for clients that cannot send headers.
    const byUrl = new Client({ name: 'test', version: '1' });
    await byUrl.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp/${token}`)));
    assert.ok((await byUrl.listTools()).tools.length >= 10);
    await byUrl.close();

    await web(teacher, '/api/admin/token', { method: 'DELETE' });
    assert.equal((await web(null, `/mcp/${token}`, { method: 'POST', body: {} })).status, 401);
  });
}

// ---- Faults found in the audit of December 2026 ----

const newHomework = async (extra = {}) => {
  const body = new FormData();
  for (const [key, value] of Object.entries({ title: 'Sinov', subject_id: math, description: 'x', class_ids: class5, ...extra })) body.set(key, value);
  return web(teacher, '/api/admin/homework', { method: 'POST', body });
};
const newTest = async (questions) =>
  (await web(teacher, '/api/admin/tests', { method: 'POST', body: { title: 'Sinov testi', subject_id: math, questions } })).data.id;
const sendTo5 = (id, due_at) => web(teacher, `/api/admin/tests/${id}/send`, { method: 'POST', body: { class_ids: [class5], due_at } });
const ONE = [{ type: 'single', text: '1+1?', options: ['2', '3'], correct: [0], points: 1 }];
const linkOf = (testId, tgId) => `/api/t/${database.get(
  'SELECT token FROM attempts WHERE test_id=? AND student_id=(SELECT id FROM students WHERE tg_id=?)', testId, tgId).token}`;

test('buttons of a deleted homework still answer the student', async () => {
  const { id } = (await newHomework()).data;
  await web(teacher, `/api/admin/homework/${id}`, { method: 'DELETE' });
  for (const action of ['hw', 'collect', 'pick', 'submit']) {
    const from = sent.length;
    await press(STUDENT5, `${action}:${id}`);
    assert.match(textsTo(STUDENT5, from).find((x) => x !== 'answerCallbackQuery') ?? '', /o‘chirilgan/, action);
  }
});

test('leaving an answer without handing it in is said out loud', async () => {
  const { id } = (await newHomework({ title: 'Unutilgan' })).data;
  await settle();
  await press(STUDENT5, `collect:${id}`);
  await photo(STUDENT5, 'forgotten');
  const from = sent.length;
  await say(STUDENT5, { text: '⬅️ Orqaga' });
  await settle();
  assert.match(textsTo(STUDENT5, from).at(-1), /TOPSHIRILMADI/);
  assert.ok(!textsTo(STUDENT5, from).some((x) => /Saqlandi/.test(x)), 'no "press Done" after leaving');
  await press(STUDENT5, `submit:${id}`);
  assert.match(textsTo(STUDENT5).at(-1), /topshirildi/);
  const row = (await web(teacher, `/api/admin/homework/${id}`)).data.students.find((s) => s.name === 'Ali Valiyev');
  assert.equal(row.status, 'submitted');
});

test('files sent before choosing a homework survive a look at the menu', async () => {
  const { id } = (await newHomework({ title: 'Kech tanlangan' })).data;
  await settle();
  await photo(STUDENT5, 'kept');
  await say(STUDENT5, { text: '📚 Uy vazifalari' });
  await press(STUDENT5, `pick:${id}`);
  assert.match(textsTo(STUDENT5).at(-1), /Jami fayllar: 1/);
  await say(STUDENT5, { text: '✅ Tayyor' });
});

test('a student who joins later is not blamed for old deadlines', async () => {
  const { id } = (await newHomework({ title: 'Eski vazifa' })).data;
  database.run('UPDATE homework SET due_at=?, created_at=? WHERE id=?', '2026-01-10T00:00:00.000Z', '2026-01-01T00:00:00.000Z', id);
  await register(503, '+998901234500', 'Yangi O‘quvchi', class5);
  const joined = (await web(root, '/api/admin/students')).data.find((s) => s.name === 'Yangi O‘quvchi');
  assert.equal(joined.missed, 0);
  database.run('UPDATE homework SET due_at=? WHERE id=?', new Date(Date.now() - 1000).toISOString(), id);
  database.run("UPDATE students SET class_since='2026-01-01T00:00:00.000Z' WHERE tg_id=503");
  assert.equal((await web(root, '/api/admin/students')).data.find((s) => s.name === 'Yangi O‘quvchi').missed, 1);
  await web(root, `/api/admin/students/${joined.id}`, { method: 'DELETE' });
});

test('a network failure does not lose a message', async () => {
  const from = sent.length;
  networkDown = 7;
  await newHomework({ title: 'Internet uzildi' });
  await settle();
  const arrived = textsTo(STUDENT5, from).filter((x) => /Internet uzildi/.test(x));
  assert.equal(networkDown, 0);
  assert.equal(arrived.length, 1);
});

test('edits to a test that a student has just started are refused, not dropped', async () => {
  const id = await newTest(ONE);
  await sendTo5(id);
  await web(null, `${linkOf(id, STUDENT5)}/start`, { method: 'POST' });
  const saved = await web(teacher, `/api/admin/tests/${id}`, { method: 'PUT', body: { title: 'Sinov testi', subject_id: math, questions: ONE } });
  assert.deepEqual([saved.status, saved.data.error], [409, 'test_locked']);
});

test('saving a test answers with what still needs fixing', async () => {
  const id = await newTest(ONE);
  const put = async (questions) => (await web(teacher, `/api/admin/tests/${id}`, { method: 'PUT', body: { title: 'Sinov testi', subject_id: math, questions } })).data.problems;
  assert.deepEqual((await put([{ ...ONE[0], correct: [] }])).map((p) => p.n), [1]);
  assert.deepEqual(await put(ONE), []);
});

test('sending again counts only students who get the link, and a retake is announced', async () => {
  const id = await newTest([0.1, 0.2].map((points) => ({ ...ONE[0], points })));
  assert.equal((await sendTo5(id)).data.notified, 2);
  const link = linkOf(id, STUDENT5);
  const { questions } = (await web(null, `${link}/start`, { method: 'POST' })).data;
  const done = (await web(null, `${link}/finish`, { method: 'POST', body: { answers: Object.fromEntries(questions.map((q) => [q.id, [0]])) } })).data;
  assert.deepEqual(done.result, { score: 0.3, max: 0.3 });
  assert.equal((await sendTo5(id)).data.notified, 1);

  const attempt = database.get('SELECT id FROM attempts WHERE test_id=? AND finished_at IS NOT NULL', id).id;
  await settle();
  assert.equal((await web(teacher, `/api/admin/attempts/${attempt}/reset`, { method: 'POST' })).data.closed, false);
  await settle();
  assert.match(textsTo(STUDENT5).at(-1), /qayta yechishingiz mumkin/);
  database.run('UPDATE test_classes SET due_at=? WHERE test_id=?', new Date(Date.now() - 1000).toISOString(), id);
  assert.equal((await web(teacher, `/api/admin/attempts/${attempt}/reset`, { method: 'POST' })).data.closed, true, 'the teacher learns the deadline has passed');
});

test('a deadline in the past is refused', async () => {
  assert.equal((await newHomework({ due_at: '2020-01-01T00:00:00Z' })).data.error, 'due_in_past');
});

test('a comment without a grade reaches the student', async () => {
  const { id } = (await newHomework({ title: 'Izohli' })).data;
  await press(STUDENT5, `collect:${id}`);
  await say(STUDENT5, { text: 'javob' });
  await say(STUDENT5, { text: '✅ Tayyor' });
  const row = (await web(teacher, `/api/admin/homework/${id}`)).data.students.find((s) => s.name === 'Ali Valiyev');
  await web(teacher, `/api/admin/submissions/${row.submission_id}`, { method: 'PATCH', body: { grade: null, comment: '2-misolni qayta ishlang' } });
  await settle();
  assert.match(textsTo(STUDENT5).at(-1), /2-misolni qayta ishlang/);
});

test('an answer sent back for fixing can be handed in again', async () => {
  const { id } = (await newHomework({ title: 'Qaytarilgan' })).data;
  const mine = async () => (await web(teacher, `/api/admin/homework/${id}`)).data.students.find((s) => s.name === 'Ali Valiyev');
  await press(STUDENT5, `collect:${id}`);
  await say(STUDENT5, { text: 'birinchi javob' });
  await say(STUDENT5, { text: '✅ Tayyor' });
  const url = `/api/admin/submissions/${(await mine()).submission_id}`;
  assert.equal((await web(teacher, url, { method: 'PATCH', body: { send_back: true } })).data.error, 'comment_required');
  await web(teacher, url, { method: 'PATCH', body: { send_back: true, comment: 'Yechimini ham yozing' } });
  assert.equal((await mine()).status, 'draft', 'no longer waits for the teacher');
  await settle();
  assert.match(textsTo(STUDENT5).at(-1), /Yechimini ham yozing/);
  await press(STUDENT5, `collect:${id}`);
  await say(STUDENT5, { text: 'yechimi' });
  await say(STUDENT5, { text: '✅ Tayyor' });
  assert.deepEqual([(await mine()).status, (await mine()).note], ['submitted', 'birinchi javob\nyechimi']);
});

test('the administrator can change their own name, and students see it', async () => {
  const rename = (cookie, name) => web(cookie, '/api/admin/me', { method: 'PATCH', body: { name } });
  assert.equal((await rename(root, 'ab')).status, 400);
  assert.equal((await rename(root, '  Karim Aliyev ')).status, 200);
  assert.equal((await web(root, '/api/admin/me')).data.name, 'Karim Aliyev');
  const from = sent.length;
  const made = await web(root, '/api/admin/homework', {
    method: 'POST', body: { title: 'Yangi', description: 'x', subject_id: math, class_ids: [class5] },
  });
  await settle();
  assert.ok(textsTo(STUDENT5, from).some((x) => x.includes('O‘qituvchi: Karim Aliyev')));
  await web(root, `/api/admin/homework/${made.data.id}`, { method: 'DELETE' });
});

test('every teacher fills in their own phone and Telegram, and the administrator sees them', async () => {
  const save = (cookie, body) => web(cookie, '/api/admin/me', { method: 'PATCH', body });
  const about = { name: 'Dilnoza Karimova', phone: '90 123 45 67', telegram: 'https://t.me/dilnoza_k' };
  assert.equal((await save(teacher, { ...about, phone: 'abc' })).status, 400);
  assert.equal((await save(teacher, { ...about, telegram: 'ab cd' })).status, 400);
  assert.equal((await save(null, about)).status, 401);
  assert.equal((await save(teacher, about)).status, 200);
  const me = (await web(teacher, '/api/admin/me')).data;
  assert.deepEqual([me.phone, me.telegram], ['+998901234567', 'dilnoza_k']);
  const seen = (await web(root, '/api/admin/teachers')).data.find((x) => x.username === 'dilnoza');
  assert.deepEqual([seen.phone, seen.telegram, seen.password_hash], ['+998901234567', 'dilnoza_k', undefined]);
  assert.equal((await save(teacher, { name: 'Dilnoza Karimova', phone: '', telegram: '' })).status, 200);
  assert.equal((await web(teacher, '/api/admin/me')).data.phone, null);
});

test('guessing one login does not lock out the others', async () => {
  const tryLogin = (username) => web(null, '/api/admin/login', { method: 'POST', body: { username, password: 'wrong' } });
  for (let i = 0; i < 10; i++) assert.equal((await tryLogin('sardor')).status, 401);
  assert.equal((await tryLogin('sardor')).status, 429);
  await signIn('dilnoza', 'teacher-pass');
});

test('broken requests are answered as such, not as server errors', async () => {
  assert.equal((await web(teacher, '/api/admin/password', { method: 'POST' })).status, 400);
  assert.equal((await web(null, '/t/%E0%A4%A', { raw: true })).status, 400);
  const body = new FormData();
  body.set('unexpected', new Blob(['x']), 'x.txt');
  assert.equal((await web(teacher, '/api/admin/homework', { method: 'POST', body })).status, 400);
});

test('a photo taken sideways is turned upright in the PDF', async () => {
  const { jpegRotation } = await import('../src/pdf.js');
  const exif = (orientation) => Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0, 34]), Buffer.from('Exif\0\0MM\0*\0\0\0\x08\0\x01', 'latin1'),
    Buffer.from([0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0, 0xff, 0xda]),
  ]);
  assert.deepEqual([1, 3, 6, 8].map((o) => jpegRotation(exif(o))), [0, 180, 90, 270]);
  assert.equal(jpegRotation(Buffer.from([0xff, 0xd8, 0xff])), 0);
});

test('every text in the panel has an Uzbek translation', async () => {
  const { WORDS } = await import('../public/admin/i18n.js');
  const { readFileSync, readdirSync } = await import('node:fs');
  const read = (dir) => readdirSync(new URL(dir, import.meta.url)).filter((f) => f.endsWith('.js')).map((f) => readFileSync(new URL(dir + f, import.meta.url), 'utf8')).join('\n');
  const used = [...read('../public/admin/').matchAll(/\bT\(\s*'((?:[^'\\]|\\.)+)'/g)].map((m) => m[1]);
  const errors = [...read('../src/').matchAll(/fail\(\d+, '(\w+)'/g)].map((m) => m[1]).filter((c) => !['bad_link', 'blocked', 'not_for_your_class', 'already_finished', 'not_started', 'closed'].includes(c));
  assert.ok(used.length > 100);
  assert.deepEqual([...new Set([...used, ...errors])].filter((k) => !(k in WORDS)), []);
});
