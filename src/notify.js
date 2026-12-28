// Messages the bot sends on its own: new homework, grades, tests, reminders.
import { config } from './config.js';
import { all, get, run } from './db.js';
import { send, sendFile, enqueue } from './telegram.js';
import { fullPath } from './files.js';
import { ensureAttempt, loadQuestions } from './quiz.js';
import { t } from './i18n.js';

export const formatDate = (iso) =>
  iso
    ? new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'short', timeZone: config.timezone }).format(new Date(iso))
    : '';

export const reachable = (classIds) =>
  classIds.length
    ? all(`SELECT * FROM students WHERE status='active' AND tg_id IS NOT NULL AND class_id IN (${classIds.map(() => '?')})`, ...classIds)
    : [];

export const homeworkInfo = (id) =>
  get(`SELECT h.*, s.name AS subject, tc.name AS teacher FROM homework h
       JOIN subjects s ON s.id=h.subject_id JOIN teachers tc ON tc.id=h.teacher_id WHERE h.id=?`, id);

const deadlineLine = (iso) => `⏰ ${t('due')}: ${iso ? formatDate(iso) : t('noDeadline')}`;

export function homeworkText(hw) {
  return [
    `📘 ${hw.subject}: ${hw.title}`,
    hw.description,
    `${t('teacher')}: ${hw.teacher}`,
    deadlineLine(hw.due_at),
  ].filter(Boolean).join('\n');
}

const homeworkFiles = (homeworkId) => all('SELECT id FROM homework_files WHERE homework_id=? ORDER BY id', homeworkId);

async function sendHomeworkFile(chatId, id) {
  const f = get('SELECT * FROM homework_files WHERE id=?', id);
  if (!f) return; // deleted while waiting in the queue
  const fileId = await sendFile(chatId, { filePath: fullPath(f.path), name: f.name, fileId: f.tg_file_id });
  if (fileId && !f.tg_file_id) run('UPDATE homework_files SET tg_file_id=? WHERE id=?', fileId, f.id);
}

export async function sendHomeworkFiles(chatId, homeworkId) {
  for (const f of homeworkFiles(homeworkId)) await sendHomeworkFile(chatId, f.id);
}

const answerButton = (homeworkId) => ({
  reply_markup: { inline_keyboard: [[{ text: t('sendAnswer'), callback_data: `collect:${homeworkId}` }]] },
});

export function notifyHomework(homeworkId, students, headerKey = 'newHomework') {
  const hw = homeworkInfo(homeworkId);
  const files = homeworkFiles(homeworkId);
  for (const s of students) {
    enqueue(() => send(s.tg_id, `${t(headerKey)}\n\n${homeworkText(hw)}`, answerButton(hw.id)));
    for (const f of files) enqueue(() => sendHomeworkFile(s.tg_id, f.id));
  }
}

/** A button when Telegram accepts the address, a plain link when it doesn't (localhost). */
export async function sendLink(chatId, text, label, url) {
  try {
    await send(chatId, text, { reply_markup: { inline_keyboard: [[{ text: label, url }]] } });
  } catch (err) {
    if (err.code !== 400) throw err;
    await send(chatId, `${text}\n\n${url}`);
  }
}

export const testUrl = (token) => `${config.publicUrl}/t/${token}`;

/** Returns how many students get the link: those who already finished are left alone. */
export function notifyTest(testId, classIds) {
  const test = get('SELECT * FROM tests WHERE id=?', testId);
  const count = loadQuestions(testId).length;
  let notified = 0;
  for (const s of reachable(classIds)) {
    const attempt = ensureAttempt(testId, s.id);
    if (attempt.finished_at) continue;
    notified++;
    const due = get('SELECT due_at FROM test_classes WHERE test_id=? AND class_id=?', testId, s.class_id)?.due_at;
    const extra = [
      test.time_limit_min && t('minutes', { n: test.time_limit_min }),
      deadlineLine(due),
    ].filter(Boolean).map((x) => `\n${x}`).join('');
    enqueue(() =>
      sendLink(s.tg_id, t('newTest', { title: test.title, count, extra }), t('startTest'), testUrl(attempt.token)));
  }
  return notified;
}

export function notifyRetake(attempt) {
  const s = get('SELECT * FROM students WHERE id=?', attempt.student_id);
  if (!s?.tg_id || s.status !== 'active') return;
  const { title } = get('SELECT title FROM tests WHERE id=?', attempt.test_id);
  enqueue(() => sendLink(s.tg_id, t('retake', { title }), t('startTest'), testUrl(attempt.token)));
}

export function notifyTestFinished(attempt) {
  const s = get('SELECT * FROM students WHERE id=?', attempt.student_id);
  if (!s?.tg_id) return;
  const test = get('SELECT * FROM tests WHERE id=?', attempt.test_id);
  const vars = { title: test.title, score: attempt.score, max: attempt.max_score };
  enqueue(() => send(s.tg_id, t(test.show_result ? 'testDone' : 'testDoneHidden', vars)));
}

export function notifyGrade(submissionId) {
  const row = get(`SELECT su.grade, su.comment, h.title, st.tg_id FROM submissions su
    JOIN homework h ON h.id=su.homework_id JOIN students st ON st.id=su.student_id WHERE su.id=?`, submissionId);
  if (!row?.tg_id) return;
  const comment = row.comment ? `\n${t('comment')}: ${row.comment}` : '';
  enqueue(() => send(row.tg_id, t('graded', row) + comment));
}

export function notifyComment(submissionId) {
  const row = get(`SELECT su.comment, su.homework_id, h.title, st.tg_id FROM submissions su
    JOIN homework h ON h.id=su.homework_id JOIN students st ON st.id=su.student_id WHERE su.id=?`, submissionId);
  if (!row?.tg_id) return;
  enqueue(() => send(row.tg_id, t('teacherComment', row), answerButton(row.homework_id)));
}

export function notifyApproved(student) {
  if (student.tg_id) enqueue(() => send(student.tg_id, t('approved'), { reply_markup: mainKeyboard() }));
}

export const mainKeyboard = () => ({
  keyboard: [
    [{ text: t('homework') }, { text: t('tests') }],
    [{ text: t('profile') }],
  ],
  resize_keyboard: true,
});
