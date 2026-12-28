// Overview and homework pages.
import { h, T, api, act, toast, state, date, dash, badge, bar, table, field, select, classPicker, mySubjects } from './ui.js';

const reload = () => dispatchEvent(new Event('reload-page'));

export async function overview() {
  const d = await api('/overview');
  const { me } = state;
  const card = (value, label, href) => h(href ? 'a' : 'div', { class: 'stat', href }, h('b', {}, value), h('span', { class: 'muted' }, label));
  const botLink = me.botUsername && `https://t.me/${me.botUsername}`;
  return [
    h('h1', {}, T('Overview')),
    !me.classes.length && h('div', { class: 'card' }, T('You have no classes yet. Ask the administrator to assign them.')),
    botLink && h('div', { class: 'card' }, `${T('Students join here:')} `, h('a', { href: botLink, target: '_blank', rel: 'noreferrer' }, botLink)),
    h('div', { class: 'stats' },
      card(d.students, T('Students'), '#/students'),
      card(d.homework, T('Homework'), '#/homework'),
      card(d.tests, T('Tests'), '#/tests'),
      card(d.to_grade, T('Waiting to be graded'), '#/homework'),
      d.pending > 0 && card(d.pending, T('Waiting for approval'), '#/students?status=pending')),
    h('h2', {}, T('By class')),
    table([T('Class'), T('Students'), T('Homework handed in'), T('Average grade'), T('Average test result')],
      d.classes.map((c) => [c.name, c.students, bar(c.submit_rate), dash(c.avg_grade), dash(c.avg_test, '%')])),
    d.attention.length > 0 && [
      h('h2', {}, T('Missing the most deadlines')),
      table([T('Student'), T('Class'), T('Missed'), T('Average grade')],
        d.attention.map((s) => [h('a', { href: `#/students/${s.id}` }, s.name), s.class, badge(s.missed, 'bad'), dash(s.avg_grade)])),
    ],
  ];
}

function newHomeworkForm() {
  const subjects = mySubjects();
  if (!subjects.length) return null;
  const title = h('input', { required: true, maxlength: 200 });
  const subject = select(subjects.map((s) => [s.id, s.name]), { onchange: (e) => picker.show(e.target.value) });
  const picker = classPicker(subjects[0].id);
  const description = h('textarea', { rows: 3, maxlength: 2000 });
  const due = h('input', { type: 'datetime-local' });
  const files = h('input', { type: 'file', multiple: true });
  return h('details', { class: 'card' },
    h('summary', {}, h('b', {}, `+ ${T('New homework')}`)),
    h('form', {
      onsubmit: act(async () => {
        const body = new FormData();
        body.set('title', title.value);
        body.set('subject_id', subject.value);
        body.set('description', description.value);
        if (due.value) body.set('due_at', new Date(due.value).toISOString());
        for (const id of picker.values()) body.append('class_ids', id);
        for (const file of files.files) body.append('files', file);
        const { notified } = await api('/homework', { method: 'POST', body });
        toast(T('Sent to students: {n}', { n: notified }));
        reload();
      }),
    },
      h('p', {}),
      field(T('Subject'), subject),
      picker.el,
      field(T('Title'), title),
      field(T('Description (optional)'), description),
      field(T('Files: PDF, photo, Word…'), files),
      field(T('Deadline (optional)'), due),
      h('button', { class: 'primary' }, T('Send to students'))));
}

export async function homeworkList() {
  const list = await api('/homework');
  const isRoot = state.me.role === 'root';
  return [
    h('h1', {}, T('Homework')),
    newHomeworkForm(),
    table([T('Title'), T('Subject'), T('Classes'), T('Deadline'), T('Handed in'), T('To grade'), ...(isRoot ? [T('Teacher')] : [])],
      list.map((x) => [
        h('a', { href: `#/homework/${x.id}` }, x.title), x.subject, x.classes.map((c) => c.name).join(', '), date(x.due_at),
        `${x.submitted} / ${x.total}`, x.to_grade ? badge(x.to_grade, 'warn') : '0', ...(isRoot ? [x.teacher] : []),
      ])),
  ];
}

const STATUS = { draft: ['not finished', 'warn'], submitted: ['sent', 'ok'], graded: ['graded', 'ok'] };

function answerCell(row) {
  const images = row.files.filter((f) => f.mime.startsWith('image/') && f.mime !== 'image/heic');
  const others = row.files.filter((f) => !images.includes(f));
  const url = (f) => `/api/admin/files/submission/${f.id}`;
  return h('div', {},
    images.length > 0 && h('div', { class: 'thumbs' }, images.map((f) =>
      h('a', { href: url(f), target: '_blank' }, h('img', { src: url(f), alt: f.name, loading: 'lazy' })))),
    others.map((f) => h('div', {}, h('a', { href: url(f), target: '_blank' }, `📄 ${f.name}`))),
    row.note && h('div', { class: 'muted', style: 'white-space:pre-wrap' }, row.note),
    row.files.length > 0 && h('a', { href: `/api/admin/submissions/${row.submission_id}/pdf` }, `⬇ ${T('All as one PDF')}`));
}

function gradeCell(row) {
  if (row.status !== 'submitted' && row.status !== 'graded') return '—';
  const grade = select([['', '—'], [5, '5'], [4, '4'], [3, '3'], [2, '2'], [1, '1']], { value: row.grade ?? '' });
  const comment = h('input', { value: row.comment, placeholder: T('Comment'), maxlength: 1000 });
  return h('form', {
    class: 'row',
    onsubmit: act(async () => {
      await api(`/submissions/${row.submission_id}`, { method: 'PATCH', body: { grade: grade.value, comment: comment.value } });
      toast(T('Saved'));
    }),
  }, grade, comment, h('button', {}, T('Save')));
}

export async function homeworkDetail(id) {
  const x = await api(`/homework/${id}`);
  const status = (row) => {
    const [label, kind] = STATUS[row.status] || ['not sent', 'bad'];
    return h('div', {}, badge(T(label), kind),
      row.submitted_at && h('div', { class: 'muted' }, date(row.submitted_at)),
      x.due_at && row.submitted_at > x.due_at && badge(T('late'), 'warn'));
  };
  return [
    h('h1', {}, x.title),
    h('div', { class: 'card' },
      h('div', {}, `${x.subject} · ${x.classes.map((c) => c.name).join(', ')} · ${T('Deadline')}: ${date(x.due_at)}`),
      x.description && h('p', { style: 'white-space:pre-wrap' }, x.description),
      x.files.map((f) => h('div', {}, h('a', { href: `/api/admin/files/homework/${f.id}`, target: '_blank' }, `📎 ${f.name}`))),
      h('p', { class: 'row' },
        h('button', { onclick: act(async () => toast(T('Sent to students: {n}', { n: (await api(`/homework/${id}/remind`, { method: 'POST' })).notified }))) },
          T('Remind those who have not handed in')),
        h('button', {
          class: 'danger',
          onclick: act(async () => {
            if (!confirm(T('Delete this? It cannot be undone.'))) return;
            await api(`/homework/${id}`, { method: 'DELETE' });
            location.hash = '#/homework';
          }),
        }, T('Delete')))),
    table([T('Student'), T('Class'), T('Status'), T('Answer'), T('Grade')],
      x.students.map((row) => [
        h('a', { href: `#/students/${row.student_id}` }, row.name), row.class, status(row),
        row.submission_id ? answerCell(row) : '—', gradeCell(row),
      ])),
  ];
}
