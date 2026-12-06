// ── Collapsible sections ──────────────────────────
wireSection('factionsHeader', 'factionsSection', 'Factions');
wireSection('regionsHeader', 'regionsSection', 'Regions');
wireSection('planetsHeader', 'planetsSection', 'Planets');
wireSection('worldHeader', 'worldSection', 'World values');

// ── Start ─────────────────────────────────────────
// Nothing is saved until the stored state has loaded. If it fails to load, the saved copy is
// left alone rather than being overwritten by an empty editor.
try {
  const saved = localStorage.getItem(AUTOSAVE_KEY);
  if (saved) {
    loadBundle(JSON.parse(saved), true);
    setStatus('Restored autosave');
  } else {
    renderAll();
    setStatus('Import a quest_bundle.json, or start with + Quest / + Event.');
  }
  autosaveReady = true;
} catch (err) {
  renderAll();
  setStatus('Could not restore autosave, so changes are not being saved: ' + err.message);
}


// Board code from the URL, shown in the header with copy controls
(function showBoardCode() {
  const code = new URLSearchParams(window.location.search).get('board');
  if (!code) return;
  const info = document.querySelector('#boardInfo');
  document.querySelector('#boardCode').textContent = code;
  info.hidden = false;
  document.querySelector('#copyBoardCode').onclick = () =>
    navigator.clipboard.writeText(code).then(() => setStatus('Code copied.'));
  document.querySelector('#copyBoardLink').onclick = () =>
    navigator.clipboard.writeText(window.location.href).then(() => setStatus('Link copied.'));
})();
