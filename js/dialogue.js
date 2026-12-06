// ── Dialogue editor ───────────────────────────────
// Reads and writes the same text format as DialogueParser.cs, so saved scripts run unchanged.
const DLG_TYPES = [['line', 'Line'], ['ev', 'Event'], ['set', 'Set'], ['queue', 'Queue'],
                   ['goto', 'Goto'], ['cond', 'Condition'], ['choice', 'Choice'], ['end', 'End']];

function pushLine(block, raw) {
  const colon = raw.indexOf(':');
  if (colon > 0 && colon <= 40)
    block.items.push({ type: 'line', speaker: raw.slice(0, colon).trim(), text: raw.slice(colon + 1).trim() });
  else
    block.items.push({ type: 'line', speaker: '', text: raw });
}

function parseDialogue(src) {
  const model = { characters: [], blocks: [{ label: '', items: [] }] };
  let section = '', block = model.blocks[0], pendingChoice = null;
  const lines = (src || '').replace(/\r/g, '').split('\n');

  for (let n = 0; n < lines.length; n++) {
    const raw = lines[n].trim();
    if (!raw || raw.startsWith('#')) continue;

    if (raw.startsWith('[') && raw.endsWith(']')) {
      section = raw.slice(1, -1).toLowerCase();
      pendingChoice = null;
      continue;
    }

    if (section === 'characters') {
      const eq = raw.indexOf('=');
      if (eq < 0) throw new Error(`Line ${n + 1}: expected "Id = Name, portrait:id".`);
      const parts = raw.slice(eq + 1).split(',');
      const portrait = parts.slice(1).map(p => p.trim()).find(p => p.toLowerCase().startsWith('portrait:'));
      model.characters.push({ id: raw.slice(0, eq).trim(), name: parts[0].trim(), portrait: portrait ? portrait.slice(9).trim() : '' });
      continue;
    }

    if (raw.startsWith(':')) {
      block = { label: raw.slice(1).trim(), items: [] };
      model.blocks.push(block);
      pendingChoice = null;
      continue;
    }

    if (pendingChoice && raw.startsWith('"')) {
      const m = raw.match(/^"(.*)"\s*->\s*(\w+)\s*$/);
      if (!m) throw new Error(`Line ${n + 1}: bad choice syntax "${raw}".`);
      pendingChoice.options.push({ text: m[1], label: m[2] });
      continue;
    }
    pendingChoice = null;

    // A condition's operator can contain < or >, so match its fixed shape directly
    const condM = raw.match(/^<Cond=([^,]*),([^,]*),([^,>]*)>,(.*)$/i);
    const cmd = condM
      ? ['', 'Cond', `${condM[1]},${condM[2]},${condM[3]}`, condM[4]]
      : raw.match(/^<(\w+)(?:=(.*?))?>(.*)$/);
    if (cmd) {
      const name = cmd[1].toLowerCase(), arg = (cmd[2] ?? '').trim(), rest = cmd[3].trim();
      if (name === 'ch') block.items.push({ type: 'ch', id: arg });
      else if (name === 'ev') block.items.push({ type: 'ev', id: arg });
      else if (name === 'set') {
        const [v, val] = arg.split(',');
        block.items.push({ type: 'set', name: (v || '').trim(), value: Number(val) || 0 });
      }
      else if (name === 'queue') block.items.push({ type: 'queue', label: arg });
      else if (name === 'goto') block.items.push({ type: 'goto', label: arg });
      else if (name === 'cond') {
        const parts = arg.split(',').map(x => x.trim());
        const tail = rest.replace(/^,/, '').split(',').map(x => x.trim());
        if (parts.length !== 3 || tail.length !== 2)
          throw new Error(`Line ${n + 1}: condition must be <Cond=var,op,value>,trueLabel,falseLabel.`);
        block.items.push({ type: 'cond', name: parts[0], op: parts[1], value: Number(parts[2]) || 0, t: tail[0], f: tail[1] });
      }
      else if (name === 'choice') {
        const item = { type: 'choice', options: [] };
        block.items.push(item);
        pendingChoice = item;
      }
      else if (name === 'end') block.items.push({ type: 'end' });
      else throw new Error(`Line ${n + 1}: unknown command <${cmd[1]}>.`);

      // Text after a command (other than a condition's tail) is a dialogue line, as in the game
      if (name !== 'cond' && rest) pushLine(block, rest);
      continue;
    }

    pushLine(block, raw);
  }

  // The parser starts with an unlabelled block for anything before the first label.
  // If nothing landed there, drop it so the first labelled block isn't duplicated.
  if (model.blocks.length > 1 && model.blocks[0].label === '' && !model.blocks[0].items.length)
    model.blocks.shift();

  return model;
}

