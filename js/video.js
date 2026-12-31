/* Video editor.
   P.main plays back to back, in order. P.over, P.texts and P.audio sit at any time.
   Each clip owns its own media element, so a cut inside one file can preload the next piece. */
'use strict';
SC.video = (() => {
  const { $, h, clamp } = SC;
  const MIN = 0.2, HEAD = 72, SIZES = { '16:9': [16, 9], '9:16': [9, 16], '1:1': [1, 1] };
  const canvas = $('v-canvas'), ctx = canvas.getContext('2d'), stage = $('v-stage'), panel = $('v-panel'), scroller = $('v-scroll');
  const media = new Map(), els = new Map();
  let P = { ratio: '16:9', main: [], over: [], texts: [], audio: [] };
  let t = 0, playing = false, pps = 60, sel = null, job = null, dirty = false;
  let tab = 'basics', last = 0, stalledFor = 0, ac = null, master, monitor, tap;

  const history = new SC.History(() => JSON.stringify(P), (s) => { P = JSON.parse(s); if (!find(sel)) sel = null; sizeCanvas(); refresh(); renderPanel(); }, 100);
  const change = () => { history.push(); dirty = true; };

  /* ---- model ---- */
  const len = (c) => ('text' in c ? c.dur : (c.out - c.in) / c.speed);
  const placed = () => { let s = 0; return P.main.map((c) => { const p = { c, start: s, end: s + len(c) }; s = p.end; return p; }); };
  const free = (list) => list.map((c) => ({ c, start: c.start, end: c.start + len(c) }));
  const total = () => Math.max(0, ...placed().map((p) => p.end), ...free(P.texts).map((p) => p.end), ...free(P.audio).map((p) => p.end), ...free(P.over).map((p) => p.end));
  const trackOf = (id) => ['main', 'over', 'texts', 'audio'].find((k) => P[k].some((c) => c.id === id));
  const find = (id) => { const k = trackOf(id); return k && P[k].find((c) => c.id === id); };
  const STYLE = { adjust: {}, fx: [], cut: 'none', cutLength: 0.6, scale: 100, x: 0, y: 0, turn: 0, flip: false, opacity: 100, blend: 'source-over', move: 'none', key: { on: false, colour: '#00ff00', reach: 35 } };
  const FONTS = [['system-ui, sans-serif', 'Plain'], ['Georgia, serif', 'Book'], ['"Courier New", monospace', 'Typewriter'], ['Impact, "Arial Narrow", sans-serif', 'Poster'], ['"Brush Script MT", "Segoe Script", cursive', 'Handwriting']];
  /* The clip whose last frame a running transition still shows. */
  const leaving = () => { const all = placed(), i = all.findIndex((p) => t >= p.start && t < p.end), p = all[i]; return i > 0 && p.c.cut !== 'none' && t < p.start + cutLen(p) ? all[i - 1] : null; };
  const cutLen = (p) => Math.min(p.c.cutLength, (p.end - p.start) * 0.9);
  const active = () => placed().find((p) => t >= p.start && t < p.end);
  const fmt = (s) => { const d = Math.floor(s * 10 + 1e-6); return `${Math.floor(d / 600)}:${String(Math.floor(d / 10) % 60).padStart(2, '0')}.${d % 10}`; };

  /* ---- media elements and sound ---- */
  function wire(e) { if (ac && !e.gain) { e.gain = ac.createGain(); ac.createMediaElementSource(e.el).connect(e.gain).connect(master); } }
  function elFor(c) {
    let e = els.get(c.id);
    const m = media.get(c.media);
    if (!e) {
      const el = document.createElement(m.kind);
      el.preload = 'auto'; el.playsInline = true; el.src = m.url;
      ['seeked', 'loadeddata'].forEach((n) => el.addEventListener(n, () => { if (!playing) requestDraw(); }));
      els.set(c.id, e = { el }); wire(e);
    }
    return e;
  }
  function collect() {
    for (const [id, e] of els) if (!find(id)) { e.el.pause(); e.gain?.disconnect(); e.el.removeAttribute('src'); e.el.load(); els.delete(id); }
  }
  async function ensureAudio() {
    if (!ac) {
      ac = new (window.AudioContext || window.webkitAudioContext)();
      master = ac.createGain(); monitor = ac.createGain(); tap = ac.createMediaStreamDestination();
      master.connect(monitor).connect(ac.destination); master.connect(tap);
      els.forEach(wire);
    }
    if (ac.state !== 'running') await ac.resume();
  }
  const pauseAll = () => els.forEach((e) => e.el.pause());

  const fadeAt = (p) => (p.c.fade ? clamp(Math.min(t - p.start, p.end - t) / Math.min(0.5, (p.end - p.start) / 2), 0, 1) : 1);
  /* Lines every element up with time t. Returns true while the visible video is still catching up. */
  function sync(run) {
    let stalled = false;
    const main = [...placed(), ...free(P.over)].filter((p) => media.get(p.c.media).kind === 'video'), old = leaving()?.c.id;
    for (const p of [...main, ...free(P.audio)]) {
      const { el, gain } = elFor(p.c), c = p.c;
      if (t >= p.start && t < p.end) {
        const want = c.in + (t - p.start) * c.speed, finished = el.ended || want >= (el.duration || Infinity) - 0.05, drift = Math.abs(el.currentTime - want);
        if (el.playbackRate !== c.speed) el.playbackRate = c.speed;
        if (gain) gain.gain.value = c.volume * fadeAt(p);
        if (run && !finished) {
          if (!el.seeking && drift > (el.paused ? 0.05 : 0.25)) el.currentTime = want;
          if (main.includes(p) && (el.seeking || el.readyState < 3)) stalled = true;
          if (el.paused) el.play().catch(() => {});
        } else if (!run) {
          if (!el.paused) el.pause();
          if (!el.seeking && el.readyState >= 1 && drift > 0.02 && !(el.ended && want >= el.duration)) el.currentTime = Math.min(want, el.duration || want);
        }
      } else {
        if (!el.paused) el.pause();
        if (c.id === old) { const end = Math.max(c.in, c.out - 0.05); if (!el.seeking && el.readyState >= 1 && Math.abs(el.currentTime - end) > 0.12) el.currentTime = end; } else if (p.start > t && p.start - t < 2 && !el.seeking && el.readyState >= 1 && Math.abs(el.currentTime - c.in) > 0.05) el.currentTime = c.in;
      }
    }
    return stalled;
  }

  /* ---- picture ---- */
  const slots = [];
  const slot = (i) => { const c = (slots[i] ||= SC.canvas(1, 1)); if (c.width !== canvas.width || c.height !== canvas.height) { c.width = canvas.width; c.height = canvas.height; } return c; };
  let warned = false;
  /* Draws one clip with its size, position, colour and effects. Returns null while its video is still loading. */
  function picture1(c, where, part, i) {
    const m = media.get(c.media), W = canvas.width, H = canvas.height; let src, sw, sh;
    if (m.kind === 'image') { src = m.img; sw = m.w; sh = m.h; } else { src = elFor(c).el; if (src.readyState < 2) return null; sw = src.videoWidth; sh = src.videoHeight; }
    const out = slot(i), x = out.getContext('2d'); let s = (c.fit === 'fill' ? Math.max : Math.min)(W / sw, H / sh) * c.scale / 100, dx = c.x, dy = c.y;
    if (c.move === 'in') s *= 1 + 0.25 * part; if (c.move === 'out') s *= 1.25 - 0.25 * part;
    if (c.move === 'left' || c.move === 'right') { s *= 1.2; dx += (c.move === 'left' ? 1 : -1) * (0.5 - part) * 0.18; } if (c.move === 'up' || c.move === 'down') { s *= 1.2; dy += (c.move === 'up' ? 1 : -1) * (0.5 - part) * 0.18; }
    x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, W, H); x.translate(W * (0.5 + dx), H * (0.5 + dy)); x.rotate(c.turn * Math.PI / 180); x.scale(c.flip ? -s : s, s);
    x.drawImage(src, -sw / 2, -sh / 2, sw, sh); x.setTransform(1, 0, 0, 1, 0, 0);
    const steps = SC.fx.steps(c);
    if (steps.length) try { const done = SC.fx.apply(out, steps, where); x.globalCompositeOperation = 'copy'; x.drawImage(done, 0, 0); x.globalCompositeOperation = 'source-over'; } catch (e) { if (!warned) { warned = true; console.error(e); SC.toast(e.message); } }
    return out;
  }
  const onBlack = (pic, i, alpha) => { const c = slot(i), x = c.getContext('2d'); x.globalAlpha = 1; x.fillStyle = 'black'; x.fillRect(0, 0, c.width, c.height); x.globalAlpha = alpha; x.drawImage(pic, 0, 0); x.globalAlpha = 1; return c; };
  function paint() {
    const W = canvas.width, H = canvas.height, p = active(); let pic = null;
    if (p) {
      pic = picture1(p.c, t - p.start, (t - p.start) / (p.end - p.start), 0); if (!pic) return;
      const old = leaving(), before = old && picture1(old.c, old.end - old.start, 1, 1);
      if (before) try { pic = SC.fx.transition(p.c.cut, onBlack(before, 2, old.c.opacity / 100), onBlack(pic, 3, p.c.opacity / 100), (t - p.start) / cutLen(p)); } catch (e) { if (!warned) { warned = true; console.error(e); } }
    }
    ctx.globalAlpha = 1; ctx.fillStyle = 'black'; ctx.fillRect(0, 0, W, H);
    if (pic) { ctx.globalAlpha = fadeAt(p) * (leaving() ? 1 : p.c.opacity / 100); ctx.drawImage(pic, 0, 0); ctx.globalAlpha = 1; }
    for (const o of free(P.over)) {
      if (t < o.start || t >= o.end) continue;
      const top = picture1(o.c, t - o.start, (t - o.start) / (o.end - o.start), 0); if (!top) continue;
      ctx.globalAlpha = fadeAt(o) * o.c.opacity / 100; ctx.globalCompositeOperation = o.c.blend; ctx.drawImage(top, 0, 0); ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
    }
    P.texts.forEach((c) => { if (t >= c.start && t < c.start + c.dur) words(c, W, H); });
  }
  function words(c, W, H) {
    const size = c.size / 100 * Math.min(W, H), into = clamp((t - c.start) / 0.5, 0, 1), left = clamp((c.start + c.dur - t) / 0.4, 0, 1), e = 1 - (1 - into) ** 3; let text = c.text, x = c.x * W, y = c.y * H;
    ctx.save(); ctx.font = `${c.bold ? 700 : 400} ${size}px ${c.font}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    const lines = text.split('\n'), bw = Math.max(...lines.map((l) => ctx.measureText(l).width)), bh = lines.length * size * 1.2;
    if (c.anim === 'type') text = text.slice(0, Math.ceil((t - c.start) * 18));
    if (c.anim !== 'none' && c.anim !== 'type') ctx.globalAlpha = e;
    if (c.anim === 'rise') y += (1 - e) * size; if (c.anim === 'drop') y -= (1 - e) * size; if (c.anim === 'slide') x -= (1 - e) * W * 0.3;
    if (c.anim === 'pop' || c.anim === 'spin') { const s = c.anim === 'pop' ? 1 + Math.sin(into * Math.PI) * 0.18 - (1 - e) * 0.6 : e; ctx.translate(x, y); ctx.scale(s, s); if (c.anim === 'spin') ctx.rotate((1 - e) * -3); ctx.translate(-x, -y); }
    if (c.anim === 'wave') y += Math.sin((t - c.start) * 4) * size * 0.15;
    if (c.leave) ctx.globalAlpha *= left;
    if (c.box) { ctx.fillStyle = c.edge; ctx.fillRect(x - bw / 2 - size * 0.3, y - bh / 2 - size * 0.12, bw + size * 0.6, bh + size * 0.24); }
    if (c.shadow) { ctx.shadowColor = 'black'; ctx.shadowBlur = size * 0.18; }
    if (c.outline) { ctx.strokeStyle = c.edge; ctx.lineWidth = size * 0.14; text.split('\n').forEach((l, i) => ctx.strokeText(l, x, y + (i - (lines.length - 1) / 2) * size * 1.2)); ctx.shadowColor = 'transparent'; }
    ctx.fillStyle = c.colour; text.split('\n').forEach((l, i) => ctx.fillText(l, x, y + (i - (lines.length - 1) / 2) * size * 1.2)); ctx.restore();
    boxes.set(c.id, { w: bw / W, h: bh / H });
    if (c.id === sel && !playing && !job && !clean) SC.outline(ctx, c.x * W - bw / 2 - 12, c.y * H - bh / 2 - 8, bw + 24, bh + 16, 1.5);
  }
  const boxes = new Map();
  let clean = false, queued = false, stopAt = null; /* stopAt ends a short preview */
  function requestDraw() { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; if (!playing) sync(false); paint(); }); }
  function sizeCanvas(px = 720) {
    const [a, b] = SIZES[P.ratio], s = px / Math.min(a, b);
    const w = Math.round(a * s / 2) * 2, hh = Math.round(b * s / 2) * 2;
    if (canvas.width !== w || canvas.height !== hh) { canvas.width = w; canvas.height = hh; }
    fit();
  }
  function fit() {
    const s = Math.min((stage.clientWidth - 48) / canvas.width, (stage.clientHeight - 48) / canvas.height);
    canvas.style.width = Math.max(1, canvas.width * s) + 'px'; canvas.style.height = Math.max(1, canvas.height * s) + 'px';
  }

  /* ---- playback ---- */
  function frame(now) {
    if (!playing) return;
    const dt = Math.min(1, Math.max(0, (now - last) / 1000)); last = now;
    const stalled = sync(true);
    stalledFor = stalled ? stalledFor + dt : 0;
    const hold = stalled && stalledFor < 4;
    if (job) hold ? job.hide() : job.show(); /* loading gaps must not end up in the saved video */
    if (hold) P.audio.forEach((c) => els.get(c.id)?.el.pause());
    else t += dt;
    const end = total();
    if (t >= end) { t = Math.max(0, end - 0.001); paint(); showTime(); const j = job; pause(); j?.done(); return; }
    paint(); showTime(); follow();
    if (job) job.progress(t / end); else if (stopAt !== null && t >= stopAt) { pause(); return; }
    requestAnimationFrame(frame);
  }
  async function play() {
    if (playing || !total()) return;
    await ensureAudio();
    if (t >= total() - 0.05) t = 0;
    playing = true; stalledFor = 0; last = performance.now(); playLabel(); requestAnimationFrame(frame);
  }
  function pause() { playing = false; stopAt = null; pauseAll(); playLabel(); requestDraw(); }
  function playLabel() { $('v-play').querySelector('use').setAttribute('href', playing ? '#i-pause' : '#i-play'); $('v-play').querySelector('span').textContent = playing ? 'Pause' : 'Play'; }
  function seek(v) { t = clamp(v, 0, Math.max(0, total() - 0.001)); if (playing) pauseAll(); showTime(); requestDraw(); }
  function showTime() { $('v-time').textContent = `${fmt(t)} / ${fmt(total())}`; $('v-head').style.transform = `translateX(${t * pps}px)`; }
  function follow() { const x = t * pps, w = scroller.clientWidth - HEAD; if (x < scroller.scrollLeft || x > scroller.scrollLeft + w - 40) scroller.scrollLeft = x - 40; }

  /* ---- timeline ---- */
  function refresh() {
    collect();
    const has = total() > 0;
    t = clamp(t, 0, Math.max(0, total() - 0.001));
    canvas.hidden = !has; $('v-empty').hidden = has;
    ['v-play', 'v-split', 'v-text'].forEach((id) => { $(id).disabled = !has; }); $('v-delete').disabled = !sel;
    const refocus = document.activeElement?.classList.contains('clip') ? document.activeElement.dataset.id : null;
    $('v-tracks').style.width = HEAD + (total() + 8) * pps + 'px';
    lane('lane-main', placed(), false); lane('lane-over', free(P.over), true); lane('lane-texts', free(P.texts), true); lane('lane-audio', free(P.audio), true);
    ruler(); if (refocus) document.querySelector(`.clip[data-id="${refocus}"]`)?.focus({ preventScroll: true });
    if (has) fit();
    showTime(); requestDraw(); SC.refreshBar?.();
  }
  function ruler() {
    const step = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300].find((s) => s * pps >= 64) || 600, out = [];
    for (let s = 0; s < total() + 8; s += step) { const e = h('span', { class: 'tick' }, step < 1 ? s.toFixed(1) : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`); e.style.left = s * pps + 'px'; out.push(e); }
    $('v-ruler').querySelector('.lane').replaceChildren(...out);
  }
  function lane(id, items, stack) {
    const ends = [], node = $(id);
    node.replaceChildren(...items.map(({ c, start, end }) => {
      const m = media.get(c.media), name = 'text' in c ? c.text : m.name;
      const b = h('button', { type: 'button', class: 'clip', 'data-id': c.id, 'aria-pressed': String(sel === c.id), 'aria-label': `${name}, ${fmt(start)} to ${fmt(end)}`, title: name, onclick: () => select(c.id) }, h('i', { 'data-edge': 'in' }), h('span', {}, name), h('i', { 'data-edge': 'out' }));
      b.style.left = start * pps + 'px'; b.style.width = Math.max(4, (end - start) * pps - 1) + 'px';
      if (stack) { let r = ends.findIndex((e) => e <= start + 0.001); if (r < 0) r = ends.length; ends[r] = end; b.style.top = 2 + r * 36 + 'px'; }
      if ((end - start) * pps < 64) b.classList.add('is-short');
      if (m?.frames && id !== 'lane-audio') b.prepend(film(m, c, (end - start) * pps));
      if (m?.strip) {
        b.style.backgroundImage = `url(${m.strip})`;
        if (m.kind === 'image') b.style.backgroundRepeat = 'repeat-x';
        else if (m.kind === 'audio') { b.style.backgroundSize = `${m.duration / c.speed * pps}px 100%`; b.style.backgroundPosition = `${-c.in / c.speed * pps}px 0`; }
      }
      if (c.cut && c.cut !== 'none' && !stack && start > 0) b.append(h('b', { class: 'clip__cut', title: 'Transition' }));
      b.addEventListener('pointerdown', (e) => startDrag(e, c.id));
      return b;
    }));
    if (stack) node.style.height = Math.max(1, ends.length) * 36 + 'px';
  }
  /* Repeats real frames at their true shape, each one picked from the moment it sits over. */
  function film(m, c, w) {
    const shrink = Math.ceil(w / 8000), n = m.frames.width / 96, out = SC.canvas(w / shrink, 72 / shrink), x = out.getContext('2d');
    for (let at = 0; at < w; at += 96) {
      const i = clamp(Math.floor((c.in + (at + 48) / pps * c.speed) / m.duration * n), 0, n - 1);
      x.drawImage(m.frames, i * 96, 0, 96, 72, at / shrink, 0, 96 / shrink, 72 / shrink);
    }
    out.className = 'clip__film';
    return out;
  }
  function select(id) { if (sel === id) return; sel = id; refresh(); renderPanel(); }

  function startDrag(e, id) {
    if (e.button) return;
    const edge = e.target.dataset.edge, x0 = e.clientX, track = trackOf(id), was = { ...find(id) };
    const wasLen = len(was), limit = was.media ? media.get(was.media) : null;
    let moved = false;
    select(id);
    const snap = (v) => { const hit = [0, t, ...placed().map((p) => p.end)].find((s) => Math.abs(s - v) * pps < 8); return hit ?? v; };
    const move = (ev) => {
      const dx = (ev.clientX - x0) / pps;
      if (!moved) { if (Math.abs(ev.clientX - x0) < 4) return; moved = true; change(); }
      const c = find(id); if (!c) return;
      const still = limit?.kind === 'image', cap = still || !limit ? Infinity : limit.duration;
      if (edge === 'out') {
        if (track === 'texts') c.dur = Math.max(MIN, snap(was.start + was.dur + dx) - was.start);
        else c.out = clamp(was.out + dx * was.speed, was.in + MIN * was.speed, cap);
      } else if (edge === 'in') {
        if (track === 'main') { if (still) c.out = Math.max(MIN, was.out - dx); else c.in = clamp(was.in + dx * was.speed, 0, was.out - MIN * was.speed); }
        else {
          const lo = track !== 'texts' && !still ? Math.max(-was.start, -was.in / was.speed) : -was.start, d = clamp(snap(was.start + dx) - was.start, lo, wasLen - MIN);
          c.start = was.start + d; if (track === 'texts') c.dur = was.dur - d; else if (still) c.out = was.out - d; else c.in = was.in + d * was.speed;
        }
      } else if (track === 'main') {
        const at = (ev.clientX - $('lane-main').getBoundingClientRect().left) / pps, rest = P.main.filter((q) => q.id !== id);
        let s = 0, i = 0;
        for (const q of rest) { if (s + len(q) / 2 < at) i++; s += len(q); }
        rest.splice(i, 0, c); P.main = rest;
      } else c.start = Math.max(0, snap(was.start + dx));
      refresh();
    };
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); if (moved) renderPanel(); };
    addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up);
  }

  /* ---- edits ---- */
  function split() {
    const under = (list) => list.find((p) => t > p.start + 0.05 && t < p.end - 0.05);
    const k = trackOf(sel), inSel = k && under((k === 'main' ? placed() : free(P[k])).filter((p) => p.c.id === sel));
    const p = inSel || under(placed());
    if (!p) { SC.toast('Move the playhead over the middle of a clip, then split'); return; }
    change();
    const c = p.c, list = P[trackOf(c.id)], b = { ...c, id: SC.uid(), ...('cut' in c ? { cut: 'none' } : {}) }, off = t - p.start;
    if ('text' in c) { b.start = t; b.dur = c.dur - off; c.dur = off; }
    else { const cut = c.in + off * c.speed; if (media.get(c.media).kind === 'image') { b.out = c.out - off; c.out = off; } else { b.in = cut; c.out = cut; } if ('start' in c) b.start = t; }
    list.splice(list.indexOf(c) + 1, 0, b); sel = b.id; refresh(); renderPanel();
  }
  function remove() { const k = trackOf(sel); if (!k) return; change(); P[k] = P[k].filter((c) => c.id !== sel); sel = null; refresh(); renderPanel(); }
  function addText() {
    change();
    const c = { id: SC.uid(), text: 'Your text', start: t, dur: 3, x: 0.5, y: 0.8, size: 9, colour: '#ffffff', bold: true, shadow: true, font: FONTS[0][0], outline: false, box: false, edge: '#000000', anim: 'none', leave: false };
    P.texts.push(c); sel = c.id; refresh(); renderPanel(); panel.querySelector('textarea')?.select();
  }
  /* Moves a clip between the main track and the one on top. */
  function lift() {
    const k = trackOf(sel), c = find(sel); if (!c) return; change();
    if (k === 'main') { const p = placed().find((q) => q.c.id === sel), whole = P.main.length === 1; P.main = P.main.filter((q) => q.id !== sel); P.over.push({ ...c, start: whole ? 0 : Math.max(0, Math.min(p.start, placed().at(-1).end - 0.5)), scale: c.scale === 100 ? 45 : c.scale, x: c.x || 0.24, y: c.y || -0.24, cut: 'none' }); }
    else { const { start, ...rest } = c; P.over = P.over.filter((q) => q.id !== sel); P.main.push({ ...rest, scale: 100, x: 0, y: 0 }); }
    refresh(); renderPanel();
  }
  function splitSound() { const c = find(sel), p = [...placed(), ...free(P.over)].find((q) => q.c.id === sel); change(); P.audio.push({ id: SC.uid(), media: c.media, in: c.in, out: c.out, speed: c.speed, volume: c.volume || 1, fade: false, start: p.start }); c.volume = 0; refresh(); renderPanel(); }
  async function freeze() {
    const p = active(), m = p && media.get(p.c.media); if (!m || p.c.id !== sel || m.kind !== 'video') { SC.toast('Move the playhead over this clip first'); return; }
    const el = elFor(p.c).el, c = SC.canvas(m.w, m.h); if (el.readyState < 2) return; c.getContext('2d').drawImage(el, 0, 0);
    const still = { id: SC.uid(), kind: 'image', name: 'Frozen frame', url: URL.createObjectURL(await SC.toBlob(c, 'image/png')) }; await picture(still); media.set(still.id, still); renderFiles();
    if (find(p.c.id) !== p.c) return; change();
    const at = P.main.indexOf(p.c), cut = clamp(p.c.in + (t - p.start) * p.c.speed, p.c.in, p.c.out), copy = JSON.parse(JSON.stringify(p.c)), add = [{ ...copy, id: SC.uid(), media: still.id, in: 0, out: 2, speed: 1, cut: 'none' }];
    if (p.c.out - cut > MIN) add.push({ ...copy, id: SC.uid(), in: cut, cut: 'none' }); if (cut - p.c.in > MIN) { p.c.out = cut; P.main.splice(at + 1, 0, ...add); } else P.main.splice(at, 1, ...add);
    sel = add[0].id; refresh(); renderPanel();
  }
  function shift(d) { const i = P.main.findIndex((c) => c.id === sel), j = i + d; if (i < 0 || j < 0 || j >= P.main.length) return; change(); [P.main[i], P.main[j]] = [P.main[j], P.main[i]]; refresh(); renderPanel(); }

  function renderPanel() {
    const c = find(sel), k = trackOf(sel);
    if (!c) {
      panel.replaceChildren(h('h2', {}, 'Project'), SC.select('Video shape', [['16:9', 'Wide 16:9, YouTube'], ['9:16', 'Phone 9:16, TikTok and Reels'], ['1:1', 'Square 1:1']], P.ratio, (v) => { change(); P.ratio = v; sizeCanvas(); refresh(); }), h('p', { class: 'hint' }, 'Click a clip in the timeline to change it'));
      return;
    }
    const on = (key, f = (v) => v) => ({ onstart: change, oninput: (v) => { c[key] = f(v); refresh(); } });
    const drop = SC.button('Delete', remove);
    if (k === 'texts') {
      const flag = (n, key) => SC.button(n, () => { change(); c[key] = !c[key]; refresh(); renderPanel(); }, { 'aria-pressed': String(c[key]) });
      panel.replaceChildren(h('h2', {}, 'Text'), SC.input('Words', 'textarea', { rows: 3, value: c.text }, on('text')), SC.slider('Size', { min: 2, max: 40, value: c.size, ...on('size') }), SC.input('Text colour', 'input', { type: 'color', value: c.colour }, on('colour')), SC.select('Font', FONTS, c.font, (v) => { change(); c.font = v; refresh(); }), SC.select('How it appears', [['none', 'Just appears'], ['fade', 'Fade'], ['rise', 'Rise'], ['drop', 'Drop'], ['slide', 'Slide'], ['pop', 'Pop'], ['spin', 'Spin'], ['type', 'Typing'], ['wave', 'Floating']], c.anim, (v) => { change(); c.anim = v; seek(c.start); if (!playing) play(); }),
        h('div', { class: 'pair' }, flag('Bold', 'bold'), flag('Shadow', 'shadow'), flag('Outline', 'outline'), flag('Background', 'box'), flag('Fade away', 'leave')), c.outline || c.box ? SC.input('Outline and background', 'input', { type: 'color', value: c.edge }, on('edge')) : '', SC.slider('Seconds on screen', { min: 0.2, max: Math.max(30, c.dur), step: 0.1, value: +c.dur.toFixed(1), ...on('dur') }), h('p', { class: 'hint' }, 'Drag the text on the video to move it'), drop);
      return;
    }
    const m = media.get(c.media), still = m.kind === 'image', seen = k !== 'audio', edits = { change, update: refresh, redraw: () => { refresh(); renderPanel(); } };
    const pick = (label, key, options) => SC.select(label, options, c[key], (v) => { change(); c[key] = v; refresh(); });
    const check = (label, on2, fn) => { const box = h('input', { type: 'checkbox', name: label, checked: on2, onchange: () => { change(); fn(box.checked); refresh(); renderPanel(); } }); return h('label', { class: 'check' }, box, label); };
    const speed = SC.slider('Speed', { min: 0.25, max: 4, step: 0.25, value: c.speed, unit: '×', ...on('speed') }), volume = SC.slider('Volume', { min: 0, max: 100, value: Math.round(c.volume * 100), unit: '%', ...on('volume', (v) => v / 100) });
    const head = [h('h2', {}, k === 'audio' ? 'Sound' : { video: 'Video clip', image: 'Photo clip' }[m.kind]), h('p', { class: 'hint' }, m.name)];
    if (!seen) { panel.replaceChildren(...head, speed, volume, check('Fade in and out', c.fade, (v) => { c.fade = v; }), drop); return; }
    const tabs = [['basics', 'Basics'], ['effects', 'Effects'], ['adjust', 'Colour'], ['look', 'Size']]; if (k === 'main') tabs.push(['cut', 'Transition']);
    if (!tabs.some((x) => x[0] === tab)) tab = 'basics';
    const bar = h('div', { class: 'tabs', role: 'group', 'aria-label': 'Clip options' }, ...tabs.map(([id, name]) => h('button', { type: 'button', 'aria-pressed': String(tab === id), onclick: () => { tab = id; panel.scrollTop = 0; renderPanel(); } }, name)));
    let body = [];
    if (tab === 'basics') {
      const i = P.main.indexOf(c);
      body = [...(still ? [SC.slider('Seconds on screen', { min: 0.2, max: Math.max(30, c.out), step: 0.1, value: +c.out.toFixed(1), ...on('out') })] : [speed, volume]), pick('Picture', 'fit', [['fit', 'Show all of it'], ['fill', 'Fill the frame']]), check('Fade in and out', c.fade, (v) => { c.fade = v; }),
        h('div', { class: 'pair' }, ...(k === 'main' ? [SC.button('Move earlier', () => shift(-1), { disabled: i === 0 }), SC.button('Move later', () => shift(1), { disabled: i === P.main.length - 1 })] : []), SC.button(k === 'main' ? 'Put on top' : 'Back to main', lift), ...(still ? [] : [SC.button('Split off sound', splitSound), ...(k === 'main' ? [SC.button('Freeze frame', freeze)] : [])])), drop];
    } else if (tab === 'effects') {
      const c0 = SC.canvas(180, 120), x = c0.getContext('2d'), src = still ? m.img : (elFor(c).el.readyState >= 2 ? elFor(c).el : m.frames), w = still ? m.w : src === m.frames ? 96 : m.w, hh = still ? m.h : src === m.frames ? 72 : m.h, z = Math.max(180 / w, 120 / hh);
      x.drawImage(src, 0, 0, w, hh, (180 - w * z) / 2, (120 - hh * z) / 2, w * z, hh * z);
      try { body = SC.fx.effectsPanel(c, c0, edits); } catch (e) { body = [h('p', { class: 'hint' }, e.message)]; }
    } else if (tab === 'adjust') body = SC.fx.adjustPanel(c, edits);
    else if (tab === 'look') {
      const key = (k2) => ({ onstart: change, oninput: (v) => { c.key = { ...c.key, [k2]: v }; refresh(); } });
      body = [h('p', { class: 'hint' }, 'Drag the picture on the video to move it'), SC.slider('Size', { min: 5, max: 400, value: c.scale, unit: '%', ...on('scale') }), SC.slider('Angle', { min: -180, max: 180, value: c.turn, unit: '°', ...on('turn') }), SC.slider('Opacity', { min: 0, max: 100, value: c.opacity, unit: '%', ...on('opacity') }),
        pick('Camera move', 'move', [['none', 'Still'], ['in', 'Slow zoom in'], ['out', 'Slow zoom out'], ['left', 'Drift left'], ['right', 'Drift right'], ['up', 'Drift up'], ['down', 'Drift down']]), k === 'over' ? pick('Blend', 'blend', [['source-over', 'Normal'], ['screen', 'Screen'], ['multiply', 'Multiply'], ['overlay', 'Overlay'], ['lighten', 'Lighten'], ['darken', 'Darken'], ['difference', 'Difference'], ['soft-light', 'Soft light']]) : null,
        check('Mirror', c.flip, (v) => { c.flip = v; }), check('Remove a colour (green screen)', c.key.on, (v) => { c.key = { ...c.key, on: v }; }), ...(c.key.on ? [SC.input('Colour to remove', 'input', { type: 'color', value: c.key.colour }, key('colour')), SC.slider('Reach', { min: 1, max: 100, value: c.key.reach, ...key('reach') })] : []),
        SC.button('Reset size and place', () => { change(); Object.assign(c, { scale: 100, x: 0, y: 0, turn: 0, flip: false, opacity: 100, move: 'none' }); refresh(); renderPanel(); })].filter(Boolean);
    } else {
      const i = P.main.indexOf(c);
      body = i === 0 ? [h('p', { class: 'hint' }, 'The first clip has nothing before it. Pick a later clip to add a transition.')] : [h('p', { class: 'hint' }, 'How the clip before turns into this one'), h('div', { class: 'pair' }, ...[['none', 'None'], ...SC.fx.CUTS].map(([id, name]) => SC.button(name, () => { change(); c.cut = id; refresh(); renderPanel(); const p = placed()[i]; if (playing) pause(); seek(p.start); if (id !== 'none') { stopAt = p.start + c.cutLength + 0.2; play(); } }, { 'aria-pressed': String(c.cut === id) }))), SC.slider('Seconds', { min: 0.2, max: 2, step: 0.1, value: c.cutLength, ...on('cutLength') })];
    }
    panel.replaceChildren(...head, bar, ...body);
  }

  /* ---- importing ---- */
  const once = (el, name, ms = 8000) => new Promise((ok, no) => {
    const end = (f, v) => { clearTimeout(timer); el.removeEventListener(name, yes); el.removeEventListener('error', bad); f(v); };
    const yes = () => end(ok), bad = () => end(no, new Error('unsupported')), timer = setTimeout(() => end(no, new Error('timeout')), ms);
    el.addEventListener(name, yes); el.addEventListener('error', bad);
  });
  async function realDuration(el) { /* browser recordings can report Infinity until they are read to the end */
    if (Number.isFinite(el.duration)) return el.duration;
    const wait = once(el, 'seeked'); el.currentTime = 1e7; await wait;
    return Number.isFinite(el.duration) ? el.duration : el.currentTime;
  }
  async function filmstrip(m) {
    const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.preload = 'auto';
    const ready = once(v, 'loadeddata'); v.src = m.url; await ready;
    m.duration = await realDuration(v); m.w = v.videoWidth; m.h = v.videoHeight;
    if (!m.w) throw new Error('no picture');
    const n = clamp(Math.ceil(m.duration), 4, 24), c = SC.canvas(n * 96, 72), x = c.getContext('2d');
    for (let i = 0; i < n; i++) {
      const wait = once(v, 'seeked'); v.currentTime = Math.min((i + 0.5) / n * m.duration, m.duration - 0.01); await wait;
      const s = Math.max(96 / m.w, 72 / m.h); x.save(); x.beginPath(); x.rect(i * 96, 0, 96, 72); x.clip();
      x.drawImage(v, i * 96 + (96 - m.w * s) / 2, (72 - m.h * s) / 2, m.w * s, m.h * s); x.restore();
      if (i === 0) { const f = SC.canvas(96, 72); f.getContext('2d').drawImage(c, 0, 0); m.thumb = f.toDataURL('image/jpeg', 0.7); }
    }
    m.frames = c; v.removeAttribute('src'); v.load();
  }
  async function waveform(m, file) {
    const a = document.createElement('audio'), ready = once(a, 'loadedmetadata'); a.src = m.url; await ready; m.duration = await realDuration(a);
    if (file.size > 60e6) return; /* decoding very large files would use too much memory */
    try {
      const buf = await new OfflineAudioContext(1, 1, 44100).decodeAudioData(await file.arrayBuffer()), d = buf.getChannelData(0), n = 1200, c = SC.canvas(n, 32), x = c.getContext('2d'), step = Math.max(1, Math.floor(d.length / n));
      x.fillStyle = SC.token('--color-accent-2');
      for (let i = 0; i < n; i++) { let p = 0; for (let j = i * step; j < Math.min(d.length, (i + 1) * step); j += 8) p = Math.max(p, Math.abs(d[j])); x.fillRect(i, 16 - p * 15, 1, Math.max(1, p * 30)); }
      m.strip = m.thumb = c.toDataURL();
    } catch { /* the sound still plays without a picture of it */ }
  }
  async function picture(m) {
    m.img = await SC.loadImage(m.url); m.w = m.img.naturalWidth || 1024; m.h = m.img.naturalHeight || 1024; m.duration = Infinity;
    const c = SC.canvas(72 * m.w / m.h, 72); c.getContext('2d').drawImage(m.img, 0, 0, c.width, c.height); m.strip = m.thumb = c.toDataURL();
  }
  async function addFiles(files) {
    const bad = [];
    $('v-import').disabled = $('v-open').disabled = true; $('v-bin-hint').textContent = 'Reading your files…';
    for (const f of files) {
      const kind = f.type.split('/')[0];
      if (!['video', 'image', 'audio'].includes(kind)) { bad.push(f.name); continue; }
      const m = { id: SC.uid(), kind, name: f.name, url: URL.createObjectURL(f) };
      try { await { video: filmstrip, audio: waveform, image: picture }[kind](m, f); media.set(m.id, m); place(m); renderFiles(); }
      catch { URL.revokeObjectURL(m.url); bad.push(f.name); }
    }
    $('v-import').disabled = $('v-open').disabled = false; $('v-bin-hint').textContent = media.size ? 'Click a file to add it again' : 'Videos, photos and music. They stay on your computer.';
    if (bad.length) SC.toast(`Your browser cannot read ${bad.join(', ')}. MP4, WebM, JPG, PNG, MP3 and WAV usually work.`);
  }
  function place(m) {
    change();
    const c = { id: SC.uid(), media: m.id, in: 0, out: m.kind === 'image' ? 3 : m.duration, speed: 1, volume: 1, fade: false };
    if (m.kind === 'audio') P.audio.push({ ...c, start: 0 });
    else P.main.push({ ...c, ...JSON.parse(JSON.stringify(STYLE)), fit: 'fit' });
    sel = c.id; refresh(); renderPanel();
  }
  function renderFiles() {
    $('v-files').replaceChildren(...[...media.values()].map((m) => { const pic = h('span', { class: 'file__pic' }); if (m.thumb) pic.style.backgroundImage = `url(${m.thumb})`; return h('li', {}, h('button', { type: 'button', class: 'file', title: `Add ${m.name} to the timeline`, onclick: () => place(m) }, pic, h('span', { class: 'file__name' }, m.name))); }));
  }

  /* ---- exporting: plays once in real time while the browser records the canvas and the sound ---- */
  const TYPES = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm'];
  function exportDialog() {
    const mime = window.MediaRecorder && TYPES.find((x) => MediaRecorder.isTypeSupported(x));
    if (!mime) { SC.toast('This browser cannot save video. Try the latest Chrome, Edge or Safari.'); return; }
    let px = 720;
    const ext = mime.startsWith('video/mp4') ? 'mp4' : 'webm';
    const d = SC.dialog('Export video', SC.select('Quality', [['720', '720p, smaller file'], ['1080', '1080p, sharper']], '720', (v) => { px = +v; }),
      h('p', { class: 'hint' }, `Takes about as long as the video (${fmt(total())}). Keep this tab open. Saves as ${ext.toUpperCase()}.`),
      h('div', { class: 'dlg__end' }, SC.button('Cancel', () => d.close()), SC.button('Save video', () => record(px, mime, ext), { class: 'btn btn--primary' })));
  }
  async function record(px, mime, ext) {
    pause(); /* also clears any preview stop */
    const bar = h('progress', { max: 1, value: 0, 'aria-label': 'Export progress' });
    const d = SC.dialog('Saving your video', bar, h('p', { class: 'hint' }, 'Keep this tab in front. It pauses if you switch away.'), h('div', { class: 'dlg__end' }, SC.button('Stop', () => job?.cancel())));
    let rec, stream;
    const clear = () => { job = null; if (playing) pause(); stream?.getVideoTracks().forEach((x) => x.stop()); if (monitor) monitor.gain.value = 1; d.oncancel = null; if (d.open) d.close(); sizeCanvas(); requestDraw(); };
    let cancelled = false;
    job = { progress: (v) => { bar.value = v; }, done: () => setTimeout(() => { if (rec?.state !== 'inactive') rec?.stop(); }, 150), cancel: () => { cancelled = true; if (rec && rec.state !== 'inactive') rec.stop(); else clear(); }, hide: () => { if (rec?.state === 'recording') rec.pause(); }, show: () => { if (rec?.state === 'paused') rec.resume(); } };
    d.oncancel = (e) => { e.preventDefault(); job?.cancel(); };
    try {
      await ensureAudio(); monitor.gain.value = 0;
      sizeCanvas(px); t = 0; sync(false);
      const first = active();
      if (first && media.get(first.c.media).kind === 'video') { const { el } = elFor(first.c); for (let i = 0; i < 100 && (el.seeking || el.readyState < 3); i++) await new Promise((r) => setTimeout(r, 50)); }
      if (cancelled) return;
      paint();
      stream = canvas.captureStream(30);
      rec = new MediaRecorder(new MediaStream([...stream.getVideoTracks(), ...tap.stream.getAudioTracks()]), { mimeType: mime, videoBitsPerSecond: px > 720 ? 12e6 : 6e6, audioBitsPerSecond: 160000 });
      const chunks = [];
      rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      rec.onerror = () => { cancelled = true; clear(); SC.toast('The browser stopped recording. Try 720p.'); };
      rec.onstop = () => {
        if (!job) return;
        clear();
        if (cancelled) { SC.toast('Export stopped'); return; }
        SC.download(new Blob(chunks, { type: mime.split(';')[0] }), `scrapcut.${ext}`); dirty = false; SC.toast('Video saved to your downloads');
      };
      rec.start(1000);
      await play();
    } catch (e) { console.error(e); clear(); SC.toast('The video could not be saved in this browser'); }
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { if (job) { job.hide(); pauseAll(); } else if (playing) pause(); }
    else if (job) { last = performance.now(); job.show(); }
  });

  /* ---- controls ---- */
  let grab = null;
  const spot = (e) => { const r = canvas.getBoundingClientRect(); return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]; };
  canvas.addEventListener('pointerdown', (e) => {
    const [x, y] = spot(e), hit = [...P.texts].reverse().find((c) => { const b = boxes.get(c.id); return b && t >= c.start && t < c.start + c.dur && Math.abs(x - c.x) < b.w / 2 + 0.02 && Math.abs(y - c.y) < b.h / 2 + 0.02; });
    if (!hit) {
      const c = find(sel), p = c && [...placed(), ...free(P.over)].find((q) => q.c.id === sel);
      const top = p && trackOf(sel) === 'over' ? p : [...free(P.over)].reverse().find((o) => t >= o.start && t < o.end && Math.abs(x - 0.5 - o.c.x) < o.c.scale / 200 && Math.abs(y - 0.5 - o.c.y) < o.c.scale / 200) || p;
      if (!top || t < top.start || t >= top.end) return;
      select(top.c.id); grab = { id: top.c.id, dx: x - top.c.x, dy: y - top.c.y, moved: false, clip: true }; canvas.setPointerCapture(e.pointerId); return;
    }
    select(hit.id); grab = { id: hit.id, dx: x - hit.x, dy: y - hit.y, moved: false }; canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => { if (!grab) return; const [x, y] = spot(e), c = find(grab.id); if (!grab.moved) { change(); grab.moved = true; } const lo = grab.clip ? -1 : 0; c.x = clamp(x - grab.dx, lo, 1); c.y = clamp(y - grab.dy, lo, 1); requestDraw(); });
  ['pointerup', 'pointercancel'].forEach((n) => canvas.addEventListener(n, () => { grab = null; }));

  const ruleLane = $('v-ruler').querySelector('.lane');
  const scrub = (e) => seek((e.clientX - ruleLane.getBoundingClientRect().left) / pps);
  ruleLane.addEventListener('pointerdown', (e) => { if (playing) pause(); ruleLane.setPointerCapture(e.pointerId); scrub(e); });
  ruleLane.addEventListener('pointermove', (e) => { if (ruleLane.hasPointerCapture(e.pointerId)) scrub(e); });
  ['lane-main', 'lane-over', 'lane-texts', 'lane-audio'].forEach((id) => $(id).addEventListener('pointerdown', (e) => { if (e.target.id === id) { select(null); scrub(e); } }));

  $('v-play').addEventListener('click', () => (playing ? pause() : play()));
  $('v-split').addEventListener('click', split); $('v-text').addEventListener('click', addText); $('v-delete').addEventListener('click', remove);
  $('v-zoom').addEventListener('input', (e) => { pps = +e.target.value; refresh(); follow(); });
  ['v-import', 'v-open'].forEach((id) => $(id).addEventListener('click', () => $('pick-media').click()));
  $('pick-media').addEventListener('change', (e) => { const f = [...e.target.files]; e.target.value = ''; if (f.length) addFiles(f); });
  new ResizeObserver(() => { if (stage.clientWidth) fit(); }).observe(stage);
  refresh(); renderPanel();

  return {
    history, addFiles, exportDialog, remove, split, pause, seek,
    toggle: () => (playing ? pause() : play()), step: (d) => { if (playing) pause(); seek(t + d); },
    has: () => total() > 0, isDirty: () => dirty, busy: () => !!job,
    frame: () => { clean = true; paint(); clean = false; const c = SC.canvas(canvas.width, canvas.height); c.getContext('2d').drawImage(canvas, 0, 0); requestDraw(); return c; },
  };
})();
