// Tiny DOM builder. Text always goes in as text, so names typed by students can't inject HTML.
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'class') el.className = value;
    else if (key === 'value' || key === 'checked' || key === 'selected') el[key] = value;
    else el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  if (tag === 'select' && props?.value !== undefined) el.value = props.value;
  return el;
}

/** Opens a dialog. `build(close)` returns its content; resolves with what close() was given, or undefined when dismissed. */
export function openDialog(build, className = '') {
  return new Promise((resolve) => {
    let result;
    const el = h('dialog', { class: className });
    const done = () => { el.remove(); resolve(result); };
    const close = (value) => { result = value; if (el.close) el.close(); else done(); };
    el.append(...[build(close)].flat(Infinity).filter(Boolean));
    el.addEventListener('close', done);
    document.body.append(el);
    if (el.showModal) el.showModal();
    else el.classList.add('plain'); // iPhones before iOS 15.4
  });
}

/** Our own confirm(): some in-app browsers silently answer "no" to the built-in one. */
export const confirmDialog = ({ title, text, ok, cancel, danger }) =>
  openDialog((close) => [
    h('h2', {}, title),
    text && h('p', { class: 'muted pre', style: 'margin-top:8px' }, text),
    h('div', { class: 'dialog-buttons' },
      h('button', { type: 'button', onclick: () => close(false) }, cancel),
      h('button', { type: 'button', class: danger ? 'danger solid' : 'primary', autofocus: true, onclick: () => close(true) }, ok)),
  ]).then(Boolean);
