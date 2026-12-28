// Grading, one answer at a time: the photos large, the grade one key away, then the next student.
import { h, T, icon, api, act, toast, page, go, badge, date, field, iconButton, button } from './ui.js';
import { answered, isLate } from './homework.js';

const PHRASES = ['Barakalla!', 'Yaxshi, lekin xatolar bor.', 'Yechimini to‘liq yozing.', 'Rasm tiniq emas, qayta yuboring.'];
const isImage = (f) => /^image\/(jpeg|png|gif|webp)$/.test(f.mime);
const wide = matchMedia('(min-width: 900px)');

/** A photo that can be turned; its box takes the turned shape, so nothing is cut off. */
function photo(f) {
  let turns = 0;
  const img = h('img', { src: `/api/admin/files/submission/${f.id}`, alt: f.name, onload: () => place(), onerror: () => box.replaceChildren(h('p', { class: 'muted' }, `${f.name}: ${T('not_found')}`)) });
  const box = h('figure', { class: 'photo' }, img);
  const place = () => {
    const { naturalWidth: w, naturalHeight: ht } = img;
    const side = turns % 2;
    box.style.aspectRatio = side ? `${ht} / ${w}` : `${w} / ${ht}`;
    img.style.width = side ? `${(100 * w) / ht}%` : '100%';
    img.style.transform = `translate(-50%, -50%) rotate(${turns * 90}deg)`;
  };
  return { el: box, turn: () => { turns = (turns + 1) % 4; place(); } };
}

