import { h } from '../dom.js';

const L = {
  start: 'Boshlash', finish: 'Yakunlash', questions: 'Savollar', minutes: 'Vaqt (daqiqa)', noLimit: 'cheklanmagan',
  once: 'Testni faqat bir marta yechish mumkin.', confirm: 'Testni yakunlaysizmi?', unanswered: 'Javobsiz savollar: ',
  done: 'Test yakunlandi', sent: 'Javoblaringiz o‘qituvchiga yuborildi.', score: 'Natijangiz', closed: 'Test yopilgan: muddat tugagan.',
  badLink: 'Havola noto‘g‘ri yoki test o‘chirilgan.', denied: 'Bu testga ruxsatingiz yo‘q.',
  offline: 'Internet yo‘q. Javoblar qayta yuboriladi.', saved: 'Saqlandi', saving: 'Saqlanmoqda…', type: 'Javobingiz', many: 'Bir nechta javob tanlash mumkin',
};

const app = document.getElementById('app');
const base = `/api/t/${location.pathname.split('/').pop()}`;
let answers = {};
let saveTimer;
let clockTimer;

async function call(path = '', method = 'GET', body) {
  const res = await fetch(base + path, {
    method,
    headers: body && { 'content-type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error), { status: res.status });
  return data;
}

const message = (text, extra) => app.replaceChildren(h('div', { class: 'wrap' }, h('div', { class: 'card center' }, h('h2', {}, text), extra)));

function fail(err) {
  if (err.status === 404) return message(L.badLink);
  if (err.status === 403) return message(L.denied);
  if (err.status === 409) return load();
  message(L.offline, h('button', { onclick: load }, '↻'));
}

async function load() {
  try {
    show(await call());
  } catch (err) {
    fail(err);
  }
}

function show(data) {
  document.title = data.title;
  clearInterval(clockTimer);
  if (data.status === 'running') return solve(data);

  const who = h('div', { class: 'muted' }, `${data.student} · ${data.class || ''}`);
  const head = [h('h1', {}, data.title), data.subject && h('div', {}, data.subject), who];
  let body;
  if (data.status === 'ready') {
    body = [
      h('p', {}, `${L.questions}: ${data.question_count}`, h('br'), `${L.minutes}: ${data.time_limit_min || L.noLimit}`),
      h('p', { class: 'muted' }, L.once),
      h('button', {
        class: 'primary big',
        onclick: async (e) => {
          e.target.disabled = true;
          try { show(await call('/start', 'POST')); } catch (err) { fail(err); }
        },
      }, L.start),
    ];
  } else if (data.status === 'finished') {
    body = data.result
      ? [h('h2', {}, L.done), h('div', { class: 'muted' }, L.score), h('div', { class: 'score' }, `${data.result.score} / ${data.result.max}`)]
      : [h('h2', {}, L.done), h('p', {}, L.sent)];
  } else body = h('h2', {}, L.closed);
  app.replaceChildren(h('div', { class: 'wrap' }, h('div', { class: 'card center' }, head, body)));
}

function solve(data) {
  answers = data.answers || {};
  const total = data.questions.length;
  const answered = () => data.questions.filter((q) => {
    const a = answers[q.id];
    return q.type === 'text' ? a?.trim() : a?.length;
  }).length;

  const counter = h('b', {});
  const status = h('span', { class: 'muted' });
  const clock = h('b', {});
  const refresh = () => (counter.textContent = `${answered()} / ${total}`);

  const save = async () => {
    try {
      await call('/answers', 'PUT', { answers });
      status.textContent = L.saved;
    } catch (err) {
      if (err.status === 409) return load();
      status.textContent = L.offline;
      saveTimer = setTimeout(save, 4000);
    }
  };
  const changed = () => {
    refresh();
    status.textContent = L.saving;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 700);
  };

  let finishing = false;
  const finish = async (ask) => {
    if (finishing) return;
    const missing = total - answered();
    if (ask && !confirm(`${L.confirm}${missing ? `\n${L.unanswered}${missing}` : ''}`)) return;
    finishing = true;
    clearTimeout(saveTimer);
    try {
      show(await call('/finish', 'POST', { answers }));
      scrollTo(0, 0);
    } catch (err) {
      finishing = false;
      if (err.status) return fail(err);
      status.textContent = L.offline;
      if (!ask) setTimeout(() => finish(false), 4000);
    }
  };

  const questionCard = (q, i) => {
    let inputs;
    if (q.type === 'text') {
      inputs = h('input', { type: 'text', value: answers[q.id] || '', placeholder: L.type, autocomplete: 'off', maxlength: 500,
        oninput: (e) => { answers[q.id] = e.target.value; changed(); } });
    } else {
      inputs = q.options.map((option, n) => h('label', { class: 'choice' },
        h('input', {
          type: q.type === 'multi' ? 'checkbox' : 'radio', name: `q${q.id}`, checked: (answers[q.id] || []).includes(n),
          onchange: (e) => {
            if (q.type === 'single') answers[q.id] = [n];
            else answers[q.id] = e.target.checked ? [...(answers[q.id] || []), n] : (answers[q.id] || []).filter((x) => x !== n);
            changed();
          },
        }),
        h('span', {}, option)));
    }
    return h('div', { class: 'card' },
      h('div', { class: 'q' }, `${i + 1}. ${q.text}`),
      q.type === 'multi' && h('div', { class: 'muted' }, L.many),
      inputs);
  };

  refresh();
  app.replaceChildren(
    h('div', { class: 'top' }, h('div', { class: 'row spread' }, counter, status, clock)),
    h('div', { class: 'wrap' },
      h('h1', {}, data.title),
      data.questions.map(questionCard),
      h('button', { class: 'primary big', onclick: () => finish(true) }, L.finish)));

  if (data.seconds_left !== null) {
    const end = Date.now() + data.seconds_left * 1000;
    const tick = () => {
      const left = Math.max(0, Math.round((end - Date.now()) / 1000));
      const hours = Math.floor(left / 3600);
      clock.textContent = `⏱ ${hours ? `${hours}:` : ''}${String(Math.floor(left / 60) % 60).padStart(2, '0')}:${String(left % 60).padStart(2, '0')}`;
      clock.style.color = left <= 60 ? 'var(--bad)' : '';
      if (!left) { clearInterval(clockTimer); finish(false); }
    };
    tick();
    clockTimer = setInterval(tick, 500);
  }
}

load();
