// Live sync with Supabase. A board is one row in `boards`, and its data is the editor's export.
// Edits are pushed a moment after they're made, and changes from other editors arrive in real time.
const boardCode = (new URLSearchParams(window.location.search).get('board') || '').trim().toUpperCase();
const sb = boardCode ? supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;

let boardReady = false;     // true once the board has loaded
let applyingRemote = false; // true while another editor's change is being applied
let lastSynced = '';        // the state last known to match the database
let lastVersion = 0;
let pushTimer = null;
let pushInFlight = false;
let pendingRemote = null;   // a remote change held back while the user is editing
let refreshInFlight = false;
let boardName = '';
let refreshFailed = false;

function sameValue(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function arrayIdentity(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
  for (const key of ['id', 'name']) {
    if (item[key] !== undefined && item[key] !== null && item[key] !== '')
      return { key, value: item[key] };
  }
  return null;
}

function sameArrayIdentity(a, b) {
  if (sameValue(a, b)) return true;
  const left = arrayIdentity(a), right = arrayIdentity(b);
  return !!left && !!right && left.key === right.key && left.value === right.value;
}

function diffValues(before, after, path = [], operations = []) {
  if (sameValue(before, after)) return operations;

  if (Array.isArray(before) && Array.isArray(after)) {
    const beforeIdentities = before.map(arrayIdentity);
    const afterIdentities = after.map(arrayIdentity);
    const hasUniqueIdentities = identities => identities.every(Boolean) &&
      new Set(identities.map(identity => JSON.stringify([identity.key, identity.value]))).size === identities.length;

    if (hasUniqueIdentities(beforeIdentities) && hasUniqueIdentities(afterIdentities)) {
      const afterFor = identity => afterIdentities.findIndex(candidate =>
        candidate.key === identity.key && candidate.value === identity.value);
      const beforeFor = identity => beforeIdentities.findIndex(candidate =>
        candidate.key === identity.key && candidate.value === identity.value);
      const retainedBefore = beforeIdentities.filter(identity => afterFor(identity) >= 0);
      const retainedAfter = afterIdentities.filter(identity => beforeFor(identity) >= 0);
      if (retainedBefore.some((identity, index) =>
        identity.key !== retainedAfter[index].key || identity.value !== retainedAfter[index].value)) {
        operations.push({ op: 'set', path, value: after });
        return operations;
      }

      for (let i = 0; i < before.length; i++) {
        const identity = beforeIdentities[i];
        if (afterFor(identity) < 0) operations.push({ op: 'remove', path: [...path, identity] });
      }
      for (let i = 0; i < after.length; i++) {
        const identity = afterIdentities[i];
        const oldIndex = beforeFor(identity);
        if (oldIndex < 0) operations.push({ op: 'insert', path, index: i, value: after[i] });
        else diffValues(before[oldIndex], after[i], [...path, identity], operations);
      }
      return operations;
    }

    const sharedLength = Math.min(before.length, after.length);
    const prefixMatches = before.slice(0, sharedLength)
      .every((item, index) => sameArrayIdentity(item, after[index]));
    if (after.length > before.length) {
      for (let i = 0; i < before.length; i++) diffValues(before[i], after[i], [...path, String(i)], operations);
      for (const item of after.slice(before.length)) operations.push({ op: 'append', path, value: item });
    } else if (prefixMatches && before.length > after.length) {
      for (let i = before.length - 1; i >= after.length; i--)
        operations.push({ op: 'remove', path: [...path, String(i)] });
    } else if (before.length === after.length) {
      for (let i = 0; i < before.length; i++) diffValues(before[i], after[i], [...path, String(i)], operations);
    } else {
      operations.push({ op: 'set', path, value: after });
    }
    return operations;
  }

  if (before && after && typeof before === 'object' && typeof after === 'object' &&
      !Array.isArray(before) && !Array.isArray(after)) {
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
    for (const key of keys) {
      const hadKey = Object.prototype.hasOwnProperty.call(before, key);
      const hasKey = Object.prototype.hasOwnProperty.call(after, key);
      if (!hasKey) operations.push({ op: 'remove', path: [...path, key] });
      else if (!hadKey) operations.push({ op: 'set', path: [...path, key], value: after[key] });
      else diffValues(before[key], after[key], [...path, key], operations);
    }
    return operations;
  }

  operations.push({ op: 'set', path, value: after });
  return operations;
}

function applyOperations(value, operations) {
  let result = JSON.parse(JSON.stringify(value));
  const child = (parent, part) => {
    if (!Array.isArray(parent)) return parent && parent[part];
    const index = typeof part === 'object'
      ? parent.findIndex(item => item && item[part.key] === part.value)
      : Number(part);
    return index < 0 ? undefined : parent[index];
  };
  for (const operation of operations) {
    const path = operation.path;
    if (!path.length) {
      result = JSON.parse(JSON.stringify(operation.value));
      continue;
    }
    if (operation.op === 'append' || operation.op === 'insert') {
      let target = result;
      for (const part of path) target = child(target, part);
      if (Array.isArray(target)) {
        const index = operation.op === 'append' ? target.length : operation.index;
        target.splice(index, 0, JSON.parse(JSON.stringify(operation.value)));
      }
      continue;
    }
    let parent = result;
    for (const part of path.slice(0, -1)) parent = child(parent, part);
    if (!parent) continue;
    const key = path[path.length - 1];
    if (Array.isArray(parent)) {
      const index = typeof key === 'object'
        ? parent.findIndex(item => item && item[key.key] === key.value)
        : Number(key);
      if (index < 0) continue;
      if (operation.op === 'remove') parent.splice(index, 1);
      else parent[index] = JSON.parse(JSON.stringify(operation.value));
    } else if (operation.op === 'remove') {
      if (typeof key === 'string') delete parent[key];
    } else if (typeof key === 'string') {
      parent[key] = JSON.parse(JSON.stringify(operation.value));
    }
  }
  return result;
}

function applyBoardData(row, localOperations = []) {
  const keep = {
    view: { ...view },
    dlgIndex,
    dlgVB: dlgVB ? { ...dlgVB } : null,
    mapMode, dialogueMode
  };
  let canonical;
  applyingRemote = true;
  try {
    loadBundle(row.data || {}, true);
    canonical = buildExport();
    if (localOperations.length) loadBundle(applyOperations(canonical, localOperations), true);
    Object.assign(view, keep.view);
    applyView();
    dlgIndex = keep.dlgIndex;
    dlgModel = null;
    dlgVB = keep.dlgVB;
    mapMode = keep.mapMode;
    dialogueMode = keep.dialogueMode;
    renderAll();
  } finally {
    applyingRemote = false;
  }
  lastSynced = JSON.stringify(canonical);
  lastVersion = Number(row.version) || lastVersion;
}

// Local autosave still runs when there's no board. With a board, edits go to Supabase instead.
const localScheduleSave = scheduleSave;
scheduleSave = function () {
  if (!boardCode) return localScheduleSave();
  if (applyingRemote || !boardReady) return;
  setStatus('Unsaved changes…');
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    pushTimer = null;
    pushBoard();
  }, 600);
};

