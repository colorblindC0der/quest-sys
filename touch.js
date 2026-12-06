// ── Touch: pinch to zoom, and a long press opens the right-click menu ──
const touchPoints = new Map();
let pinchPrev = null;
let longPressTimer = null;
let longPressStart = null;

function cancelLongPress() { clearTimeout(longPressTimer); longPressTimer = null; longPressStart = null; }

function startLongPress(e) {
  if (e.pointerType !== 'touch') return;
  cancelLongPress();
  longPressStart = { x: e.clientX, y: e.clientY };
  const target = e.target, x = e.clientX, y = e.clientY;
  longPressTimer = setTimeout(() => {
    longPressTimer = null;
    drag = null;
    dlgDrag = null;
    target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x, clientY: y }));
  }, 550);
}

function pinchOf() {
  const pts = [...touchPoints.values()];
  if (pts.length < 2) return null;
  const [a, b] = pts;
  return { dist: Math.hypot(a.x - b.x, a.y - b.y), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
}

function applyPinch(now) {
  if (!pinchPrev || !now || !pinchPrev.dist || !now.dist) return;
  const f = pinchPrev.dist / now.dist;   // below 1 when the fingers spread apart: zoom in
  if (dialogueMode) {
    if (!dlgVB || !$('#dlgSvg')) return;
    const w = dlgWorld({ clientX: now.mid.x, clientY: now.mid.y });
    dlgVB.x = w.x - (w.x - dlgVB.x) * f;
    dlgVB.y = w.y - (w.y - dlgVB.y) * f;
    dlgVB.w *= f;
    dlgVB.h *= f;
    applyDlgVB();
  } else if (!mapMode) {
    const r = svgRoot.getBoundingClientRect();
    const mx = now.mid.x - r.left, my = now.mid.y - r.top;
    const nk = Math.min(2.5, Math.max(0.3, view.k / f));
    view.x = mx - (mx - view.x) * (nk / view.k);
    view.y = my - (my - view.y) * (nk / view.k);
    view.k = nk;
    applyView();
  }
}

document.addEventListener('pointerdown', e => {
  touchPoints.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (touchPoints.size >= 2) {
    cancelLongPress();
    drag = null;
    dlgDrag = null;
    pinchPrev = pinchOf();
  }
});

document.addEventListener('pointermove', e => {
  if (!touchPoints.has(e.pointerId)) return;
  touchPoints.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (touchPoints.size >= 2) {
    applyPinch(pinchOf());
    pinchPrev = pinchOf();
    return;
  }
  if (longPressStart && Math.hypot(e.clientX - longPressStart.x, e.clientY - longPressStart.y) > 10) cancelLongPress();
});

function endPointer(e) {
  touchPoints.delete(e.pointerId);
  if (touchPoints.size < 2) pinchPrev = null;
  cancelLongPress();
}
document.addEventListener('pointerup', endPointer);
document.addEventListener('pointercancel', endPointer);

// Dialogue canvas interaction
svgNS && document.addEventListener('pointerdown', e => {
  const svg = $('#dlgSvg');
  if (!svg || !svg.contains(e.target)) return;
  startLongPress(e);
  const dport = e.target.closest('.port.out');
  const dnode = e.target.closest('.dnode');
  const dedge = e.target.closest('.dlgEdge');
  if (dport) { dlgDrag = { type: 'link', from: dport.dataset.dport }; return; }
  if (dnode) {
    const label = dnode.dataset.label;
    const w = dlgWorld(e);
    const p = dlgPos(label);
    dlgDrag = { type: 'node', label, off: { x: w.x - p.x, y: w.y - p.y }, moved: false };
    dlgSel = label;
    renderInspector();
    drawDlg();
    return;
  }
  if (dedge) {
    const key = dedge.dataset.key;
    const edge = dlgEdges().find(x => dlgEdgeKey(x) === key);
    if (edge && confirm(`Remove this link (${edge.kind} to "${edge.to}")?`)) removeDlgEdge(edge);
  }
  if (!dport && !dnode && !dedge && e.button === 0 && dlgVB) {
    const r = svg.getBoundingClientRect();
    dlgDrag = { type: 'pan', sx: e.clientX, sy: e.clientY, vb: { ...dlgVB }, scale: dlgVB.w / r.width };
  }
});

let dlgDrag = null;

document.addEventListener('pointermove', e => {
  if (!dlgDrag) return;
  const svg = $('#dlgSvg');
  if (!svg) return;
  if (dlgDrag.type === 'pan') {
    dlgVB.x = dlgDrag.vb.x - (e.clientX - dlgDrag.sx) * dlgDrag.scale;
    dlgVB.y = dlgDrag.vb.y - (e.clientY - dlgDrag.sy) * dlgDrag.scale;
    applyDlgVB();
    return;
  }
  const w = dlgWorld(e);
  if (dlgDrag.type === 'node') {
    dlgLayoutOf(currentDialogue())[dlgDrag.label] = { x: w.x - dlgDrag.off.x, y: w.y - dlgDrag.off.y };
    dlgDrag.moved = true;
    drawDlg();
  } else if (dlgDrag.type === 'link') {
    const a = dlgPos(dlgDrag.from);
    $('#dlgTemp').innerHTML = '';
    $('#dlgTemp').append(svgEl('path', {
      d: `M${a.x + NW},${a.y + NH / 2} L${w.x},${w.y}`,
      fill: 'none', stroke: '#fff', 'stroke-width': 2, 'stroke-dasharray': '6 4', 'pointer-events': 'none'
    }));
  }
});

document.addEventListener('pointerup', e => {
  if (!dlgDrag) return;
  if (dlgDrag.type === 'link') {
    const temp = $('#dlgTemp');
    if (temp) temp.innerHTML = '';
    const target = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('.dnode');
    if (target && target.dataset.label !== dlgDrag.from) createDlgLink(dlgDrag.from, target.dataset.label);
  } else if (dlgDrag.type === 'node' && dlgDrag.moved) {
    forceConditionsDown();
    drawDlg();
    scheduleSave();
  }
  dlgDrag = null;
});
