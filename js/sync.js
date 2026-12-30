// Live sync with Supabase. A board is one row in `boards`, and its data is the editor's export.
// Edits are pushed a moment after they're made, and changes from other editors arrive in real time.
const boardCode = new URLSearchParams(window.location.search).get('board');
const sb = boardCode ? supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;

const POLL_MS = 3000;       // how often each editor checks the board for changes

let boardReady = false;     // true once the board has loaded
let applyingRemote = false; // true while another editor's change is being applied
let lastSynced = '';        // the state last known to match the database
let pushTimer = null;
let pendingRemote = null;   // a remote change held back while the user is editing

// Local autosave still runs when there's no board. With a board, edits go to Supabase instead.
const localScheduleSave = scheduleSave;
scheduleSave = function () {
  if (!boardCode) return localScheduleSave();
  if (applyingRemote) return;
  if (!boardReady) { setStatus('Not connected to the board, so changes are not being saved. See the console.'); return; }
  setStatus('Unsaved changes…');
  clearTimeout(pushTimer);
  pushTimer = setTimeout(pushBoard, 600);
};

async function pushBoard() {
  if (!boardReady || applyingRemote) return;
  const json = buildExport();
  const text = JSON.stringify(json);
  if (text === lastSynced) { setStatus('Saved'); return; }

  setStatus('Saving…');
  const { error } = await sb.from('boards')
    .update({ data: json, updated_at: new Date().toISOString() })
    .eq('code', boardCode);
  if (error) { setStatus('Save failed: ' + error.message); return; }

  lastSynced = text;
  setStatus('Saved');
  applyHeldRemote();
}

// Save right away when the page is closing
function flushBoard() {
  if (!boardCode || !boardReady) return;
  clearTimeout(pushTimer);
  pushBoard();
}
window.addEventListener('pagehide', flushBoard);

// Only a text field counts as typing. A focused dropdown or button used to hold changes back.
function isTyping() {
  const el = document.activeElement;
  if (!el) return false;
  if (el.tagName === 'TEXTAREA') return true;
  return el.tagName === 'INPUT' && !['checkbox', 'radio', 'button', 'submit', 'range', 'color', 'file'].includes(el.type);
}

// Applies a change from another editor. Held back while typing or while a local save is pending.
function applyRemote(row) {
  if (!boardReady) return;
  const text = JSON.stringify(row.data || {});
  if (text === lastSynced) return;
  if (isTyping() || pushTimer) { pendingRemote = row; return; }

  const keep = {
    view: { ...view },
    dlgIndex, dlgConv,
    dlgVB: dlgVB ? { ...dlgVB } : null,
    mapMode, dialogueMode
  };

  applyingRemote = true;
  try {
    loadBundle(row.data || {}, true);
    Object.assign(view, keep.view);
    applyView();
    dlgIndex = keep.dlgIndex;
    dlgConv = keep.dlgConv;
    dlgModel = null;
    dlgVB = keep.dlgVB;
    renderAll();
  } finally {
    applyingRemote = false;
  }

  lastSynced = JSON.stringify(buildExport());
  setStatus('Updated from another editor');
}

function applyHeldRemote() {
  if (!pendingRemote || isTyping() || pushTimer) return;
  const row = pendingRemote;
  pendingRemote = null;
  applyRemote(row);
}
document.addEventListener('focusout', () => setTimeout(applyHeldRemote, 50));
// Held changes are applied as soon as the user stops typing, even without a focus change
setInterval(applyHeldRemote, 500);

function subscribeBoard() {
  sb.channel('board:' + boardCode)
    .on('postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'boards', filter: `code=eq.${boardCode}` },
        payload => {
          console.log('Live update received', payload);
          applyRemote(payload.new);
        })
    .subscribe(status => {
      console.log('Realtime status:', status);
      if (status === 'SUBSCRIBED') setStatus('Live');
      if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') setStatus('Live updates unavailable. Edits still save. See the console.');
    });
}

// Reads the board's current data and applies it if another editor changed it
async function pollBoard() {
  if (!boardReady || applyingRemote) return;
  if (pushTimer) return;   // our own save is pending; it will report when it finishes

  const time = new Date().toLocaleTimeString();
  const { data: row, error } = await sb.from('boards').select('data').eq('code', boardCode).maybeSingle();
  if (error) {
    console.error('Board check failed:', error);
    setStatus(`Check failed at ${time}. See the console.`);
    return;
  }
  if (!row) return;

  const before = lastSynced;
  applyRemote({ data: row.data });
  if (lastSynced === before) setStatus(`Up to date (checked ${time})`);
}

// Opens a board: loads its data, shows its code, and starts listening for changes
async function startBoard(code) {
  const { data: row, error } = await sb.from('boards')
    .select('code, name, data')
    .eq('code', code)
    .maybeSingle();

  if (error) { console.error('Board load failed:', error); setStatus('Could not open board: ' + error.message); renderAll(); return; }
  if (!row) { setStatus(`No board with code ${code}.`); renderAll(); return; }

  loadBundle(row.data || {}, true);
  lastSynced = JSON.stringify(buildExport());
  boardReady = true;

  $('#boardCode').textContent = code;
  $('#boardInfo').hidden = false;
  $('#copyBoardCode').onclick = () => navigator.clipboard.writeText(code).then(() => setStatus('Code copied.'));
  $('#copyBoardLink').onclick = () => navigator.clipboard.writeText(window.location.href).then(() => setStatus('Link copied.'));

  subscribeBoard();
  // Fallback: check the board every few seconds, so changes arrive even if the realtime feed doesn't deliver
  setInterval(pollBoard, POLL_MS);
  setStatus(`Connected to "${row.name}"`);
}
