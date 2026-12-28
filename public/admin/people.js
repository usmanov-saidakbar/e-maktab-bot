// Students, teachers and settings.
import { h, T, api, act, toast, state, date, dash, badge, bar, table, field, check, select, checkboxes } from './ui.js';

const reload = () => dispatchEvent(new Event('reload-page'));
const KIND = { active: 'ok', pending: 'warn', blocked: 'bad', invited: '' };
const isRoot = () => state.me.role === 'root';
const patch = (id, body) => api(`/students/${id}`, { method: 'PATCH', body });

function addForms() {
  const { classes } = state.me;
  if (!classes.length) return null;
  const name = h('input', { required: true, maxlength: 80 });
  const phone = h('input', { required: true, inputmode: 'tel', placeholder: '+998 90 123 45 67' });
  const cls = select(classes.map((c) => [c.id, c.name]));
  const lines = h('textarea', { rows: 5, placeholder: '+998901234567, Ali Valiyev, 5\n+998907654321, Lola Karimova, 7' });
  const report = h('div', {});
  return [
    h('details', { class: 'card' },
      h('summary', {}, h('b', {}, `+ ${T('Add student')}`)),
      h('form', {
        class: 'row', style: 'margin-top:12px',
        onsubmit: act(async () => {
          await api('/students', { method: 'POST', body: { name: name.value, phone: phone.value, class_id: Number(cls.value) } });
          reload();
        }),
      }, field(T('Name'), name), field(T('Phone'), phone), field(T('Class'), cls), h('button', { class: 'primary' }, T('Add')))),
    h('details', { class: 'card' },
      h('summary', {}, h('b', {}, T('Add many at once'))),
      h('p', { class: 'muted' }, T('One student per line: phone, name, class')),
      h('p', {}, lines),
      h('button', {
        onclick: act(async () => {
          const result = await api('/students/import', { method: 'POST', body: { csv: lines.value } });
          report.replaceChildren(h('p', {}, T('Added: {n}', { n: result.added })),
            ...result.errors.map((e) => h('div', {}, badge(`${T('Line {n}', { n: e.line })}: ${T(e.code)}`, 'bad'))));
        }),
      }, T('Import')),
      report),
  ];
}

export async function studentList(wanted) {
  const all = await api('/students');
  const search = h('input', { type: 'search', placeholder: T('Search by name or phone'), class: 'grow' });
  const cls = select([['', `${T('Class')}: ${T('All')}`], ...state.me.classes.map((c) => [c.id, c.name])]);
  const status = select([['', `${T('Status')}: ${T('All')}`], ...Object.keys(KIND).map((s) => [s, T(s)])], { value: wanted || '' });
  const results = h('div', {});
  const draw = () => {
    const q = search.value.trim().toLowerCase();
    const list = all.filter((s) =>
      (!cls.value || s.class_id === Number(cls.value)) && (!status.value || s.status === status.value) &&
      (!q || s.name.toLowerCase().includes(q) || (s.phone || '').includes(q)));
    results.replaceChildren(table(
      [T('Name'), T('Class'), T('Phone'), T('Status'), T('Homework handed in'), T('Missed'), T('Average grade'), T('Average test result')],
      list.map((s) => [
        h('a', { href: `#/students/${s.id}` }, s.name), s.class || '—', s.phone,
        h('div', { class: 'row' }, badge(T(s.status), KIND[s.status]),
          s.status === 'pending' && h('button', { onclick: act(async () => { await patch(s.id, { status: 'active' }); reload(); }) }, T('Approve'))),
        bar(s.submit_rate), s.missed ? badge(s.missed, 'bad') : '0', dash(s.avg_grade), dash(s.avg_test, '%'),
      ])));
  };
  for (const el of [search, cls, status]) el.addEventListener('input', draw);
  draw();
  return [
    h('h1', {}, T('Students')),
    addForms(),
    h('div', { class: 'row', style: 'margin-bottom:12px' }, search, cls, status,
      h('a', { class: 'button', href: '/api/admin/students.csv' }, `⬇ ${T('Download CSV')}`)),
    results,
  ];
}

