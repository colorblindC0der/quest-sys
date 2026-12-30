// Collapsible sections
wireSection('factionsHeader', 'factionsSection', 'Factions');
wireSection('regionsHeader', 'regionsSection', 'Regions');
wireSection('planetsHeader', 'planetsSection', 'Planets');
wireSection('worldHeader', 'worldSection', 'World values');
wireSection('skillsHeader', 'skillsSection', 'Skills');
wireSection('perksHeader', 'perksSection', 'Perks');

// Startup: a board from the URL when there is one, otherwise the local autosave
(async function startup() {
  if (boardCode) {
    renderAll();
    await startBoard(boardCode);
    return;
  }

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
})();
