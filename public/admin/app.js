import { h, T, api, act, state } from './ui.js';
import * as pages from './pages.js';
import * as tests from './tests.js';
import * as people from './people.js';

const root = document.getElementById('app');

const ROUTES = [
  [/^$/, pages.overview, ''],
  [/^homework$/, pages.homeworkList, 'homework'],
  [/^homework\/(\d+)$/, pages.homeworkDetail, 'homework'],
  [/^tests$/, tests.testList, 'tests'],
  [/^tests\/(new|\d+)$/, tests.testEditor, 'tests'],
  [/^tests\/(\d+)\/results$/, tests.testResults, 'tests'],
  [/^students(?:\?status=(\w+))?$/, people.studentList, 'students'],
  [/^students\/(\d+)$/, people.studentDetail, 'students'],
  [/^teachers$/, people.teachers, 'teachers'],
  [/^settings$/, people.settings, 'settings'],
];

function loginPage() {
  const username = h('input', { autocomplete: 'username', required: true });
  const password = h('input', { type: 'password', autocomplete: 'current-password', required: true });
  return h('div', { class: 'login' },
    h('form', {
      class: 'card',
      onsubmit: act(async () => {
        await api('/login', { method: 'POST', body: { username: username.value, password: password.value } });
        location.hash = '#/';
        render();
      }),
    },
      h('h1', {}, T('School homework')),
      h('label', { class: 'field' }, T('Login'), username),
      h('label', { class: 'field' }, T('Password'), password),
      h('button', { class: 'primary' }, T('Sign in'))));
}

function shell(section, content) {
  const { me } = state;
  const link = (id, label) => h('a', { href: `#/${id}`, class: id === section && 'on' }, label);
  return h('div', { class: 'layout' },
    h('nav', {},
      link('', T('Overview')), link('homework', T('Homework')), link('tests', T('Tests')), link('students', T('Students')),
      me.role === 'root' && link('teachers', T('Teachers')),
      link('settings', T('Settings')),
      h('div', { class: 'grow' }),
      h('div', { class: 'muted' }, me.name),
      h('button', { onclick: act(async () => { await api('/logout', { method: 'POST' }); state.me = null; location.hash = '#/login'; }) }, T('Sign out'))),
    content);
}

let current = 0;
async function render() {
  const ticket = ++current;
  document.title = T('School homework');
  const path = location.hash.replace(/^#\/?/, '');
  if (path === 'login') return root.replaceChildren(loginPage());
  try {
    state.me = await api('/me');
    const [pattern, page, section] = ROUTES.find(([p]) => p.test(path)) || ROUTES[0];
    const main = h('main', {});
    const content = await page(...(pattern.exec(path) || []).slice(1));
    if (ticket !== current) return; // the user has already moved on
    main.append(...[content].flat(Infinity).filter(Boolean));
    root.replaceChildren(shell(section, main));
  } catch (err) {
    if (err.code === 'unauthorized') return root.replaceChildren(loginPage());
    console.error(err);
    if (ticket === current && state.me) root.replaceChildren(shell('', h('main', {}, h('div', { class: 'card' }, T(err.code || 'server_error')))));
  }
}

addEventListener('hashchange', render);
addEventListener('reload-page', render);
render();
