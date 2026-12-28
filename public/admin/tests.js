// Tests: list, editor (by hand or from a document), sending and results.
import { h, T, api, act, toast, state, date, dash, badge, bar, table, field, check, select, classPicker, mySubjects } from './ui.js';

const reload = () => dispatchEvent(new Event('reload-page'));

export const AI_PROMPT = `Quyidagi materialim asosida maktab testi tuzing. Javob sifatida FAQAT bitta kod bloki ichida oddiy matn (yoki .docx fayl) bering, aynan shu formatda:

Mavzu: <test nomi>

1. <savol>
A) <variant>
*B) <to‘g‘ri variant>
C) <variant>
D) <variant>

2. <bir nechta to‘g‘ri javobli savol>
*A) <to‘g‘ri variant>
B) <noto‘g‘ri variant>
*C) <to‘g‘ri variant>

3. <qisqa yozma javob talab qiladigan savol>
Javob: <javob> | <javobning boshqa yozilishi>

Qoidalar:
- Har bir to‘g‘ri variant oldiga * qo‘ying.
- Raqam va harflarni oddiy matn qilib yozing. Jadval, avtomatik ro‘yxat va rasm ishlatmang.
- Formulalarni oddiy matnda yozing, masalan x^2, sqrt(16), 3/4.
- Savol 1 balldan qimmat bo‘lsa, birinchi qatori oxiriga (2 ball) deb yozing.
- Savollar o‘zbek tilida bo‘lsin (materialim boshqa tilda bo‘lsa yoki men boshqacha so‘rasam, o‘sha tilda).

Materialim, sinf va savollar soni:
`;

export async function testList() {
  const list = await api('/tests');
  const isRoot = state.me.role === 'root';
  return [
    h('h1', {}, T('Tests')),
    mySubjects().length > 0 && h('p', {}, h('a', { class: 'button primary', href: '#/tests/new' }, `+ ${T('New test')}`)),
    table([T('Title'), T('Subject'), T('Questions'), T('Sent to'), T('Finished'), ...(isRoot ? [T('Teacher')] : [])],
      list.map((x) => [
        h('div', {}, h('a', { href: `#/tests/${x.id}` }, x.title), ' ', x.problems.length > 0 && badge(T('needs fixing'), 'warn')),
        x.subject, x.question_count,
        x.classes.length ? x.classes.map((c) => c.name).join(', ') : badge(T('draft')),
        x.classes.length ? h('a', { href: `#/tests/${x.id}/results` }, `${x.finished} · ${T('Results')}`) : '—',
        ...(isRoot ? [x.teacher] : []),
      ])),
  ];
}

const blank = () => ({ type: 'single', text: '', options: ['', '', '', ''], correct: [], points: 1 });

function questionCard(q, index, problems, locked, redraw, remove) {
  const bad = problems.filter((p) => p.n === index + 1);
  const type = select([['single', T('one correct answer')], ['multi', T('several correct answers')], ['text', T('typed answer')]], {
    value: q.type,
    disabled: locked,
    onchange: (e) => {
      const next = e.target.value;
      if (next === 'text' || q.type === 'text') { q.correct = []; q.options = next === 'text' ? [] : ['', '']; }
      if (next === 'single') q.correct = q.correct.slice(0, 1);
      q.type = next;
      redraw();
    },
  });
  const options = q.type === 'text'
    ? field(T('Accepted answers, separated by |'), h('input', {
        value: q.correct.join(' | '), disabled: locked,
        oninput: (e) => (q.correct = e.target.value.split('|').map((s) => s.trim()).filter(Boolean)),
      }))
    : h('div', {},
        h('div', { class: 'muted' }, T('Mark the correct option.')),
        q.options.map((option, i) => h('div', { class: 'row', style: 'flex-wrap:nowrap;margin:6px 0' },
          h('input', {
            type: q.type === 'multi' ? 'checkbox' : 'radio', name: `correct-${index}`, checked: q.correct.includes(i), disabled: locked,
            onchange: (e) => {
              if (q.type === 'single') q.correct = [i];
              else q.correct = e.target.checked ? [...q.correct, i] : q.correct.filter((x) => x !== i);
            },
          }),
          h('input', { class: 'grow', value: option, placeholder: `${T('Option')} ${i + 1}`, disabled: locked, oninput: (e) => (q.options[i] = e.target.value) }),
          !locked && h('button', {
            type: 'button', 'aria-label': T('Remove'),
            onclick: () => {
              q.options.splice(i, 1);
              q.correct = q.correct.filter((x) => x !== i).map((x) => (x > i ? x - 1 : x));
              redraw();
            },
          }, '✕'))),
        !locked && h('button', { type: 'button', onclick: () => { q.options.push(''); redraw(); } }, `+ ${T('Add option')}`));

  return h('div', { class: `card question ${bad.length ? 'problem' : ''}` },
    h('div', { class: 'row spread' },
      h('b', {}, `${T('Question')} ${index + 1}`),
      h('div', { class: 'row' }, type,
        h('label', { class: 'check' }, T('Points'), h('input', {
          type: 'number', min: 0.5, max: 100, step: 0.5, value: q.points, style: 'width:76px', disabled: locked,
          oninput: (e) => (q.points = Number(e.target.value)),
        })),
        !locked && h('button', { type: 'button', class: 'danger', onclick: remove }, T('Remove')))),
    bad.map((p) => h('div', {}, badge(T(p.code), 'bad'))),
    h('p', {}, h('textarea', { rows: 2, placeholder: T('Question text'), value: q.text, disabled: locked, oninput: (e) => (q.text = e.target.value) })),
    options);
}

