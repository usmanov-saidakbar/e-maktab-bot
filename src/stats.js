// Numbers for the admin panel, always limited to what the signed-in teacher may see.
import { all, get, now } from './db.js';
import { classesOf, isRoot } from './auth.js';

const marks = (list) => list.map(() => '?').join(',') || 'NULL';
const mineOnly = (t, alias) => (isRoot(t) ? '1' : `${alias}.teacher_id=${Number(t.id)}`);
const percent = (part, whole) => (whole ? Math.round((100 * part) / whole) : null);
const average = (list) => (list.length ? Math.round((list.reduce((a, b) => a + b, 0) / list.length) * 10) / 10 : null);

/** Every homework and test assigned to each visible student, with what they did. */
function activity(t, classIds) {
  if (!classIds.length) return { homework: [], tests: [] };
  const homework = all(`SELECT st.id AS student_id, h.id, h.title, h.due_at, sj.name AS subject, su.status, su.submitted_at, su.grade
    FROM students st
    JOIN homework_classes hc ON hc.class_id=st.class_id
    JOIN homework h ON h.id=hc.homework_id AND ${mineOnly(t, 'h')}
    JOIN subjects sj ON sj.id=h.subject_id
    LEFT JOIN submissions su ON su.homework_id=h.id AND su.student_id=st.id
    WHERE st.class_id IN (${marks(classIds)}) ORDER BY h.id DESC`, ...classIds);
  const tests = all(`SELECT st.id AS student_id, x.id, x.title, tc.due_at, a.finished_at, a.score, a.max_score
    FROM students st
    JOIN test_classes tc ON tc.class_id=st.class_id
    JOIN tests x ON x.id=tc.test_id AND ${mineOnly(t, 'x')}
    LEFT JOIN attempts a ON a.test_id=x.id AND a.student_id=st.id
    WHERE st.class_id IN (${marks(classIds)}) ORDER BY x.id DESC`, ...classIds);
  return { homework, tests };
}

const handedIn = (h) => h.status === 'submitted' || h.status === 'graded';

function summarize(homework, tests) {
  const done = homework.filter(handedIn);
  const finished = tests.filter((x) => x.finished_at);
  return {
    assigned: homework.length,
    submitted: done.length,
    late: done.filter((h) => h.due_at && h.submitted_at > h.due_at).length,
    missed: homework.filter((h) => !handedIn(h) && h.due_at && h.due_at < now()).length,
    submit_rate: percent(done.length, homework.length),
    avg_grade: average(done.filter((h) => h.grade).map((h) => h.grade)),
    tests_assigned: tests.length,
    tests_done: finished.length,
    avg_test: average(finished.filter((x) => x.max_score).map((x) => (100 * x.score) / x.max_score)),
  };
}

const group = (list) => Map.groupBy(list, (x) => x.student_id);

export function studentsWithStats(t) {
  const classIds = classesOf(t).map((c) => c.id);
  // Root also sees students who have no class (for example after a class was deleted).
  const where = isRoot(t) ? '1' : `s.class_id IN (${marks(classIds)})`;
  const students = all(`SELECT s.id, s.name, s.phone, s.username, s.class_id, s.status, s.tg_id IS NOT NULL AS linked, c.name AS class
    FROM students s LEFT JOIN classes c ON c.id=s.class_id WHERE ${where} ORDER BY c.grade, c.name, s.name`,
    ...(isRoot(t) ? [] : classIds));
  const { homework, tests } = activity(t, classIds);
  const h = group(homework);
  const x = group(tests);
  return students.map((s) => ({ ...s, ...summarize(h.get(s.id) || [], x.get(s.id) || []) }));
}

export function studentDetail(t, student) {
  const { homework, tests } = activity(t, student.class_id ? [student.class_id] : []);
  const own = (list) => list.filter((r) => r.student_id === student.id);
  return { ...student, ...summarize(own(homework), own(tests)), homework: own(homework), tests: own(tests) };
}

export function overview(t) {
  const students = studentsWithStats(t);
  const active = students.filter((s) => s.status === 'active');
  const classes = classesOf(t).map((c) => {
    const list = active.filter((s) => s.class_id === c.id);
    const sum = (key) => list.reduce((a, s) => a + s[key], 0);
    return {
      id: c.id,
      name: c.name,
      students: list.length,
      submit_rate: percent(sum('submitted'), sum('assigned')),
      avg_grade: average(list.filter((s) => s.avg_grade).map((s) => s.avg_grade)),
      avg_test: average(list.filter((s) => s.avg_test !== null).map((s) => s.avg_test)),
    };
  });
  return {
    students: active.length,
    pending: students.filter((s) => s.status === 'pending').length,
    homework: get(`SELECT COUNT(*) n FROM homework h WHERE ${mineOnly(t, 'h')}`).n,
    tests: get(`SELECT COUNT(*) n FROM tests x WHERE ${mineOnly(t, 'x')}`).n,
    to_grade: get(`SELECT COUNT(*) n FROM submissions su JOIN homework h ON h.id=su.homework_id
                   WHERE su.status='submitted' AND ${mineOnly(t, 'h')}`).n,
    classes,
    // Students who most often miss deadlines.
    attention: active.filter((s) => s.missed > 0).sort((a, b) => b.missed - a.missed).slice(0, 10),
  };
}
