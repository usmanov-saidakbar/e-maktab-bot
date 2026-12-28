// Tests: list, editor (by hand or from a document), sending and results.
import {
  h, T, icon, api, act, ask, askDelete, toast, state, page, isRoot, reload, go, date, due, dash, badge, meter, table, names,
  pageHead, empty, button, linkButton, iconButton, field, check, select, classPicker, deadlineField, fileDrop, mySubjects, copyText,
} from './ui.js';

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

const view = { search: '' };

export async function testList() {
  const list = await api('/tests');
  const create = mySubjects().length > 0 && linkButton('plus', T('New test'), '#/tests/new', 'primary');
  if (!list.length) return [pageHead(T('Tests')), empty('list-checks', T('No tests yet'), T('Write one by hand, or load a Word or PDF file made with ChatGPT or Claude.'), create)];
  const search = h('input', { type: 'search', value: view.search, placeholder: T('Search by title'), 'aria-label': T('Search by title') });
  const results = h('div');
  const draw = () => {
    view.search = search.value;
    const q = view.search.trim().toLowerCase();
    results.replaceChildren(table([T('Test'), T('Sent to'), T('Finished'), T('Average result'), ...(isRoot() ? [T('Teacher')] : []), ''],
      list.filter((x) => `${x.title} ${x.subject}`.toLowerCase().includes(q)).map((x) => [
        h('a', { class: 'main-link', href: x.classes.length ? `#/tests/${x.id}/results` : `#/tests/${x.id}` }, h('b', {}, x.title), h('small', {}, `${x.subject ?? '—'} · ${T('{n} questions', { n: x.question_count })}`)),
        x.classes.length ? names(x.classes) : x.problems.length ? badge(T('needs fixing'), 'warn') : badge(T('draft'), '', 'pencil'),
        x.classes.length ? meter(x.assigned ? Math.min(100, Math.round((100 * x.finished) / x.assigned)) : 0, `${x.finished}/${x.assigned}`) : '—',
        dash(x.avg_percent, '%'), ...(isRoot() ? [x.teacher] : []),
        h('div', { class: 'row-buttons' }, linkButton('pencil', T('Open'), `#/tests/${x.id}`, 'quiet')),
      ]), { onEmpty: T('Nothing found') }));
  };
  search.addEventListener('input', draw);
  draw();
  return [pageHead(T('Tests'), { actions: create }), h('div', { class: 'filters' }, search), results];
}

// ---- Editor ----

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const blank = () => ({ type: 'single', text: '', options: ['', '', '', ''], correct: [], points: 1 });

function questionCard(q, index, { questions, problems, locked, redraw }) {
  const bad = problems.filter((p) => p.n === index + 1);
  const change = (fn) => () => { fn(); redraw(); };
  const type = select([['single', T('one correct answer')], ['multi', T('several correct answers')], ['text', T('typed answer')]], {
    value: q.type, disabled: locked, 'aria-label': T('Kind of question'),
    onchange: (e) => {
      const next = e.target.value;
      if (next === 'text' || q.type === 'text') { q.correct = []; q.options = next === 'text' ? [] : ['', '', '', '']; }
      if (next === 'single') q.correct = q.correct.slice(0, 1);
      q.type = next;
      redraw();
    },
  });
  const options = q.type === 'text'
    ? field(T('Accepted answers, separated by |'), h('input', {
        value: q.correct.join(' | '), disabled: locked, placeholder: 'Toshkent | Tashkent',
        oninput: (e) => (q.correct = e.target.value.split('|').map((s) => s.trim()).filter(Boolean)),
      }), T('Capital letters, extra spaces and the kind of apostrophe do not matter.'))
    : h('div', { class: 'options' },
        q.options.map((option, i) => h('div', { class: 'option' },
          h('label', { title: T('Correct') }, h('input', {
            type: q.type === 'multi' ? 'checkbox' : 'radio', name: `correct-${index}`, checked: q.correct.includes(i), disabled: locked,
            'aria-label': `${T('Correct')}: ${LETTERS[i]}`,
            onchange: (e) => {
              if (q.type === 'single') q.correct = [i];
              else q.correct = e.target.checked ? [...q.correct, i] : q.correct.filter((x) => x !== i);
            },
          }), h('b', {}, LETTERS[i])),
          h('input', { value: option, 'aria-label': `${T('Option')} ${LETTERS[i]}`, disabled: locked, oninput: (e) => (q.options[i] = e.target.value) }),
          !locked && iconButton('x', `${T('Remove')}: ${LETTERS[i]}`, change(() => {
            q.options.splice(i, 1);
            q.correct = q.correct.filter((x) => x !== i).map((x) => (x > i ? x - 1 : x));
          })))),
        !locked && q.options.length < 10 && h('button', { type: 'button', class: 'text', onclick: change(() => q.options.push('')) }, `+ ${T('Add option')}`));
  const move = (to) => change(() => questions.splice(to, 0, ...questions.splice(index, 1)));

  return h('section', { class: `question ${bad.length ? 'problem' : ''}`, id: `q${index + 1}` },
    h('div', { class: 'question-head' }, h('h2', {}, `${T('Question')} ${index + 1}`), type,
      h('label', { class: 'points' }, T('Points'), h('input', { type: 'number', min: 0.5, max: 100, step: 0.5, value: q.points, disabled: locked, oninput: (e) => (q.points = Number(e.target.value)) })),
      !locked && h('div', { class: 'question-tools' },
        index > 0 && iconButton('chevron-up', T('Move up'), move(index - 1)),
        index < questions.length - 1 && iconButton('chevron-down', T('Move down'), move(index + 1)),
        iconButton('copy', T('Duplicate'), change(() => questions.splice(index + 1, 0, structuredClone(q)))),
        iconButton('trash-2', T('Remove'), change(() => questions.splice(index, 1))))),
    bad.map((p) => badge(T(p.code), 'bad')),
    h('textarea', { rows: 2, placeholder: T('Question text'), 'aria-label': T('Question text'), disabled: locked, oninput: (e) => (q.text = e.target.value) }, q.text),
    options);
}

