// The page where a student solves a test. The token in the address says who it is.
import { h, openDialog, confirmDialog } from '../dom.js';
import { icon } from '../icons.js';

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const MONTHS = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'];
const RETRY_MS = 4000;

const app = document.getElementById('app');
const token = location.pathname.split('/').pop();
let page; // ends the timers and listeners of the screen that is shown

async function call(path = '', method = 'GET', body, extra) {
  const res = await fetch(`/api/t/${token}${path}`, {
    method,
    headers: body && { 'content-type': 'application/json' },
    body: body && JSON.stringify(body),
    ...extra,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error), { status: res.status });
  return data;
}
/** No connection, or the server is restarting: worth trying again. */
const temporary = (err) => !err.status || err.status >= 500;

// Answers the server has not confirmed yet stay in the phone, so a reload without internet loses nothing.
const KEY = `test:${token}`;
const keep = (answers) => { try { localStorage.setItem(KEY, JSON.stringify(answers)); } catch { /* private mode */ } };
const forget = () => { try { localStorage.removeItem(KEY); } catch { /* private mode */ } };
const kept = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } };

let toastTimer;
function toast(text) {
  const el = document.getElementById('toast');
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 5000);
}

// ---- Screens before and after ----

function cover(...content) {
  app.replaceChildren(h('div', { class: 'cover' },
    h('header', {}, h('img', { src: '/assets/brand/logo.png', alt: '', width: 40, height: 40 }), 'Chortoq maktabi'),
    h('article', {}, content)));
}

const problem = (name, title, text, retry) => cover(icon(name, 40), h('div', {}, h('h1', {}, title), h('p', { class: 'muted sub' }, text)),
  retry && h('button', { type: 'button', class: 'primary big', onclick: load }, icon('rotate-cw'), 'Qayta urinish'));

function fail(err) {
  page?.abort();
  if (err.status === 404) return problem('link', 'Test topilmadi', 'Havola noto‘g‘ri yoki test o‘chirilgan. Botdagi oxirgi havolani oching.');
  if (err.status === 403) return problem('lock', 'Bu test sizga ochiq emas', 'Test boshqa sinfga berilgan bo‘lishi mumkin. O‘qituvchingizdan so‘rang.');
  if (err.status === 409) return load();
  problem('triangle-alert', 'Sahifa ochilmadi', 'Internetni tekshirib, qayta urinib ko‘ring.', true);
}

async function load() {
  try {
    show(await call());
  } catch (err) {
    fail(err);
  }
}

const number = (n) => String(n).replace('.', ',');
const moment = (d) => `${d.getDate()}-${MONTHS[d.getMonth()]}, ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

function show(data) {
  document.title = `${data.title} · Chortoq maktabi`;
  page?.abort();
  page = new AbortController();
  for (const el of document.querySelectorAll('dialog')) el.close?.();
  if (data.status === 'running') return solve(data, page.signal);
  if (data.status === 'finished') forget();

  const heading = h('div', {}, h('h1', {}, data.title), h('p', { class: 'muted sub' }, [data.subject, data.student, data.class && `${data.class}-sinf`].filter(Boolean).join(' · ')));
  const back = data.bot && h('a', { class: 'button big', href: `https://t.me/${data.bot}` }, icon('send'), 'Botga qaytish');

  if (data.status === 'ready') {
    const fact = (name, value) => h('div', {}, h('dt', {}, name), h('dd', {}, value));
    return cover(heading,
      h('dl', { class: 'facts' },
        fact('Savollar', data.question_count),
        fact('Vaqt', data.time_limit_min ? `${data.time_limit_min} daqiqa` : 'cheklanmagan'),
        data.seconds_left !== null && fact('Muddat', moment(new Date(Date.now() + data.seconds_left * 1000)))),
      h('p', { class: 'rule' }, icon('info'), h('span', {}, data.time_limit_min
        ? 'Testni faqat bir marta yechish mumkin. «Boshlash»ni bossangiz, vaqt keta boshlaydi va to‘xtamaydi.'
        : 'Testni faqat bir marta yechish mumkin.')),
      h('button', {
        type: 'button', class: 'primary big',
        onclick: async (e) => {
          e.currentTarget.disabled = true;
          try { show(await call('/start', 'POST')); scrollTo(0, 0); } catch (err) { fail(err); }
        },
      }, 'Boshlash'));
  }
  if (data.status === 'closed') return cover(icon('lock', 40), heading, h('p', {}, 'Test yopilgan: muddat tugagan.'), back);
  if (!data.result) return cover(icon('circle-check', 40), heading, h('p', {}, 'Test yakunlandi. Javoblaringiz o‘qituvchiga yuborildi.'), back);
  const percent = data.result.max ? Math.round((100 * data.result.score) / data.result.max) : 0;
  cover(heading,
    h('div', {}, h('p', { class: 'muted' }, 'Natijangiz'), h('p', { class: 'score' }, `${percent}%`),
      h('div', { class: 'meter', style: `--v:${percent}%` }, h('i', {}))),
    h('p', {}, `${number(data.result.max)} balldan ${number(data.result.score)} ball. Javoblaringiz o‘qituvchiga yuborildi.`), back);
}

