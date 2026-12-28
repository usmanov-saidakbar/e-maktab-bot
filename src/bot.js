// The student side of Telegram: registration, homework, answers and test links.
import path from 'node:path';
import { config, ROOT } from './config.js';
import { all, get, run, insert, now, getSetting, setSetting } from './db.js';
import { api, send, sendPhoto, downloadFile } from './telegram.js';
import { saveFile, removeFiles } from './files.js';
import { t, buttonKey } from './i18n.js';
import { ensureAttempt } from './quiz.js';
import { summaryOf } from './stats.js';
import {
  mainKeyboard, homeworkInfo, homeworkText, sendHomeworkFiles, testUrl, formatDate,
} from './notify.js';

const MAX_DOWNLOAD = 20 * 1024 * 1024; // Telegram's limit for bots

export const botOptions = { replyDelayMs: 1200 };

const loadState = (tgId) => JSON.parse(get('SELECT data FROM bot_state WHERE tg_id=?', tgId)?.data || '{}');
const saveState = (tgId, state) =>
  run('INSERT INTO bot_state(tg_id,data) VALUES(?,?) ON CONFLICT(tg_id) DO UPDATE SET data=excluded.data', tgId, JSON.stringify(state));

const studentByTg = (tgId) =>
  get('SELECT s.*, c.name AS class FROM students s LEFT JOIN classes c ON c.id=s.class_id WHERE s.tg_id=?', tgId);

export function normalizePhone(value) {
  let digits = String(value ?? '').replace(/\D/g, '').replace(/^00/, '');
  if (digits.length === 9) digits = config.countryCode + digits;
  return digits.length >= 10 ? `+${digits}` : null;
}

const inline = (rows) => ({ reply_markup: { inline_keyboard: rows } });
const chunk = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

// Ten photos sent together should get one reply, not ten.
const timers = new Map();
const cancelLater = (chatId) => clearTimeout(timers.get(chatId));
function later(chatId, job) {
  clearTimeout(timers.get(chatId));
  timers.set(chatId, setTimeout(() => {
    timers.delete(chatId);
    job().catch((err) => console.error(err.message));
  }, botOptions.replyDelayMs));
}

export async function handleUpdate(update) {
  if (update.callback_query) return onCallback(update.callback_query);
  const msg = update.message;
  if (!msg || msg.chat.type !== 'private') return;
  const tgId = msg.from.id;
  const student = studentByTg(tgId);
  const state = loadState(tgId);

  if (!student) return msg.text?.startsWith('/start') ? startRegistration(tgId) : onRegistration(msg, state);
  if (student.status === 'blocked') return send(tgId, t('blocked'), { reply_markup: { remove_keyboard: true } });
  if (student.status === 'pending') return send(tgId, t('pending'), { reply_markup: { remove_keyboard: true } });

  // The teacher may have deleted the homework while the student was answering it.
  if (state.collect && !mine(student, state.collect)) {
    saveState(tgId, {});
    return send(tgId, t('homeworkGone'), { reply_markup: mainKeyboard() });
  }

  const file = fileIn(msg);
  if (file) return onFile(student, state, file);

  const key = buttonKey(msg.text);
  if (state.collect) {
    if (key === 'done') return finishCollect(student, state);
    if (key === 'clear') return undoLast(student, state);
    if (key === 'back') return leaveCollect(student, state);
    if (!key && msg.text && !msg.text.startsWith('/')) return addNote(student, state, msg.text, msg.message_id);
    if (!msg.text) return send(tgId, t('notSupported'), { reply_markup: collectKeyboard() }); // a sticker, a location…
  }
  // Files waiting for a homework to be chosen (state.pending) stay: their buttons are still in the chat.
  if (state.collect) return leaveCollect(student, state, key ?? msg.text);
  return openSection(student, key ?? msg.text);
}

function openSection(student, section) {
  if (section === 'homework' || section === '/homework') return showSubjects(student);
  if (section === 'tests' || section === '/tests') return showTests(student);
  if (section === 'profile') return showProfile(student);
  return send(student.tg_id, t('menu'), { reply_markup: mainKeyboard() });
}

function showProfile(student) {
  const s = summaryOf(student);
  return send(student.tg_id, t('profileText', {
    ...student, ...s, grade: s.avg_grade ?? '—', test: s.avg_test === null ? '' : t('testAverage', { n: s.avg_test }),
  }), { reply_markup: mainKeyboard() });
}

// ---- Registration ----

const askPhone = (chatId) =>
  send(chatId, t('askPhone'), {
    reply_markup: { keyboard: [[{ text: t('sharePhone'), request_contact: true }]], resize_keyboard: true, one_time_keyboard: true },
  });