async function pushBoard() {
  if (!boardReady || applyingRemote || pushInFlight) return;
  const json = buildExport();
  const operations = diffValues(JSON.parse(lastSynced), json);
  if (!operations.length) { setStatus('Saved'); return; }

  setStatus('Saving…');
  let result, error;
  pushInFlight = true;
  try {
    ({ data: result, error } = await sb.rpc('update_board_patch', {
      p_code: boardCode,
      p_operations: operations
    }));
  } catch (err) {
    error = err;
  } finally {
    pushInFlight = false;
  }
  if (error) { setStatus('Save failed: ' + error.message); return; }
  if (!result || !result.data) { setStatus('Save failed: The server returned no updated board.'); return; }

  const localOperations = diffValues(json, buildExport());
  applyBoardData(result, localOperations);
  setStatus('Saved');
  if (localOperations.length) scheduleSave();
  applyHeldRemote();
}

// Save right away when the page is closing
function flushBoard() {
  if (!boardCode || !boardReady) return;
  clearTimeout(pushTimer);
  pushTimer = null;
  pushBoard();
}
window.addEventListener('pagehide', flushBoard);

function isTyping() {
  const el = document.activeElement;
  return !!el && ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName);
}

// Applies a change from another editor. Held back while typing or while a local save is pending.
function applyRemote(row) {
  if (!boardReady) return;
  const version = Number(row.version);
  if (!Number.isFinite(version) || version <= lastVersion) return;
  if (isTyping() || pushTimer || pushInFlight) {
    if (!pendingRemote || version > Number(pendingRemote.version)) pendingRemote = row;
    return;
  }

  applyBoardData(row);
  setStatus('Updated from another editor');
}

function applyHeldRemote() {
  if (!pendingRemote || isTyping() || pushTimer || pushInFlight) return;
  const row = pendingRemote;
  pendingRemote = null;
  applyRemote(row);
}
document.addEventListener('focusout', () => setTimeout(applyHeldRemote, 50));

function subscribeBoard() {
  sb.channel('board:' + boardCode)
    .on('postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'boards', filter: `code=eq.${boardCode}` },
        payload => applyRemote(payload.new))
    .subscribe(status => {
      if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        setStatus('Realtime unavailable; checking for updates every 2 seconds.');
      }
    });
}

// Poll as a fallback so updates still appear if the Realtime channel is unavailable.
async function refreshBoard() {
  if (!boardReady || document.hidden || refreshInFlight) return;
  refreshInFlight = true;
  try {
    const { data: row, error } = await sb.from('boards')
      .select('data, version')
      .eq('code', boardCode)
      .maybeSingle();
    if (error) {
      refreshFailed = true;
      setStatus('Live update check failed: ' + error.message);
      return;
    }
    if (refreshFailed) {
      refreshFailed = false;
      setStatus(`Connected to "${boardName}"`);
    }
    if (row) applyRemote(row);
  } catch (error) {
    refreshFailed = true;
    setStatus('Live update check failed: ' + error.message);
  } finally {
    refreshInFlight = false;
  }
}

// Opens a board: loads its data, shows its code, and starts listening for changes
async function startBoard(code) {
  const { data: row, error } = await sb.from('boards')
    .select('code, name, data, version')
    .eq('code', code)
    .maybeSingle();

  if (error) { setStatus('Could not open board: ' + error.message); renderAll(); return; }
  if (!row) { setStatus(`No board with code ${code}.`); renderAll(); return; }

  loadBundle(row.data || {}, true);
  lastSynced = JSON.stringify(buildExport());
  lastVersion = Number(row.version) || 0;
  boardName = row.name;
  boardReady = true;

  $('#boardCode').textContent = code;
  $('#boardInfo').hidden = false;
  $('#copyBoardCode').onclick = () => navigator.clipboard.writeText(code).then(() => setStatus('Code copied.'));
  $('#copyBoardLink').onclick = () => navigator.clipboard.writeText(window.location.href).then(() => setStatus('Link copied.'));

  subscribeBoard();
  setStatus(`Connected to "${row.name}"`);
  setInterval(refreshBoard, 2000);
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) refreshBoard();
});
