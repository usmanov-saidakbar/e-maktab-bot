// The first page: what waits for the teacher, then how the classes are doing.
import { h, T, icon, api, state, isRoot, longToday, date, dash, badge, meter, table, pageHead, linkButton, button, copyText } from './ui.js';

const gradeLink = (w) => `#/homework/${w.homework_id}/grade/${w.submission_id}`;

function waitingPanel(d) {
  if (!d.to_grade) {
    return h('section', { class: 'waiting done' }, icon(d.homework ? 'circle-check' : 'book-open', 30), h('div', {},
      h('h2', {}, d.homework ? T('Everything is graded') : T('No homework yet')),
      h('p', { class: 'muted' }, d.homework ? T('New answers will appear here.') : T('Give the first homework: students get it in Telegram at once.'))),
    linkButton('plus', T('New homework'), '#/homework/new', 'primary'));
  }
  return h('section', { class: 'waiting' },
    h('div', { class: 'waiting-head' }, h('strong', {}, d.to_grade), h('h2', {}, T('answers wait for a grade')),
      linkButton('play', T('Start grading'), gradeLink(d.waiting[0]), 'primary')),
    h('ul', {}, d.waiting.map((w) => h('li', {}, h('a', { href: gradeLink(w) },
      h('b', {}, w.name), h('span', {}, `${w.class ?? '—'} · ${w.title}`), h('span', { class: 'num' }, date(w.submitted_at)))))));
}

function joinCard(d) {
  const { me } = state;
  if (!me.botUsername) return h('section', { class: 'panel' }, h('h2', {}, T('The bot is not connected')), h('p', { class: 'muted' }, T('Set BOT_TOKEN in the .env file and restart.')));
  const link = `https://t.me/${me.botUsername}`;
  return h('section', { class: 'panel join' },
    h('h2', {}, T('Invite students')),
    h('a', { href: link, target: '_blank', rel: 'noreferrer' }, h('img', { src: '/api/admin/bot-qr.svg', alt: T('QR code of the bot'), width: 148, height: 148 })),
    h('p', {}, T('Students scan this code or open the link, then share their phone number.')),
    h('p', {}, h('b', {}, `t.me/${me.botUsername}`)),
    h('div', { class: 'row' }, button('copy', T('Copy the link'), () => copyText(link)),
      h('a', { class: 'button', href: '/api/admin/bot-qr.svg', download: 'bot-qr.svg' }, icon('download'), 'QR')),
    d.invited > 0 && h('p', { class: 'small' }, h('a', { href: '#/students?status=invited' }, T('{n} students on your list have not joined yet', { n: d.invited }))));
}

/** For a new school: the three things to do, in order. */
function firstSteps(d) {
  if (!isRoot() || (d.teachers && d.students && d.homework)) return null;
  const step = (done, title, text, href) => h('li', { class: done ? 'done' : '' }, icon(done ? 'circle-check' : 'circle', 22),
    h('div', {}, h('a', { href }, h('b', {}, title)), h('p', { class: 'muted' }, text)));
  return h('section', { class: 'panel' }, h('h2', {}, T('First steps')), h('ol', { class: 'steps' },
    step(d.teachers > 0, T('Add teachers'), T('Choose which subject each teaches in which class.'), '#/teachers'),
    step(d.students > 0, T('Bring the students in'), T('Show the QR code in class, or add a list of phone numbers.'), '#/students'),
    step(d.homework > 0, T('Give the first homework'), T('Text, photos, PDF or Word.'), '#/homework/new')));
}

export async function home() {
  const d = await api('/overview');
  const { me } = state;
  const stat = (value, label, href) => h('a', { class: 'stat', href }, h('b', { class: 'num' }, value), h('span', {}, label));
  const classes = d.classes.filter((c) => c.students > 0);
  const steps = firstSteps(d);
  return [
    pageHead(longToday(), { sub: me.name }),
    me.defaultPassword && h('p', { class: 'notice bad' }, icon('triangle-alert'), h('span', {}, h('b', {}, T('The admin password is still “admin”.')), ' ', T('Anyone on this network can sign in. Set ADMIN_PASSWORD in the .env file and restart.'))),
    !me.classes.length && h('p', { class: 'notice' }, icon('info'), T('You have no classes yet. Ask the administrator to assign them.')),
    d.pending > 0 && h('p', { class: 'notice mark' }, icon('user-check'), h('span', {}, h('b', {}, T('{n} new students wait for approval.', { n: d.pending })), ' ', h('a', { href: '#/students?status=pending' }, T('Look at them')))),
    h('div', { class: 'columns' },
      h('div', { class: 'stack' },
        steps,
        (d.homework > 0 || (!steps && me.classes.length > 0)) && waitingPanel(d),
        me.classes.length > 0 && h('section', { class: 'stats' },
          stat(dash(d.submit_rate, '%'), T('homework handed in'), '#/homework'),
          stat(dash(d.avg_grade), T('average grade'), '#/students'),
          stat(dash(d.avg_test, '%'), T('average test result'), '#/tests'),
          stat(d.students, T('students in the bot'), '#/students')),
        classes.length > 0 && h('section', {}, h('h2', {}, T('By class')),
          table([T('Class'), T('Students'), T('Homework handed in'), T('Average grade'), T('Average test result')],
            classes.map((c) => [h('b', {}, c.name), h('span', { class: 'num' }, c.students), meter(c.submit_rate), dash(c.avg_grade), dash(c.avg_test, '%')])))),
      h('aside', { class: 'stack' },
        joinCard(d),
        d.attention.length > 0 && h('section', { class: 'panel' },
          h('h2', {}, T('Missed the most deadlines')),
          h('ul', { class: 'people' }, d.attention.map((s) => h('li', {}, h('a', { href: `#/students/${s.id}` }, s.name), h('span', { class: 'muted' }, s.class), badge(s.missed, 'bad'))))))),
  ];
}
