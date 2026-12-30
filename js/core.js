// ── Constants ─────────────────────────────────────
const NW = 200, NH = 64;
const EFFECT_TYPES = ['add_quest','give_money','trigger_map_change','trigger_dialogue','trigger_event','execute_event_id','set_world_flag','change_world_value'];
const COND_TYPES = ['world_value','flag','min_credits','quest_completed'];
const OPS = ['=','!=','>','<','>=','<='];
const WORLD_TYPES = ['float','int','flag'];
const WORLD_OPS = ['set','add','subtract','multiply','divide'];
const OBJ_TYPES = ['reach_planet','deliver_cargo','set_flag','compare_value'];
const CARGO_NAMES = ['Wheat','Drugs','Weaponry','Natural Gas'];

// ── State ─────────────────────────────────────────
let data = emptyBundle();
let layout = {};
let sel = null;             // { type:'node', id } or { type:'edge', key }
let view = { x: 40, y: 40, k: 1 };
let drag = null;
let boxMode = false;     // when on, dragging empty space selects instead of panning
let multiSel = new Set();   // node ids selected together (Shift-click, Shift-drag, or Ctrl+A)
let mapMode = false;
let mapSel = null;      // planet name selected on the map
let mapQuest = null;    // quest id selected on the map (through its line or arrows)
let dialogueMode = false;
let dlgIndex = 0;
let dlgModel = null;    // parsed copy of the selected dialogue, or null
let dlgError = null;    // parse error message, if the source can't be shown as blocks
let dlgSel = null;      // selected block label in the dialogue graph
let dlgScript = false;  // show the script text instead of the flowchart
let dlgVB = null;       // the flowchart's visible area, in its own coordinates
let dlgVBFor = null;    // which dialogue dlgVB belongs to

// Fold state is kept by object reference, so it isn't exported
const collapsedWorld = new WeakSet();
const collapsedPlanets = new WeakSet();

const $ = s => document.querySelector(s);
const svgNS = 'http://www.w3.org/2000/svg';
const svgRoot = $('#canvas'), viewportG = $('#viewport'), edgesG = $('#edges'), nodesG = $('#nodes'), tempG = $('#temp');

function emptyBundle() {
  return {
    version: 3, factions: [], regions: [], planets: [],
    worldVariables: [], quests: [], events: [],
    dialogues: [], functions: [], conditionTypes: [], effectTypes: [],
    skills: [], perks: []
  };
}

