// Homework: the list, the form, and who has handed it in.
import {
  h, T, icon, api, act, ask, askDelete, toast, state, page, isRoot, reload, go, date, due, badge, meter, table, tabs, names, dash,
  pageHead, empty, button, linkButton, field, select, classPicker, deadlineField, fileDrop, fileSize, mySubjects,
} from './ui.js';

// Kept while the panel is open, so coming back to the list shows the same view.
const view = { search: '', cls: '', tab: 'all' };

export async function homeworkList() {
  const list = await api('/homework');
  const waiting = list.filter((x) => x.to_grade);
  const create = mySubjects().length > 0 && linkButton('plus', T('New homework'), '#/homework/new', 'primary');
  if (!list.length) {
    return [pageHead(T('Homework')), empty('book-open', T('No homework yet'), T('Give the first homework: students get it in Telegram at once.'), create)];
  }
  const results = h('div');
  const search = h('input', { type: 'search', value: view.search, placeholder: T('Search by title'), 'aria-label': T('Search by title') });
  const cls = select([['', T('All classes')], ...state.me.classes.map((c) => [c.id, c.name])], { value: view.cls, 'aria-label': T('Class') });
  const draw = () => {
    Object.assign(view, { search: search.value, cls: cls.value });
    const q = view.search.trim().toLowerCase();
    const rows = (view.tab === 'grade' ? waiting : list).filter((x) =>
      (!q || `${x.title} ${x.subject}`.toLowerCase().includes(q)) && (!view.cls || x.classes.some((c) => c.id === Number(view.cls))));
    results.replaceChildren(table([T('Homework'), T('Deadline'), T('Handed in'), T('To grade'), ...(isRoot() ? [T('Teacher')] : [])], rows.map((x) => [
      h('a', { class: 'main-link', href: `#/homework/${x.id}` }, h('b', {}, x.title), h('small', {}, `${x.subject} · ${names(x.classes)}`)),
      due(x.due_at), meter(x.total ? Math.round((100 * x.submitted) / x.total) : 0, `${x.submitted}/${x.total}`),
      x.to_grade ? badge(x.to_grade, 'mark') : h('span', { class: 'muted' }, '0'), ...(isRoot() ? [x.teacher] : []),
    ]), { onEmpty: T('Nothing found') }));
  };
  search.addEventListener('input', draw);
  cls.addEventListener('input', draw);
  draw();
  return [
    pageHead(T('Homework'), { actions: create }),
    h('div', { class: 'filters' },
      tabs([['all', T('All'), list.length], ['grade', T('To grade'), waiting.length]], view.tab, (id) => { view.tab = id; draw(); }), search, cls),
    results,
  ];
}

/** New homework, or changing the text and deadline of one that was already given. */
export async function homeworkForm(id) {
  const x = id && (await api(`/homework/${id}`));
  const subjects = mySubjects();
  if (!x && !subjects.length) return [pageHead(T('New homework')), h('p', { class: 'notice' }, icon('info'), T('You have no classes yet. Ask the administrator to assign them.'))];
  const title = h('input', { required: true, maxlength: 200, value: x?.title ?? '', placeholder: T('For example: page 45, exercises 3 and 4') });
  const description = h('textarea', { rows: 5, maxlength: 2000 }, x?.description ?? '');
  const deadline = deadlineField(x?.due_at);
  const picker = !x && classPicker(subjects[0].id);
  const subject = !x && select(subjects.map((s) => [s.id, s.name]), { onchange: (e) => picker.show(e.target.value) });
  const drop = !x && fileDrop({ label: T('Add photos, PDF or Word') });
  const start = () => JSON.stringify([title.value, description.value, deadline.iso(), drop && drop.files().length]);
  const untouched = start();
  page.unsaved = () => start() !== untouched;

  const save = act(async () => {
    if (x) {
      await api(`/homework/${id}`, { method: 'PATCH', body: { title: title.value, description: description.value, due_at: deadline.iso() } });
      toast(T('Saved'));
      return go(`#/homework/${id}`);
    }
    if (!picker.values().length) throw { code: 'class_required' };
    if (!picker.students() && !(await ask(T('Nobody will get it now'), { text: T('Nobody in these classes has joined the bot yet.'), ok: T('Save anyway') }))) return;
    const body = new FormData();
    body.set('title', title.value);
    body.set('subject_id', subject.value);
    body.set('description', description.value);
    if (deadline.iso()) body.set('due_at', deadline.iso());
    for (const c of picker.values()) body.append('class_ids', c);
    for (const f of drop.files()) body.append('files', f);
    const made = await api('/homework', { method: 'POST', body });
    toast(T('Sent to students: {n}', { n: made.notified }));
    go(`#/homework/${made.id}`);
  });

  return [
    pageHead(x ? T('Edit homework') : T('New homework'), { back: x ? [`#/homework/${id}`, x.title] : ['#/homework', T('Homework')] }),
    h('form', { class: 'form', onsubmit: save },
      !x && field(T('Subject'), subject),
      !x && picker.el,
      field(T('Title'), title),
      field(T('Task (optional if you add a file)'), description),
      drop && h('div', { class: 'field' }, h('span', {}, T('Files')), drop.el),
      deadline.el,
      x && h('p', { class: 'muted small' }, T('Students see the new text in the bot. They get no message about the change.')),
      h('div', { class: 'row' }, h('button', { class: 'primary' }, icon(x ? 'save' : 'send'), x ? T('Save') : T('Send to students')),
        h('a', { class: 'button quiet', href: x ? `#/homework/${id}` : '#/homework' }, T('Cancel')))),
  ];
}

