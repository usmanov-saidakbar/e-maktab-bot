// Numbers for the admin panel, always limited to what the signed-in teacher may see.
import { all, get, now } from './db.js';
import { classesOf, isRoot } from './auth.js';

const mineOnly = (t, alias) => (isRoot(t) ? '1' : `${alias}.teacher_id=${Number(t.id)}`);
const percent = (part, whole) => (whole ? Math.round((100 * part) / whole) : null);
const round1 = (value) => (value === null || value === undefined ? null : Math.round(value * 10) / 10);
const average = (list) => (list.length ? round1(list.reduce((a, b) => a + b, 0) / list.length) : null);

/** SQL condition for the students a teacher sees. Root also sees students who have no class. */
const visible = (t) => (isRoot(t) ? '1' : `st.class_id IN (SELECT class_id FROM teacher_access WHERE teacher_id=${Number(t.id)})`);

// What counts for a student: work given to their class since they joined it, plus everything they did
// (also in an earlier class). A student who joins in March is not blamed for homework due in September.
const homeworkOf = (who, mine) => `
  SELECT st.id AS student_id, h.id, h.title, h.due_at, sj.name AS subject, su.status, su.submitted_at, su.grade
  FROM students st JOIN homework_classes hc ON hc.class_id=st.class_id
  JOIN homework h ON h.id=hc.homework_id JOIN subjects sj ON sj.id=h.subject_id
  LEFT JOIN submissions su ON su.homework_id=h.id AND su.student_id=st.id
  WHERE ${who} AND ${mine} AND (COALESCE(h.due_at, h.created_at) >= st.class_since OR su.status IN ('submitted','graded'))
  UNION ALL
  SELECT st.id, h.id, h.title, h.due_at, sj.name, su.status, su.submitted_at, su.grade
  FROM students st JOIN submissions su ON su.student_id=st.id AND su.status IN ('submitted','graded')
  JOIN homework h ON h.id=su.homework_id JOIN subjects sj ON sj.id=h.subject_id
  WHERE ${who} AND ${mine} AND NOT EXISTS (SELECT 1 FROM homework_classes hc WHERE hc.homework_id=h.id AND hc.class_id=st.class_id)`;

const testsOf = (who, mine) => `
  SELECT st.id AS student_id, x.id, x.title, tc.due_at, a.started_at, a.finished_at, a.score, a.max_score
  FROM students st JOIN test_classes tc ON tc.class_id=st.class_id JOIN tests x ON x.id=tc.test_id
  LEFT JOIN attempts a ON a.test_id=x.id AND a.student_id=st.id
  WHERE ${who} AND ${mine} AND (COALESCE(tc.due_at, tc.sent_at) >= st.class_since OR a.started_at IS NOT NULL)
  UNION ALL
  SELECT st.id, x.id, x.title, NULL, a.started_at, a.finished_at, a.score, a.max_score
  FROM students st JOIN attempts a ON a.student_id=st.id AND a.finished_at IS NOT NULL JOIN tests x ON x.id=a.test_id
  WHERE ${who} AND ${mine} AND NOT EXISTS (SELECT 1 FROM test_classes tc WHERE tc.test_id=x.id AND tc.class_id=st.class_id)`;

const byStudent = (rows) => new Map(rows.map((r) => [r.student_id, r]));

/** Totals per student id. */
function summaries(who, mineHomework, mineTests) {
  const homework = byStudent(all(`SELECT student_id, COUNT(*) AS assigned,
      SUM(done) AS submitted, SUM(done AND due_at IS NOT NULL AND submitted_at > due_at) AS late,
      SUM(NOT done AND due_at IS NOT NULL AND due_at < ?) AS missed, AVG(CASE WHEN done THEN grade END) AS avg_grade
    FROM (SELECT *, COALESCE(status IN ('submitted','graded'), 0) AS done FROM (${homeworkOf(who, mineHomework)}))
    GROUP BY student_id`, now()));
  const tests = byStudent(all(`SELECT student_id, COUNT(*) AS assigned, SUM(finished_at IS NOT NULL) AS done,
      AVG(CASE WHEN finished_at IS NOT NULL AND max_score > 0 THEN 100.0 * score / max_score END) AS avg_test
    FROM (${testsOf(who, mineTests)}) GROUP BY student_id`));
  return (id) => {
    const h = homework.get(id);
    const x = tests.get(id);
    return {
      assigned: h?.assigned ?? 0,
      submitted: h?.submitted ?? 0,
      late: h?.late ?? 0,
      missed: h?.missed ?? 0,
      submit_rate: percent(h?.submitted ?? 0, h?.assigned ?? 0),
      avg_grade: round1(h?.avg_grade),
      tests_assigned: x?.assigned ?? 0,
      tests_done: x?.done ?? 0,
      avg_test: round1(x?.avg_test),
    };
  };
}

