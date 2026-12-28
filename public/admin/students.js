// Students: the list, adding them, and one student's results.
import {
  h, T, icon, api, act, ask, askDelete, toast, openDialog, state, isRoot, reload, go, date, due, dash, badge, meter, table, tabs,
  pageHead, empty, button, linkButton, field, select,
} from './ui.js';

const KIND = { active: ['ok'], pending: ['mark'], blocked: ['bad', 'ban'], invited: ['', 'phone'] };
const statusBadge = (s) => badge(T(s), ...KIND[s]);
const patch = (id, body) => api(`/students/${id}`, { method: 'PATCH', body });
export const phoneText = (phone) => (phone || '').replace(/^\+998(\d\d)(\d{3})(\d\d)(\d\d)$/, '+998 $1 $2 $3 $4');

const view = { search: '', cls: '', status: '', sort: 'class' };
const SORTS = {
  class: ['by class', () => 0], // the server's order
  name: ['by name', (a, b) => a.name.localeCompare(b.name)],
  missed: ['most missed first', (a, b) => b.missed - a.missed],
  grade: ['lowest grade first', (a, b) => (a.avg_grade ?? 9) - (b.avg_grade ?? 9)],
  test: ['lowest test result first', (a, b) => (a.avg_test ?? 999) - (b.avg_test ?? 999)],
};

const addDialog = () => openDialog((close) => {
  const { classes } = state.me;
  let added = 0;
  const name = h('input', { required: true, minlength: 3, maxlength: 80, autocomplete: 'off', placeholder: 'Ali Valiyev' });
  const phone = h('input', { required: true, inputmode: 'tel', autocomplete: 'off', placeholder: '+998 90 123 45 67' });
  const cls = select(classes.map((c) => [c.id, c.name]));
  const one = h('form', {
    onsubmit: act(async () => {
      await api('/students', { method: 'POST', body: { name: name.value, phone: phone.value, class_id: Number(cls.value) } });
      added++;
      toast(T('Added: {n}', { n: name.value }));
      name.value = phone.value = '';
      name.focus();
    }),
  }, field(T('Name'), name), field(T('Phone'), phone), field(T('Class'), cls), h('div', { class: 'dialog-buttons' }, h('button', { class: 'primary' }, icon('plus'), T('Add'))));

  const lines = h('textarea', { rows: 8, placeholder: '+998901234567, Ali Valiyev, 5-A\n+998907654321, Lola Karimova, 7' });
  const report = h('div', { role: 'status' });
  const many = h('div', { hidden: true },
    field(T('One student per line: phone, name, class'), lines, T('You can copy three columns straight from Excel.')), report,
    h('div', { class: 'dialog-buttons' }, h('button', {
      type: 'button', class: 'primary',
      onclick: act(async () => {
        const source = lines.value.split(/\r?\n/);
        const result = await api('/students/import', { method: 'POST', body: { csv: lines.value } });
        added += result.added;
        // Leave only the lines that need fixing, so the button can be pressed again.
        lines.value = result.errors.map((e) => source[e.line - 1]).join('\n');
        report.replaceChildren(h('p', {}, badge(T('Added: {n}', { n: result.added }), 'ok')),
          ...result.errors.map((e) => h('p', { class: 'small' }, badge(T(e.code), 'bad'), ' ', source[e.line - 1])));
      }),
    }, icon('upload'), T('Add the list'))));
  return [
    h('h2', {}, T('Add students')),
    h('p', { class: 'muted' }, T('The bot recognises them by phone number, and nobody has to approve them.')),
    tabs([['one', T('One')], ['many', T('A list')]], 'one', (id) => { one.hidden = id !== 'one'; many.hidden = id !== 'many'; }),
    one, many,
    h('button', { type: 'button', class: 'quiet square dialog-close', 'aria-label': T('Close'), onclick: () => close(added) }, icon('x')),
  ];
}).then(reload);

function pendingPanel(list) {
  const approve = (some) => act(async () => { for (const s of some) await patch(s.id, { status: 'active' }); toast(T('Approved: {n}', { n: some.length })); reload(); });
  return h('section', { class: 'panel mark' },
    h('div', { class: 'label-row' }, h('h2', {}, T('{n} new students wait for approval', { n: list.length })),
      list.length > 1 && button('check', T('Approve all'), approve(list), 'primary')),
    h('ul', { class: 'people approve' }, list.map((s) => h('li', {}, h('a', { href: `#/students/${s.id}` }, s.name), h('span', { class: 'num' }, `${s.class} · ${phoneText(s.phone)}`),
      button('check', T('Approve'), approve([s]))))));
}

