// Entry page: create a board, or join one with its code.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';   // no 0/O or 1/I/L
const CODE_LENGTH = 6;

const sb = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

const $e = s => document.querySelector(s);

function setMessage(text, isError = false) {
  const el = $e('#message');
  el.textContent = text;
  el.className = isError ? 'error' : 'ok';
}

function randomCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(CODE_LENGTH));
  return Array.from(bytes, b => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
}

function boardLink(code) {
  return new URL(`editor.html?board=${encodeURIComponent(code)}`, window.location.href).href;
}

function showShare(code, name) {
  $e('#shareCode').textContent = code;
  $e('#share').hidden = false;
  setMessage(`Created "${name}".`);
}

function copyText(text, label) {
  navigator.clipboard.writeText(text)
    .then(() => setMessage(`${label} copied.`))
    .catch(() => setMessage(`Could not copy. Select the text manually.`, true));
}

$e('#copyCodeBtn').onclick = () => copyText($e('#shareCode').textContent, 'Code');
$e('#copyLinkBtn').onclick = () => copyText(boardLink($e('#shareCode').textContent), 'Link');
$e('#openBoardBtn').onclick = () => openBoard($e('#shareCode').textContent);

function openBoard(code) {
  // The editor will read this once it's connected to Supabase
  window.location.href = `editor.html?board=${encodeURIComponent(code)}`;
}

async function createBoard() {
  const name = $e('#newName').value.trim();
  if (!name) return setMessage('Give the board a name.', true);

  $e('#createBtn').disabled = true;
  try {
    // A collision is unlikely, but retry a few times if the code is already taken
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = randomCode();
      const { error } = await sb.from('boards').insert({ code, name, data: {} });
      if (!error) {
        showShare(code, name);
        return;
      }
      if (error.code !== '23505') throw error;   // 23505 = code already exists
    }
    setMessage('Could not find a free code. Try again.', true);
  } catch (err) {
    setMessage('Could not create the board: ' + err.message, true);
  } finally {
    $e('#createBtn').disabled = false;
  }
}

async function joinBoard() {
  const code = $e('#joinCode').value.trim().toUpperCase();
  if (!code) return setMessage('Enter a board code.', true);

  $e('#joinBtn').disabled = true;
  try {
    const { data, error } = await sb.from('boards').select('code, name').eq('code', code).maybeSingle();
    if (error) throw error;
    if (!data) return setMessage(`No board with code ${code}.`, true);
    setMessage(`Joining "${data.name}"…`);
    openBoard(data.code);
  } catch (err) {
    setMessage('Could not join: ' + err.message, true);
  } finally {
    $e('#joinBtn').disabled = false;
  }
}

$e('#createBtn').onclick = createBoard;
$e('#joinBtn').onclick = joinBoard;
$e('#joinCode').addEventListener('keydown', e => { if (e.key === 'Enter') joinBoard(); });
$e('#newName').addEventListener('keydown', e => { if (e.key === 'Enter') createBoard(); });
