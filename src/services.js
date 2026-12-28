// Homework and test actions. The web panel and Claude (MCP) both go through here,
// so they follow exactly the same permission rules.
import { all, get, run, insert, tx, now } from './db.js';
import { fail } from './errors.js';
import { isRoot, accessOf, assertTeaches, owned } from './auth.js';
import { saveFile } from './files.js';
import { loadQuestions, saveQuestions, questionProblems, finishExpired } from './quiz.js';
import { notifyHomework, notifyTest, notifyTestFinished, reachable } from './notify.js';

export const text = (value, max = 200) => String(value ?? '').trim().slice(0, max);
export const ids = (value) => [...new Set([value].flat().filter(Boolean).map(Number))];
const dateOrNull = (value) => (value && !Number.isNaN(Date.parse(value)) ? new Date(value).toISOString() : null);
const classNames = (table, key, id) =>
  all(`SELECT c.id, c.name FROM classes c JOIN ${table} x ON x.class_id=c.id WHERE x.${key}=? ORDER BY c.grade, c.name`, id);

// ---- Homework ----

/** Students a homework is for, plus anyone who answered and has since changed class. */
export function homeworkRoster(homeworkId) {
  return all(`SELECT st.id AS student_id, st.name, c.name AS class, st.status AS account, su.id AS submission_id, su.status,
      su.submitted_at, su.grade, su.comment, su.note
    FROM students st
    LEFT JOIN classes c ON c.id=st.class_id
    LEFT JOIN submissions su ON su.student_id=st.id AND su.homework_id=?
    WHERE (st.class_id IN (SELECT class_id FROM homework_classes WHERE homework_id=?) AND st.status IN ('active','invited'))
       OR su.id IS NOT NULL
    ORDER BY c.grade, c.name, st.name`, homeworkId, homeworkId);
}

export function listHomework(t) {
  const mine = isRoot(t) ? '1' : `h.teacher_id=${Number(t.id)}`;
  const classes = Map.groupBy(all(`SELECT hc.homework_id, c.id, c.name,
      (SELECT COUNT(*) FROM students st WHERE st.class_id=c.id AND st.status IN ('active','invited')) AS students
    FROM homework_classes hc JOIN homework h ON h.id=hc.homework_id JOIN classes c ON c.id=hc.class_id
    WHERE ${mine} ORDER BY c.grade, c.name`), (r) => r.homework_id);
  // The same people as in homeworkRoster, counted in one pass.
  const answers = new Map(all(`SELECT su.homework_id, SUM(su.status IN ('submitted','graded')) AS submitted, SUM(su.status='submitted') AS to_grade,
      SUM(hc.class_id IS NULL OR st.status NOT IN ('active','invited')) AS others
    FROM submissions su JOIN homework h ON h.id=su.homework_id JOIN students st ON st.id=su.student_id
    LEFT JOIN homework_classes hc ON hc.homework_id=su.homework_id AND hc.class_id=st.class_id
    WHERE ${mine} GROUP BY su.homework_id`).map((r) => [r.homework_id, r]));
  return all(`SELECT h.*, s.name AS subject, tc.name AS teacher FROM homework h
    JOIN subjects s ON s.id=h.subject_id JOIN teachers tc ON tc.id=h.teacher_id
    WHERE ${mine} ORDER BY h.id DESC`).map((h) => {
    const list = classes.get(h.id) || [];
    const a = answers.get(h.id) || { submitted: 0, to_grade: 0, others: 0 };
    return {
      ...h,
      classes: list.map(({ id, name }) => ({ id, name })),
      total: list.reduce((n, c) => n + c.students, 0) + a.others,
      submitted: a.submitted,
      to_grade: a.to_grade,
    };
  });
}