export async function studentDetail(id) {
  const s = await api(`/students/${id}`);
  const name = h('input', { value: s.name, maxlength: 80 });
  const classes = state.me.classes.map((c) => [c.id, c.name]);
  const cls = select(classes, { value: s.class_id ?? '' });
  const stat = (value, label) => h('div', { class: 'stat' }, h('b', {}, value), h('span', { class: 'muted' }, label));
  const setStatus = (value) => act(async () => { await patch(id, { status: value }); reload(); });
  return [
    h('h1', {}, s.name, ' ', badge(T(s.status), KIND[s.status])),
    h('div', { class: 'card' },
      h('div', { class: 'muted' }, `${s.phone || ''}${s.username ? ` · @${s.username}` : ''}`),
      h('form', {
        class: 'row', style: 'margin-top:10px',
        onsubmit: act(async () => { await patch(id, { name: name.value, class_id: Number(cls.value) }); toast(T('Saved')); reload(); }),
      }, field(T('Name'), name), field(T('Class'), cls), h('button', {}, T('Save'))),
      h('div', { class: 'row' },
        s.status === 'pending' && h('button', { class: 'primary', onclick: setStatus('active') }, T('Approve')),
        isRoot() && s.status !== 'blocked' && h('button', { onclick: setStatus('blocked') }, T('Block')),
        isRoot() && s.status === 'blocked' && h('button', { onclick: setStatus('active') }, T('Unblock')),
        isRoot() && h('button', {
          class: 'danger',
          onclick: act(async () => {
            if (!confirm(T('Delete this? It cannot be undone.'))) return;
            await api(`/students/${id}`, { method: 'DELETE' });
            location.hash = '#/students';
          }),
        }, T('Delete')))),
    h('div', { class: 'stats' },
      stat(`${s.submitted} / ${s.assigned}`, T('Homework handed in')), stat(s.late, T('Late')), stat(s.missed, T('Missed')),
      stat(dash(s.avg_grade), T('Average grade')), stat(dash(s.avg_test, '%'), T('Average test result'))),
    h('h2', {}, T('Homework')),
    table([T('Title'), T('Subject'), T('Deadline'), T('Status'), T('Grade')],
      s.homework.map((x) => [
        h('a', { href: `#/homework/${x.id}` }, x.title), x.subject, date(x.due_at),
        x.status === 'submitted' || x.status === 'graded' ? badge(date(x.submitted_at), x.due_at && x.submitted_at > x.due_at ? 'warn' : 'ok') : badge(T('not sent'), 'bad'),
        dash(x.grade),
      ])),
    h('h2', {}, T('Tests')),
    table([T('Test'), T('Deadline'), T('Result')],
      s.tests.map((x) => [
        h('a', { href: `#/tests/${x.id}/results` }, x.title), date(x.due_at),
        x.finished_at ? `${x.score} / ${x.max_score}` : badge(T('not started'), 'bad'),
      ])),
  ];
}

// ---- Teachers (root) ----

/** Rows of "subject → classes" that can be added and removed. */
function accessEditor(access) {
  const { subjects, classes } = state.me;
  const rows = [];
  const list = h('div', {});
  const addRow = (subjectId, classIds = []) => {
    const subject = select(subjects.map((s) => [s.id, s.name]), { value: subjectId ?? subjects[0]?.id });
    const boxes = checkboxes(classes.map((c) => [c.id, c.name]), classIds);
    const row = { subject, boxes };
    const el = h('div', { class: 'card' },
      h('div', { class: 'row spread' }, subject,
        h('button', { type: 'button', onclick: () => { rows.splice(rows.indexOf(row), 1); el.remove(); } }, T('Remove'))),
      h('p', {}, boxes.el));
    rows.push(row);
    list.append(el);
  };
  for (const [subjectId, items] of Map.groupBy(access, (a) => a.subject_id)) addRow(subjectId, items.map((a) => a.class_id));
  if (!access.length) addRow();
  return {
    el: h('div', {}, h('h2', {}, T('What this teacher teaches')), list,
      h('p', {}, h('button', { type: 'button', onclick: () => addRow() }, `+ ${T('Add subject with its classes')}`))),
    values: () => rows.flatMap((r) => r.boxes.values().map((class_id) => ({ class_id, subject_id: Number(r.subject.value) }))),
  };
}

function teacherForm(x, onCancel) {
  const name = h('input', { value: x?.name ?? '', required: true, maxlength: 80 });
  const username = h('input', { value: x?.username ?? '', required: true, maxlength: 40, disabled: Boolean(x), autocapitalize: 'off', autocomplete: 'off' });
  const password = h('input', { type: 'password', autocomplete: 'new-password', required: !x, minlength: 8 });
  const active = h('input', { type: 'checkbox', checked: x ? Boolean(x.active) : true });
  const access = accessEditor(x?.access ?? []);
  return h('form', {
    class: 'card',
    onsubmit: act(async () => {
      const body = { name: name.value, password: password.value, access: access.values(), active: active.checked };
      if (x) await api(`/teachers/${x.id}`, { method: 'PATCH', body });
      else await api('/teachers', { method: 'POST', body: { ...body, username: username.value } });
      toast(T('Saved'));
      reload();
    }),
  },
    h('div', { class: 'row' }, field(T('Name'), name), field(T('Login'), username),
      field(x ? T('New password (empty = keep)') : T('Password'), password)),
    x && h('p', {}, check(T('Account is active'), active)),
    access.el,
    h('div', { class: 'row' }, h('button', { class: 'primary' }, T('Save')), h('button', { type: 'button', onclick: onCancel }, T('Cancel'))));
}

