// ── Rendering ─────────────────────────────────────
function renderAll() {
  renderGraph();
  renderMap();
  renderDialogue();
  renderProblems();
  renderFactions();
  renderRegions();
  renderPlanets();
  renderWorld();
  renderSkills();
  renderPerks();
  renderInspector();
  updatePlanetDatalist();
  scheduleSave();
}
function renderGraph() { renderEdges(); renderNodes(); applyView(); }
function afterEdit() { renderGraph(); renderProblems(); scheduleSave(); }
function afterStructure() { renderAll(); }

function applyView() {
  viewportG.setAttribute('transform', `translate(${view.x},${view.y}) scale(${view.k})`);
}

function edgePath(fromId, toId, fromBottom = false) {
  // Normal links leave the right port; else links leave the bottom port of a condition block
  const a = pos(fromId), b = pos(toId);
  const aHeight = nodeHeight(nodeById(fromId)), bHeight = nodeHeight(nodeById(toId));
  const x1 = fromBottom ? a.x + NW / 2 : a.x + NW;
  const y1 = fromBottom ? a.y + aHeight : a.y + aHeight / 2;
  const x2 = b.x, y2 = b.y + bHeight / 2;
  const dx = Math.max(60, Math.abs(x2 - x1) / 2);
  const dy = fromBottom ? Math.max(60, Math.abs(y2 - y1) / 2) : 0;
  return `M${x1},${y1} C${x1},${y1 + dy} ${x2 - dx},${y2} ${x2},${y2}`;
}

function renderEdges() {
  edgesG.innerHTML = '';
  for (const e of deriveEdges()) {
    if (!nodeById(e.from) || !nodeById(e.to)) continue;
    const d = edgePath(e.from, e.to, e.branch === 'else');
    const key = edgeKey(e);
    const isSel = sel && sel.type === 'edge' && sel.key === key;
    const g = svgEl('g', { class: `edge ${e.kind}${e.branch ? ' else' : ''}${isSel ? ' sel' : ''}` });
    g.append(svgEl('path', { d, class: 'hit', 'data-key': key }));
    g.append(svgEl('path', { d, class: 'line', 'marker-end': `url(#m-${e.kind})` }));
    edgesG.append(g);
  }
}

// Quests are rounded rectangles. Events are hexagons.
function nodeBody(kind, gate = false, height = NH) {
  if (kind === 'event' && gate) {
    const c = 12;
    const pts = [[c, 0], [NW - c, 0], [NW, c], [NW, height - c], [NW - c, height], [c, height], [0, height - c], [0, c]]
      .map(p => p.join(',')).join(' ');
    return svgEl('polygon', { points: pts, class: 'body' });
  }
  if (kind === 'event') {
    const pts = [[16, 0], [NW - 16, 0], [NW, height / 2], [NW - 16, height], [16, height], [0, height / 2]]
      .map(p => p.join(',')).join(' ');
    return svgEl('polygon', { points: pts, class: 'body' });
  }
  if (kind === 'flag') {
    const pts = [[NW / 2, 0], [NW, NH / 2], [NW / 2, NH], [0, NH / 2]].map(p => p.join(',')).join(' ');
    return svgEl('polygon', { points: pts, class: 'body' });
  }
  return svgEl('rect', { width: NW, height, rx: 8, class: 'body' });
}

function renderNodes() {
  nodesG.innerHTML = '';
  for (const n of allNodes()) {
    const p = pos(n.id);
    const height = nodeHeight(n);
    const isSel = (sel && sel.type === 'node' && sel.id === n.id) || multiSel.has(n.id);
    const isFlag = n.kind === 'flag';
    const title = isFlag ? n.ref.name : (n.ref.title || n.ref.id);
    const sub = isFlag ? 'FLAG' : (n.kind === 'quest' ? 'QUEST · ' : 'EVENT · ') + n.ref.id;
    const ox = isFlag ? NW / 2 : (n.kind === 'event' ? 22 : 12);
    const anchor = isFlag ? 'middle' : 'start';
    const g = svgEl('g', {
      class: `node ${n.kind}${isSel ? ' sel' : ''}`,
      transform: `translate(${p.x},${p.y})`,
      'data-id': n.id
    });
    g.append(nodeBody(n.kind, n.kind === 'event' && (n.ref.conditions || []).length > 0, height));
    g.append(svgEl('text', { x: ox, y: isFlag ? 26 : 24, class: 'title', 'text-anchor': anchor }, trunc(title, isFlag ? 18 : 24)));
    g.append(svgEl('text', { x: ox, y: isFlag ? 44 : 46, class: 'sub', 'text-anchor': anchor }, sub));
    if (n.kind === 'quest') {
      const effects = n.ref.completionEffects || [];
      const summary = effects.map(completionEffectLabel).join(', ') || '(none)';
      g.append(svgEl('text', { x: 12, y: 68, class: 'sub' },
        `Completed flag: ${trunc(completedFlagName(n.ref.id), 21)}`));
      g.append(svgEl('text', { x: 12, y: 88, class: 'sub' },
        `On complete: ${trunc(summary, 24)}`));
    }
    g.append(svgEl('circle', { cx: 0, cy: height / 2, r: 7, class: 'port in' }));
    g.append(svgEl('circle', { cx: NW, cy: height / 2, r: 7, class: 'port out', 'data-port': n.id }));
    if (n.kind === 'event' && (n.ref.conditions || []).length)
      g.append(svgEl('circle', { cx: NW / 2, cy: height, r: 7, class: 'port else', 'data-else-port': n.id }));
    nodesG.append(g);
  }
}

