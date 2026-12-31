/* Photo editor. The document is a stack of layers, bottom first.
   A layer has its own canvas, a centre (cx, cy), a size (sx, sy, negative means mirrored) and an angle.
   A canvas is replaced, never mutated, once it is in the undo history. */
'use strict';
SC.photo = (() => {
  const { $, h, clamp } = SC;
  const MAX = 4096, STILL = 0.68;
  const BLENDS = [['source-over', 'Normal'], ['multiply', 'Multiply'], ['screen', 'Screen'], ['overlay', 'Overlay'], ['darken', 'Darken'], ['lighten', 'Lighten'], ['color-dodge', 'Colour dodge'], ['color-burn', 'Colour burn'], ['hard-light', 'Hard light'], ['soft-light', 'Soft light'], ['difference', 'Difference'], ['exclusion', 'Exclusion'], ['hue', 'Hue'], ['saturation', 'Saturation'], ['color', 'Colour'], ['luminosity', 'Luminosity']];
  const TOOLS = [['open', 'Open'], ['move', 'Move'], ['select', 'Select'], ['crop', 'Crop'], ['resize', 'Size'], ['adjust', 'Adjust'], ['effects', 'Effects'], ['paint', 'Paint'], ['retouch', 'Retouch'], ['text', 'Text'], ['shapes', 'Shapes'], ['cutout', 'Cut out']];
  /* The choices inside a tool, so the rail stays short. */
  const KINDS = {
    select: [['rect', 'Rectangle'], ['oval', 'Oval'], ['lasso', 'Lasso'], ['poly', 'Corners'], ['wand', 'By colour'], ['brush', 'Brush']],
    paint: [['brush', 'Brush'], ['pencil', 'Pencil'], ['eraser', 'Eraser'], ['bucket', 'Fill'], ['gradient', 'Gradient'], ['picker', 'Pick colour']],
    retouch: [['heal', 'Remove spot'], ['clone', 'Clone'], ['smudge', 'Smudge'], ['blur', 'Blur'], ['sharp', 'Sharpen'], ['lighten', 'Lighten'], ['darken', 'Darken'], ['richer', 'More colour'], ['mono', 'Less colour'], ['redeye', 'Red eye']],
    shapes: [['box', 'Rectangle'], ['round', 'Rounded'], ['oval', 'Oval'], ['triangle', 'Triangle'], ['star', 'Star'], ['line', 'Line'], ['arrow', 'Arrow'], ['heart', 'Heart']],
  };
  const HINTS = {
    select: { rect: 'Drag over the photo', oval: 'Drag over the photo', lasso: 'Draw around something', poly: 'Click each corner, then click the first one again', wand: 'Click a colour', brush: 'Paint over what you want' },
    paint: { brush: 'Drag on the photo', pencil: 'Drag for a hard line', eraser: 'Drag to rub out this layer', bucket: 'Click an area to fill it', gradient: 'Drag from one colour to the other', picker: 'Click a colour in the photo' },
    retouch: { heal: 'Paint over a small mark to remove it', clone: 'Alt-click the part to copy, then paint', smudge: 'Drag to smear', blur: 'Paint to soften', sharp: 'Paint to sharpen', lighten: 'Paint to brighten', darken: 'Paint to darken', richer: 'Paint to boost colour', mono: 'Paint to drain colour', redeye: 'Paint over each red eye' },
    shapes: {},
  };
  const FONTS = [['system-ui, sans-serif', 'Plain'], ['Georgia, serif', 'Book'], ['"Courier New", monospace', 'Typewriter'], ['Impact, "Arial Narrow", sans-serif', 'Poster'], ['"Brush Script MT", "Segoe Script", cursive', 'Handwriting']];

  const view = $('p-canvas'), stage = $('p-stage'), panel = $('p-panel'), stack = $('p-layers');
  let doc = null, active = null, sel = null, edge = null;
  let tool = 'adjust', crop = null, ratio = 'free', zoom = 1, dirty = false, source = null, poly = null;
  const kind = { select: 'rect', paint: 'brush', retouch: 'heal', shapes: 'box' };
  const opt = { size: 40, soft: 40, strength: 100, colour: '#ffffff', second: '#000000', reach: 32, joined: true, feather: 0, mode: 'new', round: false, filled: true, line: 12 };

  const layer = () => doc?.layers.find((l) => l.id === active);
  const history = new SC.History(
    () => ({ doc: doc && { ...doc, layers: doc.layers.map((l) => ({ ...l })) }, active, sel }),
    (s) => { doc = s.doc && { ...s.doc, layers: s.doc.layers.map((l) => ({ ...l })) }; active = s.active; sel = s.sel; edge = null; poly = null; if (tool === 'crop' && doc) startCrop(); layout(); renderPanel(); }, 14);
  /* Big photos keep fewer undo steps, so memory stays near 500 MB. */
  const change = () => { if (doc) history.limit = clamp(Math.floor(500e6 / (doc.w * doc.h * 4)), 4, 30); history.push(); dirty = true; };

  /* ---- canvases ---- */
  const blank = () => SC.canvas(doc.w, doc.h);
  const copy = (src) => { const c = SC.canvas(src.width, src.height); c.getContext('2d').drawImage(src, 0, 0); return c; };
  const make = (canvas, name, more = {}) => ({ id: SC.uid(), name, canvas, cx: doc.w / 2, cy: doc.h / 2, sx: 1, sy: 1, rot: 0, opacity: 1, blend: 'source-over', visible: true, adjust: {}, fx: [], ...more });
  const place = (ctx, l) => { ctx.translate(l.cx, l.cy); ctx.rotate(l.rot); ctx.scale(l.sx, l.sy); };
  function insert(l) { doc.layers.splice(doc.layers.findIndex((x) => x.id === active) + 1, 0, l); active = l.id; }

  function textCanvas(l) {
    const t = l.text, probe = SC.canvas(1, 1).getContext('2d'), font = `${t.bold ? 700 : 400} ${t.size}px ${t.font}`, lines = t.words.split('\n');
    probe.font = font;
    const pad = Math.ceil(t.size * 0.3), c = SC.canvas(Math.max(8, ...lines.map((x) => probe.measureText(x).width)) + pad * 2, lines.length * t.size * 1.2 + pad * 2), ctx = c.getContext('2d');
    ctx.font = font; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    if (t.shadow) { ctx.shadowColor = 'black'; ctx.shadowBlur = t.size * 0.15; }
    if (t.outline) { ctx.strokeStyle = t.edge; ctx.lineWidth = t.size * 0.12; lines.forEach((x, i) => ctx.strokeText(x, c.width / 2, pad + (i + 0.5) * t.size * 1.2)); ctx.shadowColor = 'transparent'; }
    ctx.fillStyle = t.colour; lines.forEach((x, i) => ctx.fillText(x, c.width / 2, pad + (i + 0.5) * t.size * 1.2));
    return c;
  }
  const cooked = new Map(); /* finished pictures of layers with effects, one per layer */
  function look(l) {
    const steps = SC.fx.steps(l);
    if (!steps.length) { cooked.delete(l.id); return l.canvas; }
    const key = JSON.stringify(steps), had = cooked.get(l.id);
    if (had && had.src === l.canvas && had.key === key) return had.out;
    let out = l.canvas;
    try { out = copy(SC.fx.apply(l.canvas, steps, STILL)); } catch (e) { SC.toast(e.message); }
    cooked.set(l.id, { src: l.canvas, key, out });
    return out;
  }
  function drawLayer(ctx, l, plain) {
    const p = plain ? l.canvas : look(l);
    ctx.save(); if (!plain) { ctx.globalAlpha = l.opacity; ctx.globalCompositeOperation = l.blend; }
    place(ctx, l); ctx.drawImage(p, -l.canvas.width / 2, -l.canvas.height / 2, l.canvas.width, l.canvas.height); ctx.restore();
  }
  const compose = (ctx, list = doc.layers) => list.forEach((l) => { if (l.visible) drawLayer(ctx, l); });
  const render = () => { const c = blank(); compose(c.getContext('2d')); return c; };
  function corners4(l) {
    const w = l.canvas.width / 2 * l.sx, hh = l.canvas.height / 2 * l.sy, c = Math.cos(l.rot), s = Math.sin(l.rot);
    return [[-w, -hh], [w, -hh], [w, hh], [-w, hh]].map(([x, y]) => [l.cx + x * c - y * s, l.cy + x * s + y * c]);
  }
  /* Turns a layer into plain pixels that cover the whole photo, so a brush can reach everywhere. */
  function flatten(l) {
    const p = corners4(l), xs = p.map((q) => q[0]), ys = p.map((q) => q[1]);
    let x0 = Math.floor(Math.min(0, ...xs) + 0.01), y0 = Math.floor(Math.min(0, ...ys) + 0.01), x1 = Math.ceil(Math.max(doc.w, ...xs) - 0.01), y1 = Math.ceil(Math.max(doc.h, ...ys) - 0.01);
    if (Math.max(x1 - x0, y1 - y0) > 6000) { x0 = y0 = 0; x1 = doc.w; y1 = doc.h; }
    const c = SC.canvas(x1 - x0, y1 - y0), ctx = c.getContext('2d');
    ctx.translate(-x0, -y0); drawLayer(ctx, { ...l, opacity: 1, blend: 'source-over' });
    cooked.delete(l.id);
    Object.assign(l, { canvas: c, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, sx: 1, sy: 1, rot: 0, adjust: {}, fx: [], text: null });
  }

  /* ---- selection: a picture whose solid part is selected ---- */
  function setSel(mask, mode = opt.mode) {
    change();
    if (opt.feather && mask) mask = copy(SC.fx.apply(mask, [{ id: 'blur', amount: opt.feather / 100 }]));
    if (sel && mask && mode !== 'new') { const c = copy(sel), x = c.getContext('2d'); x.globalCompositeOperation = mode === 'add' ? 'source-over' : 'destination-out'; x.drawImage(mask, 0, 0); mask = c; }
    sel = mask; edge = null; renderPanel(); draw();
  }
  function outline() {
    if (edge) return edge;
    const w = Math.max(1, Math.round(1.5 * unit())), ring = (n, colour) => {
      const c = blank(), x = c.getContext('2d');
      for (let i = 0; i < 8; i++) x.drawImage(sel, Math.round(Math.cos(i * Math.PI / 4) * n), Math.round(Math.sin(i * Math.PI / 4) * n));
      x.globalCompositeOperation = 'destination-out'; x.drawImage(sel, 0, 0); x.globalCompositeOperation = 'source-in'; x.fillStyle = colour; x.fillRect(0, 0, doc.w, doc.h); return c;
    };
    edge = ring(w * 2, SC.token('--color-black')); edge.getContext('2d').drawImage(ring(w, SC.token('--color-accent')), 0, 0);
    return edge;
  }
  function invert() { const c = blank(), x = c.getContext('2d'); x.fillRect(0, 0, doc.w, doc.h); if (sel) { x.globalCompositeOperation = 'destination-out'; x.drawImage(sel, 0, 0); } setSel(c, 'new'); }
  function clearInside() {
    const l = layer(); if (!sel || !l) return;
    change(); flatten(l); const x = l.canvas.getContext('2d'); x.globalCompositeOperation = 'destination-out'; x.drawImage(sel, l.canvas.width / 2 - l.cx, l.canvas.height / 2 - l.cy); renderPanel(); draw();
  }
  function liftOut(cut) {
    const l = layer(), c = blank(), x = c.getContext('2d'); if (!sel || !l) return;
    drawLayer(x, { ...l, opacity: 1, blend: 'source-over' }); x.globalCompositeOperation = 'destination-in'; x.drawImage(sel, 0, 0);
    if (cut) clearInside(); else change();
    insert(make(c, 'Cut-out')); sel = null; edge = null; setTool('move');
  }
  /* Marks pixels close in colour to the ones under the seeds. */
  function flood(canvas, seeds, joined) {
    const W = canvas.width, H = canvas.height, d = canvas.getContext('2d').getImageData(0, 0, W, H).data, seen = new Uint8Array(W * H), lim = (opt.reach * 4.4) ** 2 / 3;
    for (const [sx, sy] of seeds) {
      const p0 = sy * W + sx, s = p0 * 4, r = d[s], g = d[s + 1], b = d[s + 2], a = d[s + 3];
      if (seen[p0]) continue;
      const near = (p) => { const i = p * 4; return !seen[p] && Math.abs(d[i + 3] - a) < 128 && (a === 0 || (d[i] - r) ** 2 + (d[i + 1] - g) ** 2 + (d[i + 2] - b) ** 2 <= lim); };
      if (!joined) { for (let p = 0; p < seen.length; p++) if (near(p)) seen[p] = 1; continue; }
      const todo = [p0]; seen[p0] = 1;
      while (todo.length) {
        const p = todo.pop(), x = p % W, add = (n) => { if (near(n)) { seen[n] = 1; todo.push(n); } };
        if (x > 0) add(p - 1); if (x < W - 1) add(p + 1); if (p >= W) add(p - W); if (p < W * (H - 1)) add(p + W);
      }
    }
    const c = SC.canvas(W, H), x = c.getContext('2d'), img = x.createImageData(W, H);
    for (let p = 0; p < seen.length; p++) if (seen[p]) img.data[p * 4 + 3] = 255;
    x.putImageData(img, 0, 0); return c;
  }
  const alone = (l) => { const c = blank(); drawLayer(c.getContext('2d'), { ...l, opacity: 1, blend: 'source-over' }); return c; };
  function erase(seeds) {
    const l = layer(); if (!l) return;
    const mask = flood(alone(l), seeds, true); change(); flatten(l);
    const x = l.canvas.getContext('2d'); x.globalCompositeOperation = 'destination-out'; x.drawImage(mask, l.canvas.width / 2 - l.cx, l.canvas.height / 2 - l.cy);
    renderPanel(); draw(); SC.toast('Background cleared. Export as PNG to keep it see-through.');
  }

  /* ---- strokes: marks collect in `ink`, then join the layer through the selection ---- */
  let st = null;
  function beginStroke(over, how, proc) {
    let l = layer();
    if (!l) return false;
    if (over && l.text) { change(); insert(l = make(blank(), 'Paint')); } else { if (l.text) { SC.toast('Pick a photo layer first'); return false; } change(); flatten(l); }
    st = { l, before: l.canvas, ink: blank(), how, proc: proc?.(alone(l)), ox: l.canvas.width / 2 - l.cx, oy: l.canvas.height / 2 - l.cy }; l.canvas = copy(l.canvas); return true;
  }
  function settle() {
    const c = st.l.canvas, x = c.getContext('2d'); let ink = st.ink;
    if (sel || st.proc) { ink = copy(ink); const i = ink.getContext('2d'); if (sel) { i.globalCompositeOperation = 'destination-in'; i.drawImage(sel, 0, 0); } if (st.proc) { i.globalCompositeOperation = 'source-in'; i.drawImage(st.proc, 0, 0); } }
    x.save(); x.globalCompositeOperation = 'copy'; x.drawImage(st.before, 0, 0); x.globalCompositeOperation = st.how; x.globalAlpha = opt.strength / 100; x.drawImage(ink, st.ox, st.oy); x.restore(); draw();
  }
  let tip = null, tipKey = '';
  function brushTip(hard) {
    const key = [opt.size, opt.soft, opt.colour, hard].join(); if (key === tipKey) return tip;
    const n = Math.max(1, opt.size), c = SC.canvas(n + 2, n + 2), x = c.getContext('2d'), m = c.width / 2, fall = hard ? 0 : opt.soft / 100;
    x.beginPath(); x.arc(m, m, n / 2, 0, 7); x.fillStyle = 'black';
    if (fall > 0.02) { const g = x.createRadialGradient(m, m, n / 2 * (1 - fall), m, m, n / 2); g.addColorStop(0, 'rgb(0 0 0 / 1)'); g.addColorStop(0.5, 'rgb(0 0 0 / 0.35)'); g.addColorStop(1, 'rgb(0 0 0 / 0)'); x.fillStyle = g; }
    x.fill(); x.globalCompositeOperation = 'source-in'; x.fillStyle = opt.colour; x.fillRect(0, 0, c.width, c.height);
    tip = c; tipKey = key; return tip;
  }
  function dabs(ctx, from, to, hard) {
    const b = brushTip(hard), n = Math.max(1, Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]) / Math.max(1, opt.size * 0.12)));
    for (let i = 1; i <= n; i++) ctx.drawImage(b, from[0] + (to[0] - from[0]) * i / n - b.width / 2, from[1] + (to[1] - from[1]) * i / n - b.height / 2);
  }
  function smear(from, to) {
    const x = st.l.canvas.getContext('2d'), n = Math.max(1, Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]) / Math.max(1, opt.size * 0.1))), b = brushTip(false), w = b.width, patch = SC.canvas(w, w), p = patch.getContext('2d');
    for (let i = 1; i <= n; i++) {
      const at = (k) => [from[0] + (to[0] - from[0]) * k / n - w / 2 + st.ox, from[1] + (to[1] - from[1]) * k / n - w / 2 + st.oy], a = at(i - 1), z = at(i);
      p.globalCompositeOperation = 'copy'; p.drawImage(b, 0, 0); p.globalCompositeOperation = 'source-in'; p.drawImage(st.l.canvas, -a[0], -a[1]);
      x.globalAlpha = 0.75 * opt.strength / 100; x.drawImage(patch, z[0], z[1]);
    }
    x.globalAlpha = 1; draw();
  }
  /* Fills painted pixels from their surroundings, outside in, then smooths. Good for small marks. */
  function heal() {
    const ink = st.ink.getContext('2d').getImageData(0, 0, doc.w, doc.h).data; let x0 = doc.w, y0 = doc.h, x1 = 0, y1 = 0;
    for (let y = 0; y < doc.h; y++) for (let x = 0; x < doc.w; x++) if (ink[(y * doc.w + x) * 4 + 3] > 8) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    if (x1 < x0) return;
    x0 = Math.max(0, x0 - 3); y0 = Math.max(0, y0 - 3); x1 = Math.min(doc.w - 1, x1 + 3); y1 = Math.min(doc.h - 1, y1 + 3);
    const W = x1 - x0 + 1, H = y1 - y0 + 1, base = SC.canvas(W, H), bx = base.getContext('2d'); bx.drawImage(st.before, -x0 - st.ox, -y0 - st.oy);
    const img = bx.getImageData(0, 0, W, H), d = img.data, hole = new Uint8Array(W * H), all = []; let wait = [];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (ink[((y + y0) * doc.w + x + x0) * 4 + 3] > 8) { hole[y * W + x] = 1; wait.push(y * W + x); all.push(y * W + x); }
    const around = (p) => { const x = p % W, o = []; if (x) o.push(p - 1); if (x < W - 1) o.push(p + 1); if (p >= W) o.push(p - W); if (p < W * (H - 1)) o.push(p + W); return o; };
    while (wait.length) {
      const next = [], done = [];
      for (const p of wait) { const n = around(p).filter((k) => !hole[k]); if (!n.length) { next.push(p); continue; } for (let c = 0; c < 4; c++) d[p * 4 + c] = n.reduce((s, k) => s + d[k * 4 + c], 0) / n.length; done.push(p); }
      if (!done.length) break; done.forEach((p) => { hole[p] = 0; }); wait = next;
    }
    for (let i = 0; i < 60; i++) for (const p of all) { const n = around(p); for (let c = 0; c < 4; c++) d[p * 4 + c] = n.reduce((s, k) => s + d[k * 4 + c], 0) / n.length; }
    bx.putImageData(img, 0, 0); st.proc = blank(); st.proc.getContext('2d').drawImage(base, x0, y0); settle();
  }
  function shapePath(x, k, a, b) {
    const X = Math.min(a[0], b[0]), Y = Math.min(a[1], b[1]), w = Math.abs(b[0] - a[0]), hh = Math.abs(b[1] - a[1]), P = (u, v) => [X + u * w, Y + v * hh]; x.beginPath();
    if (k === 'box') x.rect(X, Y, w, hh);
    else if (k === 'round') { const r = Math.min(w, hh) * 0.2; x.moveTo(X + r, Y); x.arcTo(X + w, Y, X + w, Y + hh, r); x.arcTo(X + w, Y + hh, X, Y + hh, r); x.arcTo(X, Y + hh, X, Y, r); x.arcTo(X, Y, X + w, Y, r); x.closePath(); }
    else if (k === 'oval') x.ellipse(X + w / 2, Y + hh / 2, w / 2, hh / 2, 0, 0, 7);
    else if (k === 'triangle') { x.moveTo(...P(0.5, 0)); x.lineTo(...P(1, 1)); x.lineTo(...P(0, 1)); x.closePath(); }
    else if (k === 'star') { for (let i = 0; i < 10; i++) { const n = i * Math.PI / 5 - Math.PI / 2, r = i % 2 ? 0.2 : 0.5; x.lineTo(...P(0.5 + Math.cos(n) * r, 0.5 + Math.sin(n) * r)); } x.closePath(); }
    else if (k === 'heart') { x.moveTo(...P(0.5, 1)); x.bezierCurveTo(...P(-0.35, 0.45), ...P(0.15, -0.3), ...P(0.5, 0.22)); x.bezierCurveTo(...P(0.85, -0.3), ...P(1.35, 0.45), ...P(0.5, 1)); x.closePath(); }
    else { x.moveTo(...a); x.lineTo(...b); if (k === 'arrow') { const n = Math.atan2(b[1] - a[1], b[0] - a[0]), s = opt.line * 3.5; for (const o of [2.6, -2.6]) { x.moveTo(...b); x.lineTo(b[0] + Math.cos(n + o) * s, b[1] + Math.sin(n + o) * s); } } }
  }
  function paintShape(x, a, b) {
    const k = kind.shapes, line = k === 'line' || k === 'arrow'; x.clearRect(0, 0, doc.w, doc.h); shapePath(x, k, a, b); x.lineWidth = opt.line; x.lineJoin = x.lineCap = 'round';
    if (opt.filled && !line) { x.fillStyle = opt.colour; x.fill(); } else { x.strokeStyle = opt.colour; x.stroke(); }
  }

  /* ---- screen ---- */
  let queued = false;
  function draw() { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; paint(); }); } }
  const unit = () => view.width / (parseFloat(view.style.width) || view.width);
  const handles = () => (tool === 'crop' ? [[crop.x, crop.y], [crop.x + crop.w, crop.y], [crop.x, crop.y + crop.h], [crop.x + crop.w, crop.y + crop.h]] : []);
  function knob(ctx, x, y, u) { SC.outline(ctx, x - 6 * u, y - 6 * u, 12 * u, 12 * u, u); ctx.fillStyle = SC.token('--color-accent'); ctx.fillRect(x - 6 * u, y - 6 * u, 12 * u, 12 * u); }
  function line(ctx, points, close, u) { ctx.beginPath(); points.forEach((p) => ctx.lineTo(...p)); if (close) ctx.closePath(); ctx.strokeStyle = SC.token('--color-black'); ctx.lineWidth = 4 * u; ctx.stroke(); ctx.strokeStyle = SC.token('--color-accent'); ctx.lineWidth = 2 * u; ctx.stroke(); }
  function paint() {
    if (!doc) return;
    if (view.width !== doc.w || view.height !== doc.h) { view.width = doc.w; view.height = doc.h; layout(); return; }
    const ctx = view.getContext('2d'), u = unit(), l = layer();
    ctx.clearRect(0, 0, doc.w, doc.h); compose(ctx);
    if (drag?.preview) ctx.drawImage(drag.preview, 0, 0);
    if (sel) ctx.drawImage(outline(), 0, 0);
    if (drag?.points) line(ctx, drag.points, false, u);
    if (poly) { line(ctx, poly, false, u); poly.forEach((p) => knob(ctx, ...p, u)); }
    if (l && (tool === 'move' || (tool === 'text' && l.text))) { const p = corners4(l); line(ctx, p, true, u); p.forEach((q) => knob(ctx, clamp(q[0], 6 * u, doc.w - 6 * u), clamp(q[1], 6 * u, doc.h - 6 * u), u)); }
    if (tool === 'crop' && crop) {
      ctx.fillStyle = SC.token('--color-paper'); ctx.globalAlpha = 0.7; ctx.beginPath(); ctx.rect(0, 0, doc.w, doc.h); ctx.rect(crop.x, crop.y, crop.w, crop.h); ctx.fill('evenodd'); ctx.globalAlpha = 1;
      SC.outline(ctx, crop.x, crop.y, crop.w, crop.h, u); handles().forEach((p) => knob(ctx, ...p, u));
    }
    if (tool === 'retouch' && kind.retouch === 'clone' && source) knob(ctx, source[0], source[1], u);
  }
  function layout() {
    const has = !!doc; view.hidden = $('p-zoom').hidden = !has; $('p-empty').hidden = has; if (!has) return;
    const pad = 48, fit = Math.min((stage.clientWidth - pad) / doc.w, (stage.clientHeight - pad) / doc.h, 1), s = Math.max(fit, 0.01) * zoom;
    view.style.width = doc.w * s + 'px'; view.style.height = doc.h * s + 'px'; $('p-zoom-label').textContent = Math.round(s * 100) + '%'; edge = null; draw();
  }

  /* ---- whole-photo changes ---- */
  function startCrop() { const r = ratio === 'free' ? doc.w / doc.h : +ratio, w = Math.min(doc.w, doc.h * r) * 0.9; crop = { w, h: w / r, x: (doc.w - w) / 2, y: (doc.h - w / r) / 2 }; }
  function reframe(w, hh, dx, dy) { doc.w = w; doc.h = hh; doc.layers.forEach((l) => { l.cx += dx; l.cy += dy; }); sel = null; edge = null; }
  function applyCrop() { change(); const x = Math.round(crop.x), y = Math.round(crop.y); reframe(Math.max(1, Math.round(crop.w)), Math.max(1, Math.round(crop.h)), -x, -y); setTool('adjust'); layout(); }
  function resize(w, hh) { change(); const fx = w / doc.w, fy = hh / doc.h, s = Math.max(fx, fy); doc.w = w; doc.h = hh; sel = null; edge = null; doc.layers.forEach((l) => { l.cx *= fx; l.cy *= fy; l.sx *= s; l.sy *= s; }); layout(); renderPanel(); }
  function turn(k) {
    change(); const { w, h: hh } = doc; sel = null; edge = null;
    if (k === 'left' || k === 'right') { doc.w = hh; doc.h = w; doc.layers.forEach((l) => { const { cx, cy } = l; l.cx = k === 'right' ? hh - cy : cy; l.cy = k === 'right' ? cx : w - cx; l.rot += (k === 'right' ? 1 : -1) * Math.PI / 2; }); }
    else doc.layers.forEach((l) => { l.rot = -l.rot; if (k === 'mirror') { l.cx = w - l.cx; l.sx = -l.sx; } else { l.cy = hh - l.cy; l.sy = -l.sy; } });
    layout(); renderPanel();
  }

  /* ---- pointer ---- */
  let drag = null;
  const at = (e) => { const r = view.getBoundingClientRect(); return [(e.clientX - r.left) * view.width / r.width, (e.clientY - r.top) * view.height / r.height]; };
  const inside = ([x, y]) => [clamp(Math.floor(x), 0, doc.w - 1), clamp(Math.floor(y), 0, doc.h - 1)];
  function solidAt(l, p) { const c = SC.canvas(1, 1), x = c.getContext('2d'); x.translate(-p[0], -p[1]); drawLayer(x, { ...l, opacity: 1, blend: 'source-over' }); return x.getImageData(0, 0, 1, 1).data[3] > 20; }
  const within = (l, p) => { const dx = p[0] - l.cx, dy = p[1] - l.cy, c = Math.cos(-l.rot), s = Math.sin(-l.rot); return Math.abs(dx * c - dy * s) <= Math.abs(l.canvas.width / 2 * l.sx) && Math.abs(dx * s + dy * c) <= Math.abs(l.canvas.height / 2 * l.sy); };
  const maskOf = (fn) => { const c = blank(), x = c.getContext('2d'); fn(x); return c; };
  const PROC = { blur: ['blur', 0.18], sharp: ['sharp', 0.5], lighten: ['lighten', 0.6], darken: ['darken', 0.6], richer: ['richer', 0.6], mono: ['mono', 1], redeye: ['redeye', 1] };

  view.addEventListener('pointerdown', (e) => {
    if (e.button || !doc) return;
    const p = at(e), u = unit(), l = layer();
    if (tool === 'move' || tool === 'text') {
      const grip = l && (tool === 'move' || l.text) && corners4(l).some((q) => Math.hypot(clamp(q[0], 0, doc.w) - p[0], clamp(q[1], 0, doc.h) - p[1]) < 14 * u);
      if (grip) drag = { scale: Math.max(4, Math.hypot(p[0] - l.cx, p[1] - l.cy)), sx: l.sx, sy: l.sy, l };
      else {
        const hit = [...doc.layers].reverse().find((q) => q.visible && (tool === 'text' ? q.text && within(q, p) : q.text ? within(q, p) : solidAt(q, p)));
        if (hit) { active = hit.id; drag = { l: hit, dx: p[0] - hit.cx, dy: p[1] - hit.cy }; } renderPanel(); draw();
      }
    } else if (tool === 'crop') {
      const c = handles(), i = c.findIndex((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 22 * u);
      if (i >= 0) drag = { ox: c[3 - i][0], oy: c[3 - i][1] };
      else if (p[0] > crop.x && p[0] < crop.x + crop.w && p[1] > crop.y && p[1] < crop.y + crop.h) drag = { dx: p[0] - crop.x, dy: p[1] - crop.y };
    } else if (tool === 'cutout') erase([inside(p)]);
    else if (tool === 'select') {
      const k = kind.select;
      if (k === 'wand') setSel(flood(render(), [inside(p)], opt.joined));
      else if (k === 'poly') {
        if (poly && poly.length > 2 && Math.hypot(poly[0][0] - p[0], poly[0][1] - p[1]) < 14 * u) { const pts = poly; poly = null; setSel(maskOf((x) => { x.beginPath(); pts.forEach((q) => x.lineTo(...q)); x.fill(); })); } else { (poly ||= []).push(p); draw(); }
      } else drag = { from: p, last: p, points: [p], brush: k === 'brush' ? blank() : null };
    } else if (tool === 'paint') {
      const k = kind.paint;
      if (k === 'picker') { const [x, y] = inside(p), d = render().getContext('2d').getImageData(x, y, 1, 1).data; opt.colour = '#' + [0, 1, 2].map((i) => d[i].toString(16).padStart(2, '0')).join(''); renderPanel(); }
      else if (k === 'bucket') { const mask = flood(render(), [inside(p)], opt.joined); if (beginStroke(true, 'source-over')) { const x = st.ink.getContext('2d'); x.drawImage(mask, 0, 0); x.globalCompositeOperation = 'source-in'; x.fillStyle = opt.colour; x.fillRect(0, 0, doc.w, doc.h); settle(); st = null; renderPanel(); } }
      else if (beginStroke(k !== 'eraser', k === 'eraser' ? 'destination-out' : 'source-over')) { drag = { from: p, last: p }; if (k !== 'gradient') { dabs(st.ink.getContext('2d'), p, p, k === 'pencil'); settle(); } renderPanel(); }
    } else if (tool === 'retouch') {
      const k = kind.retouch;
      if (k === 'clone' && (e.altKey || !source)) { source = p; draw(); SC.toast('Copy point set. Now paint somewhere else.'); return; }
      const [id, amount] = PROC[k] || [], proc = k === 'clone' ? (c) => { const o = blank(); o.getContext('2d').drawImage(c, p[0] - source[0], p[1] - source[1]); return o; } : id ? (c) => copy(SC.fx.apply(c, [{ id, amount }])) : null;
      if (beginStroke(false, 'source-over', proc)) { drag = { from: p, last: p }; if (k !== 'smudge') { dabs(st.ink.getContext('2d'), p, p); k === 'heal' ? (drag.preview = st.ink) : settle(); } draw(); }
    } else if (tool === 'shapes') drag = { from: p, preview: blank() };
    if (drag) view.setPointerCapture(e.pointerId);
  });
  view.addEventListener('pointermove', (e) => {
    if (!drag) return;
    let p = at(e);
    if (tool === 'move' || tool === 'text') {
      if (!drag.moved) { change(); drag.moved = true; drag.l = layer(); }
      if (drag.scale) { const s = Math.max(0.02, Math.hypot(p[0] - drag.l.cx, p[1] - drag.l.cy) / drag.scale); drag.l.sx = drag.sx * s; drag.l.sy = drag.sy * s; } else { drag.l.cx = p[0] - drag.dx; drag.l.cy = p[1] - drag.dy; }
      draw();
    } else if (tool === 'crop') {
      const [x, y] = p, W = doc.w, H = doc.h;
      if ('dx' in drag) { crop.x = clamp(x - drag.dx, 0, W - crop.w); crop.y = clamp(y - drag.dy, 0, H - crop.h); }
      else {
        const right = x > drag.ox, down = y > drag.oy, roomW = right ? W - drag.ox : drag.ox, roomH = down ? H - drag.oy : drag.oy;
        let w = clamp(Math.abs(x - drag.ox), 8, Math.max(8, roomW)), hh = clamp(Math.abs(y - drag.oy), 8, Math.max(8, roomH));
        if (ratio !== 'free') { w = Math.min(Math.max(w, hh * ratio), roomW, roomH * ratio); hh = w / ratio; }
        crop = { w, h: hh, x: right ? drag.ox : drag.ox - w, y: down ? drag.oy : drag.oy - hh };
      }
      draw();
    } else if (tool === 'select') {
      const [x0, y0] = drag.from, k = kind.select;
      if (k === 'lasso') drag.points.push(p); else if (k === 'brush') { dabs(drag.brush.getContext('2d'), drag.last, p, true); drag.points = null; drag.preview = drag.brush; }
      else if (k === 'rect') drag.points = [[x0, y0], [p[0], y0], p, [x0, p[1]], [x0, y0]];
      else drag.points = Array.from({ length: 49 }, (_, i) => [(x0 + p[0]) / 2 + Math.cos(i * Math.PI / 24) * (p[0] - x0) / 2, (y0 + p[1]) / 2 + Math.sin(i * Math.PI / 24) * (p[1] - y0) / 2]);
      drag.last = p; draw();
    } else if (tool === 'paint' && kind.paint === 'gradient') {
      const x = st.ink.getContext('2d'), a = drag.from, d = Math.max(1, Math.hypot(p[0] - a[0], p[1] - a[1])), g = opt.round ? x.createRadialGradient(...a, 0, ...a, d) : x.createLinearGradient(...a, ...p);
      g.addColorStop(0, opt.colour); g.addColorStop(1, opt.second); x.fillStyle = g; x.fillRect(0, 0, doc.w, doc.h); settle();
    } else if (tool === 'paint') { dabs(st.ink.getContext('2d'), drag.last, p, kind.paint === 'pencil'); drag.last = p; settle(); }
    else if (tool === 'retouch') { if (kind.retouch === 'smudge') smear(drag.last, p); else { dabs(st.ink.getContext('2d'), drag.last, p); kind.retouch === 'heal' ? draw() : settle(); } drag.last = p; }
    else if (tool === 'shapes') { if (e.shiftKey) { const n = Math.max(Math.abs(p[0] - drag.from[0]), Math.abs(p[1] - drag.from[1])); p = [drag.from[0] + Math.sign(p[0] - drag.from[0]) * n, drag.from[1] + Math.sign(p[1] - drag.from[1]) * n]; } drag.to = p; paintShape(drag.preview.getContext('2d'), drag.from, p); draw(); }
  });
  function finish() {
    if (!drag) return;
    const d = drag; drag = null;
    if (tool === 'select') {
      if (d.brush) { dabs(d.brush.getContext('2d'), d.from, d.from, true); setSel(d.brush); }
      else if (d.points.length > 2) setSel(maskOf((x) => { x.beginPath(); d.points.forEach((q) => x.lineTo(...q)); x.fill(); })); else if (sel) setSel(null);
    } else if (tool === 'retouch' && kind.retouch === 'heal') heal();
    else if (tool === 'retouch' && kind.retouch === 'smudge' && sel) { const m = st.l.canvas; st.proc = blank(); st.proc.getContext('2d').drawImage(m, -st.ox, -st.oy); const x = st.ink.getContext('2d'); x.fillRect(0, 0, doc.w, doc.h); settle(); }
    else if (tool === 'shapes' && d.to) { change(); insert(make(d.preview, KINDS.shapes.find((k) => k[0] === kind.shapes)[1])); }
    if (tool === 'move' || tool === 'text') { if (d.moved) renderPanel(); } else if (st || tool === 'shapes') { st = null; renderPanel(); }
    draw();
  }
  view.addEventListener('pointerup', finish); view.addEventListener('pointercancel', finish);

  /* ---- panels ---- */
  const seg = (key) => h('div', { class: 'pair', role: 'group', 'aria-label': 'Kind' }, ...KINDS[key].map(([id, name]) => SC.button(name, () => { kind[key] = id; poly = null; renderPanel(); draw(); }, { 'data-kind': id, 'aria-pressed': String(kind[key] === id) })));
  const hint = (x) => (x ? h('p', { class: 'hint' }, x) : null);
  const slide = (label, key, min, max, unitText = '') => SC.slider(label, { min, max, value: opt[key], unit: unitText, oninput: (v) => { opt[key] = v; } });
  const colour = (label, key) => SC.input(label, 'input', { type: 'color', value: opt[key] }, { oninput: (v) => { opt[key] = v; } });
  const tick = (label, on, fn) => { const c = h('input', { type: 'checkbox', name: label, checked: on, onchange: () => fn(c.checked) }); return h('label', { class: 'check' }, c, label); };
  const edits = { change, update: draw, redraw: () => { draw(); renderPanel(); } };
  const panels = {
    move: (l) => ['Move', hint('Drag a layer. Pull a corner to change its size.'),
      SC.slider('Size', { min: 2, max: 300, value: Math.round(Math.abs(l.sx) * 100), unit: '%', onstart: change, oninput: (v) => { const q = layer(); q.sx = Math.sign(q.sx) * v / 100; q.sy = Math.sign(q.sy) * v / 100; draw(); } }),
      SC.slider('Angle', { min: -180, max: 180, value: Math.round(((l.rot * 180 / Math.PI + 540) % 360) - 180), unit: '°', onstart: change, oninput: (v) => { layer().rot = v * Math.PI / 180; draw(); } }),
      h('div', { class: 'pair' }, SC.button('Mirror', () => { change(); layer().sx *= -1; draw(); }), SC.button('Centre', () => { change(); Object.assign(layer(), { cx: doc.w / 2, cy: doc.h / 2 }); draw(); }))],
    select: () => ['Select', seg('select'), hint(HINTS.select[kind.select]),
      SC.select('When you select again', [['new', 'Start over'], ['add', 'Add to it'], ['take', 'Take away from it']], opt.mode, (v) => { opt.mode = v; }),
      kind.select === 'wand' ? slide('Reach', 'reach', 1, 100) : null, kind.select === 'wand' ? tick('Only touching colours', opt.joined, (v) => { opt.joined = v; }) : null, kind.select === 'brush' ? slide('Brush size', 'size', 1, 400, ' px') : null, slide('Soft edge', 'feather', 0, 100),
      h('div', { class: 'pair' }, SC.button('Select all', () => setSel(maskOf((x) => x.fillRect(0, 0, doc.w, doc.h)), 'new')), SC.button('Invert', invert), SC.button('Copy to layer', () => liftOut(false), { disabled: !sel }), SC.button('Cut to layer', () => liftOut(true), { disabled: !sel }), SC.button('Clear inside', clearInside, { disabled: !sel }), SC.button('Deselect', () => setSel(null), { disabled: !sel }))],
    crop: () => ['Crop', hint('Drag the corners. Drag inside to move.'), SC.select('Shape', [['free', 'Any shape'], ['1', 'Square'], [String(4 / 5), 'Portrait 4:5'], [String(16 / 9), 'Wide 16:9'], [String(9 / 16), 'Phone 9:16']], ratio, (v) => { ratio = v; startCrop(); draw(); }),
      h('div', { class: 'pair' }, SC.button('Cancel', () => setTool('adjust')), SC.button('Crop', applyCrop, { class: 'btn btn--raised' }))],
    resize: () => {
      const r = doc.w / doc.h, W = h('input', { type: 'number', name: 'width', min: 1, max: MAX, value: doc.w, oninput: () => { H.value = Math.max(1, Math.round(W.value / r)); } }), H = h('input', { type: 'number', name: 'height', min: 1, max: MAX, value: doc.h, oninput: () => { W.value = Math.max(1, Math.round(H.value * r)); } });
      return ['Size', hint('The shape stays the same, so nothing stretches'), h('div', { class: 'pair' }, SC.field('Width', W), SC.field('Height', H)),
        SC.button('Resize', () => { const w = +W.value, hh = +H.value; if (!(w >= 1 && hh >= 1 && w <= MAX && hh <= MAX)) { SC.toast(`Use sizes from 1 to ${MAX} pixels`); W.focus(); return; } resize(Math.round(w), Math.round(hh)); }, { class: 'btn btn--raised' }),
        h('div', { class: 'pair' }, SC.button('Turn left', () => turn('left')), SC.button('Turn right', () => turn('right')), SC.button('Mirror', () => turn('mirror')), SC.button('Upside down', () => turn('flip')))];
    },
    adjust: (l) => ['Adjust', ...SC.fx.adjustPanel(l, edits)],
    effects: (l) => ['Effects', ...SC.fx.effectsPanel(l, l.canvas, edits)],
    paint: () => { const k = kind.paint, brush = ['brush', 'pencil', 'eraser'].includes(k); return ['Paint', seg('paint'), hint(HINTS.paint[k]), k !== 'eraser' ? colour(k === 'gradient' ? 'From' : 'Paint colour', 'colour') : null, k === 'gradient' ? colour('To', 'second') : null, k === 'gradient' ? tick('Round', opt.round, (v) => { opt.round = v; }) : null, brush ? slide('Brush size', 'size', 1, 400, ' px') : null, brush && k !== 'pencil' ? slide('Softness', 'soft', 0, 100, '%') : null, k === 'bucket' ? slide('Reach', 'reach', 1, 100) : null, k === 'bucket' ? tick('Only touching colours', opt.joined, (v) => { opt.joined = v; }) : null, k !== 'picker' ? slide('Strength', 'strength', 1, 100, '%') : null]; },
    retouch: () => ['Retouch', seg('retouch'), hint(HINTS.retouch[kind.retouch]), kind.retouch === 'clone' ? SC.button('Pick a new copy point', () => { source = null; draw(); SC.toast('Click the part you want to copy'); }) : null, slide('Brush size', 'size', 1, 400, ' px'), slide('Softness', 'soft', 0, 100, '%'), slide('Strength', 'strength', 1, 100, '%')],
    shapes: () => ['Shapes', seg('shapes'), hint('Drag on the photo. Hold Shift to keep it even.'), colour('Shape colour', 'colour'), tick('Filled in', opt.filled, (v) => { opt.filled = v; }), slide('Line width', 'line', 1, 100, ' px')],
    text: (l) => {
      const add = SC.button('Add text', addText);
      if (!l.text) return ['Text', hint(doc.layers.some((q) => q.text) ? 'Click some text to edit it, or add more' : 'Add text, then drag it into place'), add];
      const set = (k, v) => { const q = layer(); q.text = { ...q.text, [k]: v }; q.canvas = textCanvas(q); draw(); }, on = (k) => ({ onstart: change, oninput: (v) => set(k, v) }), flag = (n, k) => SC.button(n, () => { change(); set(k, !layer().text[k]); renderPanel(); }, { 'aria-pressed': String(!!l.text[k]) });
      return ['Text', SC.input('Words', 'textarea', { rows: 3, value: l.text.words }, on('words')), SC.select('Font', FONTS, l.text.font, (v) => { change(); set('font', v); }), SC.slider('Size', { min: 8, max: Math.max(200, Math.round(doc.h / 2)), value: Math.round(l.text.size), unit: ' px', ...on('size') }), SC.input('Text colour', 'input', { type: 'color', value: l.text.colour }, on('colour')),
        h('div', { class: 'pair' }, flag('Bold', 'bold'), flag('Shadow', 'shadow'), flag('Outline', 'outline'), add), l.text.outline ? SC.input('Outline colour', 'input', { type: 'color', value: l.text.edge }, on('edge')) : null];
    },
    cutout: () => ['Cut out', hint('Click a background colour to clear it. Works best on plain backgrounds.'), slide('Reach', 'reach', 1, 100), hint('Raise the reach if some background is left. Lower it if it eats into your subject.'),
      SC.button('Clear from the corners', () => { const W = doc.w - 1, H = doc.h - 1; erase([[0, 0], [W, 0], [0, H], [W, H]]); }, { class: 'btn btn--raised' })],
  };
  function addText() {
    change();
    const t = { words: 'Your text', size: Math.max(12, Math.round(doc.h / 10)), colour: '#ffffff', edge: '#000000', bold: true, shadow: false, outline: false, font: FONTS[0][0] }, l = make(textCanvas({ text: t }), 'Text', { text: t });
    active = doc.layers.at(-1).id; insert(l); tool = 'text'; renderPanel(); draw(); panel.querySelector('textarea')?.select();
  }
  function removeLayer() { if (doc.layers.length < 2) { SC.toast('A photo needs at least one layer'); return; } change(); const i = doc.layers.findIndex((l) => l.id === active); cooked.delete(active); doc.layers.splice(i, 1); active = doc.layers[Math.max(0, i - 1)].id; renderPanel(); draw(); }
  function removeSelected() { if (!doc) return; if (sel) clearInside(); else if ((tool === 'text' && layer().text) || tool === 'move') removeLayer(); }

  function renderLayers() {
    stack.hidden = !doc; if (!doc) return;
    const l = layer(), i = doc.layers.indexOf(l), small = (icon, label, fn, off) => h('button', { type: 'button', class: 'btn btn--icon', 'aria-label': label, title: label, disabled: off, onclick: fn }, SC.icon(icon));
    const swap = (d) => { change(); doc.layers.splice(i, 1); doc.layers.splice(i + d, 0, l); renderPanel(); draw(); };
    const rows = [...doc.layers].reverse().map((q) => h('li', { class: 'layer' }, h('button', { type: 'button', class: 'btn btn--icon btn--quiet', 'aria-label': `${q.visible ? 'Hide' : 'Show'} ${q.name}`, onclick: () => { change(); doc.layers.find((z) => z.id === q.id).visible = !q.visible; renderPanel(); draw(); } }, SC.icon(q.visible ? 'eye' : 'eye-off')),
      h('button', { type: 'button', class: 'layer__name', 'aria-pressed': String(q.id === active), onclick: () => { active = q.id; renderPanel(); draw(); } }, q.text ? q.text.words.split('\n')[0] || 'Text' : q.name)));
    stack.replaceChildren(h('h2', {}, 'Layers'), h('ul', { class: 'layers' }, ...rows),
      h('div', { class: 'row-of' }, small('plus', 'New empty layer', () => { change(); insert(make(blank(), 'Layer ' + (doc.layers.length + 1))); renderPanel(); draw(); }), small('frame', 'Add a photo as a layer', () => { adding = true; $('pick-photo').click(); }), small('copy', 'Duplicate', () => { change(); insert({ ...l, id: SC.uid(), name: l.name + ' copy', cx: l.cx + (l.text ? 20 : 0), cy: l.cy + (l.text ? 20 : 0) }); renderPanel(); draw(); }), small('arrow-up', 'Move up', () => swap(1), i === doc.layers.length - 1), small('arrow-down', 'Move down', () => swap(-1), i === 0), small('trash', 'Delete layer', removeLayer, doc.layers.length < 2)),
      SC.slider('Opacity', { min: 0, max: 100, value: Math.round(l.opacity * 100), unit: '%', onstart: change, oninput: (v) => { layer().opacity = v / 100; draw(); } }),
      SC.select('Blend', BLENDS, l.blend, (v) => { change(); layer().blend = v; draw(); }),
      SC.button('Merge with the one below', () => { change(); const c = blank(), low = doc.layers[i - 1]; compose(c.getContext('2d'), [low, l]); const m = make(c, low.name); doc.layers.splice(i - 1, 2, m); active = m.id; renderPanel(); draw(); }, { disabled: i === 0 }));
  }
  function renderPanel() {
    $('tools').querySelectorAll('.tool').forEach((b) => { b.disabled = !doc && b.dataset.tool !== 'open'; if (b.dataset.tool !== 'open') b.setAttribute('aria-pressed', String(!!doc && b.dataset.tool === tool)); });
    renderLayers();
    if (!doc) { panel.replaceChildren(h('h2', {}, 'Tools'), hint('Open a photo and each tool’s options show up here')); return; }
    let parts; try { parts = panels[tool](layer()); } catch (e) { parts = ['Effects', hint(e.message)]; }
    panel.replaceChildren(h('h2', {}, parts[0]), ...parts.slice(1).filter(Boolean));
  }
  function setTool(name) {
    if (name === 'open') { adding = false; $('pick-photo').click(); return; }
    /* These tools change pixels, so step from a text layer to the photo under it. */
    if (['cutout', 'retouch'].includes(name) && layer()?.text) active = (doc.layers.slice(0, doc.layers.indexOf(layer())).reverse().find((l) => !l.text) || layer()).id;
    tool = name; crop = null; poly = null; if (name === 'crop') startCrop();
    view.style.cursor = { move: 'move', crop: 'move', text: 'move', adjust: 'default', effects: 'default', resize: 'default' }[name] || 'crosshair'; panel.scrollTop = 0; renderPanel(); draw();
  }

  /* ---- in and out ---- */
  let adding = false;
  function openSource(src, w, hh, name = 'Photo') {
    const s = Math.min(1, MAX / Math.max(w, hh)), c = SC.canvas(w * s, hh * s); c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    if (doc) history.push();
    doc = { w: c.width, h: c.height, layers: [] }; const l = make(c, name); doc.layers.push(l); active = l.id; sel = null; edge = null; source = null; zoom = 1; dirty = true; cooked.clear();
    setTool('adjust'); layout(); SC.refreshBar?.(); if (s < 1) SC.toast(`Large photo: scaled down to ${c.width} × ${c.height}`);
  }
  function addLayer(src, w, hh, name) {
    change(); const s = Math.min(1, MAX / Math.max(w, hh)), c = SC.canvas(w * s, hh * s); c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    const fit = Math.min(1, doc.w * 0.8 / c.width, doc.h * 0.8 / c.height); insert(make(c, name, { sx: fit, sy: fit })); setTool('move');
  }
  async function openFile(file, asLayer) {
    const url = URL.createObjectURL(file), name = file.name.replace(/\.[^.]+$/, '');
    try { const i = await SC.loadImage(url); (asLayer && doc ? addLayer : openSource)(i, i.naturalWidth || 1024, i.naturalHeight || 1024, name); } catch { SC.toast('This photo could not be opened. Try a JPG, PNG or WebP.'); } finally { URL.revokeObjectURL(url); }
  }
  function exportDialog() {
    let type = 'image/png'; const q = SC.slider('Quality', { min: 40, max: 100, value: 90, unit: '%', oninput: () => {} }); q.hidden = true;
    const d = SC.dialog('Export photo', hint(`${doc.w} × ${doc.h} pixels`), SC.select('File type', [['image/png', 'PNG, best quality, keeps see-through areas'], ['image/jpeg', 'JPG, smaller file, white behind']], type, (v) => { type = v; q.hidden = v === 'image/png'; }), q,
      h('div', { class: 'dlg__end' }, SC.button('Cancel', () => d.close()), SC.button('Save photo', async () => {
        let c = render(); if (type === 'image/jpeg') { const o = blank(), x = o.getContext('2d'); x.fillStyle = 'white'; x.fillRect(0, 0, o.width, o.height); x.drawImage(c, 0, 0); c = o; }
        try { SC.download(await SC.toBlob(c, type, q.querySelector('input').value / 100), type === 'image/png' ? 'scrapcut.png' : 'scrapcut.jpg'); dirty = false; d.close(); SC.toast('Photo saved to your downloads'); } catch (e) { SC.toast(e.message); }
      }, { class: 'btn btn--primary' })));
  }

  TOOLS.forEach(([id, label]) => $('tools').append(h('button', { type: 'button', class: 'tool', 'data-tool': id, onclick: () => setTool(id) }, SC.icon(id), label)));
  $('p-open').addEventListener('click', () => { adding = false; $('pick-photo').click(); });
  $('pick-photo').addEventListener('change', (e) => { if (e.target.files[0]) openFile(e.target.files[0], adding); e.target.value = ''; adding = false; });
  $('p-zoom').addEventListener('click', (e) => { const z = e.target.dataset.z; if (!z) return; zoom = z === 'fit' ? 1 : clamp(zoom * (z === 'in' ? 1.25 : 0.8), 0.2, 12); layout(); });
  new ResizeObserver(() => { if (doc) layout(); }).observe(stage);
  renderPanel();
  return { history, openFile, openSource, render, exportDialog, removeSelected, has: () => !!doc, isDirty: () => dirty };
})();