// ── DOM helpers ───────────────────────────────────
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) {
    if (kid === null || kid === undefined || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

function svgEl(tag, attrs = {}, text) {
  const el = document.createElementNS(svgNS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  if (text !== undefined) el.textContent = text;
  return el;
}

function field(label, control) {
  return h('label', { class: 'field' }, h('span', {}, label), control);
}

function textInput(value, onChange, evt = 'input') {
  const i = h('input', { type: 'text', value: value ?? '' });
  i.addEventListener(evt, e => { onChange(e.target.value); afterEdit(); });
  return i;
}

function textareaInput(value, onChange) {
  const t = h('textarea', {}, value ?? '');
  t.addEventListener('input', e => { onChange(e.target.value); afterEdit(); });
  return t;
}

function numberInput(value, onChange) {
  const i = h('input', { type: 'number', step: 'any', value: value ?? 0 });
  i.addEventListener('input', e => { onChange(Number(e.target.value) || 0); afterEdit(); });
  return i;
}

function select(options, value, onChange, structural = false) {
  const str = String(value ?? '');
  if (!options.some(([v]) => String(v) === str)) options = [...options, [str, str === '' ? '(none)' : str + ' (missing)']];
  const s = h('select', {}, options.map(([v, l]) => h('option', { value: v }, l)));
  s.value = str;
  s.addEventListener('change', e => {
    onChange(e.target.value);
    if (structural) afterStructure(); else afterEdit();
  });
  return s;
}

function isFlagName(name) {
  const v = data.worldVariables.find(x => x.name === name);
  return !!v && v.type === 'flag';
}

// Flags show set / not set rather than a number. onChange receives 1 or 0.
function flagStateSelect(current, onChange) {
  return select([['1', 'set'], ['0', 'not set']], Number(current) >= 0.5 ? '1' : '0', v => onChange(Number(v)));
}

function worldSelect(current, onChange) {
  return select(data.worldVariables.map(v => [v.name, v.name]), current, onChange);
}
function questSelect(current, onChange) {
  return select(data.quests.map(q => [q.id, q.id]), current, onChange);
}
function eventSelect(current, onChange) {
  return select(data.events.map(e => [e.id, e.id]), current, onChange);
}
function regionSelect(current, onChange) {
  return select([['', '(none)'], ...data.regions.map(r => [r.name, r.name])], current, onChange);
}
function factionSelect(current, onChange) {
  return select([['', '(none)'], ...data.factions.map(f => [f.name, f.name])], current, onChange);
}

function wireSection(headerId, sectionId, title) {
  const header = $('#' + headerId);
  header.onclick = () => {
    const collapsed = $('#' + sectionId).classList.toggle('hidden');
    header.textContent = (collapsed ? '▸ ' : '▾ ') + title;
  };
}

// ── Lookups ───────────────────────────────────────
function allNodes() {
  return [
    ...data.quests.map(q => ({ id: 'q:' + q.id, kind: 'quest', ref: q })),
    ...data.events.map(e => ({ id: 'e:' + e.id, kind: 'event', ref: e })),
    ...data.worldVariables.filter(v => v.type === 'flag').map(v => ({ id: 'f:' + v.name, kind: 'flag', ref: v }))
  ];
}

function nodeById(id) { return allNodes().find(n => n.id === id); }
function questById(id) { return data.quests.find(q => q.id === id); }
function eventById(id) { return data.events.find(e => e.id === id); }
function planetByName(name) { return data.planets.find(p => p.name === name); }
function regionByName(name) { return data.regions.find(r => r.name === name); }

function pos(id) {
  if (!layout[id]) {
    const kind = id[0] === 'q' ? 'quest' : id[0] === 'f' ? 'flag' : 'event';
    const count = allNodes().filter(n => n.kind === kind && layout[n.id]).length;
    const x = kind === 'event' ? 60 : kind === 'quest' ? 520 : 290;
    layout[id] = { x, y: 60 + count * 110 };
  }
  return layout[id];
}

function flagName(eventId, questId) {
  const clean = s => s.replace(/[^A-Za-z0-9_]/g, '_');
  return `ev_${clean(eventId)}_q_${clean(questId)}`;
}

function ensureFlag(name) {
  if (!data.worldVariables.some(v => v.name === name))
    data.worldVariables.push({ name, type: 'flag', defaultValue: 0 });
}

// ── Edges, derived from the data ──────────────────
// Event -> Event : trigger_event effect on the source event
// Event -> Quest : set_world_flag effect on the event, and a flag condition on the quest with the same name
// Quest -> Event : the event id in the quest's completionEvents
function deriveEdges() {
  const edges = [];
  for (const e of data.events) {
    for (const [list, branch] of [[e.effects || [], undefined], [e.elseEffects || [], 'else']]) {
      for (const f of list) {
        if (f.type === 'trigger_event' && eventById(f.text))
          edges.push({ kind: 'ev-ev', from: 'e:' + e.id, to: 'e:' + f.text, branch });
        if (f.type === 'set_world_flag' && nodeById('f:' + f.text))
          edges.push({ kind: 'ev-f', from: 'e:' + e.id, to: 'f:' + f.text, branch });
      }
    }
    for (const c of e.conditions || [])
      if (c.type === 'flag' && nodeById('f:' + c.name))
        edges.push({ kind: 'f-e', from: 'f:' + c.name, to: 'e:' + e.id });
  }
  for (const q of data.quests) {
    for (const c of q.conditions || [])
      if (c.type === 'flag' && nodeById('f:' + c.name))
        edges.push({ kind: 'f-q', from: 'f:' + c.name, to: 'q:' + q.id });
    for (const c of q.conditions || [])
      if (c.type === 'quest_completed' && questById(c.name))
        edges.push({ kind: 'q-q', from: 'q:' + c.name, to: 'q:' + q.id, expected: !!c.expected });
    for (const f of q.completionEffects || []) {
      if (f.type === 'trigger_event' && eventById(f.text))
        edges.push({ kind: 'q-e', from: 'q:' + q.id, to: 'e:' + f.text });
      if (f.type === 'set_world_flag' && nodeById('f:' + f.text))
        edges.push({ kind: 'q-f', from: 'q:' + q.id, to: 'f:' + f.text });
    }
  }
  for (const e of data.events)
    for (const c of e.conditions || [])
      if (c.type === 'quest_completed' && questById(c.name) &&
          (!questById(c.name).completionEffects.some(f => f.type === 'trigger_event' && f.text === e.id) || !c.expected))
        edges.push({ kind: 'q-e', from: 'q:' + c.name, to: 'e:' + e.id, expected: !!c.expected });
  return edges;
}

function edgeKey(e) { return [e.kind, e.from, e.to, e.flag || '', e.branch || '', e.expected ?? ''].join('|'); }

function describeEdge(e) {
  const a = e.from.slice(2), b = e.to.slice(2);
  const prefix = e.branch === 'else' ? 'If conditions fail, ' : '';
  if (e.kind === 'ev-ev') return `${prefix}event ${a} triggers event ${b}.`;
  if (e.kind === 'ev-f') return `${prefix}event ${a} sets flag ${b}.`;
  if (e.kind === 'q-f') return `Quest ${a} sets flag ${b} on completion.`;
  if (e.kind === 'f-e') return `Flag ${a} gates event ${b}.`;
  if (e.kind === 'f-q') return `Flag ${a} is required by quest ${b}.`;
  if (e.kind === 'q-q') return `Quest ${a} must be ${e.expected ? 'completed' : 'incomplete'} before quest ${b}.`;
  if (e.kind === 'q-e' && e.expected !== undefined)
    return `Event ${b} requires quest ${a} to be ${e.expected ? 'completed' : 'incomplete'}.`;
  return `Quest ${a} triggers event ${b} on completion.`;
}

function completedFlagName(questId) {
  return `completed_${questId}`;
}

function completionEffectLabel(effect) {
  if (effect.type === 'trigger_event') return `Event ${effect.text}`;
  if (effect.type === 'set_world_flag') return `Flag ${effect.text}`;
  return effect.type.replace(/_/g, ' ');
}

function nodeHeight(node) {
  return node && node.kind === 'quest' ? NH + 36 : NH;
}

// ── Link creation and removal ─────────────────────
function createLink(fromId, toId, branch) {
  const a = nodeById(fromId), b = nodeById(toId);
  if (!a || !b) return;

  if (branch === 'else') {
    if (a.kind !== 'event' || !(b.kind === 'event' || b.kind === 'flag'))
      return setStatus('Else links go from a condition block to an event or flag.');
    a.ref.elseEffects ||= [];
    if (b.kind === 'event') {
      if (!a.ref.elseEffects.some(f => f.type === 'trigger_event' && f.text === b.ref.id))
        a.ref.elseEffects.push({ type: 'trigger_event', text: b.ref.id, amount: 0, op: '' });
    } else {
      const name = b.ref.name;
      if (!a.ref.elseEffects.some(f => f.type === 'set_world_flag' && f.text === name))
        a.ref.elseEffects.push({ type: 'set_world_flag', text: name, amount: 1, op: '' });
    }
    afterStructure();
    return;
  }

  const allowed = {
    'event>event': 1, 'event>flag': 1, 'event>quest': 1,
    'flag>quest': 1, 'flag>event': 1, 'quest>event': 1,
    'quest>quest': 1, 'quest>flag': 1
  };
  if (!allowed[a.kind + '>' + b.kind]) return setStatus(`${a.kind} cannot link to ${b.kind}.`);

  if (a.kind === 'event' && b.kind === 'event') {
    if (!a.ref.effects.some(f => f.type === 'trigger_event' && f.text === b.ref.id))
      a.ref.effects.push({ type: 'trigger_event', text: b.ref.id, amount: 0, op: '' });
  } else if (a.kind === 'event' && b.kind === 'flag') {
    const name = b.ref.name;
    if (!a.ref.effects.some(f => f.type === 'set_world_flag' && f.text === name))
      a.ref.effects.push({ type: 'set_world_flag', text: name, amount: 1, op: '' });
  } else if (a.kind === 'event' && b.kind === 'quest') {
    // Creates the flag that links them, so the arrow runs event → flag → quest
    const name = flagName(a.ref.id, b.ref.id);
    ensureFlag(name);
    if (!a.ref.effects.some(f => f.type === 'set_world_flag' && f.text === name))
      a.ref.effects.push({ type: 'set_world_flag', text: name, amount: 1, op: '' });
    if (!b.ref.conditions.some(c => c.type === 'flag' && c.name === name))
      b.ref.conditions.push({ type: 'flag', name, expected: true, op: '', value: 0 });
  } else if (a.kind === 'flag' && b.kind === 'quest') {
    const name = a.ref.name;
    if (!b.ref.conditions.some(c => c.type === 'flag' && c.name === name))
      b.ref.conditions.push({ type: 'flag', name, expected: true, op: '', value: 0 });
  } else if (a.kind === 'flag' && b.kind === 'event') {
    const name = a.ref.name;
    b.ref.conditions ||= [];
    if (!b.ref.conditions.some(c => c.type === 'flag' && c.name === name))
      b.ref.conditions.push({ type: 'flag', name, expected: true, op: '', value: 0 });
  } else if (a.kind === 'quest' && b.kind === 'event') {
    a.ref.completionEffects ||= [];
    if (!a.ref.completionEffects.some(f => f.type === 'trigger_event' && f.text === b.ref.id))
      a.ref.completionEffects.push({ type: 'trigger_event', text: b.ref.id, amount: 0, op: '' });
  } else if (a.kind === 'quest' && b.kind === 'quest') {
    if (a.ref.id === b.ref.id) return setStatus('A quest cannot gate itself.');
    const condition = b.ref.conditions.find(c => c.type === 'quest_completed' && c.name === a.ref.id);
    if (condition) condition.expected = true;
    else
      b.ref.conditions.push({ type: 'quest_completed', name: a.ref.id, expected: true, op: '', value: 0 });
  } else if (a.kind === 'quest' && b.kind === 'flag') {
    a.ref.completionEffects ||= [];
    if (!a.ref.completionEffects.some(f => f.type === 'set_world_flag' && f.text === b.ref.name))
      a.ref.completionEffects.push({ type: 'set_world_flag', text: b.ref.name, amount: 1, op: '' });
  } else {
    return setStatus(`${a.kind} cannot link to ${b.kind}.`);
  }
  afterStructure();
}

function removeLink(edge) {
  const a = edge.from.slice(2), b = edge.to.slice(2);
  const pick = list => (edge.branch === 'else')
    ? { list: (list.elseEffects || []), key: 'elseEffects' }
    : { list: list.effects, key: 'effects' };

  if (edge.kind === 'ev-ev' || edge.kind === 'ev-f') {
    const ev = eventById(a);
    const { key } = pick(ev);
    const type = edge.kind === 'ev-ev' ? 'trigger_event' : 'set_world_flag';
    ev[key] = ev[key].filter(f => !(f.type === type && f.text === b));
  } else if (edge.kind === 'f-e') {
    const ev = eventById(b);
    ev.conditions = ev.conditions.filter(c => !(c.type === 'flag' && c.name === a));
  } else if (edge.kind === 'f-q') {
    const q = questById(b);
    q.conditions = q.conditions.filter(c => !(c.type === 'flag' && c.name === a));
  } else if (edge.kind === 'q-q') {
    const q = questById(b);
    q.conditions = q.conditions.filter(c => !(c.type === 'quest_completed' && c.name === a));
  } else if (edge.kind === 'q-f') {
    const q = questById(a);
    q.completionEffects = q.completionEffects.filter(f => !(f.type === 'set_world_flag' && f.text === b));
  } else if (edge.kind === 'q-e') {
    if (edge.expected !== undefined) {
      const event = eventById(b);
      if (event) event.conditions = event.conditions.filter(c => !(c.type === 'quest_completed' && c.name === a));
    } else {
      const q = questById(a);
      q.completionEffects = q.completionEffects.filter(f => !(f.type === 'trigger_event' && f.text === b));
    }
  } else {
    return;
  }
}

// ── Node creation, removal ────────────────────────
function createNode(kind, at = null) {
  const id = prompt(`${kind === 'quest' ? 'Quest' : 'Event'} id (letters, digits, underscores):`);
  if (!id) return;
  if (!/^[A-Za-z0-9_]+$/.test(id)) return setStatus('Invalid id.');
  if (nodeById((kind === 'quest' ? 'q:' : 'e:') + id)) return setStatus('That id already exists.');

  if (kind === 'quest') data.quests.push({ id, title: id, description: '', planets: [], completionEffects: [], conditions: [] });
  else data.events.push({ id, title: id, effects: [], elseEffects: [], conditions: [] });

  if (at) layout[(kind === 'quest' ? 'q:' : 'e:') + id] = { x: at.x, y: at.y };
  sel = { type: 'node', id: (kind === 'quest' ? 'q:' : 'e:') + id };
  afterStructure();
}

function removeNode(n) {
  if (n.kind === 'flag') {
    const name = n.ref.name;
    data.worldVariables = data.worldVariables.filter(v => v !== n.ref);
    for (const e of data.events) {
      e.effects = e.effects.filter(f => !(f.type === 'set_world_flag' && f.text === name));
      e.elseEffects = (e.elseEffects || []).filter(f => !(f.type === 'set_world_flag' && f.text === name));
      e.conditions = (e.conditions || []).filter(c => !(c.type === 'flag' && c.name === name));
    }
    for (const q of data.quests) {
      q.conditions = q.conditions.filter(c => !(c.type === 'flag' && c.name === name));
      q.completionEffects = q.completionEffects.filter(f => !(f.type === 'set_world_flag' && f.text === name));
    }
  } else if (n.kind === 'event') {
    const id = n.ref.id;
    data.events = data.events.filter(e => e.id !== id);
    for (const e of data.events) {
      e.effects = e.effects.filter(f => !(f.type === 'trigger_event' && f.text === id));
      e.elseEffects = (e.elseEffects || []).filter(f => !(f.type === 'trigger_event' && f.text === id));
    }
    for (const q of data.quests) q.completionEffects = q.completionEffects.filter(f => !(f.type === 'trigger_event' && f.text === id));
  } else {
    const id = n.ref.id;
    data.quests = data.quests.filter(q => q.id !== id);
    for (const q of data.quests) q.conditions = q.conditions.filter(c => !(c.type === 'quest_completed' && c.name === id));
    for (const e of data.events) e.conditions = e.conditions.filter(c => !(c.type === 'quest_completed' && c.name === id));
  }
  delete layout[n.id];
}

function deleteSelection() {
  if (multiSel.size) {
    const nodes = [...multiSel].map(id => nodeById(id)).filter(Boolean);
    if (!nodes.length || !confirm(`Delete ${nodes.length} selected item(s)?`)) return;
    for (const n of nodes) removeNode(n);
    multiSel.clear();
    sel = null;
    afterStructure();
    return;
  }
  if (!sel) return;
  if (sel.type === 'edge') {
    const edge = deriveEdges().find(x => edgeKey(x) === sel.key);
    if (edge) removeLink(edge);
    sel = null;
    afterStructure();
  } else {
    const n = nodeById(sel.id);
    const label = n.kind === 'flag' ? n.ref.name : n.ref.id;
    if (!n || !confirm(`Delete ${n.kind} "${label}"?`)) return;
    removeNode(n);
    sel = null;
    afterStructure();
  }
}

// ── Renaming with reference updates ───────────────
function renameWorldRefs(oldName, newName) {
  if (!oldName || oldName === newName) return;
  for (const q of data.quests) {
    for (const c of q.conditions)
      if ((c.type === 'flag' || c.type === 'world_value') && c.name === oldName) c.name = newName;
    for (const o of q.objectives || []) {
      if (o.type === 'set_flag' && o.flag === oldName) o.flag = newName;
      if (o.type === 'compare_value' && o.variable === oldName) o.variable = newName;
    }
  }
  for (const e of data.events) {
    for (const f of [...e.effects, ...(e.elseEffects || [])])
      if ((f.type === 'set_world_flag' || f.type === 'change_world_value') && f.text === oldName) f.text = newName;
    for (const c of e.conditions || [])
      if ((c.type === 'flag' || c.type === 'world_value') && c.name === oldName) c.name = newName;
  }
}

function renameRegionRefs(oldName, newName) {
  for (const p of data.planets) if (p.region === oldName) p.region = newName;
}

function renameFactionRefs(oldName, newName) {
  for (const r of data.regions) if (r.faction === oldName) r.faction = newName;
}

function renamePlanetRefs(oldName, newName) {
  for (const q of data.quests) {
    q.planets = q.planets.map(p => p === oldName ? newName : p);
    for (const o of q.objectives || []) if (o.planet === oldName) o.planet = newName;
  }
}

function namedInUse(name) {
  const planetRefs = data.quests.filter(q => q.planets.includes(name)).length;
  return planetRefs;
}

// ── Adding world values, factions, regions, planets ──
function uniqueName(list, name) { return !list.some(x => x.name === name); }

function addWorldValue() {
  const name = prompt('World value name:');
  if (!name) return;
  if (!/^[A-Za-z0-9_.]+$/.test(name)) return setStatus('Invalid name.');
  if (!uniqueName(data.worldVariables, name)) return setStatus('That name already exists.');
  data.worldVariables.push({ name, type: 'float', defaultValue: 0 });
  afterStructure();
}

function addFaction() {
  const name = prompt('Faction name:');
  if (!name) return;
  if (!uniqueName(data.factions, name)) return setStatus('That faction already exists.');
  data.factions.push({ name });
  afterStructure();
}

function addRegion() {
  const name = prompt('Region name:');
  if (!name) return;
  if (!uniqueName(data.regions, name)) return setStatus('That region already exists.');
  data.regions.push({ name, faction: '' });
  afterStructure();
}

function addPlanet() {
  const name = prompt('Planet name:');
  if (!name) return;
  if (!uniqueName(data.planets, name)) return setStatus('That planet already exists.');
  data.planets.push({ name, region: '', description: '', x: 0, y: 0 });
  afterStructure();
}
