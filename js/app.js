/* Joins the two editors: tabs, undo, export, drag and drop, shortcuts. */
'use strict';
(() => {
  const { $ } = SC, modes = ['photo', 'video'];
  let mode = 'photo';
  const now = () => SC[mode];

  SC.refreshBar = () => {
    $('undo').disabled = !now().history.past.length; $('redo').disabled = !now().history.future.length;
    $('export').disabled = $('swap').disabled = !now().has();
    $('swap').textContent = mode === 'photo' ? 'Add to video' : 'Edit this frame';
  };
  function go(m) {
    if (SC.video.busy()) return;
    if (m !== 'video') SC.video.pause();
    mode = m;
    modes.forEach((k) => { $(k).hidden = k !== m; $('tab-' + k).setAttribute('aria-selected', String(k === m)); $('tab-' + k).tabIndex = k === m ? 0 : -1; });
    if (location.hash.slice(1) !== m) window.history.replaceState(null, '', '#' + m);
    SC.refreshBar();
  }
  modes.forEach((k) => {
    $('tab-' + k).addEventListener('click', () => go(k));
    $('tab-' + k).addEventListener('keydown', (e) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { const o = modes.find((x) => x !== mode); go(o); $('tab-' + o).focus(); } });
  });
  document.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => { go(b.dataset.go); $('tab-' + b.dataset.go).focus(); }));
  addEventListener('hashchange', () => { const m = location.hash.slice(1); if (modes.includes(m)) go(m); });

  $('undo').addEventListener('click', () => now().history.undo());
  $('redo').addEventListener('click', () => now().history.redo());
  $('export').addEventListener('click', () => now().exportDialog());
  $('swap').addEventListener('click', async () => {
    if (mode === 'photo') {
      const blob = await SC.toBlob(SC.photo.render(), 'image/png');
      go('video'); await SC.video.addFiles([new File([blob], 'Edited photo.png', { type: 'image/png' })]);
    } else { SC.video.pause(); const f = SC.video.frame(); go('photo'); SC.photo.openSource(f, f.width, f.height); }
  });

  addEventListener('dragover', (e) => { e.preventDefault(); $(mode).querySelector('.stage').classList.add('is-drop'); });
  addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.querySelectorAll('.is-drop').forEach((x) => x.classList.remove('is-drop')); });
  addEventListener('drop', (e) => {
    e.preventDefault(); document.querySelectorAll('.is-drop').forEach((x) => x.classList.remove('is-drop'));
    const files = [...e.dataTransfer.files];
    if (!files.length || SC.video.busy()) return;
    if (mode === 'photo' && files.length === 1 && files[0].type.startsWith('image/')) SC.photo.openFile(files[0], SC.photo.has());
    else { go('video'); SC.video.addFiles(files); }
  });

  addEventListener('keydown', (e) => {
    if ($('dlg').open || e.target.closest('textarea, select, input:not([type="range"], [type="checkbox"])')) return;
    const key = e.key.toLowerCase();
    if ((e.metaKey || e.ctrlKey) && key === 'z') { e.preventDefault(); now().history[e.shiftKey ? 'redo' : 'undo'](); return; }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (key === 'delete' || key === 'backspace') { mode === 'photo' ? SC.photo.removeSelected() : SC.video.remove(); return; }
    if (mode !== 'video' || e.target.closest('input, [role="tab"]')) return;
    if (key === ' ' && !e.target.closest('button:not(.clip)')) { e.preventDefault(); SC.video.toggle(); }
    else if (key === 's') SC.video.split();
    else if (key === 'arrowleft' || key === 'arrowright') { e.preventDefault(); SC.video.step((key === 'arrowleft' ? -1 : 1) * (e.shiftKey ? 1 : 1 / 30)); }
  });
  addEventListener('beforeunload', (e) => { if (SC.photo.isDirty() || SC.video.isDirty()) e.preventDefault(); });
  go(modes.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'photo');
})();
