// ── Dialogue editor: master scripts holding named conversations ──
// A master script is one text file. Each [conversation Name] starts at its own 'start' block.
const DLG_TYPES = [['line', 'Line'], ['ev', 'Event'], ['set', 'Set'], ['queue', 'Queue'],
                   ['goto', 'Goto'], ['cond', 'Condition'], ['check', 'Skill check'], ['choice', 'Choice'], ['end', 'End']];
const DLG_FLOW = ['queue', 'goto', 'cond', 'check', 'choice', 'end'];
const isFlow = it => DLG_FLOW.includes(it.type);
const DLG_EDGE_COLORS = { goto: '#5fd3e6', queue: '#7ee08a', yes: '#7ee08a', no: '#ff6b6b', choice: '#e6b44a' };
const CONV_NAME = /^[A-Za-z0-9_\-]+$/;

let dlgConv = 0;   // index of the conversation being edited

// ── Parsing and writing the master script ─────────

function pushLine(block, raw) {
  const colon = raw.indexOf(':');
  if (colon > 0 && colon <= 40)
    block.items.push({ type: 'line', speaker: raw.slice(0, colon).trim(), text: raw.slice(colon + 1).trim() });
  else
    block.items.push({ type: 'line', speaker: '', text: raw });
}

function parseMaster(src) {
  const model = { characters: [], conversations: [] };
  let conv = null, block = null, section = '', pendingChoice = null;
  const lines = (src || '').replace(/\r/g, '').split('\n');

  const openConversation = name => {
    conv = { name, blocks: [{ label: '', items: [] }] };
    model.conversations.push(conv);
    block = conv.blocks[0];
    pendingChoice = null;
  };

  for (let n = 0; n < lines.length; n++) {
    const raw = lines[n].trim();
    if (!raw || raw.startsWith('#')) continue;

    const header = raw.match(/^\[conversation\s+([A-Za-z0-9_\-]+)\]$/i);
    if (header) { openConversation(header[1]); section = 'conversation'; continue; }

    if (raw.startsWith('[') && raw.endsWith(']')) {
      section = raw.slice(1, -1).toLowerCase();
      if (section === 'sequences') openConversation('Main');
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

    if (!conv) openConversation('Main');

    if (raw.startsWith(':')) {
      block = { label: raw.slice(1).trim(), items: [] };
      conv.blocks.push(block);
      pendingChoice = null;
      continue;
    }

    if (pendingChoice && raw.startsWith('"')) {
      const m = raw.match(/^"(.*)"\s*->\s*(\S+)\s*$/);
      if (!m) throw new Error(`Line ${n + 1}: bad choice syntax "${raw}".`);
      pendingChoice.options.push({ text: m[1], label: m[2] });
      continue;
    }
    pendingChoice = null;

    // A condition's operator can contain < or >, so match its fixed shape directly
    const condM = raw.match(/^<Cond=([^,]*),([^,]*),([^,>]*)>,(.*)$/i);
    const cmd = condM ? ['', 'Cond', `${condM[1]},${condM[2]},${condM[3]}`, condM[4]]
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
      else if (name === 'check') {
        const parts = arg.split(',').map(x => x.trim());
        const tail = rest.replace(/^,/, '').split(',').map(x => x.trim());
        if (parts.length !== 2 || tail.length !== 2)
          throw new Error(`Line ${n + 1}: skill check must be <Check=skill,difficulty>,passLabel,failLabel.`);
        block.items.push({ type: 'check', skill: parts[0], difficulty: Number(parts[1]) || 1, t: tail[0], f: tail[1] });
      }
      else if (name === 'choice') {
        const item = { type: 'choice', options: [] };
        block.items.push(item);
        pendingChoice = item;
      }
      else if (name === 'end') block.items.push({ type: 'end' });
      else throw new Error(`Line ${n + 1}: unknown command <${cmd[1]}>.`);

      // Text after a command (other than a condition's tail) is a dialogue line, as in the game
      if (name !== 'cond' && name !== 'check' && rest) pushLine(block, rest);
      continue;
    }

    pushLine(block, raw);
  }

  // Drop an empty unlabelled block at the top of each conversation
  for (const c of model.conversations)
    if (c.blocks.length > 1 && c.blocks[0].label === '' && !c.blocks[0].items.length) c.blocks.shift();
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
    case 'check': return `<Check=${it.skill},${it.difficulty}>,${it.t},${it.f}`;
    case 'choice': return ['<Choice>', ...it.options.map(o => `"${o.text}" -> ${o.label}`)].join('\n');
    case 'end': return '<End>';
  }
  return '';
}

