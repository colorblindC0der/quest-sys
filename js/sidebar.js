// ── Left sidebar lists ────────────────────────────
function renderFactions() {
  const box = $('#factionList');
  box.innerHTML = '';
  data.factions.forEach((f, i) => {
    box.append(h('div', { class: 'row itemNameRow' },
      textInput(f.name, v => { renameFactionRefs(f.name, v); f.name = v; }, 'change'),
      h('button', { class: 'x', onclick: () => {
        const used = data.regions.filter(r => r.faction === f.name).length;
        if (used && !confirm(`${used} region(s) use this faction. Remove it anyway?`)) return;
        data.factions.splice(i, 1);
        renameFactionRefs(f.name, '');
        afterStructure();
      } }, '×')));
  });
}

function renameFactionRefsSafe(oldName, newName) { renameFactionRefs(oldName, newName); }

function renderRegions() {
  const box = $('#regionList');
  box.innerHTML = '';
  data.regions.forEach((r, i) => {
    box.append(h('div', { class: 'worldItem' },
      h('div', { class: 'row itemNameRow' },
        textInput(r.name, v => { renameRegionRefs(r.name, v); r.name = v; }, 'change'),
        h('button', { class: 'x', onclick: () => {
          const used = data.planets.filter(p => p.region === r.name).length;
          if (used && !confirm(`${used} planet(s) are in this region. Remove it anyway?`)) return;
          data.regions.splice(i, 1);
          renameRegionRefs(r.name, '');
          afterStructure();
        } }, '×')),
      h('div', { class: 'row' },
        field('Faction', factionSelect(r.faction, v => { r.faction = v; })))));
  });
}

function renderPlanets() {
  const box = $('#planetList');
  box.innerHTML = '';
  data.planets.forEach((p, i) => {
    const isCollapsed = collapsedPlanets.has(p);
    const toggle = h('button', { class: 'x', onclick: () => {
      if (collapsedPlanets.has(p)) collapsedPlanets.delete(p);
      else collapsedPlanets.add(p);
      renderPlanets();
    } }, isCollapsed ? '▸' : '▾');

    const header = h('div', { class: 'row itemNameRow' },
      toggle,
      textInput(p.name, v => { renamePlanetRefs(p.name, v); p.name = v; }, 'change'),
      isCollapsed ? h('span', { class: 'muted' }, p.region || 'no region') : null,
      h('button', { class: 'x', onclick: () => {
        const used = namedInUse(p.name);
        if (used && !confirm(`${used} quest(s) use this planet. Remove it anyway?`)) return;
        data.planets.splice(i, 1);
        renamePlanetRefs(p.name, '');
        afterStructure();
      } }, '×'));

    const body = h('div', {},
      field('Region', regionSelect(p.region, v => { p.region = v; })),
      h('div', { class: 'row' },
        field('X', numberInput(p.x, v => { p.x = v; })),
        field('Y', numberInput(p.y, v => { p.y = v; }))),
      field('Description', textareaInput(p.description, v => { p.description = v; })));

    box.append(h('div', { class: 'worldItem' }, header, isCollapsed ? null : body));
  });
}

function renderWorld() {
  const box = $('#worldList');
  box.innerHTML = '';
  data.worldVariables.forEach((v, i) => {
    const isCollapsed = collapsedWorld.has(v);

    const toggle = h('button', { class: 'x', onclick: () => {
      if (collapsedWorld.has(v)) collapsedWorld.delete(v);
      else collapsedWorld.add(v);
      renderWorld();
    } }, isCollapsed ? '▸' : '▾');

    const header = h('div', { class: 'row itemNameRow' },
      toggle,
      textInput(v.name, val => { renameWorldRefs(v.name, val); v.name = val; }, 'change'),
      isCollapsed ? h('span', { class: 'muted' }, v.type) : null,
      h('button', { class: 'x', onclick: () => { data.worldVariables.splice(i, 1); afterStructure(); } }, '×')
    );

    const body = h('div', { class: 'row' },
      select(WORLD_TYPES.map(t => [t, t]), v.type, val => { v.type = val; }, true),
      v.type === 'flag'
        ? flagStateSelect(v.defaultValue, val => { v.defaultValue = val; })
        : numberInput(v.defaultValue, val => { v.defaultValue = val; })
    );

    box.append(h('div', { class: 'worldItem' }, header, isCollapsed ? null : body));
  });
}

function renameFactionRefsAll(oldName, newName) { renameFactionRefs(oldName, newName); }

function updatePlanetDatalist() {
  const list = $('#planetNames');
  list.innerHTML = '';
  for (const p of data.planets) list.append(h('option', { value: p.name }));
}


// ── Skills and perks ──────────────────────────────
const CHARACTERS = ['Pilot', 'Diplomat', 'Engineer'];

function addSkill() {
  const id = (prompt('Skill id (letters, digits, underscores):') ?? '').trim();
  if (!id) return;
  if (!/^[A-Za-z0-9_]+$/.test(id)) return setStatus('Invalid skill id.');
  if (data.skills.some(sk => sk.id === id)) return setStatus('That skill already exists.');
  data.skills.push({ id, name: id, character: 'Pilot', max: 10 });
  afterStructure();
}

function renderSkills() {
  const box = $('#skillList');
  if (!box) return;
  box.innerHTML = '';
  data.skills.forEach((sk, i) => {
    box.append(h('div', { class: 'worldItem' },
      h('div', { class: 'row' },
        textInput(sk.name, v => { sk.name = v; }, 'change'),
        h('button', { class: 'x', onclick: () => {
          const used = data.perks.filter(p => p.skill === sk.id).length;
          if (used && !confirm(`${used} perk(s) use this skill. Remove it anyway?`)) return;
          data.skills.splice(i, 1);
          afterStructure();
        } }, '×')),
      h('div', { class: 'row' },
        field('Character', select(CHARACTERS.map(c => [c, c]), sk.character, v => { sk.character = v; afterEdit(); })),
        field('Max', numberInput(sk.max, v => { sk.max = Math.max(1, Math.min(10, v)); })))));
  });
}

function addPerk() {
  const id = (prompt('Perk id (letters, digits, underscores):') ?? '').trim();
  if (!id) return;
  if (!/^[A-Za-z0-9_]+$/.test(id)) return setStatus('Invalid perk id.');
  if (data.perks.some(p => p.id === id)) return setStatus('That perk already exists.');
  data.perks.push({ id, title: id, description: '', character: 'Pilot', skill: (data.skills[0] || {}).id || '', level: 1 });
  afterStructure();
}

// Perk effects are defined in Unity. This list sets when a perk unlocks and what it's called.
function renderPerks() {
  const box = $('#perkList');
  if (!box) return;
  box.innerHTML = '';
  data.perks.forEach((p, i) => {
    box.append(h('div', { class: 'worldItem' },
      h('div', { class: 'row' },
        textInput(p.title, v => { p.title = v; }, 'change'),
        h('button', { class: 'x', onclick: () => { data.perks.splice(i, 1); afterStructure(); } }, '×')),
      h('div', { class: 'row' },
        field('Character', select(CHARACTERS.map(c => [c, c]), p.character, v => { p.character = v; afterEdit(); })),
        field('Skill', select(data.skills.map(s => [s.id, s.name || s.id]), p.skill, v => { p.skill = v; afterEdit(); })),
        field('At level', numberInput(p.level, v => { p.level = Math.max(1, Math.min(10, v)); }))),
      field('Description', textareaInput(p.description, v => { p.description = v; }))));
  });
}

$('#btnAddSkill').onclick = addSkill;
$('#btnAddPerk').onclick = addPerk;