export async function grader(id, submissionId) {
  const x = await api(`/homework/${id}`);
  const list = x.students.filter(answered);
  const at = list.findIndex((s) => s.submission_id === Number(submissionId));
  if (at < 0) { go(`#/homework/${id}`); return h('p', {}); }
  const s = list[at];
  const open = (i) => go(`#/homework/${id}/grade/${list[i].submission_id}`);

  // Left: the answer
  const photos = s.files.filter(isImage).map(photo);
  const others = s.files.filter((f) => !isImage(f));
  let zoom = 1;
  const sheet = h('div', { class: 'sheet' },
    s.note && h('blockquote', { class: 'pre' }, s.note),
    photos.map((p) => p.el),
    others.map((f) => {
      const href = `/api/admin/files/submission/${f.id}`;
      return h('div', { class: 'document' }, h('a', { class: 'button', href, target: '_blank' }, icon('file-text'), f.name),
        f.mime === 'application/pdf' && wide.matches && h('iframe', { src: href, title: f.name }));
    }));
  const setZoom = (value) => { zoom = Math.min(3, Math.max(1, value)); sheet.style.setProperty('--zoom', zoom); };
  // Turn the photo in the middle of the screen; the others may be the right way up.
  const turn = () => (photos.find((p) => p.el.getBoundingClientRect().bottom > innerHeight / 2) ?? photos.at(-1))?.turn();

  // Right: the grade
  let grade = s.grade;
  const marks = h('div', { class: 'marks', role: 'radiogroup', 'aria-label': T('Grade') }, [5, 4, 3, 2, 1].map((n) =>
    h('button', { type: 'button', role: 'radio', 'data-n': n, onclick: () => choose(n) }, n)));
  const comment = h('textarea', { rows: 3, maxlength: 1000, placeholder: T('The student sees it in Telegram') }, s.comment);
  const untouched = () => grade === s.grade && comment.value.trim() === s.comment;
  const choose = (n) => {
    grade = n;
    for (const b of marks.children) b.setAttribute('aria-checked', String(Number(b.dataset.n) === grade));
    save.disabled = !grade;
  };
  const next = () => {
    const order = [...list.slice(at + 1), ...list.slice(0, at)];
    const more = order.find((o) => o.status === 'submitted');
    if (more) return go(`#/homework/${id}/grade/${more.submission_id}`);
    toast(T('Everything is graded'));
    go(`#/homework/${id}`);
  };
  const saveAndNext = act(async () => {
    if (!grade) return;
    if (!untouched()) await api(`/submissions/${s.submission_id}`, { method: 'PATCH', body: { grade, comment: comment.value } });
    next();
  });
  const save = h('button', { type: 'button', class: 'primary wide', onclick: saveAndNext }, T('Save and next'), icon('arrow-right'));
  const sendBack = button('rotate-cw', T('Return for fixing'), act(async () => {
    if (!comment.value.trim()) { comment.focus(); throw { code: 'comment_required' }; }
    await api(`/submissions/${s.submission_id}`, { method: 'PATCH', body: { send_back: true, comment: comment.value } });
    toast(T('Returned to the student'));
    next();
  }), 'wide');
  choose(grade);
  page.unsaved = () => !untouched();

  document.addEventListener('keydown', (e) => {
    if (document.querySelector('dialog')) return;
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) return save.click();
    if (e.target.matches?.('textarea, input') || e.ctrlKey || e.metaKey || e.altKey) return;
    if (/^[1-5]$/.test(e.key)) choose(Number(e.key));
    else if (e.key === 'Enter' && !e.target.matches?.('button:not([role=radio]), a')) { e.preventDefault(); save.click(); }
    else if (e.key === 'ArrowRight' && at < list.length - 1) location.hash = `#/homework/${id}/grade/${list[at + 1].submission_id}`;
    else if (e.key === 'ArrowLeft' && at > 0) location.hash = `#/homework/${id}/grade/${list[at - 1].submission_id}`;
    else if (e.key === 'r') turn();
    else if (e.key === '+' || e.key === '=') setZoom(zoom + 0.5);
    else if (e.key === '-') setZoom(zoom - 0.5);
  }, { signal: page.signal });

  const step = (i, name, label) => h('a', { class: 'button square quiet', href: list[i] ? `#/homework/${id}/grade/${list[i].submission_id}` : null, 'aria-label': label, title: label, 'aria-disabled': !list[i] && 'true' }, icon(name));
  const merged = s.files.some((f) => isImage(f) || f.mime === 'application/pdf');
  return h('div', { class: 'grader' },
    h('header', {}, h('a', { class: 'button quiet', href: `#/homework/${id}` }, icon('x'), h('span', {}, x.title)),
      h('div', { class: 'row' }, step(at - 1, 'chevron-left', T('Previous student')), h('span', { class: 'num' }, `${at + 1} / ${list.length}`), step(at + 1, 'chevron-right', T('Next student')))),
    h('div', { class: 'viewer', tabindex: 0, 'aria-label': T('Answer') }, sheet,
      photos.length > 0 && h('div', { class: 'viewer-tools' }, iconButton('zoom-out', T('Smaller'), () => setZoom(zoom - 0.5)), iconButton('zoom-in', T('Larger'), () => setZoom(zoom + 0.5)), iconButton('rotate-cw', T('Turn'), turn))),
    h('aside', {},
      h('div', {}, h('h1', { tabindex: -1 }, s.name),
        h('p', { class: 'muted' }, `${s.class ?? '—'} · ${date(s.submitted_at)}`),
        h('p', { class: 'row' }, s.status === 'graded' && badge(T('graded'), 'ok'), isLate(x, s) && badge(T('late'), 'warn'))),
      marks,
      field(T('Comment'), comment),
      h('div', { class: 'phrases' }, PHRASES.map((p) => h('button', { type: 'button', class: 'text', onclick: () => { comment.value = [comment.value.trim(), p].filter(Boolean).join(' '); } }, p))),
      h('div', { class: 'grader-buttons' }, save, sendBack),
      merged && h('a', { class: 'small with-icon', href: `/api/admin/submissions/${s.submission_id}/pdf` }, icon('download', 16), T('Photos and PDFs in one file')),
      h('p', { class: 'muted small keys' }, T('Keys: 1–5 grade, Enter save, ← → students, R turn'))));
}
