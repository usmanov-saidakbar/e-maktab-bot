// Tests: validation, personal links, grading.
import { randomBytes } from 'node:crypto';
import { all, get, run, now } from './db.js';

export const loadQuestions = (testId) =>
  all('SELECT * FROM questions WHERE test_id=? ORDER BY position', testId).map((q) => ({
    ...q,
    options: JSON.parse(q.options),
    correct: JSON.parse(q.correct),
  }));

/** Returns [{n, code}] problems that stop a test from being sent. */
export function questionProblems(questions) {
  if (!questions.length) return [{ n: 0, code: 'no_questions' }];
  const problems = [];
  questions.forEach((q, i) => {
    const add = (code) => problems.push({ n: i + 1, code });
    if (!q.text?.trim()) add('no_text');
    if (q.type === 'text') {
      if (!q.correct?.length) add('no_answer');
    } else {
      if (!(q.options?.length >= 2)) add('few_options');
      else if (q.options.some((o) => !o.trim())) add('empty_option');
      if (!q.correct?.length) add('no_answer');
      else if (q.type === 'single' && q.correct.length > 1) add('one_answer_only');
    }
  });
  return problems;
}

export function saveQuestions(testId, questions) {
  run('DELETE FROM questions WHERE test_id=?', testId);
  questions.forEach((q, i) => {
    const type = ['single', 'multi', 'text'].includes(q.type) ? q.type : 'single';
    const options = type === 'text' ? [] : (q.options || []).map(String);
    const correct =
      type === 'text'
        ? (q.correct || []).map((s) => String(s).trim()).filter(Boolean)
        : [...new Set((q.correct || []).map(Number))].filter((n) => Number.isInteger(n) && n >= 0 && n < options.length);
    const points = Number(q.points) > 0 ? Math.min(Number(q.points), 100) : 1;
    run('INSERT INTO questions(test_id,position,type,text,options,correct,points) VALUES(?,?,?,?,?,?,?)',
      testId, i, type, String(q.text || ''), JSON.stringify(options), JSON.stringify(correct), points);
  });
}

/** One personal link per student per test. */
export function ensureAttempt(testId, studentId) {
  run('INSERT OR IGNORE INTO attempts(test_id, student_id, token) VALUES(?,?,?)',
    testId, studentId, randomBytes(18).toString('base64url'));
  return get('SELECT * FROM attempts WHERE test_id=? AND student_id=?', testId, studentId);
}

const normalize = (s) =>
  String(s ?? '').toLowerCase().replace(/[‘’ʻʼ`´]/g, "'").replace(/,/g, '.').replace(/\s+/g, ' ').replace(/\.$/, '').trim();

export function scoreQuestion(q, answer) {
  if (q.type === 'text') {
    const given = normalize(answer);
    return given && q.correct.some((c) => normalize(c) === given) ? q.points : 0;
  }
  const given = Array.isArray(answer) ? [...new Set(answer.map(Number))] : [];
  return given.length === q.correct.length && q.correct.every((i) => given.includes(i)) ? q.points : 0;
}

export const sumPoints = (list) => Math.round(list.reduce((a, b) => a + b, 0) * 100) / 100;

/** The moment this attempt closes (ms), or null if it never does. */
export function deadlineOf(attempt) {
  const test = get('SELECT time_limit_min FROM tests WHERE id=?', attempt.test_id);
  const due = get(
    'SELECT tc.due_at FROM test_classes tc JOIN students s ON s.class_id=tc.class_id WHERE tc.test_id=? AND s.id=?',
    attempt.test_id, attempt.student_id)?.due_at;
  const limits = [];
  if (attempt.started_at && test.time_limit_min) limits.push(Date.parse(attempt.started_at) + test.time_limit_min * 60_000);
  if (due) limits.push(Date.parse(due));
  return limits.length ? Math.min(...limits) : null;
}

export function finishAttempt(attemptId) {
  const attempt = get('SELECT * FROM attempts WHERE id=?', attemptId);
  if (attempt.finished_at) return attempt;
  const questions = loadQuestions(attempt.test_id);
  const answers = JSON.parse(attempt.answers);
  const awarded = {};
  for (const q of questions) awarded[q.id] = scoreQuestion(q, answers[q.id]);
  const score = sumPoints(Object.values(awarded));
  const max = sumPoints(questions.map((q) => q.points));
  run('UPDATE attempts SET finished_at=?, awarded=?, score=?, max_score=? WHERE id=?',
    now(), JSON.stringify(awarded), score, max, attemptId);
  return get('SELECT * FROM attempts WHERE id=?', attemptId);
}

/** Closes attempts whose time ran out (student closed the page, lost internet, ...). */
export function finishExpired(onFinish, graceMs = 15_000) {
  for (const a of all('SELECT * FROM attempts WHERE started_at IS NOT NULL AND finished_at IS NULL')) {
    const deadline = deadlineOf(a);
    if (deadline && Date.now() > deadline + graceMs) onFinish(finishAttempt(a.id));
  }
}
