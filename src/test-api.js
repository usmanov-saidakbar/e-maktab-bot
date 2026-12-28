// The page where a student solves a test. The secret token in the link identifies them.
import express from 'express';
import { get, run, now, getSetting } from './db.js';
import { fail } from './errors.js';
import { loadQuestions, deadlineOf, finishAttempt } from './quiz.js';
import { notifyTestFinished } from './notify.js';

export const testApi = express.Router({ mergeParams: true });
testApi.use(express.json({ limit: '200kb' }));

const GRACE_MS = 15_000; // slow mobile internet

testApi.use((req, res, next) => {
  const attempt = get('SELECT * FROM attempts WHERE token=?', req.params.token);
  if (!attempt) fail(404, 'bad_link');
  const student = get('SELECT s.*, c.name AS class FROM students s LEFT JOIN classes c ON c.id=s.class_id WHERE s.id=?', attempt.student_id);
  if (student.status === 'blocked') fail(403, 'blocked');
  req.attempt = attempt;
  req.student = student;
  req.test = get('SELECT t.*, s.name AS subject FROM tests t LEFT JOIN subjects s ON s.id=t.subject_id WHERE t.id=?', attempt.test_id);
  const sent = get('SELECT due_at FROM test_classes WHERE test_id=? AND class_id=?', attempt.test_id, student.class_id);
  if (!attempt.finished_at) {
    // The test was sent to another class, or the student moved since.
    if (!sent && !attempt.started_at) fail(403, 'not_for_your_class');
    const deadline = deadlineOf(attempt);
    if (attempt.started_at && deadline && Date.now() > deadline + GRACE_MS) {
      req.attempt = finishAttempt(attempt.id);
      notifyTestFinished(req.attempt);
    }
  }
  next();
});

function info(req) {
  const { attempt, test, student } = req;
  const questions = loadQuestions(test.id);
  const deadline = deadlineOf(attempt);
  const status = attempt.finished_at ? 'finished' : attempt.started_at ? 'running'
    : deadline && deadline < Date.now() ? 'closed' : 'ready';
  return {
    status,
    student: student.name,
    class: student.class,
    bot: getSetting('bot_username', ''),
    title: test.title,
    subject: test.subject,
    question_count: questions.length,
    time_limit_min: test.time_limit_min,
    seconds_left: !attempt.finished_at && deadline ? Math.max(0, Math.round((deadline - Date.now()) / 1000)) : null,
    result: attempt.finished_at && test.show_result ? { score: attempt.score, max: attempt.max_score } : null,
    // Questions only after "Start", and never the correct answers.
    questions: status === 'running' ? questions.map(({ id, type, text, options, points }) => ({ id, type, text, options, points })) : undefined,
    answers: status === 'running' ? JSON.parse(attempt.answers) : undefined,
  };
}

function saveAnswers(req) {
  if (req.attempt.finished_at) fail(409, 'already_finished');
  if (!req.attempt.started_at) fail(409, 'not_started');
  const answers = req.body?.answers;
  if (!answers || typeof answers !== 'object') return;
  const clean = {};
  for (const q of loadQuestions(req.test.id)) {
    const value = answers[q.id];
    if (q.type === 'text' && typeof value === 'string') clean[q.id] = value.slice(0, 500);
    else if (q.type !== 'text' && Array.isArray(value)) clean[q.id] = value.filter(Number.isInteger).slice(0, q.options.length);
  }
  run('UPDATE attempts SET answers=? WHERE id=?', JSON.stringify(clean), req.attempt.id);
}

testApi.get('/', (req, res) => res.json(info(req)));

testApi.post('/start', (req, res) => {
  const status = info(req).status;
  if (status === 'closed') fail(409, 'closed');
  if (status === 'ready') {
    run('UPDATE attempts SET started_at=? WHERE id=?', now(), req.attempt.id);
    req.attempt = get('SELECT * FROM attempts WHERE id=?', req.attempt.id);
  }
  res.json(info(req));
});

testApi.put('/answers', (req, res) => {
  saveAnswers(req);
  res.json({ ok: true });
});

testApi.post('/finish', (req, res) => {
  if (!req.attempt.finished_at) {
    saveAnswers(req);
    req.attempt = finishAttempt(req.attempt.id);
    notifyTestFinished(req.attempt);
  }
  res.json(info(req));
});