export async function studentList(wanted) {
  const all = await api('/students');
  if (wanted) view.status = wanted;
  const add = state.me.classes.length > 0 && button('user-plus', T('Add students'), addDialog, 'primary');
  if (!all.length) return [pageHead(T('Students')), empty('users', T('No students yet'), T('Show the QR code from the home page in class, or add a list of phone numbers.'), add)];

  const label = (text, el) => { el.setAttribute('aria-label', text); return el; };
  const search = label(T('Search by name or phone'), h('input', { type: 'search', value: view.search, placeholder: T('Search by name or phone') }));
  const cls = label(T('Class'), select([['', T('All classes')], ...state.me.classes.map((c) => [c.id, c.name])], { value: view.cls }));
  const status = label(T('Status'), select([['', T('Any status')], ...Object.keys(KIND).map((s) => [s, T(s)])], { value: view.status }));
  const sort = label(T('Order'), select(Object.entries(SORTS).map(([id, [text]]) => [id, T(text)]), { value: view.sort }));
  const results = h('div');
  const draw = () => {
    Object.assign(view, { search: search.value, cls: cls.value, status: status.value, sort: sort.value });
    const q = view.search.trim().toLowerCase();
    const digits = q.replace(/\D/g, '');
    const list = all.filter((s) =>
      (!view.cls || s.class_id === Number(view.cls)) && (!view.status || s.status === view.status) &&
      (!q || s.name.toLowerCase().includes(q) || (digits.length > 2 && (s.phone || '').includes(digits)))).sort(SORTS[view.sort][1]);
    results.replaceChildren(h('p', { class: 'muted small' }, T('Students: {n}', { n: list.length })),
      table([T('Student'), T('Class'), T('Homework handed in'), T('Missed'), T('Average grade'), T('Tests')],
        list.map((s) => [
          h('a', { class: 'main-link', href: `#/students/${s.id}` }, h('b', {}, s.name), h('small', {}, phoneText(s.phone)), s.status !== 'active' && statusBadge(s.status)),
          s.class || '—', s.assigned ? meter(s.submit_rate, `${s.submitted}/${s.assigned}`) : '—', s.missed ? badge(s.missed, 'bad') : '0', dash(s.avg_grade), dash(s.avg_test, '%'),
        ]), { onEmpty: T('Nothing found') }));
  };
  for (const el of [search, cls, status, sort]) el.addEventListener('input', draw);
  draw();
  const pending = all.filter((s) => s.status === 'pending');
  return [
    pageHead(T('Students'), { actions: [linkButton('download', 'Excel', '/api/admin/students.csv', '', { title: T('Download CSV') }), add] }),
    pending.length > 0 && pendingPanel(pending),
    h('div', { class: 'filters' }, search, cls, status, sort),
    results,
  ];
}

export async function studentDetail(id) {
  const s = await api(`/students/${id}`);
  const stat = (value, label) => h('div', { class: 'stat' }, h('b', { class: 'num' }, value), h('span', {}, label));
  const setStatus = (value) => act(async () => { await patch(id, { status: value }); toast(T('Saved')); reload(); });
  const edit = () => openDialog((close) => {
    const name = h('input', { value: s.name, required: true, minlength: 3, maxlength: 80 });
    const cls = select(state.me.classes.map((c) => [c.id, c.name]), { value: s.class_id ?? '' });
    return h('form', {
      onsubmit: act(async () => { await patch(id, { name: name.value, class_id: Number(cls.value) }); toast(T('Saved')); close(true); }),
    }, h('h2', {}, T('Edit student')), field(T('Name'), name), field(T('Class'), cls, T('After a move, deadlines from before it do not count.')),
      h('div', { class: 'dialog-buttons' }, h('button', { type: 'button', onclick: () => close() }, T('Cancel')), h('button', { class: 'primary' }, T('Save'))));
  }).then((saved) => saved && reload());

  return [
    pageHead(s.name, {
      back: ['#/students', T('Students')],
      sub: [s.class ? T('Class {name}', { name: s.class }) : T('No class'), ' · ', h('a', { href: `tel:${s.phone}` }, phoneText(s.phone)), s.username && [' · ', h('a', { href: `https://t.me/${s.username}`, target: '_blank', rel: 'noreferrer' }, `@${s.username}`)], ' ', statusBadge(s.status)],
      actions: [
        s.status === 'pending' && button('check', T('Approve'), setStatus('active'), 'primary'),
        button('pencil', T('Edit'), edit),
        isRoot() && (s.status === 'blocked' ? button('check', T('Unblock'), setStatus('active')) : button('ban', T('Block'), act(async () => {
          if (await ask(T('Block {name}?', { name: s.name }), { text: T('The bot stops answering this student. You can unblock them later.'), ok: T('Block'), danger: true })) { await patch(id, { status: 'blocked' }); reload(); }
        }))),
        isRoot() && button('trash-2', T('Delete'), act(async () => {
          if (!(await askDelete(s.name, T('All their answers, grades and test results are deleted too. It cannot be undone.')))) return;
          await api(`/students/${id}`, { method: 'DELETE' });
          go('#/students');
        }), 'danger'),
      ],
    }),
    h('section', { class: 'stats' }, stat(`${s.submitted}/${s.assigned}`, T('homework handed in')), stat(s.missed, T('missed')), stat(s.late, T('handed in late')),
      stat(dash(s.avg_grade), T('average grade')), stat(dash(s.avg_test, '%'), T('average test result'))),
    h('section', {}, h('h2', {}, T('Homework')),
      table([T('Homework'), T('Deadline'), T('Handed in'), T('Grade')], s.homework.map((x) => [
        h('a', { class: 'main-link', href: `#/homework/${x.id}` }, h('b', {}, x.title), h('small', {}, x.subject)), due(x.due_at),
        x.submitted_at ? badge(date(x.submitted_at), x.due_at && x.submitted_at > x.due_at ? 'warn' : 'ok')
          : x.due_at && x.due_at < new Date().toISOString() ? badge(T('missed'), 'bad') : badge(T('not sent')),
        x.grade ? h('b', { class: 'grade' }, x.grade) : '—',
      ]))),
    h('section', {}, h('h2', {}, T('Tests')),
      table([T('Test'), T('Deadline'), T('Result')], s.tests.map((x) => [
        h('a', { class: 'main-link', href: `#/tests/${x.id}/results` }, h('b', {}, x.title)), due(x.due_at),
        x.finished_at ? meter(x.max_score ? Math.round((100 * x.score) / x.max_score) : 0, `${dash(x.score)}/${dash(x.max_score)}`) : badge(x.started_at ? T('solving now') : T('not started')),
      ]))),
  ];
}