function trunc(s, n) { return s.length > n ? s.slice(0, n - 1) + '…' : s; }

function problems() {
  const out = [];
  const worldNames = new Set(data.worldVariables.map(v => v.name));
  const qIds = new Set(data.quests.map(q => q.id));
  const eIds = new Set(data.events.map(e => e.id));
  const pNames = new Set(data.planets.map(p => p.name));
  const rNames = new Set(data.regions.map(r => r.name));
  const fNames = new Set(data.factions.map(f => f.name));

  const dupes = (list, kind) => {
    const seen = new Set();
    for (const x of list) {
      if (seen.has(x)) out.push(`Duplicate ${kind} "${x}".`);
      seen.add(x);
    }
  };
  dupes(data.factions.map(f => f.name), 'faction');
  dupes(data.regions.map(r => r.name), 'region');
  dupes(data.planets.map(p => p.name), 'planet');

  for (const r of data.regions)
    if (r.faction && !fNames.has(r.faction)) out.push(`Region ${r.name}: unknown faction "${r.faction}".`);
  for (const p of data.planets)
    if (p.region && !rNames.has(p.region)) out.push(`Planet ${p.name}: unknown region "${p.region}".`);

  const seenQ = new Set();
  for (const q of data.quests) {
    if (!q.id) out.push('A quest has no id.');
    if (seenQ.has(q.id)) out.push(`Duplicate quest id "${q.id}".`);
    seenQ.add(q.id);
    for (const p of q.planets) if (!pNames.has(p)) out.push(`Quest ${q.id}: unknown planet "${p}".`);
    for (const c of q.conditions) {
      if ((c.type === 'flag' || c.type === 'world_value') && !worldNames.has(c.name))
        out.push(`Quest ${q.id}: unknown world value "${c.name}".`);
      if (c.type === 'quest_completed' && !qIds.has(c.name))
        out.push(`Quest ${q.id}: completion condition uses unknown quest "${c.name}".`);
    }
    for (const f of q.completionEffects || []) {
      if (f.type === 'trigger_event' && !eIds.has(f.text))
        out.push(`Quest ${q.id}: completion triggers unknown event "${f.text}".`);
      if (f.type === 'set_world_flag' && !worldNames.has(f.text))
        out.push(`Quest ${q.id}: completion sets unknown world value "${f.text}".`);
    }
    for (const o of q.objectives || []) {
      if (o.planet !== undefined && o.planet && !pNames.has(o.planet)) out.push(`Quest ${q.id}: objective uses unknown planet "${o.planet}".`);
      if (o.type === 'set_flag' && !worldNames.has(o.flag)) out.push(`Quest ${q.id}: objective uses unknown flag "${o.flag}".`);
      if (o.type === 'compare_value' && !worldNames.has(o.variable)) out.push(`Quest ${q.id}: objective uses unknown variable "${o.variable}".`);
    }
  }

  const seenE = new Set();
  for (const e of data.events) {
    if (!e.id) out.push('An event has no id.');
    if (seenE.has(e.id)) out.push(`Duplicate event id "${e.id}".`);
    seenE.add(e.id);
    for (const f of e.effects) {
      if (f.type === 'trigger_event' && !eIds.has(f.text)) out.push(`Event ${e.id}: triggers unknown event "${f.text}".`);
      if (f.type === 'set_world_flag' && !worldNames.has(f.text)) out.push(`Event ${e.id}: sets unknown world value "${f.text}".`);
      if (f.type === 'add_quest' && !qIds.has(f.text)) out.push(`Event ${e.id}: adds unknown quest "${f.text}".`);
      if (f.type === 'change_world_value' && !worldNames.has(f.text)) out.push(`Event ${e.id}: changes unknown world value "${f.text}".`);
    }
    for (const c of e.conditions || []) {
      if ((c.type === 'flag' || c.type === 'world_value') && !worldNames.has(c.name))
        out.push(`Event ${e.id}: condition uses unknown world value "${c.name}".`);
      if (c.type === 'quest_completed' && !qIds.has(c.name))
        out.push(`Event ${e.id}: completion condition uses unknown quest "${c.name}".`);
    }
  }
  return out;
}

function renderProblems() {
  const box = $('#problems');
  box.innerHTML = '';
  const list = problems();
  if (!list.length) box.append(h('div', { class: 'muted' }, 'No problems.'));
  for (const p of list) box.append(h('div', { class: 'problem' }, p));
}