function importPanel(open, onRead) {
  const drop = fileDrop({ multiple: false, accept: '.docx,.pdf,.txt,.md', label: T('Word, PDF or text file') });
  const pasted = h('textarea', { rows: 5, placeholder: T('…or paste the text here'), 'aria-label': T('…or paste the text here') });
  const el = h('details', { class: 'panel import', open },
    h('summary', {}, icon('sparkles'), h('b', {}, T('Make it from a document')), icon('chevron-down')),
    h('ol', {},
      h('li', {}, h('p', {}, T('Give ChatGPT or Claude this prompt together with your material.')),
        h('div', { class: 'row' }, button('copy', T('Copy the AI prompt'), () => copyText(AI_PROMPT)), linkButton('download', T('Example file'), '/api/admin/tests/template.docx', 'quiet'))),
      h('li', {}, h('p', {}, T('Load its answer here as a file, or paste the text.')), drop.el, pasted),
      h('li', {}, button('list-checks', T('Read the questions'), act(async () => {
        const body = new FormData();
        const [file] = drop.files();
        if (file) body.set('file', file);
        else body.set('text', pasted.value);
        await onRead(await api('/tests/import', { method: 'POST', body }));
        el.open = false;
      }), 'primary'))));
  return el;
}

export async function testEditor(id) {
  const isNew = id === 'new';
  const subjects = mySubjects();
  if (isNew && !subjects.length) return [pageHead(T('New test')), h('p', { class: 'notice' }, icon('info'), T('You have no classes yet. Ask the administrator to assign them.'))];
  const test = isNew
    ? { title: '', subject_id: subjects[0].id, time_limit_min: '', show_result: 1, questions: [blank()], problems: [], classes: [], locked: false }
    : await api(`/tests/${id}`);
  let { questions, problems } = test;
  const { locked } = test;

  const title = h('input', { value: test.title, maxlength: 200, required: true, placeholder: T('For example: Fractions, test 1') });
  const subject = select(subjects.map((s) => [s.id, s.name]), { value: test.subject_id, onchange: (e) => picker?.show(e.target.value) });
  const limit = h('input', { type: 'number', min: 1, max: 600, value: test.time_limit_min ?? '', placeholder: T('no limit') });
  const showResult = h('input', { type: 'checkbox', checked: Boolean(test.show_result) });
  const snapshot = () => JSON.stringify([title.value, subject.value, limit.value, showResult.checked, questions]);
  let saved = '';
  page.unsaved = () => snapshot() !== saved;

  const list = h('div', { class: 'stack' });
  const status = h('p', { class: 'save-status', role: 'status' });
  const refresh = () => {
    const points = Math.round(questions.reduce((n, q) => n + (q.points || 0), 0) * 100) / 100;
    status.replaceChildren(h('b', {}, `${T('{n} questions', { n: questions.length })} · ${T('{n} points', { n: dash(points) })}`),
      h('small', { class: page.unsaved() ? 'soon' : 'muted' }, page.unsaved() ? T('Not saved yet') : T('Saved')));
  };
  const redraw = () => {
    list.replaceChildren(...questions.map((q, i) => questionCard(q, i, { questions, problems, locked, redraw: () => { problems = []; redraw(); } })));
    refresh();
  };

  const save = async () => {
    if (!title.value.trim()) { title.focus(); throw { code: 'title_required' }; }
    const body = {
      title: title.value, subject_id: Number(subject.value), time_limit_min: limit.value, show_result: showResult.checked, questions: locked ? undefined : questions,
    };
    const made = await api(isNew ? '/tests' : `/tests/${id}`, { method: isNew ? 'POST' : 'PUT', body });
    if (!isNew) ({ problems } = made);
    saved = snapshot();
    refresh();
    return isNew ? made.id : Number(id);
  };
  const saveAndShow = act(async () => {
    const target = await save();
    toast(T('Saved'));
    if (isNew) go(`#/tests/${target}`);
    else reload(); // shows what still needs fixing
  });

  const picker = subjects.length ? classPicker(test.subject_id ?? subjects[0].id) : null;
  const deadline = deadlineField();
  const showProblems = () => {
    redraw();
    document.getElementById(`q${problems[0].n}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    throw { code: 'test_has_problems' };
  };
  const send = act(async () => {
    if (!picker.values().length) throw { code: 'class_required' };
    await save();
    if (problems.length) showProblems();
    if (!(await ask(T('Send the test?'), { text: T('{n} students get a personal link in Telegram. It cannot be called back.', { n: picker.students() }), ok: T('Send') }))) return;
    try {
      const { notified } = await api(`/tests/${id}/send`, { method: 'POST', body: { class_ids: picker.values(), due_at: deadline.iso() } });
      toast(T('Sent to students: {n}', { n: notified }));
      go(`#/tests/${id}/results`);
    } catch (err) {
      if (err.code !== 'test_has_problems') throw err;
      problems = err.data.problems;
      showProblems();
    }
  });

  const content = h('div', { class: 'editor', oninput: refresh, onchange: refresh },
    locked && h('p', { class: 'notice' }, icon('lock'), h('span', {}, T('Students have already started, so the questions can no longer be changed.'), ' ', T('To change them, make a copy.'))),
    !locked && importPanel(isNew, async (parsed) => {
      const hasWork = questions.some((q) => q.text.trim());
      if (hasWork && !(await ask(T('Replace the questions?'), { text: T('The questions on this page will be replaced with those from the document.'), ok: T('Replace') }))) return;
      ({ questions, problems } = parsed);
      if (parsed.title && !title.value) title.value = parsed.title.slice(0, 200);
      redraw();
      toast(T('Questions read: {n}. Check them and save.', { n: questions.length }), problems.length > 0);
      list.scrollIntoView({ behavior: 'smooth' });
    }),
    h('section', { class: 'panel' }, field(T('Title'), title),
      h('div', { class: 'pair' }, field(T('Subject'), subject), field(T('Time in minutes'), limit)),
      check(T('Show the score to the student'), showResult)),
    list,
    !locked && button('plus', T('Add question'), () => {
      questions.push(blank());
      redraw();
      list.lastChild.querySelector('textarea').focus();
    }, 'add-question'),
    !isNew && picker && h('section', { class: 'panel', id: 'send' },
      h('h2', {}, T('Send the test')),
      test.classes.length > 0 && h('p', {}, `${T('Already sent to')}: `, test.classes.map((c) => c.name + (c.due_at ? ` (${date(c.due_at)})` : '')).join(', ')),
      picker.el, deadline.el,
      h('button', { type: 'button', class: 'primary', onclick: send }, icon('send'), T('Send'))),
    h('div', { class: 'save-bar' }, status, h('button', { type: 'button', class: 'primary', onclick: saveAndShow }, icon('save'), T('Save'))));
  saved = snapshot();
  redraw();

  return [
    pageHead(isNew ? T('New test') : test.title, {
      back: ['#/tests', T('Tests')],
      actions: !isNew && [
        test.classes.length > 0 && linkButton('chart-column', T('Results'), `#/tests/${id}/results`),
        button('copy', T('Make a copy'), act(async () => {
          if (page.unsaved()) await save();
          const copy = await api(`/tests/${id}/copy`, { method: 'POST' });
          toast(T('A copy was made'));
          go(`#/tests/${copy.id}`);
        })),
        button('trash-2', T('Delete'), act(async () => {
          if (!(await askDelete(test.title, T('Students’ results are deleted too. It cannot be undone.')))) return;
          await api(`/tests/${id}`, { method: 'DELETE' });
          go('#/tests');
        }), 'danger'),
      ],
    }),
    content,
  ];
}