export async function testEditor(id) {
  const isNew = id === 'new';
  const subjects = mySubjects();
  const test = isNew
    ? { title: '', subject_id: subjects[0]?.id, time_limit_min: '', show_result: 1, questions: [blank()], problems: [], classes: [], locked: false }
    : await api(`/tests/${id}`);
  let { questions } = test;
  let problems = test.classes.length || !isNew ? test.problems : [];

  const title = h('input', { value: test.title, maxlength: 200, required: true });
  const subject = select(subjects.map((s) => [s.id, s.name]), { value: test.subject_id, onchange: (e) => picker?.show(e.target.value) });
  const limit = h('input', { type: 'number', min: 1, max: 600, value: test.time_limit_min ?? '' });
  const showResult = h('input', { type: 'checkbox', checked: Boolean(test.show_result) });
  const list = h('div', {});
  const redraw = () => list.replaceChildren(
    ...questions.map((q, i) => questionCard(q, i, problems, test.locked, redraw, () => { questions.splice(i, 1); problems = []; redraw(); })));
  redraw();

  const save = async () => {
    const body = {
      title: title.value, subject_id: Number(subject.value), time_limit_min: limit.value, show_result: showResult.checked,
      questions: test.locked ? undefined : questions,
    };
    if (isNew) return (await api('/tests', { method: 'POST', body })).id;
    await api(`/tests/${id}`, { method: 'PUT', body });
    return Number(id);
  };
  const saveAndShow = act(async () => {
    const saved = await save();
    toast(T('Saved'));
    if (isNew) location.hash = `#/tests/${saved}`;
    else reload();
  });

  // Loading a document
  const file = h('input', { type: 'file', accept: '.docx,.pdf,.txt,.md' });
  const pasted = h('textarea', { rows: 5, placeholder: T('…or paste the text here') });
  const importer = h('details', { class: 'card', open: isNew },
    h('summary', {}, h('b', {}, T('Make it from a document'))),
    h('p', { class: 'muted' }, T('Ask ChatGPT or Claude to write the test with this prompt, save the answer as a Word file (or copy the text), then load it here.')),
    h('p', { class: 'row' },
      h('button', {
        type: 'button',
        onclick: act(async () => {
          // The clipboard API only works on https or localhost.
          if (navigator.clipboard) { await navigator.clipboard.writeText(AI_PROMPT); toast(T('Copied')); }
          else prompt(T('Copy the AI prompt'), AI_PROMPT);
        }),
      }, `📋 ${T('Copy the AI prompt')}`),
      h('a', { class: 'button', href: '/api/admin/tests/template.docx' }, `⬇ ${T('Example file')}`)),
    field(T('Word, PDF or text file'), file),
    h('p', {}, pasted),
    h('button', {
      type: 'button',
      onclick: act(async () => {
        const body = new FormData();
        if (file.files[0]) body.set('file', file.files[0]);
        else body.set('text', pasted.value);
        const parsed = await api('/tests/import', { method: 'POST', body });
        questions = parsed.questions;
        problems = parsed.problems;
        if (parsed.title && !title.value) title.value = parsed.title.slice(0, 200);
        redraw();
        importer.open = false;
        toast(T('Questions read: {n}. Check them and save.', { n: questions.length }), problems.length > 0);
      }),
    }, T('Read the questions')));

  // Sending
  const picker = subjects.length ? classPicker(test.subject_id ?? subjects[0].id) : null;
  const due = h('input', { type: 'datetime-local' });
  const sender = !isNew && picker && h('div', { class: 'card' },
    h('h2', {}, T('Send the test')),
    test.classes.length > 0 && h('p', {}, `${T('Sent to')}: `, test.classes.map((c) => badge(`${c.name}${c.due_at ? ` → ${date(c.due_at)}` : ''}`)), ' ',
      h('a', { href: `#/tests/${id}/results` }, T('Results'))),
    picker.el,
    field(T('Deadline (optional)'), due),
    h('button', {
      type: 'button', class: 'primary',
      onclick: act(async () => {
        await save();
        const { notified } = await api(`/tests/${id}/send`, {
          method: 'POST',
          body: { class_ids: picker.values(), due_at: due.value ? new Date(due.value).toISOString() : null },
        });
        toast(T('Sent to students: {n}', { n: notified }));
        reload();
      }),
    }, T('Send')));

  return [
    h('h1', {}, isNew ? T('New test') : test.title),
    test.locked && h('div', { class: 'card' }, T('Students have already started, so the questions can no longer be changed.')),
    !test.locked && importer,
    h('div', { class: 'card' },
      field(T('Title'), title),
      field(T('Subject'), subject),
      field(T('Time limit in minutes (empty = no limit)'), limit),
      check(T('Show the score to the student'), showResult)),
    list,
    h('p', { class: 'row' },
      !test.locked && h('button', { type: 'button', onclick: () => { questions.push(blank()); redraw(); } }, `+ ${T('Add question')}`),
      h('button', { type: 'button', class: 'primary', onclick: saveAndShow }, T('Save')),
      !isNew && h('button', {
        type: 'button', class: 'danger',
        onclick: act(async () => {
          if (!confirm(T('Delete this? It cannot be undone.'))) return;
          await api(`/tests/${id}`, { method: 'DELETE' });
          location.hash = '#/tests';
        }),
      }, T('Delete'))),
    sender,
  ];
}