// ── Inspector ─────────────────────────────────────
function renderInspector() {
  const box = $('#inspector');
  box.innerHTML = '';

  if (dialogueMode) { renderDlgInspector(); return; }

  if (mapMode && mapQuest) {
    const q = questById(mapQuest);
    if (q) { box.append(questInspector(q)); return; }
  }

  if (mapMode) {
    const p = mapSel ? planetByName(mapSel) : null;
    box.append(p ? planetInspector(p) : h('p', { class: 'muted' }, 'Select a planet on the map to see its quests.'));
    return;
  }

  if (!sel && multiSel.size) {
    box.append(h('h2', {}, `${multiSel.size} selected`),
      h('p', { class: 'muted' }, 'Drag any selected item to move them together. Shift-click adds or removes items. Ctrl+A selects everything. Press Delete to remove them.'),
      h('button', { class: 'danger', onclick: () => deleteSelection() }, `Delete ${multiSel.size} item(s)`));
    return;
  }

  if (!sel) {
    box.append(h('p', { class: 'muted' },
      'Select a quest, event, or flag. Drag from the right port of one node to the left port of another to link them. ' +
      'Events set flags, flags gate quests, and quests and events trigger events. Click a line and press Delete to remove a link.'));
    return;
  }

  if (sel.type === 'edge') {
    const edge = deriveEdges().find(x => edgeKey(x) === sel.key);
    if (!edge) { box.append(h('p', { class: 'muted' }, 'This link no longer exists.')); return; }
    box.append(h('h2', {}, 'Link'), h('p', {}, describeEdge(edge)),
      h('button', { class: 'danger', onclick: () => deleteSelection() }, 'Remove link'));
    return;
  }

  const n = nodeById(sel.id);
  if (!n) return;
  const body = n.kind === 'quest' ? questInspector(n.ref)
             : n.kind === 'event' ? eventInspector(n.ref)
             : flagInspector(n.ref);
  box.append(body);
  box.append(h('button', { class: 'danger', onclick: () => deleteSelection() }, `Delete ${n.kind}`));
}

function flagInspector(v) {
  return h('div', {},
    h('h2', {}, 'Flag'),
    field('Name (read-only)', h('input', { type: 'text', value: v.name, disabled: true })),
    h('p', { class: 'muted' }, 'Events that set this flag point into it. Quests that require it take an arrow out of it.'),
    h('h3', {}, 'Links'),
    linkSummary('f:' + v.name)
  );
}

function createFlag(at = null) {
  const name = prompt('Flag name (letters, digits, underscores):');
  if (!name) return;
  if (!/^[A-Za-z0-9_]+$/.test(name)) return setStatus('Invalid name.');
  if (data.worldVariables.some(v => v.name === name)) return setStatus('That world value already exists.');
  data.worldVariables.push({ name, type: 'flag', defaultValue: 0 });
  if (at) layout['f:' + name] = { x: at.x, y: at.y };
  sel = { type: 'node', id: 'f:' + name };
  afterStructure();
}

function planetsInput(q) {
  const input = textInput((q.planets || []).join(', '),
    v => { q.planets = v.split(',').map(s => s.trim()).filter(Boolean); });
  input.setAttribute('list', 'planetNames');
  return input;
}

function questInspector(q) {
  return h('div', {},
    h('h2', {}, 'Quest'),
    field('Id (read-only)', h('input', { type: 'text', value: q.id, disabled: true })),
    field('Title', textInput(q.title, v => { q.title = v; })),
    field('Description', textareaInput(q.description, v => { q.description = v; })),
    field('Planets (comma separated, empty = any)', planetsInput(q)),
    h('h3', {}, 'Conditions'),
    ...q.conditions.map((c, i) => conditionRow(q, c, i)),
    h('button', { onclick: () => { q.conditions.push({ type: 'min_credits', name: '', op: '', value: 0, expected: false }); afterStructure(); } }, '+ Condition'),
    h('h3', {}, 'Objectives (in order)'),
    ...(q.objectives || []).map((o, i) => objectiveRow(q, o, i)),
    h('button', { onclick: () => { (q.objectives ||= []).push({ type: 'reach_planet', planet: '' }); afterStructure(); } }, '+ Objective'),
    h('h3', {}, 'Completion flag'),
    h('div', { class: 'link' }, completedFlagName(q.id)),
    h('div', { class: 'muted' }, 'This built-in flag is not a chart node. Connect from this quest to gate another block on completion.'),
    h('h3', {}, 'Completion effects'),
    ...(q.completionEffects || []).map((effect, i) => effectRow(q, effect, i, q.completionEffects)),
    h('button', { onclick: () => { q.completionEffects.push({ type: 'give_money', text: '', amount: 0, op: '' }); afterStructure(); } }, '+ Effect'),
    h('h3', {}, 'Links'),
    linkSummary(`q:${q.id}`)
  );
}