const askClass = (chatId) =>
  send(chatId, t('askClass'),
    inline(chunk(all('SELECT * FROM classes ORDER BY grade, name').map((c) => ({ text: c.name, callback_data: `class:${c.id}` })), 4)));

const LOGO = path.join(ROOT, 'public', 'brand', 'telegram.png');

/** The school logo with a short hello. Never blocks registration if it fails. */
async function greet(chatId) {
  try {
    const fileId = await sendPhoto(chatId, { filePath: LOGO, fileId: getSetting('welcome_photo'), caption: t('welcome') });
    if (fileId) setSetting('welcome_photo', fileId);
  } catch (err) {
    console.error('welcome:', err.message);
    setSetting('welcome_photo', '');
  }
}

async function startRegistration(tgId) {
  saveState(tgId, { step: 'phone' });
  await greet(tgId);
  return askPhone(tgId);
}

async function onRegistration(msg, state) {
  const tgId = msg.from.id;

  if (state.step === 'phone') {
    const contact = msg.contact;
    const phone = contact && contact.user_id === tgId && normalizePhone(contact.phone_number);
    if (!phone) {
      await send(tgId, t('ownPhone'));
      return askPhone(tgId);
    }
    const known = get('SELECT * FROM students WHERE phone=?', phone);
    if (known) {
      // Added by a teacher, or the same number on a new Telegram account.
      run(`UPDATE students SET tg_id=?, username=?, class_since=CASE status WHEN 'invited' THEN ? ELSE class_since END,
           status=CASE status WHEN 'invited' THEN 'active' ELSE status END WHERE id=?`,
        tgId, msg.from.username ?? null, now(), known.id);
      saveState(tgId, {});
      return welcome(tgId);
    }
    saveState(tgId, { step: 'name', phone });
    return send(tgId, t('askName'), { reply_markup: { remove_keyboard: true } });
  }

  if (state.step === 'name') {
    const name = msg.text?.trim().replace(/\s+/g, ' ');
    // Two words made of letters: teachers cannot tell five students called "Ali" apart.
    if (!name || name.length > 80 || !/^\p{L}[\p{L}\p{M}.'‘’ʻʼ`-]*( [\p{L}\p{M}.'‘’ʻʼ`-]+)+$/u.test(name)) return send(tgId, t('badName'));
    saveState(tgId, { ...state, step: 'class', name, username: msg.from.username ?? null });
    return askClass(tgId);
  }

  if (state.step === 'class') return askClass(tgId);
  return startRegistration(tgId);
}

async function welcome(tgId) {
  const s = studentByTg(tgId);
  if (s.status === 'active') {
    return send(tgId, t('registered', { name: s.name, class: s.class }), { reply_markup: mainKeyboard() });
  }
  return send(tgId, t(s.status === 'blocked' ? 'blocked' : 'pending'), { reply_markup: { remove_keyboard: true } });
}

// ---- Buttons under messages ----

async function onCallback(query) {
  await api('answerCallbackQuery', { callback_query_id: query.id }).catch(() => {});
  const tgId = query.from.id;
  const [action, value] = String(query.data).split(':');
  const student = studentByTg(tgId);
  const state = loadState(tgId);

  if (action === 'class' && !student && state.step === 'class') {
    const cls = get('SELECT * FROM classes WHERE id=?', Number(value));
    if (!cls) return askClass(tgId);
    const status = getSetting('require_approval') === '1' ? 'pending' : 'active';
    const at = now();
    run('INSERT INTO students(tg_id,username,phone,name,class_id,status,created_at,class_since) VALUES(?,?,?,?,?,?,?,?)',
      tgId, state.username, state.phone, state.name, cls.id, status, at, at);
    saveState(tgId, {});
    return welcome(tgId);
  }

  // Every press gets an answer, also on buttons of old messages.
  if (!student) return startRegistration(tgId);
  if (student.status !== 'active') return welcome(tgId);
  if (action === 'sub') return showHomeworkList(student, Number(value));
  if (action === 'hw') return showHomework(student, Number(value));
  if (action === 'collect') return beginAnswer(student, state, Number(value), Date.now() - state.pendingAt < 30 * 60_000);
  if (action === 'pick') return beginAnswer(student, state, Number(value), true);
  if (action === 'submit') return finishCollect(student, { collect: Number(value) });
}

// ---- Homework ----

const myHomework = (student) =>
  all(`SELECT h.*, s.name AS subject, su.status AS answer, su.grade FROM homework h
       JOIN homework_classes hc ON hc.homework_id=h.id AND hc.class_id=?
       JOIN subjects s ON s.id=h.subject_id
       LEFT JOIN submissions su ON su.homework_id=h.id AND su.student_id=?
       ORDER BY h.id DESC`, student.class_id, student.id);

const mine = (student, homeworkId) =>
  get('SELECT 1 FROM homework_classes WHERE homework_id=? AND class_id=?', homeworkId, student.class_id);

const ICON = { undefined: '⬜️', null: '⬜️', draft: '🟡', submitted: '✅', graded: '⭐️' };

function showSubjects(student) {
  const subjects = new Map();
  for (const h of myHomework(student)) {
    const item = subjects.get(h.subject_id) || { name: h.subject, total: 0, open: 0 };
    item.total++;
    if (!h.answer || h.answer === 'draft') item.open++;
    subjects.set(h.subject_id, item);
  }
  if (!subjects.size) return send(student.tg_id, t('noHomework'));
  return send(student.tg_id, t('chooseSubject'),
    inline([...subjects].map(([id, s]) => [{ text: `${s.name} (${s.open ? `⬜️ ${s.open}/` : ''}${s.total})`, callback_data: `sub:${id}` }])));
}

function showHomeworkList(student, subjectId) {
  const list = myHomework(student).filter((h) => h.subject_id === subjectId).slice(0, 20);
  if (!list.length) return showSubjects(student);
  return send(student.tg_id, t('chooseHomework', { subject: list[0].subject }),
    inline(list.map((h) => [{ text: `${ICON[h.answer]} ${h.title}${h.grade ? ` — ${h.grade}` : ''}`, callback_data: `hw:${h.id}` }])));
}

const gone = (student) => send(student.tg_id, t('homeworkGone'), { reply_markup: mainKeyboard() });

async function showHomework(student, id) {
  if (!mine(student, id)) return gone(student);
  const hw = homeworkInfo(id);
  const answer = get('SELECT * FROM submissions WHERE homework_id=? AND student_id=?', id, student.id);
  const lines = [homeworkText(hw), '', `${ICON[answer?.status]} ${t(`st_${answer?.status ?? 'new'}`)}`];
  if (answer?.grade) lines.push(`${t('grade')}: ${answer.grade}`);
  if (answer?.comment) lines.push(`${t('comment')}: ${answer.comment}`);
  await send(student.tg_id, lines.join('\n'),
    answer?.status === 'graded' ? {} : inline([[{ text: t('sendAnswer'), callback_data: `collect:${id}` }]]));
  await sendHomeworkFiles(student.tg_id, id);
}

// ---- Collecting an answer ----

function submissionFor(student, homeworkId) {
  run('INSERT OR IGNORE INTO submissions(homework_id,student_id) VALUES(?,?)', homeworkId, student.id);
  return get('SELECT * FROM submissions WHERE homework_id=? AND student_id=?', homeworkId, student.id);
}

const countFiles = (submissionId) => get('SELECT COUNT(*) n FROM submission_files WHERE submission_id=?', submissionId).n;

const collectKeyboard = () => ({
  keyboard: [[{ text: t('done') }], [{ text: t('clear') }, { text: t('back') }]],
  resize_keyboard: true,
});

async function startCollect(student, homeworkId, announce) {
  if (!mine(student, homeworkId)) {
    await gone(student);
    return false;
  }
  const sub = submissionFor(student, homeworkId);
  if (sub.status === 'graded') {
    await send(student.tg_id, t('alreadyGraded'), { reply_markup: mainKeyboard() });
    return false;
  }
  saveState(student.tg_id, { collect: homeworkId });
  if (announce)
    await send(student.tg_id, t('collect', homeworkInfo(homeworkId)), { reply_markup: collectKeyboard() });
  return true;
}

function fileIn(msg) {
  const from = { messageId: msg.message_id, caption: msg.caption?.slice(0, 1000) };
  if (msg.photo) {
    const p = msg.photo.at(-1); // largest size
    return { ...from, fileId: p.file_id, unique: p.file_unique_id, size: p.file_size, name: `photo_${msg.message_id}.jpg` };
  }
  const d = msg.document || msg.video || msg.audio || msg.voice || msg.video_note;
  if (!d) return null;
  const ext = d.mime_type === 'image/jpeg' ? '.jpg' : d.mime_type === 'video/mp4' ? '.mp4' : d.mime_type === 'audio/ogg' ? '.ogg' : '';
  return { ...from, fileId: d.file_id, unique: d.file_unique_id, size: d.file_size, name: d.file_name || `file_${msg.message_id}${ext}` };
}

async function storeFile(student, submissionId, file) {
  const known = get('SELECT id FROM submission_files WHERE submission_id=? AND tg_unique_id=?', submissionId, file.unique);
  if (known) return known.id;
  if (file.size > MAX_DOWNLOAD) {
    await send(student.tg_id, t('tooBig'));
    return null;
  }
  try {
    const { buffer, filePath } = await downloadFile(file.fileId);
    const name = path.extname(file.name) ? file.name : file.name + path.extname(filePath);
    const saved = await saveFile(buffer, name);
    return insert('INSERT INTO submission_files(submission_id,path,name,mime,size,tg_unique_id) VALUES(?,?,?,?,?,?)',
      submissionId, saved.path, saved.name, saved.mime, saved.size, file.unique);
  } catch (err) {
    console.error('file:', err.message);
    await send(student.tg_id, t('failed'));
    return null;
  }
}

/** Adds what one chat message carried to the answer, and remembers the message. */
function remember(submissionId, messageId, { fileId = null, note = '' }) {
  if (note) run("UPDATE submissions SET note=substr(trim(note || char(10) || ?, char(10)), 1, 4000) WHERE id=?", note, submissionId);
  insert('INSERT INTO answer_messages(submission_id,message_id,file_id,note) VALUES(?,?,?,?)', submissionId, messageId ?? null, fileId, note);
}

async function onFile(student, state, file) {
  if (!state.collect) {
    // Sent before choosing: remember them and ask which homework they belong to.
    const open = myHomework(student).filter((h) => h.answer !== 'graded').slice(0, 10);
    if (!open.length) return send(student.tg_id, t('noOpenHomework'));
    saveState(student.tg_id, { pending: [...(state.pending || []), file].slice(-30), pendingAt: Date.now() });
    return later(student.tg_id, () =>
      send(student.tg_id, t('whichHomework'),
        inline(open.map((h) => [{ text: `${h.subject}: ${h.title}`, callback_data: `pick:${h.id}` }]))));
  }
  const sub = submissionFor(student, state.collect);
  if (sub.status === 'graded') return send(student.tg_id, t('alreadyGraded'));
  const fileId = await storeFile(student, sub.id, file);
  if (!fileId) return;
  remember(sub.id, file.messageId, { fileId, note: file.caption });
  later(student.tg_id, () =>
    send(student.tg_id, t('saved', { n: countFiles(sub.id) }), { reply_markup: collectKeyboard() }));
}

/** Opens a homework for answering and adds the files the student sent before choosing it. */
async function beginAnswer(student, state, homeworkId, takePending) {
  cancelLater(student.tg_id);
  const pending = (takePending && state.pending) || [];
  if (!(await startCollect(student, homeworkId, pending.length === 0))) return;
  if (!pending.length) return;
  const sub = submissionFor(student, homeworkId);
  for (const file of pending) {
    const fileId = await storeFile(student, sub.id, file);
    if (fileId) remember(sub.id, file.messageId, { fileId, note: file.caption });
  }
  await send(student.tg_id, t('saved', { n: countFiles(sub.id) }), { reply_markup: collectKeyboard() });
}

async function addNote(student, state, text, messageId) {
  const sub = submissionFor(student, state.collect);
  if (sub.status === 'graded') return send(student.tg_id, t('alreadyGraded'));
  remember(sub.id, messageId, { note: text.slice(0, 4000) });
  return send(student.tg_id, t('noteSaved'), { reply_markup: collectKeyboard() });
}

async function finishCollect(student, state) {
  cancelLater(student.tg_id);
  if (!mine(student, state.collect)) return gone(student);
  const sub = submissionFor(student, state.collect);
  if (sub.status === 'graded') {
    saveState(student.tg_id, {});
    return send(student.tg_id, t('alreadyGraded'), { reply_markup: mainKeyboard() });
  }
  const n = countFiles(sub.id);
  if (!n && !sub.note) return send(student.tg_id, t('nothingYet'));
  const hw = homeworkInfo(state.collect);
  const at = now();
  run("UPDATE submissions SET status='submitted', submitted_at=? WHERE id=?", at, sub.id);
  saveState(student.tg_id, {});
  let text = t('submitted', { title: hw.title, n });
  if (hw.due_at && at > hw.due_at) text += `\n${t('submittedLate')}`;
  return send(student.tg_id, text, { reply_markup: mainKeyboard() });
}

const withoutLast = (text, part) => {
  const at = text.lastIndexOf(part);
  return at < 0 ? text : text.slice(0, at).replace(/\n$/, '') + text.slice(at + part.length);
};

/** Takes back only the newest thing the student sent, and removes that message from the chat. */
async function undoLast(student, state) {
  cancelLater(student.tg_id);
  const sub = submissionFor(student, state.collect);
  if (sub.status === 'graded') return send(student.tg_id, t('alreadyGraded'));
  const sent = get('SELECT * FROM answer_messages WHERE submission_id=? ORDER BY id DESC LIMIT 1', sub.id);
  // Answers saved before messages were remembered: take the newest file, then the text.
  const fileId = sent ? sent.file_id
    : get('SELECT id FROM submission_files WHERE submission_id=? ORDER BY id DESC LIMIT 1', sub.id)?.id;
  if (!sent && !fileId && !sub.note) return send(student.tg_id, t('nothingToDelete'), { reply_markup: collectKeyboard() });

  if (sent) run('DELETE FROM answer_messages WHERE id=?', sent.id);
  // The same photo may have been sent twice: keep it while an earlier message still shows it.
  if (fileId && !get('SELECT 1 FROM answer_messages WHERE file_id=?', fileId)) {
    const file = get('SELECT path FROM submission_files WHERE id=?', fileId);
    run('DELETE FROM submission_files WHERE id=?', fileId);
    await removeFiles([file]);
  }
  let note = sub.note;
  if (sent?.note) note = withoutLast(note, sent.note);
  else if (!sent && !fileId) note = '';
  run('UPDATE submissions SET note=? WHERE id=?', note, sub.id);
  const left = countFiles(sub.id);
  if (!left && !note) run("UPDATE submissions SET status='draft', submitted_at=NULL WHERE id=?", sub.id);
  // Telegram lets a bot delete a student's message for 48 hours.
  if (sent?.message_id) {
    await api('deleteMessage', { chat_id: student.tg_id, message_id: sent.message_id })
      .catch((err) => console.error(err.message));
  }
  return send(student.tg_id, t('deletedLast', { n: left }), { reply_markup: collectKeyboard() });
}

/** Leaves the answer for the menu. Photos that were sent but not handed in are easy to forget, so say it. */
async function leaveCollect(student, state, section) {
  cancelLater(student.tg_id);
  saveState(student.tg_id, {});
  await openSection(student, section);
  const id = state.collect;
  const sub = submissionFor(student, id);
  if (sub.status !== 'draft' || (!sub.note && !countFiles(sub.id))) return;
  await send(student.tg_id, t('notSubmitted', homeworkInfo(id)), inline([
    [{ text: t('submitNow'), callback_data: `submit:${id}` }], [{ text: t('keepAnswering'), callback_data: `collect:${id}` }],
  ]));
}

// ---- Tests ----

async function showTests(student) {
  const tests = all(`SELECT t.*, tc.due_at FROM tests t JOIN test_classes tc ON tc.test_id=t.id
                     WHERE tc.class_id=? ORDER BY tc.sent_at DESC LIMIT 15`, student.class_id);
  if (!tests.length) return send(student.tg_id, t('noTests'));
  const short = (title) => (title.length > 60 ? `${title.slice(0, 59)}…` : title); // Telegram allows 4096 characters
  const lines = [t('yourTests')];
  const buttons = [];
  const links = [];
  for (const test of tests) {
    const attempt = ensureAttempt(test.id, student.id);
    if (attempt.finished_at) lines.push(`✅ ${short(test.title)}${test.show_result ? ` — ${attempt.score}/${attempt.max_score}` : ''}`);
    else if (test.due_at && test.due_at < now()) lines.push(`🔒 ${short(test.title)} — ${t('closed')}`);
    else {
      lines.push(`📝 ${short(test.title)}${test.due_at ? ` (${t('due')}: ${formatDate(test.due_at)})` : ''}`);
      buttons.push([{ text: `📝 ${test.title}`, url: testUrl(attempt.token) }]);
      links.push(`${short(test.title)}: ${testUrl(attempt.token)}`);
    }
  }
  try {
    await send(student.tg_id, lines.join('\n'), buttons.length ? inline(buttons) : {});
  } catch (err) {
    if (err.code !== 400) throw err;
    await send(student.tg_id, [...lines, '', ...links].join('\n'));
  }
}

export async function setupBot() {
  const me = await api('getMe');
  await api('setMyCommands', {
    commands: [
      { command: 'start', description: 'Bosh menyu' },
      { command: 'homework', description: 'Uy vazifalari' },
      { command: 'tests', description: 'Testlar' },
    ],
  });
  return me;
}