function itemText(it) {
  switch (it.type) {
    case 'line': return it.speaker ? `${it.speaker}: ${it.text}` : it.text;
    case 'ch': return `<Ch=${it.id}>`;
    case 'ev': return `<Ev=${it.id}>`;
    case 'set': return `<Set=${it.name},${it.value}>`;
    case 'queue': return `<Queue=${it.label}>`;
    case 'goto': return `<Goto=${it.label}>`;
    case 'cond': return `<Cond=${it.name},${it.op},${it.value}>,${it.t},${it.f}`;
    case 'choice': return ['<Choice>', ...it.options.map(o => `"${o.text}" -> ${o.label}`)].join('\n');
    case 'end': return '<End>';
  }
  return '';
}

function serializeDialogue(m) {
  const out = [];
  if (m.characters.length) {
    out.push('[characters]');
    for (const c of m.characters) out.push(`${c.id} = ${c.name}${c.portrait ? ', portrait:' + c.portrait : ''}`);
    out.push('', '[sequences]');
  }
  for (const b of m.blocks) {
    if (!b.items.length && !b.label) continue;
    if (b.label) out.push(`:${b.label}`);
    for (const it of b.items) out.push(itemText(it));
    out.push('');
  }
  return out.join('\n').replace(/\n+$/, '\n');
}

function currentDialogue() { return data.dialogues[dlgIndex] || null; }

// Switching views re-reads the script, so text edits made in script view show in the flowchart
function toggleScript() {
  dlgScript = !dlgScript;
  dlgModel = null;
  renderAll();
}

function ensureDlgModel() {
  const d = currentDialogue();
  if (!d) { dlgModel = null; dlgError = null; return; }
  if (dlgModel && dlgModel.index === dlgIndex) return;
  try {
    dlgModel = parseDialogue(d.source);
    dlgModel.index = dlgIndex;
    dlgError = null;
  } catch (err) {
    dlgModel = null;
    dlgError = err.message;
  }
}

// A block may hold only one flow item: continue, goto, condition, choice, or end.
const DLG_FLOW = ['queue', 'goto', 'cond', 'choice', 'end'];
const isFlow = it => DLG_FLOW.includes(it.type);

function canAddFlow(block, except = null) {
  const others = block.items.filter(it => it !== except && isFlow(it));
  if (others.length) {
    setStatus('A block can hold only one of continue, goto, condition, choice, or end. Remove the existing one first.');
    return false;
  }
  return true;
}

// Flow items go last within their block. Nothing is deleted here.
function settleItemOrder() {
  if (!dlgModel) return;
  for (const b of dlgModel.blocks) {
    const plain = b.items.filter(it => !isFlow(it));
    const flows = b.items.filter(isFlow);
    b.items = [...plain, ...flows];
  }
}

// Writes the model back to the saved source
function dlgCommit() {
  const d = currentDialogue();
  settleItemOrder();
  if (d && dlgModel) d.source = serializeDialogue(dlgModel);
  scheduleSave();
  // Redraw the arrows straight away, so option and target changes show without a full re-render
  if (!dlgScript && $('#dlgNodes')) { forceConditionsDown(); drawDlg(); }
}

function blockLabels() { return dlgModel.blocks.map(b => b.label).filter(Boolean); }
function characterOptions() { return dlgModel.characters.map(c => [c.id, c.id]); }

function labelSelect(current, onChange) {
  return select(blockLabels().map(l => [l, l]), current, onChange);
}