function objectiveRow(q, o, i) {
  const remove = () => { q.objectives.splice(i, 1); afterStructure(); };
  const typeSel = select(OBJ_TYPES.map(t => [t, t]), o.type, v => { o.type = v; }, true);
  const head = h('div', { class: 'condHead' },
    h('span', {}, `Objective ${i + 1}`),
    h('button', { class: 'x', onclick: remove }, '×'));

  let body;
  if (o.type === 'reach_planet') {
    body = field('Planet', planetSelect(o.planet, v => { o.planet = v; }));
  } else if (o.type === 'deliver_cargo') {
    body = h('div', { class: 'condBody' },
      field('Planet', planetSelect(o.planet, v => { o.planet = v; })),
      h('div', { class: 'row' },
        field('Cargo', select(CARGO_NAMES.map(c => [c, c]), o.cargo, v => { o.cargo = v; })),
        field('Quantity', numberInput(o.quantity, v => { o.quantity = v; }))));
  } else if (o.type === 'set_flag') {
    const flags = data.worldVariables.filter(v => v.type === 'flag').map(v => [v.name, v.name]);
    body = field('Flag set', select(flags, o.flag, v => { o.flag = v; }));
  } else {
    const vars = data.worldVariables.filter(v => v.type !== 'flag').map(v => [v.name, v.name]);
    body = h('div', { class: 'condBody' },
      field('Variable', select(vars, o.variable, v => { o.variable = v; })),
      h('div', { class: 'row' },
        field('Operator', select(OPS.map(x => [x, x]), o.op || '>=', v => { o.op = v; })),
        field('Value', numberInput(o.value, v => { o.value = v; }))));
  }

  return h('div', { class: 'condBlock obj' }, head, field('Type', typeSel), body);
}

function planetSelect(current, onChange) {
  return select(data.planets.map(p => [p.name, p.name]), current, onChange);
}

function eventInspector(e) {
  e.conditions ||= [];
  e.elseEffects ||= [];
  return h('div', {},
    h('h2', {}, e.conditions.length ? 'Condition block' : 'Event'),
    field('Id (read-only)', h('input', { type: 'text', value: e.id, disabled: true })),
    field('Title', textInput(e.title, v => { e.title = v; })),
    h('h3', {}, 'Conditions (all must pass; none = always runs)'),
    ...e.conditions.map((c, i) => conditionRow(e, c, i)),
    h('button', { onclick: () => { e.conditions.push({ type: 'flag', name: '', op: '', value: 0, expected: true }); afterStructure(); } }, '+ Condition'),
    h('h3', {}, 'Effects (when conditions pass)'),
    ...e.effects.map((f, i) => effectRow(e, f, i, e.effects)),
    h('button', { onclick: () => { e.effects.push({ type: 'give_money', text: '', amount: 0 }); afterStructure(); } }, '+ Effect'),
    h('h3', {}, 'Else effects (when a condition fails)'),
    ...e.elseEffects.map((f, i) => effectRow(e, f, i, e.elseEffects)),
    h('button', { onclick: () => { e.elseEffects.push({ type: 'give_money', text: '', amount: 0 }); afterStructure(); } }, '+ Else effect'),
    h('h3', {}, 'Links'),
    linkSummary(`e:${e.id}`)
  );
}

function conditionRow(owner, c, i) {
  const remove = () => { owner.conditions.splice(i, 1); afterStructure(); };
  const typeSel = select([
    ['flag', 'Flag'], ['world_value', 'Variable'], ['min_credits', 'Credits'], ['quest_completed', 'Quest completed']
  ], c.type, v => { c.type = v; }, true);

  const head = h('div', { class: 'condHead' },
    h('span', {}, `Condition ${i + 1}`),
    h('button', { class: 'x', onclick: remove }, '×'));

  let kind = '', body;

  if (c.type === 'flag') {
    kind = 'flag';
    const flags = data.worldVariables.filter(v => v.type === 'flag').map(v => [v.name, v.name]);
    body = h('div', { class: 'condBody' },
      field('Flag', select(flags, c.name, v => { c.name = v; })),
      field('State', select([['true', 'is set'], ['false', 'is not set']], String(!!c.expected),
        v => { c.expected = v === 'true'; })));
  } else if (c.type === 'world_value') {
    kind = 'var';
    const vars = data.worldVariables.filter(v => v.type !== 'flag').map(v => [v.name, v.name]);
    body = h('div', { class: 'condBody' },
      field('Variable', select(vars, c.name, v => { c.name = v; })),
      h('div', { class: 'row' },
        field('Operator', select(OPS.map(o => [o, o]), c.op || '>=', v => { c.op = v; })),
        field('Value', numberInput(c.value, v => { c.value = v; }))));
  } else if (c.type === 'quest_completed') {
    kind = 'quest';
    body = h('div', { class: 'condBody' },
      field('Quest', questSelect(c.name, v => { c.name = v; })),
      field('State', select([['true', 'is completed'], ['false', 'is not completed']], String(!!c.expected),
        v => { c.expected = v === 'true'; })));
  } else {
    kind = 'credits';
    body = h('div', { class: 'condBody' },
      field('Credits at least', numberInput(c.value, v => { c.value = v; })));
  }

  return h('div', { class: `condBlock ${kind}` },
    head,
    field('Type', typeSel),
    body);
}

