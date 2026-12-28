// Settings: your own details, registration, classes, subjects, the Claude connection and the password.
import { h, T, icon, api, act, ask, askDelete, toast, state, isRoot, reload, badge, pageHead, button, iconButton, field, check, copyText } from './ui.js';

const section = (title, text, ...content) => h('section', { class: 'setting' }, h('div', {}, h('h2', {}, title), text && h('p', { class: 'muted' }, text)), h('div', {}, content));

function passwordForm() {
  if (isRoot()) return h('p', {}, T('The admin password is set in the .env file.'));
  const old = h('input', { type: 'password', autocomplete: 'current-password', required: true });
  const next = h('input', { type: 'password', autocomplete: 'new-password', required: true, minlength: 8 });
  return h('form', {
    onsubmit: act(async () => {
      await api('/password', { method: 'POST', body: { old: old.value, new: next.value } });
      old.value = next.value = '';
      toast(T('Saved'));
    }),
  }, field(T('Current password'), old), field(T('New password (8+ characters)'), next), h('button', {}, T('Change password')));
}

function profileForm() {
  const name = h('input', { required: true, minlength: 3, maxlength: 80, value: state.me.name, autocomplete: 'name' });
  const phone = h('input', { type: 'tel', maxlength: 30, value: state.me.phone ?? '', autocomplete: 'tel', placeholder: '+998 90 123 45 67' });
  const telegram = h('input', { maxlength: 100, value: state.me.telegram ? `@${state.me.telegram}` : '', autocapitalize: 'off', spellcheck: 'false', placeholder: '@username' });
  return h('form', {
    onsubmit: act(async () => {
      await api('/me', { method: 'PATCH', body: { name: name.value, phone: phone.value, telegram: telegram.value } });
      toast(T('Saved'));
      reload();
    }),
  }, field(T('Name'), name), field(T('Phone'), phone), field('Telegram', telegram), h('button', {}, T('Save')));
}

function nameList(items, path, placeholder) {
  const input = h('input', { placeholder: T(placeholder), 'aria-label': T(placeholder), required: true });
  return [
    h('ul', { class: 'tags' }, items.map((i) => h('li', {}, i.name, iconButton('x', `${T('Delete')}: ${i.name}`, act(async () => {
      if (!(await askDelete(i.name))) return;
      await api(`/${path}/${i.id}`, { method: 'DELETE' });
      reload();
    }))))),
    h('form', {
      class: 'with-button', onsubmit: act(async () => { await api(`/${path}`, { method: 'POST', body: { name: input.value } }); reload(); }),
    }, input, h('button', {}, icon('plus'), T('Add'))),
  ];
}

async function claudeBox() {
  let { exists } = await api('/token');
  const box = h('div');
  const copyable = (label, value) => h('div', { class: 'copyable' }, h('div', { class: 'label-row' }, h('b', {}, label), button('copy', T('Copy'), () => copyText(value))), h('code', {}, value));
  const status = h('p');
  const revoke = button('x', T('Disconnect Claude'), act(async () => {
    if (!(await ask(T('Disconnect Claude?'), { text: T('The key stops working at once.'), ok: T('Disconnect'), danger: true }))) return;
    await api('/token', { method: 'DELETE' });
    exists = false;
    box.replaceChildren();
    draw();
  }), 'danger');
  const create = button('key-round', T('Create a key'), act(async () => {
    if (exists && !(await ask(T('Create a new key?'), { text: T('The old key will stop working.'), ok: T('Create a key') }))) return;
    const { token, url } = await api('/token', { method: 'POST' });
    exists = true;
    draw();
    box.replaceChildren(
      h('p', { class: 'notice mark' }, icon('triangle-alert'), T('Copy this now: the key is shown only once.')),
      copyable('Claude Code', `claude mcp add --transport http maktab ${url} --header "Authorization: Bearer ${token}"`),
      copyable('Claude Desktop (claude_desktop_config.json)', JSON.stringify({ mcpServers: { maktab: { command: 'npx',
        args: ['-y', 'mcp-remote', url, ...(url.startsWith('http:') ? ['--allow-http'] : []), '--header', `Authorization: Bearer ${token}`] } } })),
      ...(url.startsWith('https:') ? [copyable(T('claude.ai connector address'), `${url}/${token}`)] : []));
  }));
  const draw = () => {
    status.replaceChildren(exists ? badge(T('A key exists'), 'ok') : badge(T('Not connected')));
    revoke.hidden = !exists;
  };
  draw();
  return [status, h('div', { class: 'row' }, create, revoke), box];
}

export async function settings() {
  const claude = section(T('Connect Claude'), T('After connecting, you can attach a file in Claude and write: “make a test from it and send it to grade 5, math”.'), await claudeBox());
  const password = section(T('Password'), null, passwordForm());
  const profile = section(T('About you'), T('Students see only your name. The administrator also sees your phone and Telegram.'), profileForm());
  if (!isRoot()) return [pageHead(T('Settings')), profile, claude, password];
  const current = await api('/settings');
  const approval = h('input', {
    type: 'checkbox', checked: current.require_approval,
    onchange: act(async (e) => { await api('/settings', { method: 'PUT', body: { require_approval: approval.checked } }); toast(T('Saved')); }),
  });
  return [
    pageHead(T('Settings')),
    profile,
    section(T('Registration'), T('Without approval, anyone who finds the bot can register.'), check(T('New students must be approved by a teacher'), approval)),
    section(T('Classes'), T('A class that already has students or homework cannot be deleted.'), nameList(state.me.classes, 'classes', 'Class name, e.g. 5-A')),
    section(T('Subjects'), null, nameList(state.me.subjects, 'subjects', 'Subject name')),
    claude, password,
  ];
}
