// Shared pieces of the teacher panel: server calls, messages, dates, tables, form fields.
import { h, openDialog, confirmDialog } from '../dom.js';
import { icon } from '../icons.js';
import { T } from './i18n.js';

export { h, T, icon, openDialog };
export const state = { me: null };
export const isRoot = () => state.me.role === 'root';

/** What belongs to the page on screen: `signal` ends its listeners, `unsaved` asks before leaving. */
export const page = { signal: null, unsaved: null };
export const reload = () => dispatchEvent(new Event('reload-page'));
export const go = (hash) => { page.unsaved = null; location.hash = hash; };

export async function api(url, { method = 'GET', body } = {}) {
  const isForm = body instanceof FormData;
  let res;
  try {
    res = await fetch(`/api/admin${url}`, {
      method,
      headers: body && !isForm ? { 'content-type': 'application/json' } : undefined,
      body: isForm ? body : body && JSON.stringify(body),
    });
  } catch {
    throw Object.assign(new Error('offline'), { code: 'offline' });
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && url !== '/login') {
    state.me = null;
    go('#/login');
    dispatchEvent(new HashChangeEvent('hashchange'));
  }
  if (!res.ok) throw Object.assign(new Error(data.error || 'server_error'), { code: data.error || 'server_error', data });
  return data;
}

let timer;
export function toast(message, isError = false) {
  const el = document.getElementById('toast');
  el.textContent = message;
  el.className = isError ? 'show error' : 'show';
  clearTimeout(timer);
  timer = setTimeout(() => (el.className = ''), isError ? 5500 : 3500);
}

/** Runs an action, showing the button as busy meanwhile and any error afterwards. */
export const act = (fn) => async (event) => {
  event?.preventDefault?.();
  const button = event?.submitter || (event?.currentTarget instanceof HTMLButtonElement ? event.currentTarget : null);
  if (button) button.disabled = true;
  const busy = button && setTimeout(() => button.classList.add('busy'), 150);
  try {
    await fn(event);
  } catch (err) {
    if (!err.code) console.error(err); // a code is an expected answer, such as a missing field
    toast(T(err.code || 'server_error'), true);
  } finally {
    clearTimeout(busy);
    if (button) { button.disabled = false; button.classList.remove('busy'); }
  }
};

export const ask = (title, { text, ok = T('Yes'), danger = false } = {}) =>
  confirmDialog({ title, text, ok, cancel: T('Cancel'), danger });
export const askDelete = (name, text = T('It cannot be undone.')) =>
  ask(T('Delete “{name}”?', { name }), { text, ok: T('Delete'), danger: true });

/** Copies text. The clipboard API exists only on https and localhost, so there is an older way for http. */
export async function copyText(value) {
  if (navigator.clipboard) await navigator.clipboard.writeText(value);
  else {
    const area = h('textarea', { value, style: 'position:fixed;opacity:0' });
    document.body.append(area);
    area.select();
    document.execCommand('copy');
    area.remove();
  }
  toast(T('Copied'));
}

// ---- Dates, in Uzbek (browsers rarely know it) ----

const MONTHS = ['yan', 'fev', 'mar', 'apr', 'may', 'iyn', 'iyl', 'avg', 'sen', 'okt', 'noy', 'dek'];
const LONG_MONTHS = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'];
const DAYS = ['Yakshanba', 'Dushanba', 'Seshanba', 'Chorshanba', 'Payshanba', 'Juma', 'Shanba'];
const two = (n) => String(n).padStart(2, '0');
const clock = (d) => `${two(d.getHours())}:${two(d.getMinutes())}`;
const midnight = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const daysFromToday = (d) => Math.round((midnight(d) - midnight(new Date())) / 86_400_000);