function effectRow(ev, f, i, list = ev.effects) {
  const typeSel = select(EFFECT_TYPES.map(t => [t, t]), f.type, v => { f.type = v; }, true);
  const del = h('button', { class: 'x', onclick: () => { list.splice(i, 1); afterStructure(); } }, '×');

  if (f.type === 'change_world_value' && isFlagName(f.text)) {
    f.op = 'set';
    return h('div', { class: 'row' }, typeSel,
      worldSelect(f.text, v => { f.text = v; }),
      flagStateSelect(f.amount, v => { f.amount = v; }),
      del);
  }

  if (f.type === 'change_world_value') {
    return h('div', { class: 'row' }, typeSel,
      worldSelect(f.text, v => { f.text = v; }),
      select(WORLD_OPS.map(o => [o, o]), f.op || 'set', v => { f.op = v; }),
      numberInput(f.amount, v => { f.amount = v; }),
      del);
  }

  let body;
  if (f.type === 'give_money') body = numberInput(f.amount, v => { f.amount = v; });
  else if (f.type === 'set_world_flag') body = worldSelect(f.text, v => { f.text = v; });
  else if (f.type === 'trigger_event') body = eventSelect(f.text, v => { f.text = v; });
  else if (f.type === 'add_quest') body = questSelect(f.text, v => { f.text = v; });
  else body = textInput(f.text, v => { f.text = v; });

  return h('div', { class: 'row' }, typeSel, body, del);
}

function linkSummary(nodeId) {
  const edges = deriveEdges().filter(e => e.from === nodeId || e.to === nodeId);
  if (!edges.length) return h('div', { class: 'muted' }, 'No links yet.');
  return h('div', {}, edges.map(e => h('div', { class: 'link' }, describeEdge(e))));
}

// ── Input: pan, zoom, drag, link, select ──────────
function toWorld(e) {
  const r = svgRoot.getBoundingClientRect();
  return { x: (e.clientX - r.left - view.x) / view.k, y: (e.clientY - r.top - view.y) / view.k };
}

function selectItem(s) {
  sel = s;
  renderGraph();
  renderInspector();
}

svgRoot.addEventListener('pointerdown', e => {
  if (e.button === 1 || e.button === 2) {
    // Middle or right button: pan the view. A right-click without movement opens the menu on release.
    drag = { type: 'pan', sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y, moved: false, aux: true };
    return;
  }
  if (e.button !== 0) return;
  startLongPress(e);
  const w = toWorld(e);
  const elsePort = e.target.closest('.port.else');
  const port = e.target.closest('.port.out');
  const nodeEl = e.target.closest('.node');
  const hit = e.target.closest('.hit');

  if (elsePort) { drag = { type: 'link', from: elsePort.dataset.elsePort, branch: 'else' }; return; }
  if (port) { drag = { type: 'link', from: port.dataset.port }; return; }
  if (nodeEl) {
    const id = nodeEl.dataset.id;
    if (e.shiftKey || e.ctrlKey || e.metaKey) {
      if (multiSel.has(id)) multiSel.delete(id); else multiSel.add(id);
      sel = null;
      renderAll();
      return;
    }
    if (!multiSel.has(id)) multiSel.clear();
    const group = multiSel.has(id) ? [...multiSel] : [id];
    const starts = Object.fromEntries(group.map(g => [g, { ...pos(g) }]));
    drag = { type: 'node', id, starts, startW: w, moved: false };
    if (group.length === 1) selectItem({ type: 'node', id });
    else { sel = null; renderGraph(); renderInspector(); }
    return;
  }
  if (hit) { multiSel.clear(); selectItem({ type: 'edge', key: hit.dataset.key }); return; }

  if (e.shiftKey || boxMode) {
    drag = { type: 'marquee', start: w };
    svgRoot.setPointerCapture?.(e.pointerId);
    return;
  }

  drag = { type: 'pan', sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y };
  multiSel.clear();
  if (sel) selectItem(null); else renderGraph();
});

window.addEventListener('pointermove', e => {
  if (!drag) return;
  if (drag.type === 'pan') {
    if (Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) > 4) drag.moved = true;
    view.x = drag.vx + (e.clientX - drag.sx);
    view.y = drag.vy + (e.clientY - drag.sy);
    applyView();
  } else if (drag.type === 'marquee') {
    const w = toWorld(e);
    tempG.innerHTML = '';
    tempG.append(svgEl('rect', {
      x: Math.min(drag.start.x, w.x), y: Math.min(drag.start.y, w.y),
      width: Math.abs(w.x - drag.start.x), height: Math.abs(w.y - drag.start.y), class: 'marquee'
    }));
  } else if (drag.type === 'node') {
    const w = toWorld(e);
    const dx = w.x - drag.startW.x, dy = w.y - drag.startW.y;
    for (const [gid, p0] of Object.entries(drag.starts)) layout[gid] = { x: p0.x + dx, y: p0.y + dy };
    drag.moved = true;
    renderGraph();
  } else if (drag.type === 'link') {
    const a = pos(drag.from);
    const w = toWorld(e);
    tempG.innerHTML = '';
    const sx = drag.branch ? a.x + NW / 2 : a.x + NW;
    const sy = drag.branch ? a.y + NH : a.y + NH / 2;
    tempG.append(svgEl('path', { d: `M${sx},${sy} L${w.x},${w.y}`, class: 'temp' }));
  }
});

