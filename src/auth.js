import { randomBytes, scryptSync, timingSafeEqual, createHmac } from 'node:crypto';
import { config } from './config.js';
import { all, get, run, getSetting, setSetting, now } from './db.js';
import { fail } from './errors.js';

export function hashPassword(password, salt = randomBytes(16).toString('hex')) {
  return `${salt}:${scryptSync(password, salt, 32).toString('hex')}`;
}

export function checkPassword(password, stored) {
  const [salt] = stored.split(':');
  const a = Buffer.from(hashPassword(password, salt));
  const b = Buffer.from(stored);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Compares two strings without leaking how much of them matches. */
const same = (a, b) => {
  const [x, y] = [Buffer.from(String(a)), Buffer.from(String(b))];
  return x.length === y.length && timingSafeEqual(x, y);
};

// Checked when the login does not exist, so the answer takes as long as for a real one.
const NOBODY = hashPassword(randomBytes(16).toString('hex'));
export const checkLogin = (teacher, password) => checkPassword(password, teacher?.password_hash ?? NOBODY) && Boolean(teacher);

/** The root account is "admin"; its password always comes from .env, so it can't be lost. */
export function syncRootAccount() {
  if (config.adminPassword === 'admin') console.warn('The admin password is still "admin": change ADMIN_PASSWORD in .env before real use.');
  const root = get("SELECT * FROM teachers WHERE role='root'");
  if (!root) {
    run("INSERT INTO teachers(username,name,password_hash,role,created_at) VALUES('admin','Administrator',?,'root',?)",
      hashPassword(config.adminPassword), now());
  } else if (!checkPassword(config.adminPassword, root.password_hash)) {
    run('UPDATE teachers SET password_hash=? WHERE id=?', hashPassword(config.adminPassword), root.id);
  }
}

function secret() {
  let s = getSetting('session_secret');
  if (!s) setSetting('session_secret', (s = randomBytes(32).toString('hex')));
  return s;
}

const WEEK = 7 * 24 * 3600 * 1000;
// The password hash is part of the signature, so changing a password ends old sessions.
const sign = (id, exp, hash) => createHmac('sha256', secret()).update(`${id}.${exp}.${hash}`).digest('base64url');

export function sessionCookie(teacher, maxAge = WEEK) {
  const exp = Date.now() + maxAge;
  const value = maxAge ? `${teacher.id}.${exp}.${sign(teacher.id, exp, teacher.password_hash)}` : '';
  const secure = config.publicUrl.startsWith('https:') ? '; Secure' : '';
  return `session=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge / 1000}${secure}`;
}

export function requireTeacher(req, res, next) {
  const value = /(?:^|;\s*)session=([^;]+)/.exec(req.headers.cookie || '')?.[1];
  const [id, exp, sig] = (value || '').split('.');
  const teacher = id && get('SELECT * FROM teachers WHERE id=? AND active=1', Number(id));
  if (!teacher || Number(exp) < Date.now() || !same(sig, sign(teacher.id, exp, teacher.password_hash)))
    fail(401, 'unauthorized');
  req.teacher = teacher;
  next();
}

export function requireRoot(req, res, next) {
  if (!isRoot(req.teacher)) fail(403, 'forbidden');
  next();
}

// ---- What a teacher may see and do. Root may do everything. ----

export const isRoot = (t) => t.role === 'root';

export const classesOf = (t) =>
  isRoot(t)
    ? all('SELECT * FROM classes ORDER BY grade, name')
    : all('SELECT DISTINCT c.* FROM classes c JOIN teacher_access a ON a.class_id=c.id WHERE a.teacher_id=? ORDER BY grade, name', t.id);

export const accessOf = (t) => all('SELECT class_id, subject_id FROM teacher_access WHERE teacher_id=?', t.id);

export function assertClass(t, classId) {
  if (!classesOf(t).some((c) => c.id === Number(classId))) fail(403, 'not_your_class');
}

export function assertTeaches(t, subjectId, classIds) {
  if (!get('SELECT 1 FROM subjects WHERE id=?', subjectId)) fail(400, 'subject_required');
  for (const classId of classIds) {
    if (!get('SELECT 1 FROM classes WHERE id=?', classId)) fail(400, 'class_required');
    if (!isRoot(t) && !get('SELECT 1 FROM teacher_access WHERE teacher_id=? AND class_id=? AND subject_id=?', t.id, classId, subjectId))
      fail(403, 'not_your_subject');
  }
}

/** Loads a homework or test row, or 404 if it isn't this teacher's. */
export function owned(t, table, id) {
  const row = get(`SELECT * FROM ${table} WHERE id=?`, Number(id));
  if (!row || (!isRoot(t) && row.teacher_id !== t.id)) fail(404, 'not_found');
  return row;
}
