import express from 'express';
import multer from 'multer';
import QRCode from 'qrcode';
import { config } from './config.js';
import { all, get, run, insert, tx, now, getSetting, setSetting } from './db.js';
import { fail } from './errors.js';
import {
  checkPassword, checkLogin, hashPassword, sessionCookie, requireTeacher, requireRoot,
  isRoot, classesOf, accessOf, assertClass, owned,
} from './auth.js';
import { removeFiles, fullPath } from './files.js';
import { mergeToPdf } from './pdf.js';
import { loadQuestions, questionProblems, deadlineOf, sumPoints } from './quiz.js';
import { extractText, parseTest, templateDocx } from './testimport.js';
import { overview, waitingCounts, studentsWithStats, studentDetail } from './stats.js';
import { notifyHomework, notifyGrade, notifyComment, notifyApproved, notifyRetake, formatDate } from './notify.js';
import {
  text, ids, listHomework, createHomework, homeworkDetail, listTests, testDetail, createTest, updateTest, sendTest, testResults,
  updateHomework, copyTest,
} from './services.js';
import { createToken, hasToken, deleteToken } from './mcp.js';
import { normalizePhone } from './bot.js';
import { T } from '../public/admin/i18n.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 45 * 1024 * 1024, files: 10 }, // Telegram bots can send up to 50 MB
  defParamCharset: 'utf8', // Cyrillic file names
});

export const adminApi = express.Router();
const api = adminApi;
api.use(express.json({ limit: '1mb' }), (req, res, next) => {
  req.body ??= {}; // a request without a body
  next();
});