window.addEventListener('pointerup', e => {
  const d = drag;
  drag = null;
  if (!d) return;
  if (d.aux && !d.moved) openFlowMenu(e.clientX, e.clientY);
  if (d.type === 'link') {
    tempG.innerHTML = '';
    const target = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('.node');
    if (target && target.dataset.id !== d.from) createLink(d.from, target.dataset.id, d.branch);
  } else if (d.type === 'marquee') {
    tempG.innerHTML = '';
    const w = toWorld(e);
    const x0 = Math.min(d.start.x, w.x), x1 = Math.max(d.start.x, w.x);
    const y0 = Math.min(d.start.y, w.y), y1 = Math.max(d.start.y, w.y);
    // A plain Shift-click without movement selects nothing new
    const moved = (x1 - x0) > 4 || (y1 - y0) > 4;
    if (moved) {
      for (const n of allNodes()) {
        const p = pos(n.id);
        if (p.x < x1 && p.x + NW > x0 && p.y < y1 && p.y + nodeHeight(n) > y0) multiSel.add(n.id);
      }
    }
    sel = null;
    setStatus(`${multiSel.size} selected`);
    renderAll();
  } else if (d.type === 'node' && d.moved) {
    afterEdit();
  }
});

window.addEventListener('pointercancel', () => { drag = null; tempG.innerHTML = ''; });

svgRoot.addEventListener('wheel', e => {
  e.preventDefault();
  const r = svgRoot.getBoundingClientRect();
  const mx = e.clientX - r.left, my = e.clientY - r.top;
  const f = e.deltaY < 0 ? 1.1 : 1 / 1.1;
  const nk = Math.min(2.5, Math.max(0.3, view.k * f));
  view.x = mx - (mx - view.x) * (nk / view.k);
  view.y = my - (my - view.y) * (nk / view.k);
  view.k = nk;
  applyView();
}, { passive: false });

function openFlowMenu(clientX, clientY) {
  const w = toWorld({ clientX, clientY });
  showCtxMenu(clientX, clientY, [
    { label: 'New quest here', action: () => createNode('quest', w) },
    { label: 'New event here', action: () => createNode('event', w) },
    { label: 'New flag here', action: () => createFlag(w) },
    { label: 'Auto-layout', action: () => { autoLayout(); renderAll(); fitView(); } },
    { label: 'Fit view', action: fitView }
  ]);
}

svgRoot.addEventListener('contextmenu', e => {
  e.preventDefault();
  // Real right-clicks open the menu on release (so a right-drag can pan). A long press on touch
  // sends a synthetic contextmenu event, which opens it here.
  if (!e.isTrusted) openFlowMenu(e.clientX, e.clientY);
});

svgRoot.addEventListener('mousedown', e => { if (e.button === 1) e.preventDefault(); });

window.addEventListener('keydown', e => {
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a' && $('#canvas') && !$('#canvas').classList.contains('hidden')) {
    e.preventDefault();
    multiSel.clear();
    allNodes().forEach(n => multiSel.add(n.id));
    sel = null;
    renderAll();
    return;
  }
  if (e.key === 'Escape' && (multiSel.size || sel)) {
    multiSel.clear();
    sel = null;
    renderAll();
    return;
  }
  if ((e.key === 'Delete' || e.key === 'Backspace') && (sel || multiSel.size)) deleteSelection();
});

function fitView() {
  const ns = allNodes();
  const r = svgRoot.getBoundingClientRect();
  if (!ns.length) { view = { x: 40, y: 40, k: 1 }; applyView(); return; }
  const minX = Math.min(...ns.map(n => pos(n.id).x)), maxX = Math.max(...ns.map(n => pos(n.id).x)) + NW;
  const minY = Math.min(...ns.map(n => pos(n.id).y)), maxY = Math.max(...ns.map(n => pos(n.id).y + nodeHeight(n)));
  const k = Math.max(0.3, Math.min(1.5, (r.width - 80) / (maxX - minX), (r.height - 80) / (maxY - minY)));
  view.k = k;
  view.x = (r.width - (maxX - minX) * k) / 2 - minX * k;
  view.y = (r.height - (maxY - minY) * k) / 2 - minY * k;
  applyView();
}

// ── Map view ──────────────────────────────────────
const MAP_PALETTE = ['#5fd3e6', '#e6b44a', '#7ee08a', '#d58cff', '#ff9ad5', '#f08a5d', '#9fc4e4', '#c3e88d'];