function dlgProblems() {
  const out = [];
  if (!dlgModel) return out;
  const labels = new Set(blockLabels());
  const chars = new Set(dlgModel.characters.map(c => c.id));
  const events = new Set(data.events.map(e => e.id));
  const world = new Set(data.worldVariables.map(v => v.name));
  const seen = new Set();
  for (const b of dlgModel.blocks) {
    if (b.label && seen.has(b.label)) out.push(`Duplicate label ":${b.label}".`);
    seen.add(b.label);
    for (const it of b.items)
      if (it.type === 'line' && !it.text.trim()) out.push(`Block "${b.label || 'start'}" has an empty line. The game skips it.`);
    const flows = b.items.filter(isFlow).length;
    if (flows > 1) out.push(`Block "${b.label || 'start'}" has ${flows} flow commands. Only one of continue, goto, condition, choice, or end is allowed.`);
    for (const it of b.items) {
      if (it.type === 'ch' && !chars.has(it.id)) out.push(`Speaker <Ch=${it.id}> is not in [characters].`);
      if (it.type === 'ev' && !events.has(it.id)) out.push(`<Ev=${it.id}> names an unknown event.`);
      if ((it.type === 'queue' || it.type === 'goto') && !labels.has(it.label)) out.push(`"${it.label}" is not a label.`);
      if (it.type === 'set' && !world.has(it.name)) out.push(`<Set=${it.name}> is not a world value.`);
      if (it.type === 'cond') {
        if (!world.has(it.name)) out.push(`<Cond=${it.name}> is not a world value.`);
        if (!labels.has(it.t)) out.push(`Condition true-branch "${it.t}" is not a label.`);
        if (!labels.has(it.f)) out.push(`Condition false-branch "${it.f}" is not a label.`);
      }
      if (it.type === 'choice') for (const o of it.options) if (!labels.has(o.label)) out.push(`Choice "${o.text}" goes to unknown label "${o.label}".`);
    }
  }
  return out;
}

// Picks a world value for a dialogue item. Choosing a flag switches the item to set / not set.
function dlgWorldPicker(it) {
  return worldSelect(it.name, v => {
    it.name = v;
    if (isFlagName(v)) { it.op = '='; it.value = Number(it.value) >= 0.5 ? 1 : 0; }
    dlgCommit(); renderAll();
  });
}

function renameLabelRefs(oldName, newName) {
  for (const b of dlgModel.blocks)
    for (const it of b.items) {
      if ((it.type === 'queue' || it.type === 'goto') && it.label === oldName) it.label = newName;
      if (it.type === 'cond') { if (it.t === oldName) it.t = newName; if (it.f === oldName) it.f = newName; }
      if (it.type === 'choice') for (const o of it.options) if (o.label === oldName) o.label = newName;
    }
}

const DLG_DEFAULTS = {
  line: () => ({ type: 'line', speaker: (dlgModel.characters[0] || {}).id || '', text: '' }),
  ch: () => ({ type: 'ch', id: (dlgModel.characters[0] || {}).id || '' }),
  ev: () => ({ type: 'ev', id: (data.events[0] || {}).id || '' }),
  set: () => ({ type: 'set', name: (data.worldVariables[0] || {}).name || '', value: 0 }),
  queue: () => ({ type: 'queue', label: blockLabels()[0] || '' }),
  goto: () => ({ type: 'goto', label: blockLabels()[0] || '' }),
  cond: () => ({ type: 'cond', name: (data.worldVariables[0] || {}).name || '', op: '>=', value: 1, t: blockLabels()[0] || '', f: blockLabels()[0] || '' }),
  choice: () => ({ type: 'choice', options: [{ text: '', label: blockLabels()[0] || '' }] }),
  end: () => ({ type: 'end' })
};