// ---- Results ----

/** The attempt whose answers are open, so that a redraw does not close them. */
let opened = null;

export async function testResults(id) {
  const { test, students, questions } = await api(`/tests/${id}/results`);
  const done = students.filter((s) => s.finished_at);
  const percentOf = (s) => (s.max_score ? Math.round((100 * s.score) / s.max_score) : 0);
  const average = done.length ? Math.round(done.reduce((n, s) => n + percentOf(s), 0) / done.length) : null;

  const answers = (row) => h('div', { class: 'answers' }, questions.map((q, i) => {
    const answer = row.answers[q.id];
    const shown = q.type === 'text' ? answer : (answer || []).map((n) => `${LETTERS[n]}) ${q.options[n]}`).join(', ');
    const right = q.type === 'text' ? q.correct.join(' | ') : q.correct.map((n) => `${LETTERS[n]}) ${q.options[n]}`).join(', ');
    const full = row.awarded[q.id] >= q.points;
    const points = h('input', { type: 'number', min: 0, max: q.points, step: 0.5, value: row.awarded[q.id] ?? 0, 'aria-label': T('Points') });
    return h('div', { class: 'given' },
      h('p', { class: 'pre' }, h('b', {}, `${i + 1}. `), q.text),
      h('p', {}, badge(shown || T('no answer'), full ? 'ok' : 'bad'), !full && h('small', { class: 'muted' }, ` ${T('Correct')}: ${right}`)),
      h('form', {
        class: 'points',
        onsubmit: act(async () => {
          await api(`/attempts/${row.attempt_id}/points`, { method: 'POST', body: { question_id: q.id, points: Number(points.value) } });
          toast(T('Saved'));
          reload();
        }),
      }, points, h('span', { class: 'num' }, `/ ${dash(q.points)}`), h('button', { class: 'text' }, T('Save'))));
  }));
  const again = (row) => iconButton('rotate-cw', `${T('Allow again')}: ${row.name}`, act(async () => {
    if (!(await ask(T('Let {name} take the test again?', { name: row.name }), { text: T('The answers and score of this attempt are deleted.'), ok: T('Allow again'), danger: true }))) return;
    const { closed } = await api(`/attempts/${row.attempt_id}/reset`, { method: 'POST' });
    toast(closed ? T('The deadline has passed. Send the test again with a new deadline.') : T('The student got the link again.'), closed);
    reload();
  }));
  const openAnswers = (row) => {
    let detail = null;
    const toggle = () => {
      if (detail) { detail.remove(); detail = null; } else btn.closest('tr').after(detail = h('tr', { class: 'detail' }, h('td', { colspan: 5 }, answers(row))));
      btn.setAttribute('aria-expanded', Boolean(detail));
      opened = detail ? row.attempt_id : null;
    };
    const btn = button('eye', T('Answers'), toggle, 'quiet');
    btn.setAttribute('aria-expanded', 'false');
    // Changing the points redraws the page: keep the student's answers open.
    if (opened === row.attempt_id) setTimeout(() => btn.isConnected && !detail && toggle());
    return btn;
  };
  const status = (row) => row.finished_at ? badge(date(row.finished_at), 'ok') : row.started_at ? badge(T('solving now'), 'warn', 'timer') : badge(T('not started'));
  const stat = (value, label) => h('div', { class: 'stat' }, h('b', { class: 'num' }, value), h('span', {}, label));
  const hard = questions.map((q, i) => ({ ...q, n: i + 1 })).sort((a, b) => (a.correct_percent ?? 101) - (b.correct_percent ?? 101));

  return [
    pageHead(test.title, {
      back: ['#/tests', T('Tests')], sub: `${test.subject ?? ''} · ${names(test.classes)}`,
      actions: [linkButton('download', 'Excel', `/api/admin/tests/${id}/results.csv`, '', { title: T('Download CSV') }), linkButton('pencil', T('Open the test'), `#/tests/${id}`), linkButton('rotate-cw', T('Refresh'), `#/tests/${id}/results`, 'quiet', { onclick: (e) => { e.preventDefault(); reload(); } })],
    }),
    h('section', { class: 'stats' }, stat(`${done.length}/${students.length}`, T('finished')), stat(dash(average, '%'), T('average result')),
      stat(done.length ? `${Math.max(...done.map(percentOf))}%` : '—', T('best')), stat(done.length ? `${Math.min(...done.map(percentOf))}%` : '—', T('lowest'))),
    h('section', {}, h('h2', {}, T('Students')),
      table([T('Student'), T('Class'), T('Status'), T('Result'), ''], [...students].sort((a, b) => Boolean(b.finished_at) - Boolean(a.finished_at) || percentOf(b) - percentOf(a)).map((row) => [
        h('a', { class: 'main-link', href: `#/students/${row.student_id}` }, h('b', {}, row.name)), row.class, status(row),
        row.finished_at ? meter(percentOf(row), `${dash(row.score)}/${dash(row.max_score)}`) : '—',
        row.started_at ? h('div', { class: 'row-buttons' }, row.finished_at && openAnswers(row), again(row)) : '',
      ]), { onEmpty: T('The test has not been sent to anyone yet.') })),
    done.length > 0 && h('section', {}, h('h2', {}, T('Hardest questions first')),
      table(['№', T('Question'), T('Correct answers')], hard.map((q) => [q.n, h('span', { class: 'pre' }, q.text), meter(q.correct_percent)]), { step: 20, className: 'numbered' })),
  ];
}