/** Laid out for Excel with Uzbek or Russian settings: ";" between columns and a decimal comma (4.5 would become 4 May). */
function csv(res, filename, rows) {
  const cell = (v) => {
    if (typeof v === 'number') return String(v).replace('.', ',');
    let s = String(v ?? '');
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // stop spreadsheet programs running it as a formula
    return /[",\r\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  res.attachment(filename).type('text/csv').send('﻿' + rows.map((r) => r.map(cell).join(';')).join('\r\n'));
}

// Numbers a spreadsheet would show as 9,98901E+11 stay readable with spaces.
const phoneText = (phone) => (phone || '').replace(/^\+(998)(\d\d)(\d{3})(\d\d)(\d\d)$/, '$1 $2 $3 $4 $5').replace(/^\+/, '');

// ---- Sign in ----

// Counted per login, so one person guessing cannot lock out the whole school behind one address.
const attempts = new Map();
const WINDOW = 10 * 60_000;
const recentTries = (key) => (attempts.get(key) || []).filter((at) => Date.now() - at < WINDOW);
setInterval(() => { for (const key of attempts.keys()) if (!recentTries(key).length) attempts.delete(key); }, WINDOW).unref();

api.post('/login', (req, res) => {
  const username = text(req.body.username).toLowerCase();
  const keys = [[`${req.ip} ${username}`, 10], [req.ip, 60]];
  if (keys.some(([key, limit]) => recentTries(key).length >= limit)) fail(429, 'too_many_attempts');
  const teacher = get('SELECT * FROM teachers WHERE username=? AND active=1', username);
  if (!checkLogin(teacher, String(req.body.password ?? ''))) {
    for (const [key] of keys) attempts.set(key, [...recentTries(key), Date.now()]);
    fail(401, 'wrong_login');
  }
  attempts.delete(keys[0][0]);
  res.set('Set-Cookie', sessionCookie(teacher)).json({ ok: true });
});

api.use(requireTeacher);

api.post('/logout', (req, res) => res.set('Set-Cookie', sessionCookie(req.teacher, 0)).json({ ok: true }));

api.get('/me', (req, res) => {
  const t = req.teacher;
  res.json({
    id: t.id, name: t.name, username: t.username, role: t.role, phone: t.phone, telegram: t.telegram,
    classes: classesOf(t).map((c) => ({
      ...c,
      reachable: get("SELECT COUNT(*) n FROM students WHERE class_id=? AND status='active' AND tg_id IS NOT NULL", c.id).n,
    })),
    subjects: all('SELECT * FROM subjects ORDER BY name'),
    access: accessOf(t),
    botUsername: getSetting('bot_username', ''),
    publicUrl: config.publicUrl,
    defaultPassword: isRoot(t) && config.adminPassword === 'admin',
    waiting: waitingCounts(t),
  });
});

// What each teacher, the administrator included, fills in about themselves.
api.patch('/me', (req, res) => {
  const name = text(req.body.name, 80);
  if (name.length < 3) fail(400, 'name_required');
  const typed = text(req.body.phone, 30);
  const phone = typed ? normalizePhone(typed) : null;
  if (typed && !phone) fail(400, 'bad_phone');
  // "@name" and "https://t.me/name" mean the same as "name".
  const telegram = text(req.body.telegram, 100).replace(/^(https?:\/\/)?(t\.me\/|@)/i, '') || null;
  if (telegram && !/^[a-z][a-z0-9_]{4,31}$/i.test(telegram)) fail(400, 'bad_telegram');
  run('UPDATE teachers SET name=?, phone=?, telegram=? WHERE id=?', name, phone, telegram, req.teacher.id);
  res.json({ ok: true });
});

api.post('/password', (req, res) => {
  if (isRoot(req.teacher)) fail(400, 'root_password_in_env');
  if (!checkPassword(String(req.body.old ?? ''), req.teacher.password_hash)) fail(400, 'wrong_password');
  if (String(req.body.new ?? '').length < 8) fail(400, 'short_password');
  run('UPDATE teachers SET password_hash=? WHERE id=?', hashPassword(req.body.new), req.teacher.id);
  res.set('Set-Cookie', sessionCookie(get('SELECT * FROM teachers WHERE id=?', req.teacher.id))).json({ ok: true });
});

api.get('/overview', (req, res) => res.json(overview(req.teacher)));

// Students scan this to open the bot.
api.get('/bot-qr.svg', async (req, res) => {
  const username = getSetting('bot_username', '');
  if (!username) fail(404, 'not_found');
  res.type('image/svg+xml').send(await QRCode.toString(`https://t.me/${username}`, { type: 'svg', margin: 1, color: { dark: '#22225d' } }));
});

// The personal key that lets this teacher's Claude work on their behalf.
api.get('/token', (req, res) => res.json({ exists: hasToken(req.teacher) }));
api.post('/token', (req, res) => res.json({ token: createToken(req.teacher), url: `${config.publicUrl}/mcp` }));
api.delete('/token', (req, res) => {
  deleteToken(req.teacher);
  res.json({ ok: true });
});

// ---- Students ----

function visibleStudent(t, id) {
  const s = get('SELECT s.*, c.name AS class FROM students s LEFT JOIN classes c ON c.id=s.class_id WHERE s.id=?', Number(id));
  if (!s || (!isRoot(t) && !classesOf(t).some((c) => c.id === s.class_id))) fail(404, 'not_found');
  return s;
}

/** Pre-registers a student; the bot links them when they share the same phone number. */
function inviteStudent(t, { name, phone, class_id }) {
  const number = normalizePhone(phone);
  if (text(name).length < 3) fail(400, 'name_required');
  if (!number) fail(400, 'bad_phone');
  assertClass(t, class_id);
  if (get('SELECT 1 FROM students WHERE phone=?', number)) fail(409, 'phone_exists');
  const at = now();
  return insert("INSERT INTO students(phone,name,class_id,status,created_at,class_since) VALUES(?,?,?,'invited',?,?)",
    number, text(name, 80), Number(class_id), at, at);
}

api.get('/students', (req, res) => res.json(studentsWithStats(req.teacher)));

api.get('/students.csv', (req, res) => {
  csv(res, 'oquvchilar.csv', [
    ['Ism familiya', 'Sinf', 'Telefon', 'Holat', 'Berilgan vazifalar', 'Topshirgan', 'Kechikkan', 'O‘tkazib yuborgan', 'O‘rtacha baho', 'Yechilgan testlar', 'Berilgan testlar', 'Test o‘rtachasi %'],
    ...studentsWithStats(req.teacher).map((s) => [s.name, s.class, phoneText(s.phone), T(s.status), s.assigned, s.submitted, s.late, s.missed, s.avg_grade, s.tests_done, s.tests_assigned, s.avg_test]),
  ]);
});

api.get('/students/:id', (req, res) => res.json(studentDetail(req.teacher, visibleStudent(req.teacher, req.params.id))));

api.post('/students', (req, res) => res.json({ id: inviteStudent(req.teacher, req.body) }));

api.post('/students/import', (req, res) => {
  const classes = classesOf(req.teacher);
  const result = { added: 0, errors: [] };
  String(req.body.csv ?? '').split(/\r?\n/).forEach((line, i) => {
    if (!line.trim()) return;
    const [phone, name, className] = line.split(/[,;\t]/).map((s) => s.trim());
    if (i === 0 && !/\d/.test(phone)) return; // header row
    const cls = classes.find((c) => c.name.toLowerCase() === String(className).toLowerCase());
    try {
      if (!cls) fail(400, 'unknown_class');
      inviteStudent(req.teacher, { phone, name, class_id: cls.id });
      result.added++;
    } catch (err) {
      result.errors.push({ line: i + 1, code: err.code || 'error' });
    }
  });
  res.json(result);
});

api.patch('/students/:id', (req, res) => {
  const s = visibleStudent(req.teacher, req.params.id);
  const name = req.body.name === undefined ? s.name : text(req.body.name, 80);
  const classId = req.body.class_id === undefined ? s.class_id : Number(req.body.class_id);
  let status = req.body.status ?? s.status;
  if (name.length < 3) fail(400, 'name_required');
  if (classId !== s.class_id) assertClass(req.teacher, classId);
  if (status !== s.status) {
    if (!['active', 'blocked'].includes(status)) fail(400, 'bad_status');
    if (!isRoot(req.teacher) && !(s.status === 'pending' && status === 'active')) fail(403, 'forbidden');
    if (status === 'active' && !s.tg_id) status = 'invited';
  }
  run('UPDATE students SET name=?, class_id=?, status=?, class_since=? WHERE id=?',
    name, classId, status, classId === s.class_id ? s.class_since : now(), s.id);
  if (s.status === 'pending' && status === 'active') notifyApproved(s);
  res.json({ ok: true });
});

api.delete('/students/:id', requireRoot, async (req, res) => {
  const s = visibleStudent(req.teacher, req.params.id);
  const files = all('SELECT f.path FROM submission_files f JOIN submissions su ON su.id=f.submission_id WHERE su.student_id=?', s.id);
  run('DELETE FROM students WHERE id=?', s.id);
  if (s.tg_id) run('DELETE FROM bot_state WHERE tg_id=?', s.tg_id);
  await removeFiles(files);
  res.json({ ok: true });
});

// ---- Homework ----

api.get('/homework', (req, res) => res.json(listHomework(req.teacher)));

api.post('/homework', upload.array('files'), async (req, res) => {
  const files = (req.files || []).map((f) => ({ buffer: f.buffer, name: f.originalname }));
  res.json(await createHomework(req.teacher, { ...req.body, class_ids: ids(req.body.class_ids) }, files));
});

api.get('/homework/:id', (req, res) => res.json(homeworkDetail(req.teacher, req.params.id)));

api.patch('/homework/:id', (req, res) => {
  updateHomework(req.teacher, req.params.id, req.body);
  res.json({ ok: true });
});

api.delete('/homework/:id', async (req, res) => {
  const hw = owned(req.teacher, 'homework', req.params.id);
  const files = [
    ...all('SELECT path FROM homework_files WHERE homework_id=?', hw.id),
    ...all('SELECT f.path FROM submission_files f JOIN submissions su ON su.id=f.submission_id WHERE su.homework_id=?', hw.id),
  ];
  run('DELETE FROM homework WHERE id=?', hw.id);
  await removeFiles(files);
  res.json({ ok: true });
});

api.post('/homework/:id/remind', (req, res) => {
  const hw = owned(req.teacher, 'homework', req.params.id);
  const late = all(`SELECT st.* FROM students st JOIN homework_classes hc ON hc.class_id=st.class_id AND hc.homework_id=?
    LEFT JOIN submissions su ON su.student_id=st.id AND su.homework_id=?
    WHERE st.status='active' AND st.tg_id IS NOT NULL AND (su.id IS NULL OR su.status='draft')`, hw.id, hw.id);
  notifyHomework(hw.id, late, 'reminder');
  res.json({ notified: late.length });
});

function ownSubmission(t, id) {
  const sub = get('SELECT * FROM submissions WHERE id=?', Number(id));
  if (!sub) fail(404, 'not_found');
  owned(t, 'homework', sub.homework_id);
  return sub;
}

api.patch('/submissions/:id', (req, res) => {
  const sub = ownSubmission(req.teacher, req.params.id);
  if (sub.status === 'draft') fail(400, 'not_submitted');
  const comment = text(req.body.comment, 1000);
  // Sent back: the student reads what to fix, adds to the answer and hands it in again.
  if (req.body.send_back) {
    if (!comment) fail(400, 'comment_required');
    run("UPDATE submissions SET grade=NULL, comment=?, status='draft', submitted_at=NULL WHERE id=?", comment, sub.id);
    notifyComment(sub.id);
    return res.json({ ok: true });
  }
  const grade = req.body.grade === null || req.body.grade === '' ? null : Number(req.body.grade);
  if (grade !== null && !(Number.isInteger(grade) && grade >= 1 && grade <= 5)) fail(400, 'bad_grade');
  run('UPDATE submissions SET grade=?, comment=?, status=? WHERE id=?', grade, comment, grade ? 'graded' : 'submitted', sub.id);
  if (grade && (grade !== sub.grade || comment !== sub.comment)) notifyGrade(sub.id);
  // A comment without a grade asks the student to fix something.
  else if (!grade && comment && comment !== sub.comment) notifyComment(sub.id);
  res.json({ ok: true });
});

api.get('/submissions/:id/pdf', async (req, res) => {
  const sub = ownSubmission(req.teacher, req.params.id);
  const pdf = await mergeToPdf(all('SELECT * FROM submission_files WHERE submission_id=? ORDER BY id', sub.id));
  if (!pdf) fail(404, 'no_images');
  const who = get('SELECT name FROM students WHERE id=?', sub.student_id).name;
  res.attachment(`${who}.pdf`).send(pdf);
});

// ---- Files (only for the teacher who owns them) ----

function sendStored(res, file) {
  const inline = /^(image\/(jpeg|png|gif|webp)|application\/pdf)$/.test(file.mime);
  res.attachment(file.name);
  if (inline) res.set('Content-Disposition', res.get('Content-Disposition').replace('attachment', 'inline'));
  res.type(inline ? file.mime : 'application/octet-stream');
  res.sendFile(fullPath(file.path));
}

api.get('/files/homework/:id', (req, res) => {
  const file = get('SELECT * FROM homework_files WHERE id=?', Number(req.params.id));
  if (!file) fail(404, 'not_found');
  owned(req.teacher, 'homework', file.homework_id);
  sendStored(res, file);
});

api.get('/files/submission/:id', (req, res) => {
  const file = get('SELECT * FROM submission_files WHERE id=?', Number(req.params.id));
  if (!file) fail(404, 'not_found');
  ownSubmission(req.teacher, file.submission_id);
  sendStored(res, file);
});

// ---- Tests ----

api.get('/tests', (req, res) => res.json(listTests(req.teacher)));

api.get('/tests/template.docx', async (req, res) => {
  res.attachment('test-namuna.docx').send(await templateDocx());
});

/** Reads a document (or pasted text) and returns questions for the teacher to check. */
api.post('/tests/import', upload.single('file'), async (req, res) => {
  let source = String(req.body?.text ?? '');
  if (req.file) {
    try {
      source = await extractText(req.file.buffer, req.file.originalname);
    } catch (err) {
      console.error('import:', err.message);
      fail(400, 'unreadable_file');
    }
  }
  const parsed = parseTest(source);
  if (!parsed.questions.length) fail(400, 'no_questions_found');
  res.json({ ...parsed, problems: questionProblems(parsed.questions) });
});

api.post('/tests', (req, res) => res.json({ id: createTest(req.teacher, req.body) }));

api.get('/tests/:id', (req, res) => res.json(testDetail(req.teacher, req.params.id)));

api.put('/tests/:id', (req, res) => {
  updateTest(req.teacher, req.params.id, req.body);
  res.json({ ok: true, problems: testDetail(req.teacher, req.params.id).problems });
});

api.post('/tests/:id/copy', (req, res) => res.json({ id: copyTest(req.teacher, req.params.id) }));

api.delete('/tests/:id', (req, res) => {
  const test = owned(req.teacher, 'tests', req.params.id);
  run('DELETE FROM tests WHERE id=?', test.id);
  res.json({ ok: true });
});

api.post('/tests/:id/send', (req, res) =>
  res.json(sendTest(req.teacher, req.params.id, { class_ids: ids(req.body.class_ids), due_at: req.body.due_at })));

api.get('/tests/:id/results', (req, res) => res.json(testResults(req.teacher, req.params.id)));

api.get('/tests/:id/results.csv', (req, res) => {
  const { students, questions } = testResults(req.teacher, req.params.id);
  csv(res, 'natijalar.csv', [
    ['Ism familiya', 'Sinf', 'Ball', 'Maksimal', 'Foiz', 'Tugatgan', ...questions.map((_, i) => `${i + 1}-savol`)],
    ...students.map((s) => [s.name, s.class, s.score, s.max_score, s.max_score ? Math.round((100 * s.score) / s.max_score) : '',
      formatDate(s.finished_at), ...questions.map((q) => s.awarded[q.id] ?? '')]),
  ]);
});

function ownAttempt(t, id) {
  const attempt = get('SELECT * FROM attempts WHERE id=?', Number(id));
  if (!attempt) fail(404, 'not_found');
  owned(t, 'tests', attempt.test_id);
  return attempt;
}

/** The teacher can give points by hand, e.g. for a text answer with a typo. */
api.post('/attempts/:id/points', (req, res) => {
  const attempt = ownAttempt(req.teacher, req.params.id);
  if (!attempt.finished_at) fail(400, 'not_finished');
  const q = loadQuestions(attempt.test_id).find((x) => x.id === Number(req.body.question_id));
  const points = Number(req.body.points);
  if (!q || !(points >= 0 && points <= q.points)) fail(400, 'bad_points');
  const awarded = { ...JSON.parse(attempt.awarded), [q.id]: points };
  run('UPDATE attempts SET awarded=?, score=? WHERE id=?',
    JSON.stringify(awarded), sumPoints(Object.values(awarded)), attempt.id);
  res.json({ ok: true });
});

/** Lets one student take the test again, with the same link. */
api.post('/attempts/:id/reset', (req, res) => {
  const attempt = ownAttempt(req.teacher, req.params.id);
  run("UPDATE attempts SET started_at=NULL, finished_at=NULL, answers='{}', awarded='{}', score=NULL, max_score=NULL WHERE id=?", attempt.id);
  const deadline = deadlineOf({ ...attempt, started_at: null });
  const closed = Boolean(deadline && deadline < Date.now()); // the student cannot start until the test is sent with a new deadline
  if (!closed) notifyRetake(attempt);
  res.json({ ok: true, closed });
});

// ---- Root only: teachers, classes, subjects, settings ----

const accessList = (teacherId) => all('SELECT class_id, subject_id FROM teacher_access WHERE teacher_id=?', teacherId);

function saveAccess(teacherId, access) {
  run('DELETE FROM teacher_access WHERE teacher_id=?', teacherId);
  for (const a of Array.isArray(access) ? access : []) {
    if (get('SELECT 1 FROM classes WHERE id=?', Number(a.class_id)) && get('SELECT 1 FROM subjects WHERE id=?', Number(a.subject_id)))
      run('INSERT OR IGNORE INTO teacher_access VALUES(?,?,?)', teacherId, Number(a.class_id), Number(a.subject_id));
  }
}

api.get('/teachers', requireRoot, (req, res) => {
  res.json(all('SELECT id,name,username,role,active,phone,telegram FROM teachers ORDER BY role, name').map((x) => ({
    ...x,
    access: accessList(x.id),
    homework: get('SELECT COUNT(*) n FROM homework WHERE teacher_id=?', x.id).n,
    tests: get('SELECT COUNT(*) n FROM tests WHERE teacher_id=?', x.id).n,
    to_grade: get("SELECT COUNT(*) n FROM submissions su JOIN homework h ON h.id=su.homework_id WHERE h.teacher_id=? AND su.status='submitted'", x.id).n,
  })));
});

api.post('/teachers', requireRoot, (req, res) => {
  const name = text(req.body.name, 80);
  const username = text(req.body.username, 40).toLowerCase();
  const password = String(req.body.password ?? '');
  if (name.length < 3) fail(400, 'name_required');
  if (!/^[a-z0-9._-]{3,40}$/.test(username)) fail(400, 'bad_username');
  if (password.length < 8) fail(400, 'short_password');
  if (get('SELECT 1 FROM teachers WHERE username=?', username)) fail(409, 'username_exists');
  const id = tx(() => {
    const teacherId = insert('INSERT INTO teachers(username,name,password_hash,created_at) VALUES(?,?,?,?)', username, name, hashPassword(password), now());
    saveAccess(teacherId, req.body.access);
    return teacherId;
  });
  res.json({ id });
});

api.patch('/teachers/:id', requireRoot, (req, res) => {
  const x = get("SELECT * FROM teachers WHERE id=? AND role='teacher'", Number(req.params.id));
  if (!x) fail(404, 'not_found');
  const name = req.body.name === undefined ? x.name : text(req.body.name, 80);
  if (name.length < 3) fail(400, 'name_required');
  if (req.body.password && String(req.body.password).length < 8) fail(400, 'short_password');
  tx(() => {
    run('UPDATE teachers SET name=?, active=?, password_hash=? WHERE id=?', name,
      req.body.active === undefined ? x.active : req.body.active ? 1 : 0,
      req.body.password ? hashPassword(String(req.body.password)) : x.password_hash, x.id);
    if (req.body.access) saveAccess(x.id, req.body.access);
  });
  res.json({ ok: true });
});

api.post('/classes', requireRoot, (req, res) => {
  const name = text(req.body.name, 20);
  const grade = Number.parseInt(name, 10);
  if (!(grade >= 1 && grade <= 11)) fail(400, 'bad_class_name');
  if (get('SELECT 1 FROM classes WHERE name=?', name)) fail(409, 'class_exists');
  res.json({ id: insert('INSERT INTO classes(name,grade) VALUES(?,?)', name, grade) });
});

api.delete('/classes/:id', requireRoot, (req, res) => {
  const id = Number(req.params.id);
  for (const table of ['students', 'homework_classes', 'test_classes'])
    if (get(`SELECT 1 FROM ${table} WHERE class_id=?`, id)) fail(409, 'class_in_use');
  run('DELETE FROM classes WHERE id=?', id);
  res.json({ ok: true });
});

api.post('/subjects', requireRoot, (req, res) => {
  const name = text(req.body.name, 60);
  if (!name) fail(400, 'name_required');
  if (get('SELECT 1 FROM subjects WHERE name=?', name)) fail(409, 'subject_exists');
  res.json({ id: insert('INSERT INTO subjects(name) VALUES(?)', name) });
});

api.delete('/subjects/:id', requireRoot, (req, res) => {
  const id = Number(req.params.id);
  for (const table of ['homework', 'tests'])
    if (get(`SELECT 1 FROM ${table} WHERE subject_id=?`, id)) fail(409, 'subject_in_use');
  run('DELETE FROM subjects WHERE id=?', id);
  res.json({ ok: true });
});

api.get('/settings', requireRoot, (req, res) => res.json({ require_approval: getSetting('require_approval') === '1' }));
api.put('/settings', requireRoot, (req, res) => {
  setSetting('require_approval', req.body.require_approval ? '1' : '0');
  res.json({ ok: true });
});

api.use((req, res) => res.status(404).json({ error: 'not_found' }));
