/* Small helpers shared by both editors. Plain scripts, so index.html works by double-clicking it. */
'use strict';
const SC = {};
SC.$ = (id) => document.getElementById(id);
SC.clamp = (v, a, b) => Math.min(b, Math.max(a, v));
SC.uid = () => Math.random().toString(36).slice(2, 10);
SC.token = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

/* h('button', {class:'btn', onclick: fn}, 'text', child) */
SC.h = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v === true) e.setAttribute(k, '');
    else if (v !== false && v != null) e.setAttribute(k, v);
  }
  e.append(...kids.filter((k) => k != null));
  return e;
};
SC.icon = (name) => {
  const ns = 'http://www.w3.org/2000/svg';
  const s = document.createElementNS(ns, 'svg'), u = document.createElementNS(ns, 'use');
  s.setAttribute('class', 'ico'); s.setAttribute('aria-hidden', 'true');
  u.setAttribute('href', '#i-' + name); s.append(u);
  return s;
};
SC.button = (label, onclick, props = {}) => SC.h('button', { type: 'button', class: 'btn', onclick, ...props }, label);

/* Range input. onstart fires once per gesture, so one drag is one undo step. */
SC.slider = (label, { min, max, step = 1, value, unit = '', onstart, oninput }) => {
  const out = SC.h('output', {}, value + unit);
  let live = false;
  const input = SC.h('input', {
    type: 'range', name: label, min, max, step, value,
    oninput: () => { if (!live) { live = true; onstart?.(); } out.textContent = input.value + unit; oninput(+input.value); },
    onchange: () => { live = false; },
  });
  return SC.h('label', { class: 'field' }, SC.h('span', { class: 'field__top' }, label, out), input);
};
SC.field = (label, input) => SC.h('label', { class: 'field' }, label, input);
/* Text-like input: one undo step per focus, not per keystroke. */
SC.input = (label, tag, props, { onstart, oninput }) => {
  let live = false;
  const { value, ...rest } = props;
  const input = SC.h(tag, { name: label, ...rest, oninput: () => { if (!live) { live = true; onstart?.(); } oninput(input.value); }, onblur: () => { live = false; } });
  input.value = value;
  return SC.field(label, input);
};
SC.select = (label, options, value, onchange) => {
  const s = SC.h('select', { name: label, onchange: () => onchange(s.value) }, ...options.map(([v, t]) => SC.h('option', { value: v }, t)));
  s.value = value;
  return SC.field(label, s);
};

let toastTimer;
SC.toast = (msg) => {
  const t = SC.$('toast');
  t.textContent = msg; t.classList.add('is-on');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('is-on'), 4500);
};
SC.download = (blob, name) => {
  const url = URL.createObjectURL(blob);
  SC.h('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
};
SC.canvas = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };
SC.toBlob = (c, type, q) => new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('Could not save the picture'))), type, q));
SC.loadImage = (src) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('Could not read this picture')); i.src = src; });

SC.History = class {
  constructor(get, set, limit) { this.get = get; this.set = set; this.limit = limit; this.past = []; this.future = []; }
  push() { this.past.push(this.get()); if (this.past.length > this.limit) this.past.shift(); this.future = []; SC.refreshBar?.(); }
  undo() { if (this.past.length) { this.future.push(this.get()); this.set(this.past.pop()); SC.refreshBar?.(); } }
  redo() { if (this.future.length) { this.past.push(this.get()); this.set(this.future.pop()); SC.refreshBar?.(); } }
};
SC.dialog = (title, ...body) => {
  const d = SC.$('dlg');
  SC.$('dlg-form').replaceChildren(SC.h('h2', { id: 'dlg-title' }, title), ...body);
  if (!d.open) d.showModal();
  return d;
};
/* White line with a black edge, so a selection shows on any photo. */
SC.outline = (ctx, x, y, w, h, u) => {
  ctx.strokeStyle = SC.token('--color-black'); ctx.lineWidth = 4 * u; ctx.strokeRect(x, y, w, h);
  ctx.strokeStyle = SC.token('--color-accent'); ctx.lineWidth = 2 * u; ctx.strokeRect(x, y, w, h);
};
SC.wrapText = (ctx, text, x, y, size) => {
  const lines = text.split('\n'), lh = size * 1.2;
  lines.forEach((l, i) => ctx.fillText(l, x, y + (i - (lines.length - 1) / 2) * lh));
  return { w: Math.max(...lines.map((l) => ctx.measureText(l).width)), h: lines.length * lh };
};