export async function testResults(id) {
  const { test, students, questions } = await api(`/tests/${id}/results`);

  const answerList = (row) => h('details', {},
    h('summary', {}, T('Answers')),
    questions.map((q, i) => {
      const answer = row.answers[q.id];
      const shown = q.type === 'text' ? answer : (answer || []).map((n) => q.options[n]).join(', ');
      const full = row.awarded[q.id] >= q.points;
      const points = h('input', { type: 'number', min: 0, max: q.points, step: 0.5, value: row.awarded[q.id] ?? 0, style: 'width:70px' });
      return h('div', { style: 'margin:8px 0' },
        h('div', {}, `${i + 1}. ${q.text}`),
        h('div', { class: 'row' }, badge(shown || '—', full ? 'ok' : 'bad'), points, `/ ${q.points}`,
          h('button', {
            onclick: act(async () => {
              await api(`/attempts/${row.attempt_id}/points`, { method: 'POST', body: { question_id: q.id, points: Number(points.value) } });
              toast(T('Saved'));
              reload();
            }),
          }, T('Save'))));
    }));

  const status = (row) =>
    row.finished_at ? badge(date(row.finished_at), 'ok')
      : row.started_at ? badge(T('solving now'), 'warn') : badge(T('not started'), 'bad');

  return [
    h('h1', {}, `${T('Results')}: ${test.title}`),
    h('p', { class: 'row' },
      h('a', { class: 'button', href: `#/tests/${id}` }, T('Edit')),
      h('a', { class: 'button', href: `/api/admin/tests/${id}/results.csv` }, `⬇ ${T('Download CSV')}`)),
    table([T('Student'), T('Class'), T('Status'), T('Result'), ''],
      students.map((row) => [
        h('a', { href: `#/students/${row.student_id}` }, row.name), row.class, status(row),
        row.finished_at ? `${row.score} / ${row.max_score} (${dash(row.max_score ? Math.round((100 * row.score) / row.max_score) : null, '%')})` : '—',
        h('div', {},
          row.finished_at && answerList(row),
          row.started_at && h('button', {
            onclick: act(async () => {
              if (!confirm(T('Erase this attempt so the student can solve it again?'))) return;
              await api(`/attempts/${row.attempt_id}/reset`, { method: 'POST' });
              reload();
            }),
          }, T('Allow again'))),
      ])),
    h('h2', {}, T('Correct answers per question')),
    table(['№', T('Question'), '%'], questions.map((q, i) => [i + 1, q.text, bar(q.correct_percent)])),
  ];
}
