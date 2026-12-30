// ── Import and export ─────────────────────────────
function loadBundle(obj, keepLayout = false) {
  data = emptyBundle();
  data.factions = (obj.factions || []).map(f => ({ name: f.name || '' }));
  data.regions = (obj.regions || []).map(r => ({ name: r.name || '', faction: r.faction || '' }));
  data.planets = (obj.planets || []).map(p => ({
    name: p.name || '', region: p.region || '', description: p.description || '',
    x: Number(p.x) || 0, y: Number(p.y) || 0
  }));
  data.worldVariables = (obj.worldVariables || []).map(v => ({ name: v.name || '', type: v.type || 'float', defaultValue: v.defaultValue ?? 0 }));
  data.quests = (obj.quests || []).map(q => ({
    id: q.id || '', title: q.title || '', description: q.description || '',
    planets: q.planets || [],
    completionEffects: (q.completionEffects || (q.completionEvents || []).map(id => ({
      type: 'trigger_event', text: id, amount: 0, op: ''
    }))).map(effect => ({ ...effect })),
    conditions: q.conditions || [],
    objectives: q.objectives || []
  }));
  data.events = (obj.events || []).map(e => ({ id: e.id || '', title: e.title || '', effects: e.effects || [], elseEffects: e.elseEffects || [], conditions: e.conditions || [] }));
  data.dialogues = obj.dialogues || [];
  dlgIndex = 0;
  dlgModel = null;
  dlgVB = null;
  data.functions = obj.functions || [];
  data.conditionTypes = obj.conditionTypes || [];
  data.effectTypes = obj.effectTypes || [];
  data.skills = (obj.skills || []).map(s => ({ ...s }));
  data.perks = (obj.perks || []).map(p => ({ ...p }));
  if (keepLayout) layout = obj.layout || {};
  else autoLayout();
  sel = null;
  renderAll();
  fitView();
}

function cleanCondition(c) {
  return { type: c.type, name: c.name || '', op: c.op || '', value: Number(c.value) || 0, expected: !!c.expected };
}

function cleanObjective(o) {
  return {
    type: o.type, planet: o.planet || '', cargo: o.cargo || '', quantity: Number(o.quantity) || 0,
    flag: o.flag || '', variable: o.variable || '', op: o.op || '', value: Number(o.value) || 0
  };
}

function cleanEffect(f) {
  return { type: f.type, text: f.text || '', amount: Number(f.amount) || 0, op: f.op || '' };
}

function buildExport() {
  return {
    version: 3,
    factions: data.factions.map(f => ({ name: f.name })),
    regions: data.regions.map(r => ({ name: r.name, faction: r.faction || '' })),
    planets: data.planets.map(p => ({
      name: p.name, region: p.region || '', description: p.description || '',
      x: Number(p.x) || 0, y: Number(p.y) || 0
    })),
    worldVariables: data.worldVariables.map(v => ({ name: v.name, type: v.type, defaultValue: Number(v.defaultValue) || 0 })),
    quests: data.quests.map(q => ({
      id: q.id, title: q.title, description: q.description,
      planets: q.planets,
      completionEvents: q.completionEffects.filter(effect => effect.type === 'trigger_event').map(effect => effect.text),
      completionEffects: q.completionEffects.map(cleanEffect),
      conditions: q.conditions.map(cleanCondition),
      objectives: (q.objectives || []).map(cleanObjective)
    })),
    events: data.events.map(e => ({ id: e.id, title: e.title, effects: e.effects.map(cleanEffect), elseEffects: (e.elseEffects || []).map(cleanEffect), conditions: (e.conditions || []).map(cleanCondition) })),
    dialogues: data.dialogues,
    skills: data.skills,
    perks: data.perks,
    functions: data.functions,
    conditionTypes: data.conditionTypes,
    effectTypes: data.effectTypes,
    layout
  };
}

const AUTOSAVE_KEY = 'questFlowEditor.autosave';
let autosaveReady = false;   // nothing is saved until the startup restore has run
let saveTimer = null;

// Saves right away when the page is closing, so a change made just before a reload isn't lost
function flushSave() {
  if (!autosaveReady) return;
  clearTimeout(saveTimer);
  try { localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(buildExport())); } catch (err) { /* storage full or blocked */ }
}
window.addEventListener('pagehide', flushSave);
window.addEventListener('beforeunload', flushSave);

function scheduleSave() {
  if (!autosaveReady) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(buildExport()));
      setStatus('Autosaved');
    } catch (err) {
      setStatus('Autosave failed: ' + err.message);
    }
  }, 300);
}

function setStatus(msg) { $('#status').textContent = msg; }

$('#btnImport').onclick = () => $('#fileInput').click();
$('#fileInput').onchange = async e => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    loadBundle(JSON.parse(await file.text()));
    scheduleSave();
    setStatus(`Loaded ${file.name}`);
  } catch (err) {
    setStatus('Import failed: ' + err.message);
  }
  e.target.value = '';
};

$('#btnExport').onclick = () => {
  const blob = new Blob([JSON.stringify(buildExport(), null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'quest_bundle.json';
  a.click();
  URL.revokeObjectURL(a.href);
  setStatus('Exported quest_bundle.json');
};

$('#btnFit').onclick = fitView;
$('#btnBox').onclick = () => {
  boxMode = !boxMode;
  $('#btnBox').classList.toggle('on', boxMode);
  setStatus(boxMode ? 'Box select on: drag empty space to select' : 'Box select off');
};
$('#btnMapView').onclick = () => {
  if (dialogueMode) setDialogueView(false);
  mapMode = !mapMode;
  $('#canvas').classList.toggle('hidden', mapMode);
  $('#mapSvg').classList.toggle('hidden', !mapMode);
  $('#btnMapView').textContent = mapMode ? 'Flow view' : 'Map view';
  renderAll();
};
$('#mapSvg').addEventListener('click', e => {
  const g = e.target.closest('.mapPlanet');
  const line = e.target.closest('[data-quest]');
  if (g) { mapSel = g.dataset.name; mapQuest = null; }
  else if (line) { mapQuest = line.dataset.quest; mapSel = null; }
  else { mapSel = null; mapQuest = null; }
  renderMap();
  renderInspector();
});
$('#btnLayout').onclick = () => { autoLayout(); renderAll(); fitView(); scheduleSave(); };
$('#btnAddWorld').onclick = addWorldValue;
$('#btnAddFaction').onclick = addFaction;
$('#btnAddRegion').onclick = addRegion;
$('#btnAddPlanet').onclick = addPlanet;