function serializeMaster(m) {
  const out = [];
  if (m.characters.length) {
    out.push('[characters]');
    for (const c of m.characters) out.push(`${c.id} = ${c.name}${c.portrait ? ', portrait:' + c.portrait : ''}`);
    out.push('');
  }
  for (const conv of m.conversations) {
    out.push(`[conversation ${conv.name}]`);
    for (const b of conv.blocks) {
      if (!b.items.length && !b.label) continue;
      if (b.label) out.push(`:${b.label}`);
      for (const it of b.items) out.push(itemText(it));
      out.push('');
    }
  }
  return out.join('\n').replace(/\n+$/, '\n');
}

// ── Current selection ─────────────────────────────

function currentDialogue() { return data.dialogues[dlgIndex] || null; }
function curConv() { return dlgModel ? dlgModel.conversations[dlgConv] : null; }
function curBlocks() { return curConv().blocks; }

// Layout for the current conversation. Stored on the master script, per conversation name.
function dlgLayoutOf() { return curConv().layout; }

function ensureDlgModel() {
  const d = currentDialogue();
  if (!d) { dlgModel = null; dlgError = null; return; }
  if (dlgModel && dlgModel.index === dlgIndex) return;
  try {
    dlgModel = parseMaster(d.source);
    dlgModel.index = dlgIndex;
    if (!dlgModel.conversations.length) dlgModel.conversations.push({ name: 'Main', blocks: [] });
    d.dlgLayout ||= {};
    for (const c of dlgModel.conversations) {
      // Each conversation's layout is a live reference into the master script's saved layouts
      c.layout = d.dlgLayout[c.name] ||= {};
      if (!c.blocks.some(b => b.label === 'start')) {
        c.blocks.unshift({ label: 'start', items: [] });
        c.addedStart = true;
      }
    }
    dlgConv = Math.min(dlgConv, dlgModel.conversations.length - 1);
    dlgError = null;
  } catch (err) {
    dlgModel = null;
    dlgError = err.message;
  }
}

// A block may hold only one flow item: continue, goto, condition, choice, or end.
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
  for (const conv of dlgModel.conversations)
    for (const b of conv.blocks) {
      const plain = b.items.filter(it => !isFlow(it));
      const flows = b.items.filter(isFlow);
      b.items = [...plain, ...flows];
    }
}

function dlgCommit() {
  const d = currentDialogue();
  settleItemOrder();
  if (d && dlgModel) d.source = serializeMaster(dlgModel);
  scheduleSave();
  if (!dlgScript && $('#dlgNodes')) { forceConditionsDown(); drawDlg(); }
}

// Every label a jump can use: local labels, and conversation/label for the others
function labelOptions() {
  const local = curBlocks().map(b => b.label).filter(Boolean);
  const others = dlgModel.conversations
    .filter((c, i) => i !== dlgConv)
    .flatMap(c => c.blocks.map(b => b.label).filter(Boolean).map(l => `${c.name}/${l}`));
  return [...local, ...others];
}

function characterOptions() { return dlgModel.characters.map(c => [c.id, c.id]); }

function labelSelect(current, onChange) {
  return select(labelOptions().map(l => [l, l]), current, onChange);
}

