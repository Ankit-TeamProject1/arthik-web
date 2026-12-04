// Jewellery books: where each family piece is kept. No money, weight or type is stored anywhere.
// A Jewellery book is a third kind of book (next to Wealth and Expense). It is never part of Net Worth,
// Expense totals or Financial health. Photos are separate encrypted files next to the book's data.
import { sealBytes, openBytes, newPhotoKey } from './crypto.js';

const rid = () => [...crypto.getRandomValues(new Uint8Array(6))].map(x => x.toString(36).padStart(2, '0')).join('').slice(0, 10);
export const BEH = { NORMAL: 'Normal', NOTE: 'Asks who has it', SOLD: 'Sold', GIFTED: 'Gifted' };
const START = [['Home', 'NORMAL'], ['For repair', 'NOTE'], ['Sold', 'SOLD'], ['Locker', 'NORMAL'], ['Gifted', 'GIFTED']];

export function makeJewelBook(name) {
  return { name, bookType: 'JEWELLERY', currencyCode: 'INR', isArchived: false, bid: rid() + rid(), photoKey: newPhotoKey(),
    locations: START.map(([n, beh], i) => ({ id: rid(), name: n, beh, order: i })), pieces: [], transfers: [] };
}
export const activeLocs = b => (b.locations || []).filter(l => !l.deletedAt).sort((x, y) => (x.order || 0) - (y.order || 0));
const locOf = (b, id) => (b.locations || []).find(l => l.id === id);
export const locName = (b, id) => (locOf(b, id) || {}).name || 'Unknown place';
export const livePieces = b => (b.pieces || []).filter(p => !p.deletedAt);
/** The moves of a piece that count (deleted ones do not), oldest first, each with its "from". */
export function chain(b, p) {
  const ts = (b.transfers || []).map((t, i) => ({ t, i })).filter(x => x.t.pieceId === p.id && !x.t.deletedAt).sort((a, c) => a.t.at - c.t.at || a.i - c.i).map(x => x.t);
  let cur = p.locationId; return ts.map(t => { const r = { ...t, from: cur }; cur = t.toId; return r; });
}
export function whereNow(b, p) { const c = chain(b, p); return c.length ? c[c.length - 1].toId : p.locationId; }
export const photoIds = (b, p) => [p.photoId, p.slipId, ...(b.transfers || []).filter(t => t.pieceId === p.id).map(t => t.photoId)].filter(Boolean);

const fdate = ts => new Date(ts).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const dtLocal = ts => { const d = new Date(ts), p = n => String(n).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes()); };