// ---- One homework ----

export const answered = (s) => s.status === 'submitted' || s.status === 'graded';
export const isLate = (x, s) => Boolean(x.due_at && s.submitted_at > x.due_at);

export function answerStatus(x, s) {
  if (s.status === 'graded') return badge(T('graded'), 'ok');
  if (s.status === 'submitted') return badge(T('to grade'), 'mark');
  if (s.status === 'draft' && s.comment) return badge(T('sent back'), 'warn', 'rotate-cw');
  if (s.account === 'invited') return badge(T('not in the bot'));
  if (s.status === 'draft' && (s.files.length || s.note)) return badge(T('not finished'), 'warn');
  return x.due_at && x.due_at < new Date().toISOString() ? badge(T('missed'), 'bad') : badge(T('not sent'));
}

export async function homeworkDetail(id) {
  const x = await api(`/homework/${id}`);
  const groups = {
    grade: x.students.filter((s) => s.status === 'submitted'),
    missing: x.students.filter((s) => !answered(s)),
    graded: x.students.filter((s) => s.status === 'graded'),
    all: x.students,
  };
  const graderOf = (s) => `#/homework/${id}/grade/${s.submission_id}`;
  const reachable = groups.missing.filter((s) => s.account === 'active');
  const results = h('div');
  const draw = (tab) => results.replaceChildren(table([T('Student'), T('Class'), T('Status'), T('Handed in'), T('Files'), T('Grade')],
    groups[tab].map((s) => [
      answered(s) ? h('a', { class: 'main-link', href: graderOf(s) }, h('b', {}, s.name)) : h('a', { class: 'main-link quiet', href: `#/students/${s.student_id}` }, s.name),
      s.class, answerStatus(x, s),
      s.submitted_at ? h('span', { class: 'num' }, date(s.submitted_at), isLate(x, s) && [' ', badge(T('late'), 'warn')]) : '—',
      s.files.length || (s.note ? T('text') : '—'), s.grade ? h('b', { class: 'grade' }, s.grade) : '—',
    ]), { onEmpty: T('Nobody here') }));
  const first = groups.grade.length ? 'grade' : groups.graded.length === 0 ? 'missing' : 'all';
  draw(first);
  const grades = groups.graded.map((s) => s.grade);

  return [
    pageHead(x.title, {
      back: ['#/homework', T('Homework')],
      sub: `${x.subject} · ${names(x.classes)}`,
      actions: groups.grade.length > 0 && linkButton('play', T('Start grading ({n})', { n: groups.grade.length }), graderOf(groups.grade[0]), 'primary'),
    }),
    h('section', { class: 'panel split' },
      h('div', { class: 'grow' },
        x.description && h('p', { class: 'pre' }, x.description),
        x.files.length > 0 && h('ul', { class: 'files' }, x.files.map((f) => h('li', {}, icon(f.mime.startsWith('image/') ? 'image' : 'file-text', 18),
          h('a', { class: 'grow', href: `/api/admin/files/homework/${f.id}`, target: '_blank' }, f.name), h('small', { class: 'muted num' }, fileSize(f.size))))),
        h('div', { class: 'row' },
          reachable.length > 0 && button('bell', T('Remind {n} students', { n: reachable.length }), act(async () => {
            if (!(await ask(T('Remind those who have not handed in?'), { text: T('{n} students get the homework again in Telegram.', { n: reachable.length }), ok: T('Remind') }))) return;
            toast(T('Sent to students: {n}', { n: (await api(`/homework/${id}/remind`, { method: 'POST' })).notified }));
          })),
          linkButton('pencil', T('Edit'), `#/homework/${id}/edit`),
          button('trash-2', T('Delete'), act(async () => {
            if (!(await askDelete(x.title, T('Students’ answers and grades for it are deleted too. It cannot be undone.')))) return;
            await api(`/homework/${id}`, { method: 'DELETE' });
            go('#/homework');
          }), 'danger'))),
      h('dl', { class: 'facts' },
        h('dt', {}, T('Deadline')), h('dd', {}, due(x.due_at)),
        h('dt', {}, T('Handed in')), h('dd', {}, meter(x.students.length ? Math.round((100 * (groups.grade.length + groups.graded.length)) / x.students.length) : 0, `${groups.grade.length + groups.graded.length}/${x.students.length}`)),
        h('dt', {}, T('Average grade')), h('dd', {}, dash(grades.length ? Math.round((10 * grades.reduce((a, b) => a + b, 0)) / grades.length) / 10 : null)))),
    h('div', { class: 'filters' }, tabs([
      ['grade', T('To grade'), groups.grade.length], ['missing', T('Not handed in'), groups.missing.length],
      ['graded', T('Graded'), groups.graded.length], ['all', T('All'), x.students.length],
    ], first, draw)),
    results,
  ];
}