function regionColor(name) {
  let hash = 0;
  for (const c of name || '') hash = (hash * 31 + c.charCodeAt(0)) | 0;
  return `hsl(${Math.abs(hash) % 360} 60% 62%)`;
}

function renderMap() {
  const mapSvg = $('#mapSvg');
  mapSvg.innerHTML = '';
  if (!mapMode) return;

  if (!data.planets.length) {
    mapSvg.append(svgEl('text', { x: 20, y: 40, class: 'sub' }, 'No planets yet. Add them in the Planets list.'));
    return;
  }

  const xs = data.planets.map(p => p.x), ys = data.planets.map(p => p.y);
  const pad = 60;
  const minX = Math.min(...xs) - pad, maxX = Math.max(...xs) + pad;
  const minY = Math.min(...ys) - pad, maxY = Math.max(...ys) + pad;
  mapSvg.setAttribute('viewBox', `${minX} ${minY} ${maxX - minX} ${maxY - minY}`);
  const r = Math.max(maxX - minX, maxY - minY) / 90;

  // Game Y increases upward, screen Y increases downward, so flip Y within the map bounds
  const flip = y => minY + maxY - y;
  const at = name => {
    const p = data.planets.find(x => x.name === name);
    return p ? { ...p, y: flip(p.y) } : undefined;
  };

  // Quests: a line through each quest's planets, in the order listed
  data.quests.forEach((q, qi) => {
    const pts = q.planets.map(at).filter(Boolean);
    if (pts.length < 2) return;
    mapSvg.append(svgEl('polyline', {
      points: pts.map(p => `${p.x},${p.y}`).join(' '),
      fill: 'none', stroke: 'transparent', 'stroke-width': r * 1.2, 'data-quest': q.id
    }));
    const selected = (mapSel && q.planets.includes(mapSel)) || mapQuest === q.id;
    const dim = (mapSel || mapQuest) && !selected;
    mapSvg.append(svgEl('polyline', {
      points: pts.map(p => `${p.x},${p.y}`).join(' '),
      fill: 'none',
      stroke: MAP_PALETTE[qi % MAP_PALETTE.length],
      'stroke-width': selected ? r * 0.5 : r * 0.2,
      opacity: dim ? 0.08 : (selected ? 0.95 : 0.35)
    }));
  });

  // Objective arrows: from each planet a quest is offered at, to the planet of each objective.
  // A marker per quest colour gives each arrow its own arrowhead.
  const defs = svgEl('defs', {});
  data.quests.forEach((q, qi) => {
    const marker = svgEl('marker', {
      id: `mapArrow-${qi}`, viewBox: '0 0 10 10', refX: 9, refY: 5,
      markerWidth: r * 2, markerHeight: r * 2, orient: 'auto', markerUnits: 'userSpaceOnUse'
    });
    marker.append(svgEl('path', { d: 'M0,0 L10,5 L0,10 z', fill: MAP_PALETTE[qi % MAP_PALETTE.length] }));
    defs.append(marker);
  });
  mapSvg.append(defs);

  data.quests.forEach((q, qi) => {
    const color = MAP_PALETTE[qi % MAP_PALETTE.length];
    const related = (mapSel && (q.planets.includes(mapSel) || (q.objectives || []).some(o => o.planet === mapSel)))
      || mapQuest === q.id;
    const dim = (mapSel || mapQuest) && !related;
    for (const o of q.objectives || []) {
      const target = at(o.planet);
      if (!target) continue;
      for (const offerName of q.planets) {
        const from = at(offerName);
        if (!from || from.name === target.name) continue;
        const dx = target.x - from.x, dy = target.y - from.y;
        const len = Math.hypot(dx, dy) || 1;
        // Stop short of the target so the arrowhead sits beside its marker
        const tx = target.x - (dx / len) * r * 2, ty = target.y - (dy / len) * r * 2;
        mapSvg.append(svgEl('line', {
          x1: from.x, y1: from.y, x2: target.x, y2: target.y,
          stroke: 'transparent', 'stroke-width': r * 1.2, 'data-quest': q.id
        }));
        mapSvg.append(svgEl('line', {
          x1: from.x, y1: from.y, x2: tx, y2: ty,
          stroke: color,
          'stroke-width': r * 0.3,
          opacity: dim ? 0.05 : (related ? 0.9 : 0.4),
          'marker-end': `url(#mapArrow-${qi})`
        }));
      }
    }
  });

  // Planets: coloured by region, labelled
  for (const p of data.planets.map(x => at(x.name))) {
    const isSel = p.name === mapSel;
    const g = svgEl('g', { class: 'mapPlanet', 'data-name': p.name, style: 'cursor:pointer' });
    g.append(svgEl('circle', {
      cx: p.x, cy: p.y,
      r: isSel ? r * 1.4 : r,
      fill: regionColor(p.region),
      stroke: isSel ? '#ffffff' : '#07111d',
      'stroke-width': r * 0.25
    }));
    g.append(svgEl('text', {
      x: p.x, y: p.y - r * 1.8,
      'text-anchor': 'middle', fill: '#dfeeff', 'font-size': r * 1.1
    }, p.name));
    mapSvg.append(g);
  }
}