/** files: [{buffer, name}] */
export async function createHomework(t, body, files = []) {
  const title = text(body.title);
  const subjectId = Number(body.subject_id);
  const classIds = ids(body.class_ids);
  if (!title) fail(400, 'title_required');
  if (!classIds.length) fail(400, 'class_required');
  assertTeaches(t, subjectId, classIds);
  if (!files.length && !text(body.description)) fail(400, 'file_or_text_required');
  const due = dateOrNull(body.due_at);
  if (due && due < now()) fail(400, 'due_in_past');

  const saved = [];
  for (const f of files) saved.push(await saveFile(f.buffer, f.name));
  const id = tx(() => {
    const hwId = insert('INSERT INTO homework(teacher_id,title,description,subject_id,due_at,created_at) VALUES(?,?,?,?,?,?)',
      t.id, title, text(body.description, 2000), subjectId, due, now());
    for (const c of classIds) run('INSERT INTO homework_classes VALUES(?,?)', hwId, c);
    for (const f of saved) run('INSERT INTO homework_files(homework_id,path,name,mime,size) VALUES(?,?,?,?,?)', hwId, f.path, f.name, f.mime, f.size);
    return hwId;
  });
  const students = reachable(classIds);
  notifyHomework(id, students);
  return { id, notified: students.length };
}

export function homeworkDetail(t, id) {
  const hw = owned(t, 'homework', id);
  const filesOf = (submissionId) => all('SELECT id,name,mime,size FROM submission_files WHERE submission_id=? ORDER BY id', submissionId);
  return {
    ...hw,
    subject: get('SELECT name FROM subjects WHERE id=?', hw.subject_id).name,
    classes: classNames('homework_classes', 'homework_id', hw.id),
    files: all('SELECT id,name,mime,size FROM homework_files WHERE homework_id=?', hw.id),
    students: homeworkRoster(hw.id).map((r) => ({ ...r, files: r.submission_id ? filesOf(r.submission_id) : [] })),
  };
}

export function updateHomework(t, id, body) {
  const hw = owned(t, 'homework', id);
  const title = body.title === undefined ? hw.title : text(body.title);
  if (!title) fail(400, 'title_required');
  const description = body.description === undefined ? hw.description : text(body.description, 2000);
  const due = body.due_at === undefined ? hw.due_at : dateOrNull(body.due_at);
  if (due && due !== hw.due_at && due < now()) fail(400, 'due_in_past');
  run('UPDATE homework SET title=?, description=?, due_at=? WHERE id=?', title, description, due, hw.id);
}

// ---- Tests ----

const hasStarted = (testId) => Boolean(get('SELECT 1 FROM attempts WHERE test_id=? AND started_at IS NOT NULL', testId));

function testSummary(test) {
  const questions = loadQuestions(test.id);
  const assigned = get(`SELECT COUNT(*) n FROM students WHERE status IN ('active','invited')
    AND class_id IN (SELECT class_id FROM test_classes WHERE test_id=?)`, test.id).n;
  const average = get('SELECT AVG(100.0 * score / max_score) v FROM attempts WHERE test_id=? AND finished_at IS NOT NULL AND max_score>0', test.id).v;
  return {
    assigned,
    avg_percent: average === null ? null : Math.round(average),
    ...test,
    subject: get('SELECT name FROM subjects WHERE id=?', test.subject_id)?.name,
    teacher: get('SELECT name FROM teachers WHERE id=?', test.teacher_id).name,
    question_count: questions.length,
    problems: questionProblems(questions),
    classes: all('SELECT c.id, c.name, tc.due_at, tc.sent_at FROM test_classes tc JOIN classes c ON c.id=tc.class_id WHERE tc.test_id=? ORDER BY c.grade, c.name', test.id),
    finished: get('SELECT COUNT(*) n FROM attempts WHERE test_id=? AND finished_at IS NOT NULL', test.id).n,
    locked: hasStarted(test.id),
  };
}

function testFields(t, body) {
  const title = text(body.title);
  const subjectId = Number(body.subject_id) || null;
  if (!title) fail(400, 'title_required');
  assertTeaches(t, subjectId, []);
  if (!isRoot(t) && !accessOf(t).some((a) => a.subject_id === subjectId)) fail(403, 'not_your_subject');
  const limit = Math.round(Number(body.time_limit_min));
  return [title, subjectId, limit > 0 ? Math.min(limit, 600) : null, body.show_result === false ? 0 : 1];
}