function itemRow(block, it, i) {
  const move = d => {
    const j = i + d;
    if (j < 0 || j >= block.items.length) return;
    [block.items[i], block.items[j]] = [block.items[j], block.items[i]];
    dlgCommit(); renderAll();
  };
  const del = () => { block.items.splice(i, 1); dlgCommit(); renderAll(); };
  const head = h('div', { class: 'row' },
    select(it.type === 'ch' ? [...DLG_TYPES, ['ch', 'Speaker (legacy)']] : DLG_TYPES, it.type, v => {
      if (DLG_FLOW.includes(v) && !canAddFlow(block, it)) { renderAll(); return; }
      const fresh = DLG_DEFAULTS[v]();
      Object.keys(it).forEach(k => delete it[k]);
      Object.assign(it, fresh);
      dlgCommit(); renderAll();
    }),
    h('button', { class: 'x', onclick: () => move(-1) }, '↑'),
    h('button', { class: 'x', onclick: () => move(1) }, '↓'),
    h('button', { class: 'x', onclick: del }, '×'));

  let body = null;
  if (it.type === 'line') {
    body = h('div', { class: 'condBody' },
      field('Speaker (blank = narration)', speakerPicker(it)),
      field('Text', textareaInput(it.text, v => { it.text = v; dlgCommit(); })));
  } else if (it.type === 'ch') {
    body = field('Speaker switches to', select(characterOptions(), it.id, v => { it.id = v; dlgCommit(); }));
  } else if (it.type === 'ev') {
    body = field('Run event', eventSelect(it.id, v => { it.id = v; dlgCommit(); }));
  } else if (it.type === 'set') {
    body = h('div', { class: 'row' },
      field('World value', dlgWorldPicker(it)),
      field('Set to', isFlagName(it.name)
        ? flagStateSelect(it.value, v => { it.value = v; dlgCommit(); })
        : numberInput(it.value, v => { it.value = v; dlgCommit(); })));
  } else if (it.type === 'queue' || it.type === 'goto') {
    body = field(it.type === 'queue' ? 'Queue label' : 'Jump to label', labelSelect(it.label, v => { it.label = v; dlgCommit(); }));
  } else if (it.type === 'cond') {
    body = h('div', { class: 'condBody' },
      field('World value', dlgWorldPicker(it)),
      isFlagName(it.name)
        ? field('State', flagStateSelect(it.value, v => { it.value = v; dlgCommit(); }))
        : h('div', { class: 'row' },
            field('Operator', select(OPS.map(o => [o, o]), it.op, v => { it.op = v; dlgCommit(); })),
            field('Value', numberInput(it.value, v => { it.value = v; dlgCommit(); }))),
      h('div', { class: 'row' },
        field('If true, go to', labelSelect(it.t, v => { it.t = v; dlgCommit(); })),
        field('If false, go to', labelSelect(it.f, v => { it.f = v; dlgCommit(); }))));
  } else if (it.type === 'choice') {
    body = h('div', { class: 'condBody' },
      ...it.options.map((o, oi) => h('div', { class: 'row' },
        textInput(o.text, v => { o.text = v; dlgCommit(); }),
        labelSelect(o.label, v => { o.label = v; dlgCommit(); }),
        h('button', { class: 'x', onclick: () => { it.options.splice(oi, 1); dlgCommit(); renderAll(); } }, '×'))),
      h('button', { onclick: () => { it.options.push({ text: '', label: blockLabels()[0] || '' }); dlgCommit(); renderAll(); } }, '+ Option'));
  }

  const cls = it.type === 'line' ? 'dlgItem' : it.type === 'choice' ? 'dlgItem choice' : 'dlgItem cmd';
  return h('div', { class: cls }, head, body);
}

// Speaker list for a line, with a way to create a new speaker in place
function speakerPicker(it) {
  return select([['', '(none)'], ...characterOptions(), ['__new__', '+ New speaker…']], it.speaker, v => {
    if (v === '__new__') {
      const id = (prompt('Speaker id (used in the script):') ?? '').trim();
      if (!id) { renderAll(); return; }
      if (!/^[A-Za-z0-9_]+$/.test(id)) { setStatus('Speaker ids use letters, digits, and underscores.'); renderAll(); return; }
      if (!dlgModel.characters.some(c => c.id === id)) dlgModel.characters.push({ id, name: id, portrait: '' });
      it.speaker = id;
    } else {
      it.speaker = v;
    }
    dlgCommit(); renderAll();
  });
}

function blockCard(b, bi) {
  const addButtons = DLG_TYPES.map(([t, label]) => h('button', {
    onclick: () => {
      if (DLG_FLOW.includes(t) && !canAddFlow(b)) return;
      b.items.push(DLG_DEFAULTS[t]()); dlgCommit(); renderAll();
    }
  }, '+ ' + label));

  return h('div', { class: 'dlgCard' },
    h('div', { class: 'dlgTop' },
      h('span', { class: 'dlgMini' }, `Block ${bi + 1}`),
      textInput(b.label, v => { renameLabelRefs(b.label, v); if (dlgSel === b.label) dlgSel = v; b.label = v; dlgCommit(); }, 'change'),
      h('button', { class: 'x', onclick: () => {
        if (!confirm(`Delete block "${b.label || 'start'}"?`)) return;
        dlgModel.blocks.splice(bi, 1); if (dlgSel === b.label) dlgSel = null; dlgCommit(); renderAll();
      } }, 'Delete block')),
    ...b.items.map((it, i) => itemRow(b, it, i)),
    h('div', {}, addButtons));
}

// renderDialogue is defined in the flowchart section below

function setDialogueView(on) {
  dialogueMode = on;
  if (on) {
    mapMode = false;
    $('#canvas').classList.add('hidden');
    $('#mapSvg').classList.add('hidden');
    $('#btnMapView').textContent = 'Map view';
  } else {
    $('#canvas').classList.remove('hidden');
    $('#btnDialogue').textContent = 'Dialogue view';
  }
  $('#btnDialogue').textContent = on ? 'Flow view' : 'Dialogue view';
  renderAll();
}