// Switch to the flow view and select a node
function showInFlow(nodeId) {
  if (dialogueMode) { dialogueMode = false; $('#btnDialogue').textContent = 'Dialogue view'; }
  mapMode = false;
  $('#canvas').classList.remove('hidden');
  $('#mapSvg').classList.add('hidden');
  $('#btnMapView').textContent = 'Map view';
  sel = { type: 'node', id: nodeId };
  renderAll();
}

function planetInspector(p) {
  const quests = data.quests.filter(q => q.planets.includes(p.name));
  return h('div', {},
    h('h2', {}, p.name),
    field('Region', h('input', { type: 'text', value: p.region || '(none)', disabled: true })),
    field('Description', textareaInput(p.description, v => { p.description = v; })),
    h('h3', {}, `Quests here (${quests.length})`),
    quests.length
      ? quests.map(q => h('button', { class: 'linkBtn', onclick: () => showInFlow(`q:${q.id}`) },
          `${q.title} · ${q.planets.length} planets`))
      : h('div', { class: 'muted' }, 'None.'),
    h('p', { class: 'muted' }, 'Lines show each quest through its planets, in the order listed. Click a planet to highlight its quests.')
  );
}

// Returns the edges without the ones that close a loop
function withoutBackEdges(ids, edges) {
  const outgoing = {};
  ids.forEach(id => { outgoing[id] = []; });
  edges.forEach(e => { if (outgoing[e.from]) outgoing[e.from].push(e); });

  const state = {};
  const back = new Set();
  const visit = id => {
    state[id] = 1;
    for (const e of outgoing[id] || []) {
      if (state[e.to] === 1) back.add(e);
      else if (!state[e.to]) visit(e.to);
    }
    state[id] = 2;
  };
  ids.forEach(id => { if (!state[id]) visit(id); });
  return edges.filter(e => !back.has(e));
}

// ── Auto-layout ───────────────────────────────────
// Left to right by trigger depth: a node sits one column right of its furthest-back input.
// Rows within a column are ordered by the average row of each node's inputs, to reduce crossings.
// A node takes the row of one of its inputs when that row is free in its column.
// When it isn't, it takes the nearest free row above or below, so siblings fan out on both sides.
function autoLayout() {
  const ids = allNodes().map(n => n.id);
  const edges = deriveEdges();

  // Loops (for example a probation that re-runs a gate) would push nodes into ever-later columns,
  // so their back-links are ignored for layout. The links are still drawn.
  const dagEdges = withoutBackEdges(ids, edges);

  const depth = {};
  ids.forEach(id => { depth[id] = 0; });
  for (let i = 0; i < ids.length; i++) {
    let changed = false;
    for (const e of dagEdges) {
      if (depth[e.from] + 1 > depth[e.to]) { depth[e.to] = depth[e.from] + 1; changed = true; }
    }
    if (!changed) break;
  }

  const parents = {};
  dagEdges.forEach(e => { (parents[e.to] ||= []).push(e.from); });

  const columns = {};
  ids.forEach(id => { (columns[depth[id]] ||= []).push(id); });

  const rowOf = {};
  const next = {};
  Object.keys(columns).map(Number).sort((a, b) => a - b).forEach(d => {
    const score = id => {
      const ps = (parents[id] || []).filter(p => p in rowOf);
      return ps.length ? ps.reduce((sum, p) => sum + rowOf[p], 0) / ps.length : 1e9;
    };
    const sorted = columns[d].sort((a, b) => score(a) - score(b) || ids.indexOf(a) - ids.indexOf(b));
    const used = new Set();
    sorted.forEach(id => {
      // Prefer the row of an input, so the node lines up with something feeding it
      const inputRows = (parents[id] || []).filter(p => p in rowOf).map(p => rowOf[p]);
      // Try the input rows first, then the rows just above and below them, so siblings
      // spread out on both sides of their trigger. Rows can be negative; they are shifted at the end.
      const base = inputRows.length ? inputRows[0] : 0;
      const candidates = [...inputRows, base];
      for (let k = 1; candidates.length < 64; k++) candidates.push(base + k, base - k);
      const row = candidates.find(r => !used.has(r));
      used.add(row);
      rowOf[id] = row;
      next[id] = { x: 60 + d * 260, y: 60 + row * 100 };
    });
  });

  // Shift so the highest row sits at the top of the chart
  // Rows that no node uses are dropped, so there are no gaps around condition blocks.
  // Rows keep their relative order, so nodes still line up with their inputs.
  const usedRows = [...new Set(Object.values(rowOf))].sort((a, b) => a - b);
  const rank = Object.fromEntries(usedRows.map((r, i) => [r, i]));
  Object.keys(next).forEach(id => { next[id].y = 60 + rank[rowOf[id]] * 100; });

  layout = { ...Object.fromEntries(Object.entries(layout).filter(([k]) => k.startsWith('d:'))), ...next };
}
