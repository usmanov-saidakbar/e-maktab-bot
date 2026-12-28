// The frame around every page: sign-in, menu, and which page an address shows.
import { h, T, icon, api, act, ask, state, page, isRoot, go } from './ui.js';
import { home } from './home.js';
import * as homework from './homework.js';
import { grader } from './grade.js';
import * as tests from './tests.js';
import * as students from './students.js';
import { teachers } from './teachers.js';
import { settings } from './settings.js';

const root = document.getElementById('app');

const ROUTES = [
  [/^$/, home, ''],
  [/^homework$/, homework.homeworkList, 'homework'],
  [/^homework\/new$/, homework.homeworkForm, 'homework'],
  [/^homework\/(\d+)$/, homework.homeworkDetail, 'homework'],
  [/^homework\/(\d+)\/edit$/, homework.homeworkForm, 'homework'],
  [/^homework\/(\d+)\/grade\/(\d+)$/, grader, 'homework', 'full'],
  [/^tests$/, tests.testList, 'tests'],
  [/^tests\/(new|\d+)$/, tests.testEditor, 'tests'],
  [/^tests\/(\d+)\/results$/, tests.testResults, 'tests'],
  [/^students(?:\?status=(\w+))?$/, students.studentList, 'students'],
  [/^students\/(\d+)$/, students.studentDetail, 'students'],
  [/^teachers$/, teachers, 'teachers'],
  [/^settings$/, settings, 'settings'],
];

const brand = () => h('a', { class: 'brand', href: '#/' },
  h('img', { src: '/assets/brand/mark.png', alt: '', width: 44, height: 44 }), h('span', {}, T('Chortoq school'), h('small', {}, T('Homework and tests'))));

function loginPage() {
  const username = h('input', { autocomplete: 'username', autocapitalize: 'off', spellcheck: 'false', required: true, autofocus: true });
  const password = h('input', { type: 'password', autocomplete: 'current-password', required: true });
  const show = h('button', {
    type: 'button', class: 'square quiet', 'aria-label': T('Show the password'), title: T('Show the password'),
    onclick: () => {
      const hidden = password.type === 'password';
      password.type = hidden ? 'text' : 'password';
      show.replaceChildren(icon(hidden ? 'eye-off' : 'eye'));
    },
  }, icon('eye'));
  const error = h('p', { class: 'form-error', role: 'alert' });
  return h('div', { class: 'login' },
    h('div', { class: 'login-brand' }, h('img', { src: '/assets/brand/logo.png', alt: '', width: 240, height: 240 }),
      h('p', {}, T('Homework, answers and tests in one place.'))),
    h('form', {
      onsubmit: act(async () => {
        error.textContent = '';
        try {
          await api('/login', { method: 'POST', body: { username: username.value, password: password.value } });
        } catch (err) {
          error.textContent = T(err.code);
          password.select();
          return;
        }
        if (location.hash === '#/login') go('#/');
        else render();
      }),
    },
      h('h1', {}, T('Teacher sign-in')),
      h('label', { class: 'field' }, h('span', {}, T('Login')), username),
      h('label', { class: 'field' }, h('span', {}, T('Password')), h('div', { class: 'password' }, password, show)),
      error,
      h('button', { class: 'primary wide' }, T('Sign in'))));
}

const signOut = act(async () => {
  if (page.unsaved?.() && !(await askLeave())) return;
  await api('/logout', { method: 'POST' });
  state.me = null;
  go('#/login');
});