export function studentsWithStats(t) {
  const students = all(`SELECT st.id, st.name, st.phone, st.username, st.class_id, st.status, st.tg_id IS NOT NULL AS linked, c.name AS class
    FROM students st LEFT JOIN classes c ON c.id=st.class_id WHERE ${visible(t)} ORDER BY c.grade, c.name, st.name`);
  const summary = summaries(visible(t), mineOnly(t, 'h'), mineOnly(t, 'x'));
  return students.map((s) => ({ ...s, ...summary(s.id) }));
}

const only = (id) => `st.id=${Number(id)}`;

export function studentDetail(t, student) {
  return {
    ...student,
    ...summaries(only(student.id), mineOnly(t, 'h'), mineOnly(t, 'x'))(student.id),
    homework: all(`SELECT * FROM (${homeworkOf(only(student.id), mineOnly(t, 'h'))}) ORDER BY id DESC`),
    tests: all(`SELECT * FROM (${testsOf(only(student.id), mineOnly(t, 'x'))}) ORDER BY id DESC`),
  };
}

/** A student's own totals over all teachers, for the bot. */
export const summaryOf = (student) => summaries(only(student.id), '1', '1')(student.id);

/** What waits for this teacher: shown as numbers in the menu on every page. */
export const waitingCounts = (t) => ({
  to_grade: get(`SELECT COUNT(*) n FROM submissions su JOIN homework h ON h.id=su.homework_id
                 WHERE su.status='submitted' AND ${mineOnly(t, 'h')}`).n,
  pending: get(`SELECT COUNT(*) n FROM students st WHERE st.status='pending' AND ${visible(t)}`).n,
});

export function overview(t) {
  const students = studentsWithStats(t);
  const active = students.filter((s) => s.status === 'active');
  const known = (key) => (list) => average(list.filter((s) => s[key] !== null).map((s) => s[key]));
  const sum = (list, key) => list.reduce((a, s) => a + s[key], 0);
  const totals = (list) => ({
    students: list.length,
    submit_rate: percent(sum(list, 'submitted'), sum(list, 'assigned')),
    avg_grade: known('avg_grade')(list),
    avg_test: known('avg_test')(list),
  });
  const inClass = Map.groupBy(active, (s) => s.class_id);
  return {
    ...totals(active),
    ...waitingCounts(t),
    // Added by a teacher, but not in the bot yet: they receive nothing.
    invited: students.filter((s) => s.status === 'invited').length,
    homework: get(`SELECT COUNT(*) n FROM homework h WHERE ${mineOnly(t, 'h')}`).n,
    tests: get(`SELECT COUNT(*) n FROM tests x WHERE ${mineOnly(t, 'x')}`).n,
    teachers: isRoot(t) ? get("SELECT COUNT(*) n FROM teachers WHERE role='teacher'").n : null,
    // Oldest first: the student who has waited longest is graded first.
    waiting: all(`SELECT su.id AS submission_id, su.homework_id, su.submitted_at, h.title, st.name, c.name AS class
      FROM submissions su JOIN homework h ON h.id=su.homework_id JOIN students st ON st.id=su.student_id
      LEFT JOIN classes c ON c.id=st.class_id
      WHERE su.status='submitted' AND ${mineOnly(t, 'h')} ORDER BY su.submitted_at LIMIT 6`),
    classes: classesOf(t).map((c) => ({ id: c.id, name: c.name, ...totals(inClass.get(c.id) || []) })),
    // Students who most often miss deadlines.
    attention: active.filter((s) => s.missed > 0).sort((a, b) => b.missed - a.missed).slice(0, 8),
  };
}