export const longToday = () => {
  const d = new Date();
  return `${DAYS[d.getDay()]}, ${d.getDate()}-${LONG_MONTHS[d.getMonth()]}`;
};
export function date(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  const day = { '-1': T('yesterday'), 0: T('today'), 1: T('tomorrow') }[daysFromToday(d)]
    ?? `${d.getDate()}-${MONTHS[d.getMonth()]}${d.getFullYear() === new Date().getFullYear() ? '' : ` ${d.getFullYear()}`}`;
  return `${day}, ${clock(d)}`;
}
/** A deadline: grey once it has passed, orange on its last day. */
export function due(iso) {
  if (!iso) return h('span', { class: 'muted' }, T('no deadline'));
  const left = new Date(iso) - Date.now();
  return h('span', { class: `due ${left < 0 ? 'muted' : left < 86_400_000 ? 'soon' : ''}` }, icon(left < 0 ? 'lock' : 'clock', 15), date(iso));
}
const localValue = (d) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${clock(d)}`;

// ---- Small displays ----

export const dash = (value, suffix = '') => (value === null || value === undefined ? '—' : `${String(value).replace('.', ',')}${suffix}`);
const BADGE_ICON = { ok: 'circle-check', warn: 'triangle-alert', bad: 'circle-x', mark: 'clock', '': 'circle' };
export const badge = (text, kind = '', name = BADGE_ICON[kind]) => h('span', { class: `badge ${kind}` }, icon(name, 15), text);
export const meter = (value, label = dash(value, '%')) => h('div', { class: 'meter' }, h('i', { style: `--v:${value || 0}%` }), h('span', { class: 'num' }, label));
export const button = (name, label, onclick, kind = '') => h('button', { type: 'button', class: kind, onclick }, icon(name), label);
export const linkButton = (name, label, href, kind = '', extra = {}) => h('a', { class: `button ${kind}`, href, ...extra }, icon(name), label);
export const iconButton = (name, label, onclick, kind = 'quiet') =>
  h('button', { type: 'button', class: `square ${kind}`, title: label, 'aria-label': label, onclick }, icon(name));
export const names = (list) => list.map((x) => x.name).join(', ');

export const pageHead = (title, { sub, back, actions } = {}) =>
  h('header', { class: 'head' },
    back && h('a', { class: 'back', href: back[0] }, icon('chevron-left', 18), back[1]),
    h('div', { class: 'head-row' },
      h('div', { class: 'grow' }, h('h1', { tabindex: -1 }, title), sub && h('p', { class: 'muted sub' }, sub)),
      actions && h('div', { class: 'row' }, actions)));

export const empty = (name, title, text, action) =>
  h('div', { class: 'empty' }, icon(name, 36), h('h2', {}, title), text && h('p', { class: 'muted' }, text), action);

/** cells: one array per row. On a phone each row becomes a card with the headings beside the values. */
export function table(head, rows, { onEmpty = T('Nothing here yet'), step = 50, className = null } = {}) {
  if (!rows.length) return h('p', { class: 'muted nothing' }, onEmpty);
  const body = h('tbody');
  let shown = 0;
  const more = h('button', { type: 'button', class: 'more', onclick: () => add() });
  const add = () => {
    body.append(...rows.slice(shown, shown + step).map((cells) =>
      h('tr', {}, cells.map((c, i) => h('td', { 'data-l': i ? head[i] : null, class: c == null || c === '—' || c === '' ? 'none' : null }, c ?? '—')))));
    shown += step;
    more.hidden = shown >= rows.length;
    more.textContent = T('Show more ({n} left)', { n: rows.length - shown });
  };
  add();
  return h('div', {}, h('table', { class: className }, h('thead', {}, h('tr', {}, head.map((x) => h('th', {}, x)))), body), more);
}

// ---- Form fields ----

export const field = (label, input, hint) => h('label', { class: 'field' }, h('span', {}, label), input, hint && h('small', { class: 'muted' }, hint));
export const check = (label, input) => h('label', { class: 'check' }, input, h('span', {}, label));
export const select = (items, props = {}) => h('select', props, items.map(([value, label]) => h('option', { value }, label)));

/** Buttons that switch on and off. items: [value, label, note] */
export function chips(items, selected = [], onchange = () => {}) {
  const boxes = items.map(([value, label, note]) => {
    const input = h('input', { type: 'checkbox', checked: selected.includes(value), onchange: () => onchange() });
    return { value, input, el: h('label', { class: 'chip' }, input, h('span', {}, label, note !== undefined && h('small', {}, note))) };
  });
  return {
    el: h('div', { class: 'chips' }, boxes.map((b) => b.el)),
    values: () => boxes.filter((b) => b.input.checked).map((b) => b.value),
    setAll: (on) => { for (const b of boxes) b.input.checked = on; onchange(); },
  };
}

/** One of several, as tabs. items: [value, label, count] */
export function tabs(items, value, onchange) {
  const el = h('div', { class: 'tabs', role: 'tablist' }, items.map(([id, label, count]) => h('button', {
    type: 'button', role: 'tab', 'aria-selected': String(id === value),
    onclick: (e) => {
      for (const b of el.children) b.setAttribute('aria-selected', String(b === e.currentTarget));
      onchange(id);
    },
  }, label, count !== undefined && h('span', { class: 'count' }, count))));
  return el;
}

/** Classes the signed-in teacher may use for a subject (root: all). */
export function classesFor(subjectId) {
  const { me } = state;
  if (isRoot()) return me.classes;
  const allowed = new Set(me.access.filter((a) => a.subject_id === Number(subjectId)).map((a) => a.class_id));
  return me.classes.filter((c) => allowed.has(c.id));
}
export function mySubjects() {
  const { me } = state;
  return isRoot() ? me.subjects : me.subjects.filter((s) => me.access.some((a) => a.subject_id === s.id));
}

/** Class chips that follow the chosen subject, and how many students will really get the message. */
export function classPicker(subjectId) {
  let list;
  let classes;
  const el = h('div', { class: 'field' });
  const reach = h('p', { class: 'reach', role: 'status' });
  const values = () => list.values();
  const students = () => classes.filter((c) => values().includes(c.id)).reduce((n, c) => n + c.reachable, 0);
  const count = () => {
    const n = students();
    reach.className = `reach ${values().length && !n ? 'bad' : ''}`;
    reach.textContent = !values().length ? T('Choose one or more classes.')
      : n ? T('{n} students will get it in Telegram.', { n }) : T('Nobody in these classes has joined the bot yet.');
  };
  const show = (id) => {
    classes = classesFor(id);
    list = chips(classes.map((c) => [c.id, c.name, c.reachable]), classes.length === 1 ? [classes[0].id] : [], count);
    el.replaceChildren(h('div', { class: 'label-row' }, h('span', {}, T('Classes')), classes.length > 1 && h('button', {
      type: 'button', class: 'text', onclick: () => list.setAll(values().length < classes.length),
    }, T('All classes'))), list.el, reach);
    count();
  };
  show(subjectId);
  return { el, show, values, students };
}

/** Date and time with the choices teachers use most. */
export function deadlineField(iso) {
  const input = h('input', { type: 'datetime-local', value: iso ? localValue(new Date(iso)) : '' });
  const at = (days, hour) => {
    const d = midnight(new Date());
    d.setDate(d.getDate() + days);
    d.setHours(hour);
    return d;
  };
  const untilMonday = (8 - new Date().getDay()) % 7 || 7;
  const set = (label, d) => d > new Date() && h('button', { type: 'button', class: 'text', onclick: () => { input.value = localValue(d); input.dispatchEvent(new Event('input', { bubbles: true })); } }, label);
  return {
    el: h('div', { class: 'field' }, h('span', {}, T('Deadline (optional)')), input,
      h('div', { class: 'row presets' }, set(T('today 20:00'), at(0, 20)), set(T('tomorrow 08:00'), at(1, 8)), set(T('in 3 days'), at(3, 20)), set(T('Monday 08:00'), at(untilMonday, 8)),
        h('button', { type: 'button', class: 'text', onclick: () => { input.value = ''; } }, T('no deadline')))),
    iso: () => (input.value ? new Date(input.value).toISOString() : null),
  };
}

export const fileSize = (bytes) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} MB`);