function shell(section, content) {
  const { me } = state;
  const link = (id, name, label, count, short) => h('a', { href: `#/${id}`, 'aria-current': id === section && 'page' },
    icon(name, 21), h('span', { class: short && 'long' }, label), short && h('span', { class: 'short' }, short), count > 0 && h('b', { class: 'count' }, count));
  const more = section === 'teachers' || section === 'settings';
  return h('div', { class: 'layout' },
    h('nav', { class: 'side', 'aria-label': T('Menu') },
      brand(),
      link('', 'layout-dashboard', T('Home'), 0, T('Home (short)')),
      link('homework', 'book-open', T('Homework'), me.waiting.to_grade, T('Homework (short)')),
      link('tests', 'list-checks', T('Tests')),
      link('students', 'users', T('Students'), me.waiting.pending),
      h('div', { class: 'side-more' },
        isRoot() && link('teachers', 'graduation-cap', T('Teachers')),
        link('settings', 'settings', T('Settings')),
        h('button', { type: 'button', onclick: signOut }, icon('log-out', 21), h('span', {}, T('Sign out')))),
      // On a phone the last three live behind this button.
      h('button', {
        type: 'button', class: 'side-open', 'aria-current': more && 'page', 'aria-expanded': 'false',
        onclick: (e) => e.currentTarget.setAttribute('aria-expanded', String(e.currentTarget.parentElement.classList.toggle('open'))),
      }, icon('ellipsis', 21), h('span', {}, T('More'))),
      h('p', { class: 'who' }, me.name, h('small', {}, me.username))),
    content);
}

const askLeave = () => ask(T('Leave without saving?'), { text: T('Your changes on this page will be lost.'), ok: T('Leave'), danger: true });

let current = 0;
let leaving; // ends the listeners of the page on screen
let shown = null; // address of the page on screen
let before = null; // the one before it, to come back to the same place in a long list
const scrolls = new Map();

async function render({ keep = false } = {}) {
  const ticket = ++current;
  const path = location.hash.replace(/^#\/?/, '');
  if (shown !== null) scrolls.set(shown, scrollY);
  document.documentElement.classList.add('loading');
  let section = '';
  let full = false;
  let content;
  try {
    if (path === 'login') throw Object.assign(new Error(), { code: 'unauthorized' });
    state.me = await api('/me');
    const route = ROUTES.find(([p]) => p.test(path)) || ROUTES[0];
    section = route[2];
    full = Boolean(route[3]);
    const next = new AbortController();
    page.signal = next.signal;
    page.unsaved = null;
    leaving?.abort();
    leaving = next;
    content = await route[1](...(route[0].exec(path) || []).slice(1));
  } catch (err) {
    if (err.code === 'unauthorized') {
      if (ticket === current) { shown = null; root.replaceChildren(loginPage()); }
      return;
    }
    if (err.code !== 'offline') console.error(err);
    full = false;
    content = h('div', { class: 'empty' }, icon('triangle-alert', 36), h('h2', {}, T(err.code || 'server_error')),
      h('button', { type: 'button', onclick: () => render() }, icon('rotate-cw'), T('Try again')));
  } finally {
    if (ticket === current) document.documentElement.classList.remove('loading');
  }
  if (ticket !== current) return; // the user has already moved on
  const main = h('main', { class: full && 'full' });
  main.append(...[content].flat(Infinity).filter(Boolean));
  const y = scrollY;
  root.replaceChildren(full || !state.me ? main : shell(section, main));
  document.title = [main.querySelector('h1')?.textContent, T('Chortoq school')].filter(Boolean).join(' · ');
  scrollTo(0, keep ? y : path === before ? scrolls.get(path) ?? 0 : 0);
  if (!keep) main.querySelector('h1')?.focus({ preventScroll: true });
  if (path !== shown) before = shown;
  shown = path;
}

addEventListener('hashchange', async () => {
  const target = location.hash;
  if (shown !== null && target.replace(/^#\/?/, '') !== shown && page.unsaved?.()) {
    history.replaceState(null, '', `#/${shown}`);
    if (await askLeave()) go(target);
    return;
  }
  render();
});
addEventListener('beforeunload', (e) => { if (page.unsaved?.()) e.preventDefault(); });
addEventListener('reload-page', () => render({ keep: true }));
render();