function dlgProblems() {
  const out = [];
  if (!dlgModel) return out;
  const events = new Set(data.events.map(e => e.id));
  const world = new Set(data.worldVariables.map(v => v.name));
  const chars = new Set(dlgModel.characters.map(c => c.id));
  const everyLabel = new Set(dlgModel.conversations.flatMap(c => c.blocks.map(b => b.label).filter(Boolean)
    .flatMap(l => [l, `${c.name}/${l}`])));
  const convNames = new Set();
  const skillIds = new Set(data.skills.map(sk => sk.id));

  for (const conv of dlgModel.conversations) {
    if (convNames.has(conv.name)) out.push(`Duplicate conversation "${conv.name}".`);
    convNames.add(conv.name);
    if (conv.addedStart) out.push(`Conversation "${conv.name}" had no start block, so one was added.`);

    const local = new Set(conv.blocks.map(b => b.label).filter(Boolean));
    const known = l => local.has(l) || everyLabel.has(l);
    const seen = new Set();
    for (const b of conv.blocks) {
      if (b.label && seen.has(b.label)) out.push(`${conv.name}: duplicate label ":${b.label}".`);
      seen.add(b.label);
      for (const it of b.items)
        if (it.type === 'line' && !it.text.trim()) out.push(`${conv.name}/${b.label || 'start'}: empty line. The game skips it.`);
      const flows = b.items.filter(isFlow).length;
      if (flows > 1) out.push(`${conv.name}/${b.label || 'start'}: ${flows} flow commands. Only one is allowed.`);
      for (const it of b.items) {
        if (it.type === 'ch' && !chars.has(it.id)) out.push(`${conv.name}: speaker <Ch=${it.id}> is not in [characters].`);
        if (it.type === 'ev' && !events.has(it.id)) out.push(`${conv.name}: <Ev=${it.id}> names an unknown event.`);
        if ((it.type === 'queue' || it.type === 'goto') && !known(it.label)) out.push(`${conv.name}: "${it.label}" is not a label.`);
        if (it.type === 'check') {
          if (!skillIds.has(it.skill)) out.push(`${conv.name}: skill check uses unknown skill "${it.skill}".`);
          if (!known(it.t)) out.push(`${conv.name}: skill check pass branch "${it.t}" is not a label.`);
          if (!known(it.f)) out.push(`${conv.name}: skill check fail branch "${it.f}" is not a label.`);
        }
        if (it.type === 'set' && !world.has(it.name)) out.push(`${conv.name}: <Set=${it.name}> is not a world value.`);
        if (it.type === 'cond') {
          if (!world.has(it.name)) out.push(`${conv.name}: <Cond=${it.name}> is not a world value.`);
          if (!known(it.t)) out.push(`${conv.name}: true branch "${it.t}" is not a label.`);
          if (!known(it.f)) out.push(`${conv.name}: false branch "${it.f}" is not a label.`);
        }
        if (it.type === 'choice')
          for (const o of it.options) if (!known(o.label)) out.push(`${conv.name}: choice "${o.text}" goes to unknown label "${o.label}".`);
      }
    }
  }
  return out;
}

// Renames a label everywhere it's used. A rename of "old" in the current conversation also updates "conv/old" jumps.
function renameLabelRefs(oldName, newName) {
  const convName = curConv().name;
  for (const conv of dlgModel.conversations)
    for (const b of conv.blocks)
      for (const it of b.items) {
        const fix = l => (l === oldName && conv.name === convName) || l === `${convName}/${oldName}` ? (l.includes('/') ? `${convName}/${newName}` : newName) : l;
        if (it.type === 'queue' || it.type === 'goto') it.label = fix(it.label);
        if (it.type === 'cond' || it.type === 'check') { it.t = fix(it.t); it.f = fix(it.f); }
        if (it.type === 'choice') for (const o of it.options) o.label = fix(o.label);
      }
}