/** Files by click or by dropping them, each of them removable before sending. */
export function fileDrop({ multiple = true, accept, label, max = 45 * 1024 * 1024, onchange = () => {} }) {
  let files = [];
  const input = h('input', { type: 'file', multiple, accept, class: 'visually-hidden', onchange: () => { add(input.files); input.value = ''; } });
  const list = h('ul', { class: 'files' });
  const draw = () => {
    list.replaceChildren(...files.map((f) => h('li', {}, icon(f.type.startsWith('image/') ? 'image' : 'file-text', 18), h('span', { class: 'grow' }, f.name),
      h('small', { class: 'muted num' }, fileSize(f.size)),
      iconButton('x', `${T('Remove')}: ${f.name}`, () => { files = files.filter((x) => x !== f); draw(); }))));
    onchange(files);
  };
  const add = (more) => {
    for (const f of more) {
      if (f.size > max) toast(`${f.name}: ${T('file_too_big')}`, true);
      else files = multiple ? [...files, f].slice(0, 10) : [f];
    }
    draw();
  };
  const zone = h('label', {
    class: 'drop',
    ondragover: (e) => { e.preventDefault(); zone.classList.add('over'); },
    ondragleave: () => zone.classList.remove('over'),
    ondrop: (e) => { e.preventDefault(); zone.classList.remove('over'); add(e.dataTransfer.files); },
  }, input, icon('upload', 24), h('span', {}, h('b', {}, label), h('small', { class: 'muted' }, T('Click to choose, or drop files here'))));
  return { el: h('div', {}, zone, list), files: () => files };
}
