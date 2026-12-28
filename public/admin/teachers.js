// Teachers and what each of them teaches (root only).
import { h, T, icon, api, act, toast, openDialog, state, isRoot, reload, badge, pageHead, empty, button, iconButton, field, check, select, chips } from './ui.js';

/** Rows of "subject → classes" that can be added and removed. */
function accessEditor(access) {
  const { subjects, classes } = state.me;
  const rows = [];
  const list = h('div', { class: 'access' });
  const addRow = (subjectId, classIds = []) => {
    const used = rows.map((r) => Number(r.subject.value));
    const subject = select(subjects.map((s) => [s.id, s.name]), { value: subjectId ?? subjects.find((s) => !used.includes(s.id))?.id ?? subjects[0]?.id, 'aria-label': T('Subject') });
    const boxes = chips(classes.map((c) => [c.id, c.name]), classIds);
    const row = { subject, boxes };
    const el = h('div', { class: 'access-row' }, subject, iconButton('x', T('Remove'), () => { rows.splice(rows.indexOf(row), 1); el.remove(); }), boxes.el);
    rows.push(row);
    list.append(el);
  };
  for (const [subjectId, items] of Map.groupBy(access, (a) => a.subject_id)) addRow(subjectId, items.map((a) => a.class_id));
  if (!access.length) addRow();
  return {
    el: h('div', { class: 'field' }, h('span', {}, T('What this teacher teaches')), list, button('plus', T('Add a subject'), () => addRow())),
    values: () => rows.flatMap((r) => r.boxes.values().map((class_id) => ({ class_id, subject_id: Number(r.subject.value) }))),
  };
}

const teacherDialog = (x) => openDialog((close) => {
  const name = h('input', { value: x?.name ?? '', required: true, minlength: 3, maxlength: 80, autocomplete: 'off' });
  const username = h('input', { value: x?.username ?? '', required: true, maxlength: 40, disabled: Boolean(x), autocapitalize: 'off', autocomplete: 'off', spellcheck: 'false' });
  // Shown as text: the administrator has to pass it on to the teacher.
  const password = h('input', { autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', required: !x, minlength: 8 });
  const active = h('input', { type: 'checkbox', checked: x ? Boolean(x.active) : true });
  const access = accessEditor(x?.access ?? []);
  return h('form', {
    onsubmit: act(async () => {
      const body = { name: name.value, password: password.value, access: access.values(), active: active.checked };
      if (x) await api(`/teachers/${x.id}`, { method: 'PATCH', body });
      else await api('/teachers', { method: 'POST', body: { ...body, username: username.value } });
      toast(T('Saved'));
      close(true);
    }),
  },
    h('h2', {}, x ? x.name : T('New teacher')),
    field(T('Name'), name),
    h('div', { class: 'pair' }, field(T('Login'), username, !x && T('Latin letters and numbers')), field(x ? T('New password (empty = keep)') : T('Password (8+ characters)'), password)),
    access.el,
    x && check(T('Account is active'), active),
    h('div', { class: 'dialog-buttons' }, h('button', { type: 'button', onclick: () => close() }, T('Cancel')), h('button', { class: 'primary' }, T('Save'))));
}, 'wide').then((saved) => saved && reload());

export async function teachers() {
  if (!isRoot()) return [pageHead(T('Teachers')), h('p', { class: 'notice' }, icon('lock'), T('forbidden'))];
  const list = (await api('/teachers')).filter((x) => x.role !== 'root');
  const nameOf = (items, id) => items.find((i) => i.id === id)?.name;
  const add = button('plus', T('Add teacher'), () => teacherDialog(), 'primary');
  if (!list.length) return [pageHead(T('Teachers')), empty('graduation-cap', T('No teachers yet'), T('Each teacher sees only their own classes, homework and tests.'), add)];
  return [
    pageHead(T('Teachers'), { actions: add }),
    h('ul', { class: 'cards' }, list.map((x) => h('li', { class: 'panel' },
      h('div', { class: 'label-row' }, h('div', {}, h('h2', {}, x.name), h('p', { class: 'muted' }, x.username)), !x.active && badge(T('disabled'), 'bad'), iconButton('pencil', `${T('Edit')}: ${x.name}`, () => teacherDialog(x))),
      (x.phone || x.telegram) && h('p', { class: 'small' },
        x.phone && h('a', { href: `tel:${x.phone}` }, x.phone), x.phone && x.telegram && ' · ',
        x.telegram && h('a', { href: `https://t.me/${x.telegram}`, target: '_blank', rel: 'noopener' }, `@${x.telegram}`)),
      x.access.length
        ? h('dl', { class: 'teaches' }, [...Map.groupBy(x.access, (a) => a.subject_id)].map(([subjectId, items]) => [
            h('dt', {}, nameOf(state.me.subjects, subjectId)), h('dd', {}, items.map((a) => nameOf(state.me.classes, a.class_id)).join(', '))]))
        : badge(T('no classes assigned'), 'warn'),
      h('p', { class: 'muted small' }, T('Homework: {a} · Tests: {b}', { a: x.homework, b: x.tests })),
      x.to_grade > 0 && badge(T('to grade: {n}', { n: x.to_grade }), 'mark')))),
  ];
}