/** X = what the app gives us: { h, sheetForm, toast, mutate, canEdit, currentBook, chipRow, bookHeader, who, pc, photoRoot, closeModal } */
export function makeJewel(X) {
  const { h } = X;
  const cache = new Map();
  const pth = (b, id, thumb) => X.photoRoot(b) + '/' + id + (thumb ? '.t' : '') + '.enc';

  // ---------- photos: compress in the browser, encrypt, store as separate files ----------
  async function compress(file, edge, kb, crop) {
    const url = URL.createObjectURL(file), im = new Image(); im.src = url;
    try { await im.decode(); } catch { await new Promise((res, rej) => { if (im.complete && im.naturalWidth) return res(); im.onload = res; im.onerror = () => rej(new Error('That file is not a picture this browser can read. Try another photo.')); }); }
    const cr = crop || { x: 0, y: 0, w: im.naturalWidth, h: im.naturalHeight };
    const draw = (e, q) => { const s = Math.min(1, e / Math.max(cr.w, cr.h)), c = document.createElement('canvas'); c.width = Math.max(1, Math.round(cr.w * s)); c.height = Math.max(1, Math.round(cr.h * s)); c.getContext('2d').drawImage(im, cr.x, cr.y, cr.w, cr.h, 0, 0, c.width, c.height); return new Promise(r => c.toBlob(r, 'image/jpeg', q)); };
    let e = edge, q = 0.85, b = await draw(e, q), n = 0;
    while (b && b.size > kb * 1024 && n < 14) { if (q > 0.5) q -= 0.07; else e = Math.round(e * 0.85); b = await draw(e, q); n++; }
    URL.revokeObjectURL(url); if (!b) throw new Error('Could not prepare the photo.'); return b;
  }
  /** Crop screen: drag the box or its corners; presets for the shape. Resolves { x, y, w, h } in the photo's own pixels, or null if cancelled. */
  function cropDialog(file) {
    return new Promise(resolve => {
      const url = URL.createObjectURL(file), im = new Image(); let W = 0, H = 0, r = { x: 0, y: 0, w: 0, h: 0 }, ratio = null, drag = null; const MIN = 40;
      const stage = h('div', { class: 'cstage' }), box = h('div', { class: 'cbox' }), done = v => { URL.revokeObjectURL(url); ov.remove(); resolve(v); };
      const hs = ['nw', 'ne', 'sw', 'se'].map(k => h('div', { class: 'chand ' + k, 'data-k': k }));
      box.append(...hs);
      const paint = () => { box.style.left = r.x + 'px'; box.style.top = r.y + 'px'; box.style.width = r.w + 'px'; box.style.height = r.h + 'px'; };
      const preset = (rt) => { ratio = rt; if (!rt) { r = { x: 0, y: 0, w: W, h: H }; } else { let w = W * 0.9, hh = w / rt; if (hh > H * 0.9) { hh = H * 0.9; w = hh * rt; } r = { x: (W - w) / 2, y: (H - hh) / 2, w, h: hh }; } paint(); chips.forEach(([c, v]) => c.classList.toggle('on', v === rt)); };
      const defs = [['Whole photo', null], ['Square', 1], ['4 : 3', 4 / 3], ['3 : 4', 3 / 4]], chips = defs.map(([l, v]) => [h('button', { type: 'button', class: 'chip2', onclick: () => preset(v) }, l), v]);
      const pt = e => { const b = stage.getBoundingClientRect(); return { x: Math.max(0, Math.min(W, e.clientX - b.left)), y: Math.max(0, Math.min(H, e.clientY - b.top)) }; };
      stage.addEventListener('pointerdown', e => { const k = e.target.dataset && e.target.dataset.k; if (!k && !box.contains(e.target)) return; e.preventDefault(); stage.setPointerCapture(e.pointerId); const q = pt(e); drag = { k: k || 'move', q, r: { ...r } }; });
      stage.addEventListener('pointermove', e => { if (!drag) return; e.preventDefault(); const q = pt(e);
        if (drag.k === 'move') { r.x = Math.max(0, Math.min(W - r.w, drag.r.x + q.x - drag.q.x)); r.y = Math.max(0, Math.min(H - r.h, drag.r.y + q.y - drag.q.y)); }
        else { const sx = drag.k.includes('w') ? -1 : 1, sy = drag.k.includes('n') ? -1 : 1, ax = sx > 0 ? drag.r.x : drag.r.x + drag.r.w, ay = sy > 0 ? drag.r.y : drag.r.y + drag.r.h;
          let w = Math.max(MIN, sx > 0 ? q.x - ax : ax - q.x), hh = Math.max(MIN, sy > 0 ? q.y - ay : ay - q.y); const mw = sx > 0 ? W - ax : ax, mh = sy > 0 ? H - ay : ay;
          if (ratio) hh = w / ratio; if (w > mw) { w = mw; if (ratio) hh = w / ratio; } if (hh > mh) { hh = mh; if (ratio) w = hh * ratio; }
          r = { x: sx > 0 ? ax : ax - w, y: sy > 0 ? ay : ay - hh, w, h: hh }; }
        paint(); });
      const end = () => { drag = null; }; stage.addEventListener('pointerup', end); stage.addEventListener('pointercancel', end);
      const use = h('button', { type: 'button', class: 'btn primary' }, 'Use this crop'), no = h('button', { type: 'button', class: 'btn ghost' }, 'Cancel');
      use.onclick = () => { const k = im.naturalWidth / W; const whole = r.w >= W - 1 && r.h >= H - 1; done(whole ? { x: 0, y: 0, w: im.naturalWidth, h: im.naturalHeight } : { x: Math.round(r.x * k), y: Math.round(r.y * k), w: Math.max(1, Math.round(r.w * k)), h: Math.max(1, Math.round(r.h * k)) }); };
      no.onclick = () => done(null);
      const ov = h('div', { class: 'overlay jcropov' }, h('div', { class: 'jcrop' }, h('h3', null, 'Crop photo'), h('p', { class: 'small' }, 'Drag the box to move it, drag a corner to resize.'), stage, h('div', { class: 'tabrow' }, chips.map(c => c[0])), h('div', { class: 'actions' }, use, no)));
      document.body.append(ov);
      im.onload = () => { const im2 = h('img', { class: 'cimg', alt: 'Photo to crop', src: url, draggable: 'false' }); stage.append(im2, box); im2.onload = null; requestAnimationFrame(() => { W = im2.clientWidth; H = im2.clientHeight; preset(null); }); };
      im.onerror = () => done(null); im.src = url;
    });
  }
  async function putPhoto(b, id, blobs) {
    const put = async (blob, thumb) => X.pc().upload(await sealBytes(new Uint8Array(await blob.arrayBuffer()), b.photoKey), null, pth(b, id, thumb));
    await put(blobs.full, false); await put(blobs.thumb, true);
    cache.set(b.bid + id, Promise.resolve(URL.createObjectURL(blobs.full))); cache.set(b.bid + id + 't', Promise.resolve(URL.createObjectURL(blobs.thumb)));
  }
  function photoUrl(b, id, thumb) {
    const k = b.bid + id + (thumb ? 't' : '');
    if (!cache.has(k)) cache.set(k, (async () => { const f = await X.pc().download(pth(b, id, thumb)); if (!f) throw new Error('missing'); return URL.createObjectURL(new Blob([await openBytes(f.text, b.photoKey)], { type: 'image/jpeg' })); })().catch(e => { cache.delete(k); throw e; }));
    return cache.get(k);
  }
  function img(b, id, thumb, cls) {
    const el = h('img', { class: (cls || 'jimg') + ' ph', alt: '' });
    photoUrl(b, id, thumb).then(u => { el.src = u; el.classList.remove('ph'); }).catch(() => { el.classList.remove('ph'); el.classList.add('bad'); el.alt = 'Photo not available'; });
    return el;
  }
  const dropPhotos = (b, ids) => Promise.all(ids.filter(Boolean).flatMap(id => [X.pc().remove(pth(b, id, false)), X.pc().remove(pth(b, id, true))].map(p => p.catch(() => {}))));
  function viewer(b, id) {
    const ov = h('div', { class: 'overlay jview', onclick: () => ov.remove() }, h('div', { class: 'jfull' }, img(b, id, false, 'jbig'), h('button', { class: 'btn', type: 'button' }, 'Close')));
    document.body.append(ov);
  }
  /** A photo picker with Take photo (camera) and Choose from gallery. get() -> { blobs, id, removed } */
  function photoField(b, existingId, required) {
    const st = { blobs: null, id: existingId || null, removed: false, busy: false };
    const prev = h('div', { class: 'pprev' }), msg = h('div', { class: 'small' });
    const show = () => { if (typeof cropBtn !== 'undefined') cropBtn.style.display = st.file && st.blobs ? '' : 'none'; return prev.replaceChildren(st.blobs ? h('img', { class: 'jimg', alt: '', src: URL.createObjectURL(st.blobs.thumb) }) : (st.id && !st.removed) ? img(b, st.id, true) : h('div', { class: 'small' }, required ? 'No photo yet' : 'No photo (optional)')); };
    const pick = cap => { const i = document.createElement('input'); i.type = 'file'; i.accept = 'image/*'; i.style.cssText = 'position:fixed;left:-9999px;opacity:0'; if (cap) i.setAttribute('capture', 'environment'); document.body.append(i);
      i.onchange = async () => { const f = i.files && i.files[0]; i.remove(); if (!f) return; await prepare(f); };
      i.click(); };
    const prepare = async f => { const crop = await cropDialog(f); if (!crop) { msg.textContent = 'Cancelled, nothing changed.'; return; } st.busy = true; msg.textContent = 'Preparing photo…';
      try { const full = await compress(f, 1600, 240, crop), thumb = await compress(f, 360, 40, crop); st.blobs = { full, thumb }; st.file = f; st.removed = false; msg.textContent = 'Ready · ' + Math.round(full.size / 1024) + ' KB'; } catch (e) { msg.textContent = e.message; }
      st.busy = false; show(); };
    const cropBtn = h('button', { class: 'btn', type: 'button', style: { display: 'none' }, onclick: () => st.file && prepare(st.file) }, 'Crop again');
    const el = h('div', { class: 'pfield' }, prev, h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', onclick: () => pick(true) }, 'Take photo'), h('button', { class: 'btn', type: 'button', onclick: () => pick(false) }, 'Choose from gallery'), cropBtn,
      !required ? h('button', { class: 'link', type: 'button', onclick: () => { st.blobs = null; st.removed = true; msg.textContent = ''; show(); } }, 'Remove') : null), msg);
    show(); return { el, st, has: () => !!(st.blobs || (st.id && !st.removed)) };
  }

  const mutateJ = (bname, fn) => X.mutate(d => { const b = (d.books || []).find(x => x.bookType === 'JEWELLERY' && !x.isArchived && x.name === bname); if (!b) throw new Error('This book was not found.'); fn(b, d); });
  const ed = () => X.canEdit();

  // ---------- forms ----------
  function openItem(b, piece) {
    const bname = b.name, edit = !!piece, moved = edit && chain(b, piece).length > 0, newId = rid();
    X.sheetForm(edit ? 'Edit item' : 'Add item', api => {
      const name = h('input', { type: 'text', maxlength: 60, placeholder: 'e.g. Gold necklace', 'aria-label': 'Item name', value: piece ? piece.name : '', autocomplete: 'off' });
      const photo = photoField(b, piece && piece.photoId, true), slip = photoField(b, piece && piece.slipId, false);
      const locs = activeLocs(b); if (piece && !locs.some(l => l.id === piece.locationId) && locOf(b, piece.locationId)) locs.push(locOf(b, piece.locationId));
      const sel = h('select', { 'aria-label': 'Location' }, h('option', { value: '' }, 'Choose where it is…'), locs.map(l => h('option', { value: l.id, selected: piece && piece.locationId === l.id }, l.name)));
      const notes = h('textarea', { rows: 2, maxlength: 400, placeholder: 'Notes (optional)', 'aria-label': 'Notes' }, piece ? piece.notes || '' : '');
      const go = h('button', { type: 'button', class: 'btn primary big' }, edit ? 'Save changes' : 'Add item');
      go.onclick = () => {
        if (!name.value.trim()) return api.fail('Enter a name for the item.');
        if (!photo.has()) return api.fail('Add a photo of the item.');
        if (!moved && !sel.value) return api.fail('Choose where it is now.');
        if (photo.st.busy || slip.st.busy) return api.fail('Wait for the photo to finish.');
        const old = { p: piece && piece.photoId, s: piece && piece.slipId };
        api.run(go, 'Saving…', async () => {
          let pid = photo.st.id, sid = slip.st.removed ? null : slip.st.id;
          if (photo.st.blobs) { pid = rid(); await putPhoto(b, pid, photo.st.blobs); }
          if (slip.st.blobs) { sid = rid(); await putPhoto(b, sid, slip.st.blobs); }
          await mutateJ(bname, bb => {
            if (edit) { const p = (bb.pieces || []).find(x => x.id === piece.id); if (!p) throw new Error('This item was removed on another device.'); p.name = name.value.trim(); p.photoId = pid; p.slipId = sid; p.notes = notes.value.trim(); if (!moved && sel.value) p.locationId = sel.value; p.editedAt = Date.now(); }
            else { bb.pieces = bb.pieces || []; if (!bb.pieces.some(x => x.id === newId)) bb.pieces.push({ id: newId, name: name.value.trim(), photoId: pid, slipId: sid, notes: notes.value.trim(), locationId: sel.value, addedAt: Date.now(), by: X.who() }); }
          });
          if (edit) { const gone = [old.p !== pid ? old.p : null, old.s !== sid ? old.s : null]; dropPhotos(b, gone); }
        }).then(ok => { if (ok && !edit) location.hash = '#/piece/' + newId; });
      };
      return h('div', null, h('div', { class: 'flbl' }, 'Name'), name, h('div', { class: 'flbl' }, 'Photo (required)'), photo.el,
        h('div', { class: 'flbl' }, moved ? 'Where it is now: ' + locName(b, whereNow(b, piece)) + ' (use Transfer to move it)' : 'Location'), moved ? null : sel,
        h('div', { class: 'flbl' }, 'Notes'), notes, h('div', { class: 'flbl' }, 'Purchase slip (optional photo)'), slip.el, h('div', { class: 'actions' }, go));
    });
  }
  function openTransfer(b, piece, tr) {
    const bname = b.name, ch = chain(b, piece), cur = tr ? (ch.find(x => x.id === tr.id) || {}).from : whereNow(b, piece), newId = rid();
    X.sheetForm(tr ? 'Edit transfer' : 'Transfer', api => {
      const st = { to: tr ? tr.toId : '', keep: 'KEEP' };
      const locs = activeLocs(b).filter(l => l.id !== cur); if (tr && !locs.some(l => l.id === tr.toId) && locOf(b, tr.toId)) locs.push(locOf(b, tr.toId));
      const extra = h('div'), who = h('input', { type: 'text', maxlength: 60, autocomplete: 'off', 'aria-label': 'Name' }), note = h('input', { type: 'text', maxlength: 200, placeholder: 'Note (optional)', 'aria-label': 'Note', value: tr ? tr.note || '' : '', autocomplete: 'off' });
      if (tr && tr.with) who.value = tr.with;
      const photo = photoField(b, tr && tr.photoId, false), when = tr ? h('input', { type: 'datetime-local', value: dtLocal(tr.at), 'aria-label': 'Date and time' }) : null;
      const paint = () => { const l = locOf(b, st.to);
        extra.replaceChildren(l && l.beh === 'NOTE' ? h('div', null, h('div', { class: 'flbl' }, 'Who has it? (jeweller or shop name)'), who) : null,
          l && l.beh === 'GIFTED' ? h('div', null, h('div', { class: 'flbl' }, 'Gifted to whom? (required)'), who) : null,
          l && l.beh === 'SOLD' && !tr ? h('div', null, h('div', { class: 'flbl' }, 'After selling'), X.chipRow([['KEEP', 'Keep it in history (stays in Sold)'], ['DELETE', 'Delete it from my items (goes to Trash)']], () => st.keep, v => { st.keep = v; paint(); })) : null); };
      const sel = h('select', { 'aria-label': 'Move to', onchange: e => { st.to = e.target.value; paint(); } }, h('option', { value: '' }, 'Choose where it is going…'), locs.map(l => h('option', { value: l.id, selected: st.to === l.id }, l.name)));
      paint();
      const go = h('button', { type: 'button', class: 'btn primary big' }, tr ? 'Save transfer' : 'Move it');
      go.onclick = () => {
        const l = locOf(b, st.to); if (!l) return api.fail('Choose where it is going.');
        if (l.beh === 'GIFTED' && !who.value.trim()) return api.fail('Enter who it was gifted to.');
        if (photo.st.busy) return api.fail('Wait for the photo to finish.');
        const holder = (l.beh === 'GIFTED' || l.beh === 'NOTE') ? who.value.trim() : '', delAfter = l.beh === 'SOLD' && !tr && st.keep === 'DELETE', oldPhoto = tr && tr.photoId;
        api.run(go, 'Saving…', async () => {
          let pid = photo.st.removed ? null : photo.st.id;
          if (photo.st.blobs) { pid = rid(); await putPhoto(b, pid, photo.st.blobs); }
          await mutateJ(bname, bb => {
            const p = (bb.pieces || []).find(x => x.id === piece.id); if (!p) throw new Error('This item was removed on another device.');
            if (tr) { const t = (bb.transfers || []).find(x => x.id === tr.id); if (!t) throw new Error('This transfer was removed on another device.'); t.toId = st.to; t.note = note.value.trim(); t.with = holder; t.photoId = pid; if (when && when.value) t.at = new Date(when.value).getTime() || t.at; t.editedAt = Date.now(); }
            else { bb.transfers = bb.transfers || []; if (!bb.transfers.some(x => x.id === newId)) bb.transfers.push({ id: newId, pieceId: piece.id, toId: st.to, note: note.value.trim(), with: holder, photoId: pid, at: Date.now(), by: X.who() });
              if (delAfter) { p.deletedAt = Date.now(); p.deletedBy = X.who(); p.deletedWhy = 'Sold'; } }
          });
          if (tr && oldPhoto && oldPhoto !== pid) dropPhotos(b, [oldPhoto]);
        }).then(ok => { if (ok && delAfter) { X.toast('Moved to Sold and removed from My items. It is in Trash if you need it.'); location.hash = '#/items'; } });
      };
      return h('div', null, h('div', { class: 'jtr' }, img(b, piece.photoId, true), h('div', null, h('b', null, piece.name), h('div', { class: 'small' }, 'From: ' + locName(b, cur)))),
        h('div', { class: 'flbl' }, 'Move to'), sel, extra, h('div', { class: 'flbl' }, 'Photo (optional, e.g. locker slip or jeweller bill)'), photo.el,
        h('div', { class: 'flbl' }, 'Note'), note, when ? h('div', null, h('div', { class: 'flbl' }, 'Date and time'), when) : h('div', { class: 'small' }, 'Date, time and who moved it are saved automatically.'), h('div', { class: 'actions' }, go));
    });
  }
  function openLoc(b, loc) {
    const bname = b.name, edit = !!loc, newId = rid();
    X.sheetForm(edit ? 'Edit place' : 'Add a place', api => {
      const st = { beh: loc ? loc.beh || 'NORMAL' : 'NORMAL' }, name = h('input', { type: 'text', maxlength: 40, placeholder: 'e.g. SBI Locker – Mom', 'aria-label': 'Place name', value: loc ? loc.name : '', autocomplete: 'off' });
      const go = h('button', { type: 'button', class: 'btn primary big' }, edit ? 'Save' : 'Add place');
      go.onclick = () => {
        const n = name.value.trim(); if (!n) return api.fail('Enter a name.');
        if (activeLocs(b).some(l => l.name.toLowerCase() === n.toLowerCase() && (!loc || l.id !== loc.id))) return api.fail('A place with this name already exists.');
        api.run(go, 'Saving…', () => mutateJ(bname, bb => { bb.locations = bb.locations || [];
          if (edit) { const l = bb.locations.find(x => x.id === loc.id); if (!l) throw new Error('This place was removed on another device.'); l.name = n; l.beh = st.beh; }
          else if (!bb.locations.some(x => x.id === newId)) bb.locations.push({ id: newId, name: n, beh: st.beh, order: bb.locations.length + 1, by: X.who() }); }));
      };
      return h('div', null, h('div', { class: 'flbl' }, 'Name'), name, h('div', { class: 'flbl' }, 'When a piece is moved here'),
        X.chipRow([['NORMAL', 'Nothing extra'], ['NOTE', 'Ask who has it'], ['SOLD', 'Ask: keep or delete'], ['GIFTED', 'Ask who it was gifted to']], () => st.beh, v => { st.beh = v; }), h('div', { class: 'actions' }, go));
    });
  }

  // ---------- pages ----------
  const empty = t => h('div', { class: 'card' }, h('p', { class: 'small' }, t));
  function pageHome(b) {
    const ps = livePieces(b), moves = (b.transfers || []).filter(t => !t.deletedAt && ps.some(p => p.id === t.pieceId)).sort((x, y) => y.at - x.at).slice(0, 5);
    return h('div', null, X.bookHeader('Jewellery', b.name),
      h('div', { class: 'jbtns' }, ed() ? h('a', { class: 'jbig', href: '#/items', onclick: e => { e.preventDefault(); openItem(b); } }, h('span', { class: 'jico' }, '＋'), h('b', null, 'Add item'), h('small', null, 'Photo, place, notes')) : null,
        h('a', { class: 'jbig', href: '#/items' }, h('span', { class: 'jico' }, '◈'), h('b', null, 'My items'), h('small', null, ps.length + (ps.length === 1 ? ' piece' : ' pieces')))),
      moves.length ? h('section', { class: 'card' }, h('h2', null, 'Recent moves'), h('div', { class: 'list' }, moves.map(t => { const p = ps.find(x => x.id === t.pieceId), c = chain(b, p).find(x => x.id === t.id);
        return h('a', { class: 'jmove jrow', href: '#/piece/' + p.id }, img(b, p.photoId, true), h('div', null, h('b', null, p.name), h('div', { class: 'small' }, locName(b, c ? c.from : p.locationId) + ' → ' + locName(b, t.toId) + ' · ' + fdate(t.at))));
      }))) : null,
      !ps.length ? empty(ed() ? 'No items yet. Tap Add item to start.' : 'No items yet.') : null);
  }
  function pageItems(b) {
    const ps = livePieces(b), q = h('input', { type: 'search', placeholder: 'Search by name', 'aria-label': 'Search items', autocomplete: 'off' }), box = h('div');
    const paint = () => { const s = q.value.trim().toLowerCase(), by = new Map();
      ps.filter(p => !s || p.name.toLowerCase().includes(s)).forEach(p => { const k = whereNow(b, p); if (!by.has(k)) by.set(k, []); by.get(k).push(p); });
      const order = [...activeLocs(b).map(l => l.id), ...[...by.keys()].filter(k => !activeLocs(b).some(l => l.id === k))].filter(k => by.has(k));
      box.replaceChildren(...(order.length ? order.map(k => h('section', { class: 'jsec' }, h('h2', null, locName(b, k) + ' · ' + by.get(k).length),
        h('div', { class: 'jstrip' }, by.get(k).sort((x, y) => x.name.localeCompare(y.name)).map(p => h('a', { class: 'jtile', href: '#/piece/' + p.id }, img(b, p.photoId, true, 'jtimg'), h('b', null, p.name), p.notes ? h('span', { class: 'small' }, p.notes.slice(0, 40)) : null))))) : [empty(s ? 'Nothing matches “' + q.value + '”.' : 'No items yet.')])); };
    q.addEventListener('input', paint); paint();
    return h('div', null, X.bookHeader('My items', b.name), q, ed() ? h('div', { class: 'row', style: { margin: '10px 0' } }, h('button', { class: 'btn primary', type: 'button', onclick: () => openItem(b) }, '+ Add item')) : null, box);
  }
  function pagePiece(b, id) {
    const p = (b.pieces || []).find(x => x.id === id);
    if (!p) return h('div', null, X.bookHeader('Item', b.name), empty('This item was not found. It may have been deleted.'), h('a', { class: 'btn', href: '#/items' }, 'My items'));
    const now = whereNow(b, p), ch = chain(b, p).reverse();
    const del = () => { if (!confirm('Delete “' + p.name + '”? It moves to Trash and can be restored by anyone in this book.')) return; mutateJ(b.name, bb => { const x = bb.pieces.find(y => y.id === p.id); if (x) { x.deletedAt = Date.now(); x.deletedBy = X.who(); } }).then(() => { X.toast('Moved to Trash'); location.hash = '#/items'; }).catch(e => X.toast(e.message, true)); };
    const delTr = t => { if (!confirm('Delete this move? Where now will be recalculated. It goes to Trash and can be restored.')) return; mutateJ(b.name, bb => { const x = bb.transfers.find(y => y.id === t.id); if (x) { x.deletedAt = Date.now(); x.deletedBy = X.who(); } }).then(() => { X.toast('Move deleted'); X.route(); }).catch(e => X.toast(e.message, true)); };
    const first = h('div', { class: 'jhist' }, h('div', { class: 'jdot' }), h('div', null, h('b', null, 'Added at ' + locName(b, p.locationId)), h('div', { class: 'small' }, fdate(p.addedAt) + (p.by ? ' · by ' + p.by : ''))));
    return h('div', null, X.bookHeader(p.name, b.name),
      p.deletedAt ? h('div', { class: 'note' }, 'This item is in Trash. ', h('a', { href: '#/trash' }, 'Open Trash to restore it')) : null,
      ed() && !p.deletedAt ? h('div', { class: 'jtop' }, h('button', { class: 'btn primary', type: 'button', onclick: () => openTransfer(b, p) }, 'Transfer'), h('button', { class: 'btn', type: 'button', onclick: () => openItem(b, p) }, 'Edit'), h('button', { class: 'btn danger', type: 'button', onclick: del }, 'Delete')) : null,
      h('div', { class: 'jhero', onclick: () => viewer(b, p.photoId) }, img(b, p.photoId, false, 'jheroimg')),
      h('section', { class: 'card' }, h('div', { class: 'small' }, 'WHERE NOW'), h('div', { class: 'jnow' }, locName(b, now) + (ch.length && ch[0].with ? ' · ' + ch[0].with : '')), p.notes ? h('p', null, p.notes) : null,
        p.slipId ? h('div', null, h('div', { class: 'small' }, 'Purchase slip (tap to view)'), h('div', { onclick: () => viewer(b, p.slipId), class: 'jslip' }, img(b, p.slipId, true))) : null),
      h('section', { class: 'card' }, h('h2', null, 'History'),
        ch.map(t => h('div', { class: 'jhist' }, h('div', { class: 'jdot' }), h('div', { class: 'jgrow' }, h('b', null, locName(b, t.from) + ' → ' + locName(b, t.toId)), h('div', { class: 'small' }, fdate(t.at) + (t.by ? ' · by ' + t.by : '') + (t.with ? ' · ' + t.with : '')), t.note ? h('div', null, t.note) : null,
          t.photoId ? h('div', { class: 'jslip', onclick: () => viewer(b, t.photoId) }, img(b, t.photoId, true)) : null),
          ed() && !p.deletedAt ? h('div', { class: 'jacts' }, h('button', { class: 'link', type: 'button', onclick: () => openTransfer(b, p, t) }, 'Edit'), h('button', { class: 'link', type: 'button', onclick: () => delTr(t) }, 'Delete')) : null)), first));
  }
  function pageLocations(b) {
    const ps = livePieces(b), cnt = id => ps.filter(p => whereNow(b, p) === id).length;
    const del = l => { if (cnt(l.id)) return X.toast('Move the ' + cnt(l.id) + ' item(s) out of “' + l.name + '” first.', true); if (!confirm('Delete the place “' + l.name + '”? It can be restored from Trash.')) return; mutateJ(b.name, bb => { const x = bb.locations.find(y => y.id === l.id); if (x) { x.deletedAt = Date.now(); x.deletedBy = X.who(); } }).then(() => { X.toast('Place deleted'); X.route(); }).catch(e => X.toast(e.message, true)); };
    return h('div', null, X.bookHeader('Places', b.name), ed() ? h('div', { style: { margin: '0 0 10px' } }, h('button', { class: 'btn primary', type: 'button', onclick: () => openLoc(b) }, '+ Add a place')) : null,
      h('section', { class: 'card' }, h('div', { class: 'list' }, activeLocs(b).map(l => h('div', { class: 'brow2' }, h('span', null, h('b', null, l.name), h('div', { class: 'small' }, cnt(l.id) + ' item(s) · ' + BEH[l.beh || 'NORMAL'])),
        ed() ? h('span', { class: 'row' }, h('button', { class: 'btn', type: 'button', onclick: () => openLoc(b, l) }, 'Edit'), h('button', { class: 'btn danger', type: 'button', onclick: () => del(l) }, 'Delete')) : null)))),
      h('a', { class: 'btn', href: '#/trash' }, 'Trash'));
  }
  function pageTrash(b) {
    const pcs = (b.pieces || []).filter(p => p.deletedAt), ids = new Set((b.pieces || []).filter(p => p.deletedAt).map(p => p.id));
    const trs = (b.transfers || []).filter(t => t.deletedAt && !ids.has(t.pieceId)), lcs = (b.locations || []).filter(l => l.deletedAt);
    const act = (fn, msg) => async () => { try { await fn(); X.toast(msg); X.route(); } catch (e) { X.toast(e.message, true); } };
    const row = (title, sub, restore, forever, thumb) => h('div', { class: 'brow2' }, h('span', { class: 'jmove' }, thumb || null, h('span', null, h('b', null, title), h('div', { class: 'small' }, sub))),
      ed() ? h('span', { class: 'row' }, h('button', { class: 'btn', type: 'button', onclick: restore }, 'Restore'), h('button', { class: 'btn danger', type: 'button', onclick: () => { if (confirm('Delete forever? This cannot be undone.')) forever(); } }, 'Delete forever')) : null);
    const rows = [
      ...pcs.map(p => row(p.name, (p.deletedWhy === 'Sold' ? 'Sold · ' : 'Deleted ') + fdate(p.deletedAt) + (p.deletedBy ? ' · by ' + p.deletedBy : ''),
        act(() => mutateJ(b.name, bb => { const x = bb.pieces.find(y => y.id === p.id); if (x) { delete x.deletedAt; delete x.deletedBy; delete x.deletedWhy; } }), 'Restored ✓'),
        act(async () => { const ph = photoIds(b, p); await mutateJ(b.name, bb => { bb.pieces = bb.pieces.filter(y => y.id !== p.id); bb.transfers = (bb.transfers || []).filter(t => t.pieceId !== p.id); }); dropPhotos(b, ph); }, 'Deleted forever'), img(b, p.photoId, true))),
      ...trs.map(t => { const p = (b.pieces || []).find(x => x.id === t.pieceId); return row('Move of ' + (p ? p.name : 'an item') + ' → ' + locName(b, t.toId), 'Deleted ' + fdate(t.deletedAt),
        act(() => mutateJ(b.name, bb => { const x = bb.transfers.find(y => y.id === t.id); if (x) { delete x.deletedAt; delete x.deletedBy; } }), 'Restored ✓'),
        act(async () => { await mutateJ(b.name, bb => { bb.transfers = bb.transfers.filter(y => y.id !== t.id); }); dropPhotos(b, [t.photoId]); }, 'Deleted forever')); }),
      ...lcs.map(l => row('Place: ' + l.name, 'Deleted ' + fdate(l.deletedAt), act(() => mutateJ(b.name, bb => { const x = bb.locations.find(y => y.id === l.id); if (x) { delete x.deletedAt; delete x.deletedBy; } }), 'Restored ✓'),
        act(async () => { if ((b.pieces || []).some(p => p.locationId === l.id) || (b.transfers || []).some(t => t.toId === l.id)) throw new Error('This place appears in history, so it cannot be deleted forever.'); await mutateJ(b.name, bb => { bb.locations = bb.locations.filter(y => y.id !== l.id); }); }, 'Deleted forever')))];
    return h('div', null, X.bookHeader('Trash', b.name), rows.length ? h('section', { class: 'card' }, h('div', { class: 'list' }, rows)) : empty('Nothing in Trash. Deleted items, moves and places wait here so anyone in this book can restore them.'), h('a', { class: 'btn', href: '#/locations' }, 'Back to places'));
  }
  function page(b, pg, arg) {
    if (pg === 'items') return pageItems(b);
    if (pg === 'piece') return pagePiece(b, arg);
    if (pg === 'locations') return pageLocations(b);
    if (pg === 'trash') return pageTrash(b);
    return pageHome(b);
  }
  async function copyPhotos(b, fromRoot, toRoot, onStep, fromC, toC) {   // used when a book is shared: the photo files move to the shared folder
    const ids = new Set(); (b.pieces || []).forEach(p => { if (p.photoId) ids.add(p.photoId); if (p.slipId) ids.add(p.slipId); }); (b.transfers || []).forEach(t => { if (t.photoId) ids.add(t.photoId); });
    const files = [...ids].flatMap(id => [id + '.enc', id + '.t.enc']); let n = 0;
    for (const f of files) { const d = await fromC.download(fromRoot + '/' + f); if (d) { try { await toC.upload(d.text, null, toRoot + '/' + f); } catch (e) { if (e.message !== 'CONFLICT') throw e; } } onStep && onStep(++n, files.length); }
  }
  return { page, openItem, copyPhotos, dropPhotos };
}