export async function teachers() {
  if (!isRoot()) return [h('div', { class: 'card' }, T('not_your_class'))];
  const list = await api('/teachers');
  const { classes, subjects } = state.me;
  const nameOf = (items, id) => items.find((i) => i.id === id)?.name;
  const slot = h('div', {});
  const open = (x) => { slot.replaceChildren(teacherForm(x, () => slot.replaceChildren())); slot.scrollIntoView({ behavior: 'smooth' }); };
  const teaches = (x) => [...Map.groupBy(x.access, (a) => a.subject_id)].map(([subjectId, items]) =>
    h('div', {}, `${nameOf(subjects, subjectId)}: ${items.map((a) => nameOf(classes, a.class_id)).join(', ')}`));
  return [
    h('h1', {}, T('Teachers')),
    h('p', {}, h('button', { class: 'primary', onclick: () => open(null) }, `+ ${T('Add teacher')}`)),
    slot,
    table([T('Name'), T('Login'), T('Classes'), T('Homework'), T('Tests'), T('To grade'), ''],
      list.map((x) => [
        h('div', {}, x.name, ' ', !x.active && badge(T('disabled'), 'bad')), x.username,
        x.role === 'root' ? T('All') : teaches(x), x.homework, x.tests, x.to_grade,
        x.role === 'root' ? '' : h('button', { onclick: () => open(x) }, T('Edit')),
      ])),
  ];
}

// ---- Settings ----

function passwordCard() {
  if (isRoot()) return h('div', { class: 'card muted' }, T('The admin password is set in the .env file.'));
  const old = h('input', { type: 'password', autocomplete: 'current-password', required: true });
  const next = h('input', { type: 'password', autocomplete: 'new-password', required: true, minlength: 8 });
  return h('form', {
    class: 'card',
    onsubmit: act(async () => {
      await api('/password', { method: 'POST', body: { old: old.value, new: next.value } });
      old.value = next.value = '';
      toast(T('Saved'));
    }),
  }, h('h2', {}, T('Change password')), field(T('Current password'), old), field(T('New password (8+ characters)'), next), h('button', {}, T('Save')));
}

function listCard(title, items, path, placeholder) {
  const input = h('input', { placeholder: T(placeholder), required: true });
  return h('div', { class: 'card' },
    h('h2', {}, T(title)),
    h('div', { class: 'row' }, items.map((i) => h('span', { class: 'badge' }, i.name, ' ',
      h('button', {
        style: 'border:0;background:none;padding:0 2px', 'aria-label': `${T('Delete')} ${i.name}`,
        onclick: act(async () => {
          if (!confirm(`${i.name}: ${T('Delete this? It cannot be undone.')}`)) return;
          await api(`/${path}/${i.id}`, { method: 'DELETE' });
          reload();
        }),
      }, '✕')))),
    h('form', {
      class: 'row', style: 'margin-top:12px',
      onsubmit: act(async () => { await api(`/${path}`, { method: 'POST', body: { name: input.value } }); reload(); }),
    }, input, h('button', {}, T('Add'))));
}

async function claudeCard() {
  let { exists } = await api('/token');
  const box = h('div', {});
  const copyable = (label, value) => h('label', { class: 'field' }, label,
    h('textarea', { rows: 4, readonly: true, value, onclick: (e) => e.target.select() }));
  const revoke = h('button', {
    class: 'danger', hidden: !exists,
    onclick: act(async () => {
      await api('/token', { method: 'DELETE' });
      box.replaceChildren();
      revoke.hidden = true;
      toast(T('Saved'));
    }),
  }, T('Disconnect Claude'));
  const create = h('button', {
    class: 'primary',
    onclick: act(async () => {
      if (exists && !confirm(T('The old key will stop working. Continue?'))) return;
      const { token, url } = await api('/token', { method: 'POST' });
      exists = true;
      revoke.hidden = false;
      box.replaceChildren(
        h('p', {}, badge(T('Copy this now: the key is shown only once.'), 'warn')),
        copyable('Claude Code', `claude mcp add --transport http maktab ${url} --header "Authorization: Bearer ${token}"`),
        copyable('Claude Desktop (claude_desktop_config.json)', JSON.stringify({ mcpServers: { maktab: { command: 'npx',
          args: ['-y', 'mcp-remote', url, ...(url.startsWith('http:') ? ['--allow-http'] : []), '--header', `Authorization: Bearer ${token}`] } } })),
        ...(url.startsWith('https:') ? [copyable(T('claude.ai connector address'), `${url}/${token}`)] : []));
    }),
  }, T('Create a key'));
  return h('div', { class: 'card' },
    h('h2', {}, T('Connect Claude')),
    h('p', { class: 'muted' }, T('After connecting, you can attach a file in Claude and write: “make a test from it and send it to grade 5, math”.')),
    h('div', { class: 'row' }, create, revoke),
    box);
}

export async function settings() {
  if (!isRoot()) return [h('h1', {}, T('Settings')), await claudeCard(), passwordCard()];
  const current = await api('/settings');
  const approval = h('input', {
    type: 'checkbox', checked: current.require_approval,
    onchange: act(async (e) => { await api('/settings', { method: 'PUT', body: { require_approval: e.target.checked } }); toast(T('Saved')); }),
  });
  return [
    h('h1', {}, T('Settings')),
    h('div', { class: 'card' }, check(T('New students must be approved by a teacher'), approval)),
    listCard('Classes', state.me.classes, 'classes', 'Class name, e.g. 5-A'),
    listCard('Subjects', state.me.subjects, 'subjects', 'Subject name'),
    await claudeCard(),
    passwordCard(),
  ];
}