export const listTests = (t) =>
  all(`SELECT * FROM tests ${isRoot(t) ? '' : 'WHERE teacher_id=' + Number(t.id)} ORDER BY id DESC`).map(testSummary);

export function testDetail(t, id) {
  const test = owned(t, 'tests', id);
  return { ...testSummary(test), questions: loadQuestions(test.id) };
}

export function createTest(t, body) {
  const values = testFields(t, body);
  return tx(() => {
    const testId = insert('INSERT INTO tests(teacher_id,title,subject_id,time_limit_min,show_result,created_at) VALUES(?,?,?,?,?,?)',
      t.id, ...values, now());
    saveQuestions(testId, body.questions || []);
    return testId;
  });
}

/** A new unsent copy, e.g. for another class next term or to change a test students already took. */
export function copyTest(t, id) {
  const test = owned(t, 'tests', id);
  return createTest(t, {
    title: `${test.title} (nusxa)`.slice(0, 200), subject_id: test.subject_id, time_limit_min: test.time_limit_min,
    show_result: Boolean(test.show_result), questions: loadQuestions(test.id),
  });
}

export function updateTest(t, id, body) {
  const test = owned(t, 'tests', id);
  // Somebody started while the teacher was editing: say so instead of dropping the changes.
  if (body.questions && hasStarted(test.id)) fail(409, 'test_locked');
  const values = testFields(t, body);
  const sent = all('SELECT class_id FROM test_classes WHERE test_id=?', test.id);
  if (sent.length) {
    assertTeaches(t, values[1], sent.map((r) => r.class_id));
    if (body.questions && questionProblems(body.questions).length) fail(400, 'test_has_problems');
  }
  tx(() => {
    run('UPDATE tests SET title=?, subject_id=?, time_limit_min=?, show_result=? WHERE id=?', ...values, test.id);
    if (body.questions) saveQuestions(test.id, body.questions);
  });
}

export function sendTest(t, id, body) {
  const test = owned(t, 'tests', id);
  const classIds = ids(body.class_ids);
  if (!classIds.length) fail(400, 'class_required');
  assertTeaches(t, test.subject_id, classIds);
  const problems = questionProblems(loadQuestions(test.id));
  if (problems.length) fail(400, 'test_has_problems', { problems });
  const due = dateOrNull(body.due_at);
  if (due && due < now()) fail(400, 'due_in_past');
  for (const c of classIds)
    run(`INSERT INTO test_classes(test_id,class_id,due_at,sent_at) VALUES(?,?,?,?)
         ON CONFLICT(test_id,class_id) DO UPDATE SET due_at=excluded.due_at, sent_at=excluded.sent_at`, test.id, c, due, now());
  return { notified: notifyTest(test.id, classIds) };
}

export function testResults(t, id) {
  const test = owned(t, 'tests', id);
  finishExpired(notifyTestFinished);
  const questions = loadQuestions(test.id);
  const rows = all(`SELECT st.id AS student_id, st.name, c.name AS class, a.id AS attempt_id, a.started_at, a.finished_at,
      a.score, a.max_score, a.answers, a.awarded
    FROM students st
    LEFT JOIN classes c ON c.id=st.class_id
    LEFT JOIN attempts a ON a.student_id=st.id AND a.test_id=?
    WHERE (st.class_id IN (SELECT class_id FROM test_classes WHERE test_id=?) AND st.status IN ('active','invited'))
       OR a.started_at IS NOT NULL
    ORDER BY c.grade, c.name, st.name`, test.id, test.id)
    .map((r) => ({ ...r, answers: JSON.parse(r.answers || '{}'), awarded: JSON.parse(r.awarded || '{}') }));
  const done = rows.filter((r) => r.finished_at);
  return {
    test: testSummary(test),
    students: rows,
    questions: questions.map((q) => ({
      ...q,
      correct_percent: done.length ? Math.round((100 * done.filter((r) => r.awarded[q.id] >= q.points).length) / done.length) : null,
    })),
  };
}