// ---- Solving ----

function solve({ title, questions, answers: saved, seconds_left }, signal) {
  const mine = kept();
  const answers = { ...saved, ...mine };
  let dirty = Boolean(mine);
  let saving = false;
  let over = false;
  let timer;

  const isAnswered = (q) => (q.type === 'text' ? Boolean(answers[q.id]?.trim()) : Boolean(answers[q.id]?.length));
  const missing = () => questions.flatMap((q, i) => (isAnswered(q) ? [] : [i + 1]));

  const state = h('span', { class: 'state', role: 'status' });
  const setState = (text, name, bad = false) => { state.className = bad ? 'state problem' : 'state'; state.replaceChildren(icon(name, 16), text); };
  const counter = h('span', { class: 'num' });
  const line = h('i', {});
  const refresh = () => {
    const done = questions.length - missing().length;
    counter.textContent = `${done}/${questions.length}`;
    line.style.width = `${(100 * done) / questions.length}%`;
  };

  // One save at a time, so that a slow old one cannot overwrite a newer one.
  const later = (ms) => { clearTimeout(timer); if (!signal.aborted) timer = setTimeout(save, ms); };
  async function save() {
    if (saving || !dirty || over || signal.aborted) return;
    saving = true;
    dirty = false;
    let wait = 0;
    try {
      await call('/answers', 'PUT', { answers }, { keepalive: document.visibilityState === 'hidden' });
      if (!dirty && !over) { forget(); setState('Saqlandi', 'check'); }
    } catch (err) {
      dirty = true;
      if (over || signal.aborted) return;
      if (!temporary(err)) return fail(err);
      wait = RETRY_MS;
      setState('Internet yo‘q', 'triangle-alert', true);
    } finally {
      saving = false;
      if (dirty) later(wait);
    }
  }
  const changed = () => {
    dirty = true;
    keep(answers);
    refresh();
    if (!state.classList.contains('problem')) setState('Saqlanmoqda…', 'rotate-cw');
    later(700);
  };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') save(); }, { signal });
  addEventListener('online', () => save(), { signal });

  const jump = (n) => {
    const el = document.getElementById(`q${n}`);
    el.scrollIntoView({ block: 'start' });
    el.querySelector('input').focus({ preventScroll: true });
  };
  const list = () => openDialog((close) => [
    h('h2', {}, 'Savollar'),
    h('div', { class: 'numbers' }, questions.map((q, i) => h('button', {
      type: 'button', class: isAnswered(q) && 'on', 'aria-label': `${i + 1}-savol${isAnswered(q) ? ', javob berilgan' : ', javobsiz'}`, onclick: () => close(i + 1),
    }, i + 1))),
    h('div', { class: 'dialog-buttons' }, h('button', { type: 'button', onclick: () => close() }, 'Yopish')),
  ]).then((n) => n && jump(n));

  async function finish(timeIsUp) {
    if (over) return;
    if (!timeIsUp) {
      const left = missing();
      const sure = await confirmDialog({
        title: 'Testni yakunlaysizmi?',
        text: left.length ? `Javobsiz savollar: ${left.join(', ')}` : 'Keyin javoblarni o‘zgartirib bo‘lmaydi.',
        ok: 'Yakunlash', cancel: left.length ? 'Javob berish' : 'Orqaga',
      });
      if (over) return;
      if (!sure) return left.length && jump(left[0]);
    }
    over = true;
    clearTimeout(timer);
    app.classList.add('sending');
    setState('Yuborilmoqda…', 'send');
    while (!signal.aborted) {
      try {
        const result = await call('/finish', 'POST', { answers });
        app.classList.remove('sending');
        show(result);
        return scrollTo(0, 0);
      } catch (err) {
        if (!temporary(err)) { app.classList.remove('sending'); return fail(err); }
        setState('Internet yo‘q', 'triangle-alert', true);
        toast('Sahifani yopmang: internet paydo bo‘lishi bilan javoblaringiz yuboriladi.');
        await new Promise((next) => { setTimeout(next, RETRY_MS); addEventListener('online', next, { once: true, signal }); });
      }
    }
  }

  const choices = (q) => {
    const rows = q.options.map((option, n) => h('label', { class: 'choice' },
      h('input', {
        type: q.type === 'multi' ? 'checkbox' : 'radio', name: `q${q.id}`, checked: Boolean(answers[q.id]?.includes(n)),
        onchange: () => {
          answers[q.id] = rows.flatMap((row, i) => (row.querySelector('input').checked ? [i] : []));
          paint();
          changed();
        },
      }),
      h('b', {}, LETTERS[n]), h('span', { class: 'pre' }, option)));
    const paint = () => rows.forEach((row) => row.classList.toggle('on', row.querySelector('input').checked));
    paint();
    return h('div', { class: 'options' }, rows);
  };
  const card = (q, i) => h('section', { class: 'question', id: `q${i + 1}`, role: 'group', 'aria-labelledby': `t${i + 1}` },
    h('h2', { class: 'pre', id: `t${i + 1}` }, h('b', {}, `${i + 1}. `), q.text),
    q.type === 'multi' && h('p', { class: 'muted' }, 'Bir nechta javob tanlash mumkin'),
    q.type === 'text'
      ? h('input', {
          type: 'text', value: answers[q.id] || '', placeholder: 'Javobingiz', 'aria-label': 'Javobingiz', maxlength: 500, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'done',
          oninput: (e) => { answers[q.id] = e.target.value; changed(); },
          onkeydown: (e) => { if (e.key === 'Enter') e.target.blur(); },
        })
      : choices(q));

  const clock = h('span', { class: 'clock num', hidden: seconds_left === null });
  app.replaceChildren(
    h('div', { class: 'bar' },
      h('div', { class: 'bar-row' }, h('button', { type: 'button', 'aria-label': 'Savollar ro‘yxati', onclick: list }, icon('layout-grid', 18), counter), state, clock),
      h('div', { class: 'done-line' }, line)),
    h('div', { class: 'sheet' },
      h('h1', {}, title),
      questions.map(card),
      h('div', { class: 'closing' }, h('button', { type: 'button', class: 'primary big', onclick: () => finish(false) }, 'Testni yakunlash'))));
  refresh();
  if (dirty) changed(); else setState('Saqlangan', 'check');

  if (seconds_left === null) return;
  const end = Date.now() + seconds_left * 1000;
  let before = seconds_left;
  const two = (n) => String(n).padStart(2, '0');
  const tick = () => {
    const left = Math.max(0, Math.round((end - Date.now()) / 1000));
    const hours = Math.floor(left / 3600);
    clock.replaceChildren(icon('timer', 18), `${hours ? `${hours}:` : ''}${two(Math.floor(left / 60) % 60)}:${two(left % 60)}`);
    clock.classList.toggle('last', left <= 60);
    for (const minutes of [5, 1]) if (before > minutes * 60 && left <= minutes * 60) toast(`${minutes} daqiqa qoldi`);
    before = left;
    if (!left) { clearInterval(ticking); finish(true); }
  };
  const ticking = setInterval(tick, 500);
  signal.addEventListener('abort', () => { clearInterval(ticking); clearTimeout(timer); });
  tick();
}

load();