$('#btnDialogue').onclick = () => setDialogueView(!dialogueMode);

// ── Dialogue flowchart ────────────────────────────
// Each block is a node. Arrows are jumps (goto), queues, condition branches, and choices.
const DLG_EDGE_COLORS = { goto: '#5fd3e6', queue: '#7ee08a', yes: '#7ee08a', no: '#ff6b6b', choice: '#e6b44a' };

function blockKey(label) { return 'b:' + label; }

function dlgEdges() {
  const out = [];
  if (!dlgModel) return out;
  const labels = new Set(dlgModel.blocks.map(b => b.label));
  for (const b of dlgModel.blocks) {
    for (const it of b.items) {
      const add = (kind, to) => { if (labels.has(to)) out.push({ kind, from: b.label, to }); };
      if (it.type === 'goto') add('goto', it.label);
      if (it.type === 'queue') add('queue', it.label);
      if (it.type === 'cond') { add('yes', it.t); add('no', it.f); }
      if (it.type === 'choice') for (const o of it.options) add('choice', o.label);
    }
  }
  return out;
}

function dlgEdgeKey(e) { return `${e.kind}|${e.from}|${e.to}`; }

function dlgLayoutOf(d) { return d.dlgLayout ||= {}; }

// Positions missing for any block are filled in by a left-to-right pass from the start block
function autoLayoutDialogue() {
  const d = currentDialogue();
  if (!d || !dlgModel) return;
  const labels = dlgModel.blocks.map(b => b.label);
  const edges = dlgEdges();
  const depth = {};
  labels.forEach(l => { depth[l] = 0; });
  for (let i = 0; i < labels.length; i++) {
    let changed = false;
    for (const e of edges) if (depth[e.from] + 1 > depth[e.to]) { depth[e.to] = depth[e.from] + 1; changed = true; }
    if (!changed) break;
  }
  const cols = {};
  labels.forEach(l => { (cols[depth[l]] ||= []).push(l); });
  const lay = {};
  Object.keys(cols).map(Number).sort((a, b) => a - b).forEach(c => {
    cols[c].forEach((l, row) => { lay[l] = { x: 60 + c * 300, y: 60 + row * 120 }; });
  });
  d.dlgLayout = lay;
}

function dlgPos(label) {
  const lay = dlgLayoutOf(currentDialogue());
  if (!lay[label]) {
    const xs = Object.values(lay).map(p => p.x);
    lay[label] = { x: xs.length ? Math.max(...xs) + 300 : 60, y: 60 };
  }
  return lay[label];
}

// Blocks that contain a condition sit at the bottom of their column, below the other blocks.
// They're stacked in their current top-to-bottom order, so dragging one up is undone on the next settle.
function forceConditionsDown() {
  const d = currentDialogue();
  if (!d || !dlgModel) return;
  const lay = dlgLayoutOf(d);
  const isCond = b => b.items.some(it => it.type === 'cond');

  const columns = {};
  for (const b of dlgModel.blocks) {
    const p = dlgPos(b.label);
    (columns[p.x] ||= []).push(b);
  }

  for (const x of Object.keys(columns)) {
    const plain = columns[x].filter(b => !isCond(b));
    const conds = columns[x].filter(isCond).sort((a, b) => lay[a.label].y - lay[b.label].y);
    if (!conds.length) continue;
    let bottom = plain.length ? Math.max(...plain.map(b => lay[b.label].y)) : 60 - 120;
    for (const b of conds) {
      bottom += 120;
      lay[b.label] = { x: Number(x), y: bottom };
    }
  }
}

// Converts a mouse event to the flowchart's own coordinates
function dlgWorld(e) {
  const svg = $('#dlgSvg');
  const pt = svg.createSVGPoint();
  pt.x = e.clientX;
  pt.y = e.clientY;
  return pt.matrixTransform(svg.getScreenCTM().inverse());
}