// ── Positions in the flowchart ────────────────────

function dlgPos(label) {
  const lay = dlgLayoutOf();
  if (!lay[label]) {
    const xs = Object.values(lay).map(p => p.x);
    lay[label] = { x: xs.length ? Math.max(...xs) + 300 : 60, y: 60 };
  }
  return lay[label];
}

// Positions for blocks that don't have one yet, laid out left to right from the start block
function autoLayoutDialogue() {
  if (!dlgModel) return;
  const labels = curBlocks().map(b => b.label);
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
  const lay = curConv().layout;
  for (const key of Object.keys(lay)) delete lay[key];
  Object.keys(cols).map(Number).sort((a, b) => a - b).forEach(c => {
    cols[c].forEach((l, row) => { lay[l] = { x: 60 + c * 300, y: 60 + row * 120 }; });
  });
}

// Blocks with a condition sit at the bottom of their column
function forceConditionsDown() {
  if (!dlgModel) return;
  const lay = dlgLayoutOf();
  const isCond = b => b.items.some(it => it.type === 'cond' || it.type === 'check');
  const columns = {};
  for (const b of curBlocks()) {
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

// ── Flowchart drawing ─────────────────────────────

function dlgEdges() {
  const out = [];
  if (!dlgModel) return out;
  const labels = new Set(curBlocks().map(b => b.label));
  for (const b of curBlocks()) {
    for (const it of b.items) {
      const add = (kind, to) => { if (labels.has(to)) out.push({ kind, from: b.label, to }); };
      if (it.type === 'goto') add('goto', it.label);
      if (it.type === 'queue') add('queue', it.label);
      if (it.type === 'cond' || it.type === 'check') { add('yes', it.t); add('no', it.f); }
      if (it.type === 'choice') for (const o of it.options) add('choice', o.label);
    }
  }
  return out;
}

function dlgEdgeKey(e) { return `${e.kind}|${e.from}|${e.to}`; }

function dlgWorld(e) {
  const svg = $('#dlgSvg');
  const pt = svg.createSVGPoint();
  pt.x = e.clientX;
  pt.y = e.clientY;
  return pt.matrixTransform(svg.getScreenCTM().inverse());
}

function fitDlg() {
  if (!dlgModel || !curBlocks().length) return;
  const ps = curBlocks().map(b => dlgPos(b.label));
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
    const fromFalse = e.kind === 'no';
    const x1 = fromFalse ? a.x + NW / 2 : a.x + NW, y1 = fromFalse ? a.y + NH : a.y + NH / 2;
    const x2 = b.x, y2 = b.y + NH / 2;
    const dx = Math.max(60, Math.abs(x2 - x1) / 2);
    const dy = fromFalse ? Math.max(60, Math.abs(y2 - y1) / 2) : 0;
    const d = `M${x1},${y1} C${x1},${y1 + dy} ${x2 - dx},${y2} ${x2},${y2}`;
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
  for (const b of curBlocks()) {
    const p = dlgPos(b.label);
    const isSel = dlgSel === b.label;
    const isEntry = b.label === 'start';
    const first = b.items.find(it => it.type === 'line' && it.text);
    const preview = first
      ? trunc((first.speaker ? first.speaker + ': ' : '') + first.text, 28)
      : b.items.length ? `${b.items.length} item(s), no dialogue` : '(empty block)';
    const g = svgEl('g', { class: `dnode${isSel ? ' sel' : ''}`, transform: `translate(${p.x},${p.y})`, 'data-label': b.label });
    g.append(svgEl('rect', { width: NW, height: NH, rx: 8, class: 'body', fill: '#0f2238',
      stroke: isSel ? '#fff' : isEntry ? '#ffd166' : '#5fd3e6', 'stroke-width': isSel || isEntry ? 3 : 1.5 }));
    g.append(svgEl('text', { x: 12, y: 24, class: 'title' }, trunc(b.label || 'start', 24)));
    if (isEntry) g.append(svgEl('text', { x: NW - 12, y: 24, 'text-anchor': 'end', class: 'sub', fill: '#ffd166' }, 'ENTRY'));
    g.append(svgEl('text', { x: 12, y: 46, class: 'sub' }, preview));
    g.append(svgEl('circle', { cx: 0, cy: NH / 2, r: 7, class: 'port in' }));
    g.append(svgEl('circle', { cx: NW, cy: NH / 2, r: 7, class: 'port out', 'data-dport': b.label, 'data-flow': 'true' }));
    if (b.items.some(it => it.type === 'cond' || it.type === 'check'))
      g.append(svgEl('circle', { cx: NW / 2, cy: NH, r: 7, class: 'port out dlgFalse', fill: '#ff6b6b', stroke: '#ffd0d0',
        'data-dport': b.label, 'data-flow': 'false' }));
    nodesG.append(g);
  }
}

function dlgEdgeTarget(label) { return curBlocks().find(b => b.label === label); }

function createDlgLink(fromLabel, toLabel, branch = 'true') {
  const src = dlgEdgeTarget(fromLabel);
  if (!src) return;
  const cond = src.items.find(it => it.type === 'cond' || it.type === 'check');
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
    if (it.type === 'cond' || it.type === 'check') {
      if (edge.kind === 'yes' && it.t === edge.to) it.t = '';
      if (edge.kind === 'no' && it.f === edge.to) it.f = '';
    }
    if (it.type === 'choice' && edge.kind === 'choice') it.options = it.options.filter(o => o.label !== edge.to);
  }
  dlgCommit();
  renderAll();
}

// Blocks with a condition sit at the bottom of their column; the others keep their place
function newBlockAt(w) {
  const label = uniqueBlockLabel((prompt('Label for the new block (blank for a generated one):') ?? '').trim());
  if (!label) return;
  curBlocks().push({ label, items: [] });
  curConv().layout[label] = { x: w.x, y: w.y };
  dlgSel = label;
  dlgCommit(); renderAll();
}

function uniqueBlockLabel(typed) {
  if (typed) {
    if (curBlocks().some(b => b.label === typed)) { setStatus(`Label "${typed}" already exists.`); return null; }
    return typed;
  }
  let n = curBlocks().length + 1;
  while (curBlocks().some(b => b.label === `block_${n}`)) n++;
  return `block_${n}`;
}

// ── Items ─────────────────────────────────────────

// Picks a world value for a dialogue item. Choosing a flag switches the item to set / not set.
function dlgWorldPicker(it) {
  return worldSelect(it.name, v => {
    it.name = v;
    if (isFlagName(v)) { it.op = '='; it.value = Number(it.value) >= 0.5 ? 1 : 0; }
    dlgCommit(); renderAll();
  });
}

const DLG_DEFAULTS = {
  line: () => ({ type: 'line', speaker: (dlgModel.characters[0] || {}).id || '', text: '' }),
  ev: () => ({ type: 'ev', id: (data.events[0] || {}).id || '' }),
  set: () => ({ type: 'set', name: (data.worldVariables[0] || {}).name || '', value: 0 }),
  queue: () => ({ type: 'queue', label: labelOptions()[0] || '' }),
  goto: () => ({ type: 'goto', label: labelOptions()[0] || '' }),
  check: () => ({ type: 'check', skill: (data.skills[0] || {}).id || '', difficulty: 3, t: labelOptions()[0] || '', f: labelOptions()[0] || '' }),
  cond: () => ({ type: 'cond', name: (data.worldVariables[0] || {}).name || '', op: '>=', value: 1, t: labelOptions()[0] || '', f: labelOptions()[0] || '' }),
  choice: () => ({ type: 'choice', options: [{ text: '', label: labelOptions()[0] || '' }] }),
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
  } else if (it.type === 'check') {
    body = h('div', { class: 'condBody' },
      field('Skill', select(data.skills.map(s => [s.id, s.name || s.id]), it.skill, v => { it.skill = v; dlgCommit(); })),
      field('Difficulty (pass if skill is at least this)', numberInput(it.difficulty, v => { it.difficulty = v; dlgCommit(); })),
      h('div', { class: 'row' },
        field('Pass, go to', labelSelect(it.t, v => { it.t = v; dlgCommit(); })),
        field('Fail, go to', labelSelect(it.f, v => { it.f = v; dlgCommit(); }))));
  } else if (it.type === 'choice') {
    body = h('div', { class: 'condBody' },
      ...it.options.map((o, oi) => h('div', { class: 'row' },
        textInput(o.text, v => { o.text = v; dlgCommit(); }),
        labelSelect(o.label, v => { o.label = v; dlgCommit(); }),
        h('button', { class: 'x', onclick: () => { it.options.splice(oi, 1); dlgCommit(); renderAll(); } }, '×'))),
      h('button', { onclick: () => { it.options.push({ text: '', label: labelOptions()[0] || '' }); dlgCommit(); renderAll(); } }, '+ Option'));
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

  const isEntry = b.label === 'start';
  return h('div', { class: 'dlgCard' },
    h('div', { class: 'dlgTop' },
      h('span', { class: 'dlgMini' }, `Block ${bi + 1}`),
      isEntry
        ? h('span', { class: 'dlgMini' }, 'start (entry point)')
        : textInput(b.label, v => { renameLabelRefs(b.label, v); if (dlgSel === b.label) dlgSel = v; b.label = v; dlgCommit(); }, 'change'),
      isEntry ? null : h('button', { class: 'x', onclick: () => {
        if (!confirm(`Delete block "${b.label}"?`)) return;
        curBlocks().splice(bi, 1); if (dlgSel === b.label) dlgSel = null; dlgCommit(); renderAll();
      } }, 'Delete block')),
    ...b.items.map((it, i) => itemRow(b, it, i)),
    h('div', {}, addButtons));
}

function charactersCard() {
  return h('div', { class: 'dlgCard' }, h('h3', {}, 'Characters (all conversations)'),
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

// ── Conversations and master scripts ──────────────

function newConversation() {
  const name = (prompt('Conversation name (letters, digits, _ or -; no spaces):') ?? '').trim();
  if (!name) return;
  if (!CONV_NAME.test(name)) return setStatus('Conversation names use letters, digits, _ and -.');
  if (dlgModel.conversations.some(c => c.name === name)) return setStatus(`A conversation named "${name}" already exists.`);
  const d = currentDialogue();
  const layout = {};
  d.dlgLayout[name] = layout;
  dlgModel.conversations.push({ name, blocks: [{ label: 'start', items: [] }], layout });
  dlgConv = dlgModel.conversations.length - 1;
  dlgSel = null;
  dlgCommit(); renderAll();
}

function renameConversation() {
  const old = curConv().name;
  const name = (prompt('New conversation name:', old) ?? '').trim();
  if (!name || name === old) return;
  if (!CONV_NAME.test(name)) return setStatus('Conversation names use letters, digits, _ and -.');
  if (dlgModel.conversations.some(c => c.name === name)) return setStatus(`A conversation named "${name}" already exists.`);
  const d = currentDialogue();
  delete d.dlgLayout[old];
  d.dlgLayout[name] = curConv().layout;
  curConv().name = name;
  // Jumps written as old/label follow the new name
  for (const conv of dlgModel.conversations)
    for (const b of conv.blocks)
      for (const it of b.items) {
        const fix = l => (typeof l === 'string' && l.startsWith(old + '/')) ? name + l.slice(old.length) : l;
        if (it.type === 'queue' || it.type === 'goto') it.label = fix(it.label);
        if (it.type === 'cond' || it.type === 'check') { it.t = fix(it.t); it.f = fix(it.f); }
        if (it.type === 'choice') for (const o of it.options) o.label = fix(o.label);
      }
  dlgCommit(); renderAll();
}

function deleteConversation() {
  if (dlgModel.conversations.length <= 1) return setStatus('A script needs at least one conversation.');
  const conv = curConv();
  if (!confirm(`Delete conversation "${conv.name}"?`)) return;
  delete currentDialogue().dlgLayout[conv.name];
  dlgModel.conversations.splice(dlgConv, 1);
  dlgConv = 0;
  dlgSel = null;
  dlgCommit(); renderAll();
}

function newDialogue() {
  const name = prompt('Script name:');
  if (!name) return;
  data.dialogues.push({ name, source: '[characters]\n\n[conversation First]\n:start\n', dlgLayout: {} });
  dlgIndex = data.dialogues.length - 1; dlgModel = null; dlgSel = null; dlgConv = 0;
  scheduleSave(); renderAll();
}

// ── Views ─────────────────────────────────────────

function setDialogueScript(on) {
  dlgScript = on;
  dlgModel = null;
  renderAll();
}

function activateEditorView(mode) {
  mapMode = mode === 'map';
  dialogueMode = mode === 'dialogue';
  $('#canvas').classList.toggle('hidden', mapMode || dialogueMode);
  $('#mapSvg').classList.toggle('hidden', !mapMode);
  $('#dialogueView').classList.toggle('hidden', !dialogueMode);
  for (const [id, m] of [['tabFlow', 'flow'], ['tabMap', 'map'], ['tabDialogue', 'dialogue']]) {
    const tab = document.getElementById(id);
    if (tab) {
      tab.setAttribute('aria-selected', String(mode === m));
      tab.classList.toggle('on', mode === m);
    }
  }
}

$('#tabFlow').onclick = () => setEditorView('flow');
$('#tabMap').onclick = () => setEditorView('map');
$('#tabDialogue').onclick = () => setEditorView('dialogue');

function setEditorView(mode) {
  const changed = mapMode !== (mode === 'map') || dialogueMode !== (mode === 'dialogue');
  activateEditorView(mode);
  if (changed) renderAll();
}

function renderDlgInspector() {
  const box = $('#inspector');
  box.innerHTML = '';
  if (dlgScript) { box.append(h('p', { class: 'muted' }, 'Editing the script text. Switch to the flowchart to edit blocks.')); return; }
  ensureDlgModel();
  if (!dlgModel) { box.append(h('p', { class: 'muted' }, dlgError || 'Select or create a script.')); return; }

  if (dlgSel !== null) {
    const bi = curBlocks().findIndex(b => b.label === dlgSel);
    if (bi >= 0) { box.append(blockCard(curBlocks()[bi], bi)); return; }
    dlgSel = null;
  }

  box.append(h('p', { class: 'muted' }, `Conversation "${curConv().name}" starts at its start block. Click a block to edit it. Drag from a block's right port to another block to add a jump, or from its bottom port for the false branch of a condition.`));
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
  const convSelect = dlgModel
    ? select(dlgModel.conversations.map((c, i) => [String(i), c.name]), String(dlgConv), v => {
        dlgConv = Number(v); dlgSel = null; renderAll();
      })
    : null;

  box.append(h('div', { class: 'dlgTop', style: 'margin-bottom:8px' },
    select(data.dialogues.map((x, i) => [String(i), x.name]), String(dlgIndex), v => {
      dlgIndex = Number(v); dlgModel = null; dlgSel = null; dlgConv = 0; renderAll();
    }),
    h('button', { onclick: newDialogue }, '+ Script'),
    d ? h('button', { onclick: () => {
      if (!confirm(`Delete script "${d.name}"?`)) return;
      data.dialogues.splice(dlgIndex, 1); dlgIndex = 0; dlgModel = null; dlgSel = null; dlgConv = 0;
      scheduleSave(); renderAll();
    } }, 'Delete script') : null,
    d ? h('span', { class: 'dlgMini' }, 'Conversation') : null,
    convSelect,
    d ? h('button', { onclick: newConversation }, '+ Conversation') : null,
    d ? h('button', { onclick: renameConversation }, 'Rename') : null,
    d ? h('button', { onclick: deleteConversation }, 'Delete conv.') : null,
    d ? h('div', { class: 'viewTabs', role: 'tablist', 'aria-label': 'Script views' },
      h('button', { class: 'viewTab', type: 'button', role: 'tab', 'aria-selected': String(!dlgScript),
        onclick: () => setDialogueScript(false) }, 'Flowchart'),
      h('button', { class: 'viewTab', type: 'button', role: 'tab', 'aria-selected': String(dlgScript),
        onclick: () => setDialogueScript(true) }, 'Script')) : null,
    d && !dlgScript ? h('button', { onclick: () => { autoLayoutDialogue(); scheduleSave(); renderAll(); } }, 'Auto-layout') : null,
    d && !dlgScript && !dlgError ? h('button', { onclick: () => fitDlg() }, 'Fit') : null,
    h('span', { class: 'dlgMini' }, probs.length ? `${probs.length} problem(s)` : 'No problems'),
    h('span', { id: 'dlgStatus', class: 'dlgMini', style: 'color:#7ee08a' }, document.getElementById('status')?.textContent || '')));

  if (!d) {
    box.append(h('p', { class: 'muted' }, 'No scripts yet. Right-click here to add one.'));
    box.oncontextmenu = e => {
      e.preventDefault();
      showCtxMenu(e.clientX, e.clientY, [{ label: 'New script', action: newDialogue }]);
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
    const editor = h('textarea', {
      class: 'scriptEditor',
      spellcheck: 'false',
      oninput: e => { d.source = e.target.value; scheduleSave(); },
      onkeydown: e => {
        // Tab inserts two spaces instead of leaving the editor
        if (e.key !== 'Tab') return;
        e.preventDefault();
        const t = e.target, at = t.selectionStart;
        t.value = t.value.slice(0, at) + '  ' + t.value.slice(t.selectionEnd);
        t.selectionStart = t.selectionEnd = at + 2;
        d.source = t.value;
        scheduleSave();
      }
    }, d.source);
    box.append(h('div', { class: 'muted', style: 'margin-bottom:6px' },
      'This is the script exactly as it exports. Switch to the flowchart to see it drawn.'), editor);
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
      { label: 'New conversation', action: newConversation },
      { label: 'New script', action: newDialogue },
      { label: 'Auto-layout', action: () => { autoLayoutDialogue(); scheduleSave(); renderAll(); } },
      { label: 'Fit view', action: () => fitDlg() },
    ]);
  });
  svg.innerHTML = `<defs>
    <marker id="dm-goto" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="${DLG_EDGE_COLORS.goto}"/></marker>
    <marker id="dm-queue" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="${DLG_EDGE_COLORS.queue}"/></marker>
    <marker id="dm-yes" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="${DLG_EDGE_COLORS.yes}"/></marker>
    <marker id="dm-no" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="${DLG_EDGE_COLORS.no}"/></marker>
    <marker id="dm-choice" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="${DLG_EDGE_COLORS.choice}"/></marker>
  </defs><g id="dlgEdges"></g><g id="dlgNodes"></g><g id="dlgTemp"></g>`;
  if (dlgModel && !Object.keys(dlgLayoutOf()).length) autoLayoutDialogue();
  forceConditionsDown();
  drawDlg();
  if (dlgVBFor !== dlgIndex || !dlgVB) fitDlg(); else applyDlgVB();
}

// ── Right-click menu ──────────────────────────────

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
