// Shared pieces of the admin panel: server calls, messages, tables, form fields.
import { h } from '../dom.js';
import { T } from './i18n.js';

export { h, T };
export const state = { me: null };

export async function api(url, { method = 'GET', body } = {}) {
  const isForm = body instanceof FormData;
  const res = await fetch(`/api/admin${url}`, {
    method,
    headers: body && !isForm ? { 'content-type': 'application/json' } : undefined,
    body: isForm ? body : body && JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && url !== '/login') {
    state.me = null;
    location.hash = '#/login';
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
  timer = setTimeout(() => (el.className = ''), 3500);
}

/** Runs an action, disabling the button meanwhile and showing any error. */
export const act = (fn) => async (event) => {
  event?.preventDefault();
  const button = event?.submitter || (event?.currentTarget instanceof HTMLButtonElement ? event.currentTarget : null);
  if (button) button.disabled = true;
  try {
    await fn(event);
  } catch (err) {
    console.error(err);
    toast(T(err.code || 'server_error'), true);
  } finally {
    if (button) button.disabled = false;
  }
};

export const date = (iso) => (iso ? new Date(iso).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' }) : '—');
export const dash = (value, suffix = '') => (value === null || value === undefined ? '—' : `${value}${suffix}`);
export const badge = (text, kind = '') => h('span', { class: `badge ${kind}` }, text);
export const bar = (value) => h('div', {}, dash(value, '%'), h('div', { class: 'bar' }, h('i', { style: `width:${value || 0}%` })));

export const table = (head, rows) =>
  rows.length
    ? h('div', { class: 'card scroll' }, h('table', {},
        h('thead', {}, h('tr', {}, head.map((x) => h('th', {}, x)))),
        h('tbody', {}, rows.map((cells) => h('tr', {}, cells.map((c) => h('td', {}, c)))))))
    : h('div', { class: 'card muted' }, T('Nothing here yet'));

export const field = (label, input) => h('label', { class: 'field' }, label, input);
export const check = (label, input) => h('label', { class: 'check' }, input, label);

export const select = (items, props = {}) =>
  h('select', props, items.map(([value, label]) => h('option', { value }, label)));

export const checkboxes = (items, selected = []) => {
  const boxes = items.map(([value, label]) =>
    ({ value, el: h('input', { type: 'checkbox', checked: selected.includes(value) }), label }));
  return {
    el: h('div', { class: 'row' }, boxes.map((b) => check(b.label, b.el))),
    values: () => boxes.filter((b) => b.el.checked).map((b) => b.value),
    setAll: (on) => boxes.forEach((b) => (b.el.checked = on)),
  };
};

/** Classes the signed-in teacher may use for a subject (root: all). */
export function classesFor(subjectId) {
  const { me } = state;
  if (me.role === 'root') return me.classes;
  const allowed = new Set(me.access.filter((a) => a.subject_id === Number(subjectId)).map((a) => a.class_id));
  return me.classes.filter((c) => allowed.has(c.id));
}

export function mySubjects() {
  const { me } = state;
  if (me.role === 'root') return me.subjects;
  return me.subjects.filter((s) => me.access.some((a) => a.subject_id === s.id));
}

/** A class picker that follows the chosen subject, with "All classes". */
export function classPicker(subjectId) {
  let boxes;
  const el = h('div', { class: 'field' });
  const show = (id) => {
    boxes = checkboxes(classesFor(id).map((c) => [c.id, c.name]));
    const everyone = h('input', { type: 'checkbox', onchange: (e) => boxes.setAll(e.target.checked) });
    el.replaceChildren(h('span', {}, T('Classes')), check(T('All classes'), everyone), boxes.el);
  };
  show(subjectId);
  return { el, show, values: () => boxes.values() };
}