// Frames every block so none is off screen
function fitDlg() {
  if (!dlgModel || !dlgModel.blocks.length) return;
  const ps = dlgModel.blocks.map(b => dlgPos(b.label));
  const pad = 60;
  const minX = Math.min(...ps.map(p => p.x)) - pad;
  const maxX = Math.max(...ps.map(p => p.x + NW)) + pad;
  const minY = Math.min(...ps.map(p => p.y)) - pad;
  const maxY = Math.max(...ps.map(p => p.y + NH)) + pad;
  dlgVB = { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
  dlgVBFor = dlgIndex;
  applyDlgVB();
}

function applyDlgVB() {
  const svg = $('#dlgSvg');
  if (!svg || !dlgVB) return;
  svg.setAttribute('viewBox', `${dlgVB.x} ${dlgVB.y} ${dlgVB.w} ${dlgVB.h}`);
  svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
}

function drawDlg() {
  const nodesG = $('#dlgNodes'), edgesG = $('#dlgEdges');
  if (!nodesG || !dlgModel) return;

  edgesG.innerHTML = '';
  for (const e of dlgEdges()) {
    const a = dlgPos(e.from), b = dlgPos(e.to);
    const x1 = a.x + NW, y1 = a.y + NH / 2, x2 = b.x, y2 = b.y + NH / 2;
    const dx = Math.max(60, Math.abs(x2 - x1) / 2);
    const d = `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}`;
    const g = svgEl('g', { class: 'dlgEdge', 'data-key': dlgEdgeKey(e) });
    g.append(svgEl('path', { d, fill: 'none', stroke: 'transparent', 'stroke-width': 14, style: 'cursor:pointer', 'data-key': dlgEdgeKey(e) }));
    g.append(svgEl('path', {
      d, fill: 'none', stroke: DLG_EDGE_COLORS[e.kind], 'stroke-width': 2.5,
      ...(e.kind === 'queue' ? { 'stroke-dasharray': '6 4' } : {}), 'pointer-events': 'none',
      'marker-end': `url(#dm-${e.kind})`
    }));
    edgesG.append(g);
  }

  nodesG.innerHTML = '';
  for (const b of dlgModel.blocks) {
    const p = dlgPos(b.label);
    const isSel = dlgSel === b.label;
    const first = b.items.find(it => it.type === 'line' && it.text);
    const preview = first
      ? trunc((first.speaker ? first.speaker + ': ' : '') + first.text, 28)
      : b.items.length ? `${b.items.length} item(s), no dialogue` : '(empty block)';
    const g = svgEl('g', { class: `dnode${isSel ? ' sel' : ''}`, transform: `translate(${p.x},${p.y})`, 'data-label': b.label });
    g.append(svgEl('rect', { width: NW, height: NH, rx: 8, class: 'body', fill: '#0f2238', stroke: isSel ? '#fff' : '#5fd3e6', 'stroke-width': isSel ? 3 : 1.5 }));
    g.append(svgEl('text', { x: 12, y: 24, class: 'title' }, trunc(b.label || 'start', 24)));
    g.append(svgEl('text', { x: 12, y: 46, class: 'sub' }, preview));
    g.append(svgEl('circle', { cx: 0, cy: NH / 2, r: 7, class: 'port in' }));
    g.append(svgEl('circle', { cx: NW, cy: NH / 2, r: 7, class: 'port out', 'data-dport': b.label }));
    nodesG.append(g);
  }
}

function dlgEdgeTarget(label) { return dlgModel.blocks.find(b => b.label === label); }

function createDlgLink(fromLabel, toLabel, branch = 'true') {
  const src = dlgEdgeTarget(fromLabel);
  if (!src) return;
  const cond = src.items.find(it => it.type === 'cond');
  const goto = src.items.find(it => it.type === 'goto');
  const cont = src.items.find(it => it.type === 'queue');
  if (cond) { if (branch === 'false') cond.f = toLabel; else cond.t = toLabel; }
  else if (goto) goto.label = toLabel;
  else if (cont) cont.label = toLabel;
  else if (canAddFlow(src)) src.items.push({ type: 'goto', label: toLabel });
  else return;
  dlgCommit();
  renderAll();
}

function removeDlgEdge(edge) {
  const src = dlgEdgeTarget(edge.from);
  if (!src) return;
  src.items = src.items.filter(it => {
    if (edge.kind === 'goto') return !(it.type === 'goto' && it.label === edge.to);
    if (edge.kind === 'queue') return !(it.type === 'queue' && it.label === edge.to);
    return true;
  });
  for (const it of src.items) {
    if (it.type === 'cond') {
      if (edge.kind === 'yes' && it.t === edge.to) it.t = '';
      if (edge.kind === 'no' && it.f === edge.to) it.f = '';
    }
    if (it.type === 'choice' && edge.kind === 'choice') it.options = it.options.filter(o => o.label !== edge.to);
  }
  dlgCommit();
  renderAll();
}

function charactersCard() {
  return h('div', { class: 'dlgCard' }, h('h3', {}, 'Characters'),
    ...dlgModel.characters.map((c, i) => h('div', { class: 'row' },
      textInput(c.id, v => { c.id = v; dlgCommit(); }),
      textInput(c.name, v => { c.name = v; dlgCommit(); }),
      textInput(c.portrait, v => { c.portrait = v; dlgCommit(); }),
      h('button', { class: 'x', onclick: () => { dlgModel.characters.splice(i, 1); dlgCommit(); renderAll(); } }, '×'))),
    h('button', { onclick: () => {
      const id = prompt('Character id (used in <Ch=...>):');
      if (!id || dlgModel.characters.some(c => c.id === id)) return;
      dlgModel.characters.push({ id, name: id, portrait: '' });
      dlgCommit(); renderAll();
    } }, '+ Character'));
}

function renderDlgInspector() {
  const box = $('#inspector');
  box.innerHTML = '';
  if (dlgScript) { box.append(h('p', { class: 'muted' }, 'Editing the script text. Switch to the flowchart to edit blocks.')); return; }
  ensureDlgModel();
  if (!dlgModel) { box.append(h('p', { class: 'muted' }, dlgError || 'Select or create a dialogue.')); return; }

  if (dlgSel !== null) {
    const bi = dlgModel.blocks.findIndex(b => b.label === dlgSel);
    if (bi >= 0) { box.append(blockCard(dlgModel.blocks[bi], bi)); return; }
    dlgSel = null;
  }

  box.append(h('p', { class: 'muted' }, 'Click a block to edit its items. Drag from a block\'s right port to another block to add a jump. Click an arrow to remove it.'));
  box.append(charactersCard());
  box.append(h('h3', {}, 'Problems'));
  const probs = dlgProblems();
  if (!probs.length) box.append(h('div', { class: 'muted' }, 'No problems.'));
  for (const p of probs) box.append(h('div', { class: 'problem' }, p));
  box.append(h('details', { style: 'margin-top:12px' },
    h('summary', { class: 'muted' }, 'Script text'),
    h('pre', { style: 'white-space:pre-wrap;color:#9fc4e4' }, currentDialogue().source)));
}

function renderDialogue() {
  const box = $('#dialogueView');
  if (!dialogueMode) { box.classList.add('hidden'); return; }
  box.classList.remove('hidden');
  box.innerHTML = '';
  ensureDlgModel();

  const d = currentDialogue();
  const probs = dlgProblems();
  box.append(h('div', { class: 'dlgTop', style: 'margin-bottom:8px' },
    select(data.dialogues.map((x, i) => [String(i), x.name]), String(dlgIndex), v => {
      dlgIndex = Number(v); dlgModel = null; dlgSel = null; renderAll();
    }),
    d ? textInput(d.name, v => { d.name = v; scheduleSave(); }) : null,
    d ? h('button', { onclick: () => {
      if (!confirm(`Delete dialogue "${d.name}"?`)) return;
      data.dialogues.splice(dlgIndex, 1); dlgIndex = 0; dlgModel = null; dlgSel = null;
      scheduleSave(); renderAll();
    } }, 'Delete') : null,
    d ? h('button', { onclick: () => { autoLayoutDialogue(); scheduleSave(); renderAll(); } }, 'Auto-layout') : null,
    d ? h('button', { onclick: toggleScript }, dlgScript ? 'Flowchart view' : 'Script view') : null,
    d && !dlgScript ? h('button', { onclick: () => { fitDlg(); } }, 'Fit') : null,
    h('span', { class: 'dlgMini' }, probs.length ? `${probs.length} problem(s)` : 'No problems')));

  if (!d) {
    box.append(h('p', { class: 'muted' }, 'No dialogues yet. Right-click here to add one.'));
    box.oncontextmenu = e => {
      e.preventDefault();
      showCtxMenu(e.clientX, e.clientY, [{ label: 'New dialogue', action: newDialogue }]);
    };
    return;
  }
  box.oncontextmenu = null;

  if (dlgError) {
    box.append(h('div', { class: 'problem' }, 'This script can\'t be drawn as a flowchart: ' + dlgError));
    box.append(h('textarea', { style: 'min-height:320px;font-family:monospace', oninput: e => { d.source = e.target.value; scheduleSave(); } }, d.source));
    return;
  }

  if (dlgScript) {
    box.append(h('textarea', {
      style: 'width:100%;height:calc(100% - 60px);font-family:monospace;white-space:pre;color:#9fc4e4',
      oninput: e => { d.source = e.target.value; scheduleSave(); }
    }, d.source));
    return;
  }

  // Must be created in the SVG namespace; an HTML <svg> element draws nothing
  box.append(svgEl('svg', { id: 'dlgSvg', style: 'width:100%;height:calc(100% - 60px);display:block' }));
  const svg = $('#dlgSvg');
  svg.setAttribute('xmlns', svgNS);
  svg.addEventListener('wheel', e => {
    e.preventDefault();
    if (!dlgVB) return;
    const w = dlgWorld(e);
    const f = e.deltaY < 0 ? 0.9 : 1.1;
    dlgVB.x = w.x - (w.x - dlgVB.x) * f;
    dlgVB.y = w.y - (w.y - dlgVB.y) * f;
    dlgVB.w *= f;
    dlgVB.h *= f;
    applyDlgVB();
  }, { passive: false });
  svg.addEventListener('contextmenu', e => {
    e.preventDefault();
    const w = dlgWorld(e);
    showCtxMenu(e.clientX, e.clientY, [
      { label: 'New block here', action: () => newBlockAt(w) },
      { label: 'New dialogue', action: newDialogue },
      { label: 'Auto-layout', action: () => { autoLayoutDialogue(); scheduleSave(); renderAll(); } },
      { label: 'Fit view', action: () => fitDlg() },
      { label: dlgScript ? 'Flowchart view' : 'Script view', action: toggleScript }
    ]);
  });
  svg.innerHTML = `<defs>
    <marker id="dm-goto" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="${DLG_EDGE_COLORS.goto}"/></marker>
    <marker id="dm-queue" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="${DLG_EDGE_COLORS.queue}"/></marker>
    <marker id="dm-yes" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="${DLG_EDGE_COLORS.yes}"/></marker>
    <marker id="dm-no" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="${DLG_EDGE_COLORS.no}"/></marker>
    <marker id="dm-choice" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="${DLG_EDGE_COLORS.choice}"/></marker>
  </defs><g id="dlgEdges"></g><g id="dlgNodes"></g><g id="dlgTemp"></g>`;
  if (d && dlgModel && !Object.keys(dlgLayoutOf(d)).length) autoLayoutDialogue();
  forceConditionsDown();
  drawDlg();
  if (dlgVBFor !== dlgIndex || !dlgVB) fitDlg(); else applyDlgVB();
}

// New block and new dialogue, used by the right-click menu
function newBlockAt(w) {
  const typed = (prompt('Label for the new block (blank for a generated one):') ?? '').trim();
  let label = typed;
  if (!label) {
    let n = dlgModel.blocks.length + 1;
    while (dlgModel.blocks.some(b => b.label === `block_${n}`)) n++;
    label = `block_${n}`;
  }
  if (dlgModel.blocks.some(b => b.label === label)) { setStatus(`Label "${label}" already exists.`); return; }
  dlgModel.blocks.push({ label, items: [] });
  dlgLayoutOf(currentDialogue())[label] = { x: w.x, y: w.y };
  dlgSel = label;
  dlgCommit(); renderAll();
}

function newDialogue() {
  const name = prompt('Dialogue name:');
  if (!name) return;
  data.dialogues.push({ name, source: '[characters]\n\n[sequences]\n:start\n', dlgLayout: {} });
  dlgIndex = data.dialogues.length - 1; dlgModel = null; dlgSel = null;
  scheduleSave(); renderAll();
}

// Right-click menu
const ctxMenu = h('div', { id: 'ctxMenu', class: 'hidden',
  style: 'position:fixed;z-index:50;background:#0b1828;border:1px solid #2a4a6a;border-radius:4px;padding:4px;min-width:170px' });
document.body.append(ctxMenu);

function showCtxMenu(x, y, items) {
  ctxMenu.innerHTML = '';
  for (const it of items) {
    ctxMenu.append(h('button', {
      style: 'display:block;width:100%;text-align:left;margin:2px 0',
      onclick: () => { hideCtxMenu(); it.action(); }
    }, it.label));
  }
  ctxMenu.style.left = x + 'px';
  ctxMenu.style.top = y + 'px';
  ctxMenu.classList.remove('hidden');
}

function hideCtxMenu() { ctxMenu.classList.add('hidden'); }
document.addEventListener('pointerdown', e => { if (!ctxMenu.contains(e.target)) hideCtxMenu(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') hideCtxMenu(); });
