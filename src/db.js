import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { config } from './config.js';

export const db = new DatabaseSync(path.join(config.dataDir, 'school.db'));

db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS classes (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, grade INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS subjects (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE);

CREATE TABLE IF NOT EXISTS teachers (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'teacher',  -- root | teacher
  active INTEGER NOT NULL DEFAULT 1,
  token_hash TEXT UNIQUE,                -- for the Claude connection
  created_at TEXT NOT NULL);
-- "This teacher teaches this subject in this class."
CREATE TABLE IF NOT EXISTS teacher_access (
  teacher_id INTEGER NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
  class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  PRIMARY KEY (teacher_id, class_id, subject_id));

CREATE TABLE IF NOT EXISTS students (
  id INTEGER PRIMARY KEY,
  tg_id INTEGER UNIQUE,
  username TEXT,
  phone TEXT UNIQUE,
  name TEXT NOT NULL,
  class_id INTEGER REFERENCES classes(id),
  status TEXT NOT NULL DEFAULT 'active',  -- invited | pending | active | blocked
  created_at TEXT NOT NULL);

-- Where each Telegram user is in the conversation (survives restarts).
CREATE TABLE IF NOT EXISTS bot_state (tg_id INTEGER PRIMARY KEY, data TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS homework (
  id INTEGER PRIMARY KEY,
  teacher_id INTEGER NOT NULL REFERENCES teachers(id),
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  subject_id INTEGER NOT NULL REFERENCES subjects(id),
  due_at TEXT,
  created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS homework_classes (
  homework_id INTEGER NOT NULL REFERENCES homework(id) ON DELETE CASCADE,
  class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  PRIMARY KEY (homework_id, class_id));
CREATE TABLE IF NOT EXISTS homework_files (
  id INTEGER PRIMARY KEY,
  homework_id INTEGER NOT NULL REFERENCES homework(id) ON DELETE CASCADE,
  path TEXT NOT NULL, name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL,
  tg_file_id TEXT);

CREATE TABLE IF NOT EXISTS submissions (
  id INTEGER PRIMARY KEY,
  homework_id INTEGER NOT NULL REFERENCES homework(id) ON DELETE CASCADE,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'draft',  -- draft | submitted | graded
  note TEXT NOT NULL DEFAULT '',
  submitted_at TEXT,
  grade INTEGER,
  comment TEXT NOT NULL DEFAULT '',
  UNIQUE (homework_id, student_id));
CREATE TABLE IF NOT EXISTS submission_files (
  id INTEGER PRIMARY KEY,
  submission_id INTEGER NOT NULL REFERENCES submissions(id) ON DELETE CASCADE,
  path TEXT NOT NULL, name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL,
  tg_unique_id TEXT,
  UNIQUE (submission_id, tg_unique_id));
-- One row per chat message that added something to an answer, so it can be taken back.
CREATE TABLE IF NOT EXISTS answer_messages (
  id INTEGER PRIMARY KEY,
  submission_id INTEGER NOT NULL REFERENCES submissions(id) ON DELETE CASCADE,
  message_id INTEGER,
  file_id INTEGER REFERENCES submission_files(id) ON DELETE CASCADE,
  note TEXT NOT NULL DEFAULT '');

CREATE TABLE IF NOT EXISTS tests (
  id INTEGER PRIMARY KEY,
  teacher_id INTEGER NOT NULL REFERENCES teachers(id),
  title TEXT NOT NULL,
  subject_id INTEGER REFERENCES subjects(id),
  time_limit_min INTEGER,
  show_result INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS questions (
  id INTEGER PRIMARY KEY,
  test_id INTEGER NOT NULL REFERENCES tests(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  type TEXT NOT NULL,            -- single | multi | text
  text TEXT NOT NULL,
  options TEXT NOT NULL,         -- JSON array of strings
  correct TEXT NOT NULL,         -- JSON: option indexes, or accepted text answers
  points REAL NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS test_classes (
  test_id INTEGER NOT NULL REFERENCES tests(id) ON DELETE CASCADE,
  class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  due_at TEXT,
  sent_at TEXT NOT NULL,
  PRIMARY KEY (test_id, class_id));
CREATE TABLE IF NOT EXISTS attempts (
  id INTEGER PRIMARY KEY,
  test_id INTEGER NOT NULL REFERENCES tests(id) ON DELETE CASCADE,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE,
  started_at TEXT,
  finished_at TEXT,
  answers TEXT NOT NULL DEFAULT '{}',  -- {questionId: [indexes] | "text"}
  awarded TEXT NOT NULL DEFAULT '{}',  -- {questionId: points}
  score REAL,
  max_score REAL,
  UNIQUE (test_id, student_id));
`);

// When the student joined their class: work that was due before that is not held against them.
if (!db.prepare("SELECT 1 FROM pragma_table_info('students') WHERE name='class_since'").get()) {
  db.exec('ALTER TABLE students ADD COLUMN class_since TEXT; UPDATE students SET class_since=created_at;');
}
// Contacts a teacher fills in about themselves.
for (const column of ['phone', 'telegram'])
  if (!db.prepare("SELECT 1 FROM pragma_table_info('teachers') WHERE name=?").get(column)) db.exec(`ALTER TABLE teachers ADD COLUMN ${column} TEXT`);

db.exec(`
CREATE INDEX IF NOT EXISTS students_class ON students(class_id);
CREATE INDEX IF NOT EXISTS homework_classes_class ON homework_classes(class_id);
CREATE INDEX IF NOT EXISTS homework_files_homework ON homework_files(homework_id);
CREATE INDEX IF NOT EXISTS submissions_student ON submissions(student_id);
CREATE INDEX IF NOT EXISTS submissions_status ON submissions(status, submitted_at);
CREATE INDEX IF NOT EXISTS answer_messages_submission ON answer_messages(submission_id);
CREATE INDEX IF NOT EXISTS answer_messages_file ON answer_messages(file_id);
CREATE INDEX IF NOT EXISTS questions_test ON questions(test_id);
CREATE INDEX IF NOT EXISTS test_classes_class ON test_classes(class_id);
CREATE INDEX IF NOT EXISTS attempts_student ON attempts(student_id);
CREATE INDEX IF NOT EXISTS attempts_open ON attempts(started_at) WHERE finished_at IS NULL;
`);

export const now = () => new Date().toISOString();
export const all = (sql, ...args) => db.prepare(sql).all(...args);
export const get = (sql, ...args) => db.prepare(sql).get(...args);
export const run = (sql, ...args) => db.prepare(sql).run(...args);
export const insert = (sql, ...args) => Number(run(sql, ...args).lastInsertRowid);

export function tx(fn) {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export const getSetting = (key, fallback) => get('SELECT value FROM settings WHERE key=?', key)?.value ?? fallback;
export const setSetting = (key, value) =>
  run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', key, String(value));

// First start: classes 1–11 and the usual subjects. The teacher can edit both.
if (!getSetting('seeded')) {
  tx(() => {
    for (let g = 1; g <= 11; g++) run('INSERT INTO classes(name, grade) VALUES(?,?)', String(g), g);
    for (const s of ['Matematika', 'Ona tili', 'Ingliz tili', 'Rus tili', 'Fizika', 'Kimyo', 'Biologiya', 'Tarix', 'Informatika'])
      run('INSERT INTO subjects(name) VALUES(?)', s);
    setSetting('seeded', 1);
  });
}
