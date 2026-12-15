// Trip books: friends put money into a common pool, spend from it, and also pay for things themselves
// and split them among the people who shared. The app keeps who put in what, who spent what, and
// works out who should pay whom at the end. A Trip book is never part of Net Worth, Expense totals or Financial health.
// All money is worked out in paise (whole numbers) so totals always match to the paisa.
import { buildWorkbook } from './broker.js';

const rid = () => [...crypto.getRandomValues(new Uint8Array(6))].map(x => x.toString(36).padStart(2, '0')).join('').slice(0, 10);
export const KINDS = { CONTRIB: 'Contribution to the pool', POOL: 'Expense from the pool', PAID: 'Paid by a friend' };
const SHORT = { CONTRIB: 'Contribution by', POOL: 'From pool', PAID: 'Paid by' };
const P = a => Math.round((+a || 0) * 100);      // rupees -> paise
const R = p => p / 100;                            // paise -> rupees

export function makeTripBook(name, cur, me) {
  const m = { id: rid(), name: me || 'Me' };
  return { name, bookType: 'TRIP', currencyCode: cur || 'INR', isArchived: false, status: 'OPEN', holderId: m.id, members: [m], entries: [], payments: [], lastShare: [] };
}
export const liveMembers = b => (b.members || []).filter(m => !m.deletedAt);
export const liveEntries = b => (b.entries || []).filter(e => !e.deletedAt);
export const livePayments = b => (b.payments || []).filter(p => !p.deletedAt);
export const memberName = (b, id) => ((b.members || []).find(m => m.id === id) || {}).name || 'Someone';
export const holderOf = b => { const ms = liveMembers(b); return ms.find(m => m.id === b.holderId) || ms[0] || null; };

/** Split paise equally among the members; the spare paise go to the first names in the list. */
export function splitEqual(paise, ids) {
  const n = ids.length; if (!n) return {};
  const base = Math.floor(paise / n); let rem = paise - base * n; const out = {};
  ids.forEach(id => { out[id] = base + (rem > 0 ? 1 : 0); if (rem > 0) rem--; });
  return out;
}
const sharers = (b, e) => { const order = liveMembers(b).map(m => m.id), ids = (e.shareIds || []).filter(id => order.includes(id)); return (ids.length ? ids : order).sort((x, y) => order.indexOf(x) - order.indexOf(y)); };

/** The whole picture: per person, pool totals, and who should pay whom. */
export function calcTrip(b) {
  const ms = liveMembers(b), rows = {}; ms.forEach(m => { rows[m.id] = { id: m.id, name: m.name, contributed: 0, paid: 0, poolShare: 0, paidShare: 0 }; });
  let poolIn = 0, poolOut = 0, paidTotal = 0;
  for (const e of liveEntries(b)) {
    const a = P(e.amount);
    if (e.kind === 'CONTRIB') { poolIn += a; if (rows[e.memberId]) rows[e.memberId].contributed += a; continue; }
    const sh = splitEqual(a, sharers(b, e));
    if (e.kind === 'POOL') { poolOut += a; for (const [id, v] of Object.entries(sh)) rows[id].poolShare += v; }
    else if (e.kind === 'PAID') { paidTotal += a; if (rows[e.memberId]) rows[e.memberId].paid += a; for (const [id, v] of Object.entries(sh)) rows[id].paidShare += v; }
  }
  const poolLeft = poolIn - poolOut, holder = holderOf(b);
  const list = ms.map(m => { const r = rows[m.id]; r.net = r.contributed + r.paid - r.poolShare - r.paidShare; r.bal = r.net - (holder && holder.id === m.id ? poolLeft : 0); r.settled = 0; return r; });
  for (const p of livePayments(b)) { const f = rows[p.fromId], t = rows[p.toId], a = P(p.amount); if (f) { f.bal += a; f.settled -= a; } if (t) { t.bal -= a; t.settled += a; } }
  return { rows: list, poolIn, poolOut, poolLeft, paidTotal, total: poolOut + paidTotal, holderId: holder ? holder.id : null, transfers: suggest(list.map(r => ({ id: r.id, bal: r.bal }))) };
}
/** Fewest payments: always match the person who is owed most with the person who owes most. */
export function suggest(bals) {
  const cr = bals.filter(x => x.bal > 0).map(x => ({ ...x })).sort((a, c) => c.bal - a.bal), de = bals.filter(x => x.bal < 0).map(x => ({ id: x.id, bal: -x.bal })).sort((a, c) => c.bal - a.bal), out = [];
  let i = 0, j = 0;
  while (i < cr.length && j < de.length) { const a = Math.min(cr[i].bal, de[j].bal); if (a > 0) out.push({ from: de[j].id, to: cr[i].id, amount: a }); cr[i].bal -= a; de[j].bal -= a; if (cr[i].bal <= 0) i++; if (de[j].bal <= 0) j++; }
  return out;
}

const fdate = ts => new Date(ts).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
const dkey = ts => { const d = new Date(ts), p = n => String(n).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); };
const sharedText = (b, e) => { const ids = sharers(b, e), all = liveMembers(b).length; return ids.length === all ? 'Everyone' : ids.map(id => memberName(b, id)).join(', '); };

/** Every entry in date order with the running pool balance. */
export function statementLines(b) {
  const es = liveEntries(b).map((e, i) => ({ e, i })).sort((x, y) => x.e.at - y.e.at || x.i - y.i);
  let pool = 0;
  return es.map(({ e }) => { const a = P(e.amount); if (e.kind === 'CONTRIB') pool += a; else if (e.kind === 'POOL') pool -= a;
    return { e, at: e.at, type: SHORT[e.kind] + (e.kind !== 'POOL' ? ' ' + memberName(b, e.memberId) : ''), who: e.kind === 'POOL' ? memberName(b, (holderOf(b) || {}).id) : memberName(b, e.memberId), note: e.note || '', amount: a, shared: e.kind === 'CONTRIB' ? '' : sharedText(b, e), pool: e.kind === 'PAID' ? null : pool }; });
}
/** One person's own lines: what they put in, what they paid, and their share of each expense. */
export function memberLines(b, id) {
  const out = []; let run = 0;
  for (const { e } of liveEntries(b).map((e, i) => ({ e, i })).sort((x, y) => x.e.at - y.e.at || x.i - y.i)) {
    const a = P(e.amount);
    if (e.kind === 'CONTRIB') { if (e.memberId === id) { run += a; out.push({ at: e.at, text: 'Put into the pool' + (e.note ? ' · ' + e.note : ''), plus: a, minus: 0, run }); } continue; }
    const sh = splitEqual(a, sharers(b, e));
    if (e.kind === 'PAID' && e.memberId === id) { run += a; out.push({ at: e.at, text: 'Paid for ' + (e.note || 'an expense') + ' (' + sharedText(b, e) + ')', plus: a, minus: 0, run }); }
    if (sh[id]) { run -= sh[id]; out.push({ at: e.at, text: 'My share of ' + (e.note || (e.kind === 'POOL' ? 'a pool expense' : 'an expense')) + ' (' + R(a).toLocaleString('en-IN') + ' among ' + Object.keys(sh).length + ')', plus: 0, minus: sh[id], run }); }
  }
  return out;
}

/** Plain text for WhatsApp. */
export function summaryText(b, money) {
  const c = calcTrip(b), nm = id => memberName(b, id), m = p => money(R(p)), L = [];
  L.push('*' + b.name + '* · trip account' + (b.status === 'SETTLED' ? ' (settled)' : ''));
  L.push('Pool: in ' + m(c.poolIn) + ', spent ' + m(c.poolOut) + ', left ' + m(c.poolLeft) + (c.holderId ? ' (held by ' + nm(c.holderId) + ')' : ''));
  if (c.paidTotal) L.push('Paid by friends and split: ' + m(c.paidTotal));
  L.push('Whole trip cost: ' + m(c.total), '');
  L.push('*Each person*');
  c.rows.forEach(r => L.push('• ' + r.name + ': put in ' + m(r.contributed) + (r.paid ? ', paid ' + m(r.paid) : '') + ', share of cost ' + m(r.poolShare + r.paidShare)));
  L.push('');
  if (c.transfers.length) { L.push('*To settle up*'); c.transfers.forEach(t => L.push('• ' + nm(t.from) + ' pays ' + nm(t.to) + ' ' + m(t.amount))); } else L.push('*Everything is settled.*');
  const pays = livePayments(b); if (pays.length) { L.push('', 'Already paid:'); pays.forEach(p => L.push('• ' + nm(p.fromId) + ' paid ' + nm(p.toId) + ' ' + m(P(p.amount)) + ' on ' + fdate(p.at))); }
  return L.join('\n');
}
export function statementText(b, money) {
  const m = p => money(R(p)), L = [summaryText(b, money), '', '*Statement*'];
  statementLines(b).forEach(l => L.push(fdate(l.at) + ' · ' + l.type + ' · ' + m(l.amount) + (l.note ? ' · ' + l.note : '') + (l.shared ? ' · shared by ' + l.shared : '')));
  return L.join('\n');
}
export function buildTripXlsx(b) {
  const c = calcTrip(b), nm = id => memberName(b, id);
  const stm = [['Date', 'Type', 'Who', 'Note', 'Amount', 'Shared by', 'Pool balance'], ...statementLines(b).map(l => [dkey(l.at), l.type, l.who, l.note, R(l.amount), l.shared, l.pool == null ? '' : R(l.pool)])];
  const sum = [['Person', 'Put into pool', 'Paid personally', 'Share of pool expenses', 'Share of friend-paid expenses', 'Gets back / (pays)'], ...c.rows.map(r => [r.name, R(r.contributed), R(r.paid), R(r.poolShare), R(r.paidShare), R(r.bal)]),
    [''], ['To settle up'], ...c.transfers.map(t => [nm(t.from) + ' pays ' + nm(t.to), R(t.amount)]), [''], ['Payments already made'], ...livePayments(b).map(p => [nm(p.fromId) + ' paid ' + nm(p.toId), P(p.amount) / 100, dkey(p.at)])];
  return buildWorkbook([{ name: 'Summary', rows: sum, widths: [26, 16, 16, 20, 24, 18] }, { name: 'Statement', rows: stm, widths: [12, 20, 16, 28, 12, 28, 14] }]);
}

/** Applies a "new entry" or "new payment" operation to the data. Safe to run twice (it checks the id). Used by saving and by the offline queue. */
export function tripApply(d, op) {
  const b = (d.books || []).find(x => x.bookType === 'TRIP' && !x.isArchived && x.name === op.book); if (!b) throw new Error('This trip was not found any more.');
  if (b.status === 'SETTLED') throw new Error('This trip is settled. Reopen it first to add more.');
  if (op.type === 'trip.entry') { b.entries = b.entries || []; if (!b.entries.some(e => e.id === op.entry.id)) b.entries.push(op.entry); if (op.entry.kind !== 'CONTRIB' && op.entry.shareIds && op.entry.shareIds.length) b.lastShare = op.entry.shareIds.slice(); }
  else if (op.type === 'trip.payment') { b.payments = b.payments || []; if (!b.payments.some(p => p.id === op.payment.id)) b.payments.push(op.payment); }
}

/** X = what the app gives us: { h, sheetForm, toast, mutate, submit, canEdit, currentBook, chipRow, bookHeader, who, money, route, closeModal, download } */
export function makeTrip(X) {
  const { h } = X, ed = () => X.canEdit(), ad = () => (X.canAdd ? X.canAdd() : X.canEdit()), money = a => X.money(a), mm = p => money(R(p));
  const empty = t => h('div', { class: 'empty' }, t);
  const open = b => b.status !== 'SETTLED';
  const mutT = (bname, fn) => X.mutate(d => { const b = (d.books || []).find(x => x.bookType === 'TRIP' && !x.isArchived && x.name === bname); if (!b) throw new Error('This trip was not found.'); fn(b, d); });
  const guard = b => { if (!open(b)) { X.toast('This trip is settled. Reopen it from Settle up to change anything.', true); return false; } return true; };

  // ---------- add or edit an entry ----------
  function openEntry(b, kind, e) {
    if (!guard(b)) return; const ms = liveMembers(b), isEdit = !!e;
    const st = { kind: e ? e.kind : kind, amount: e ? String(e.amount) : '', date: dkey(e ? e.at : Date.now()), member: e ? e.memberId : (X.myId ? X.myId(b) : ms[0].id), note: e ? e.note || '' : '', share: new Set(e ? sharers(b, e) : (b.lastShare && b.lastShare.length ? b.lastShare.filter(id => ms.some(m => m.id === id)) : ms.map(m => m.id))) };
    if (!st.share.size) ms.forEach(m => st.share.add(m.id));
    X.sheetForm(isEdit ? 'Change entry' : kind === 'CONTRIB' ? 'Add contribution' : 'Add expense', api => {
      const box = h('div'), paint = () => {
        const isC = st.kind === 'CONTRIB', amt = h('input', { type: 'text', inputmode: 'decimal', value: st.amount, placeholder: '0', 'aria-label': 'Amount', autocomplete: 'off', oninput: ev => { st.amount = ev.target.value; upd(); } });
        const info = h('div', { class: 'small' }), upd = () => { const a = P(st.amount); if (isC || !(a > 0) || !st.share.size) { info.textContent = ''; return; } const n = st.share.size; info.textContent = n === 1 ? 'Only one person shares it.' : 'About ' + mm(Math.floor(a / n)) + ' each among ' + n + ' people.'; };
        box.replaceChildren(
          !isEdit && !isC ? h('div', null, h('div', { class: 'flbl' }, 'Who paid?'), X.chipRow([['POOL', 'The pool'], ['PAID', 'A friend paid']], () => st.kind, v => { st.kind = v; paint(); })) : null,
          h('div', { class: 'flbl' }, 'Amount'), amt, h('div', { class: 'flbl' }, 'Date'), h('input', { type: 'date', value: st.date, 'aria-label': 'Date', onchange: ev => { st.date = ev.target.value; } }),
          isC || st.kind === 'PAID' ? h('div', null, h('div', { class: 'flbl' }, isC ? 'Who put it in?' : 'Which friend paid?'), X.chipRow(ms.map(m => [m.id, m.name]), () => st.member, v => { st.member = v; })) : null,
          !isC ? h('div', null, h('div', { class: 'flbl' }, 'Who shares this expense?'),
            h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn', onclick: () => { ms.forEach(m => st.share.add(m.id)); paint(); } }, 'Everyone')),
            h('div', { class: 'chips' }, ms.map(m => h('button', { type: 'button', class: 'chip2' + (st.share.has(m.id) ? ' on' : ''), 'aria-pressed': st.share.has(m.id) ? 'true' : 'false', onclick: () => { st.share.has(m.id) ? st.share.delete(m.id) : st.share.add(m.id); paint(); } }, m.name))), info) : null,
          h('div', { class: 'flbl' }, 'Note (optional)'), h('input', { type: 'text', value: st.note, placeholder: isC ? 'e.g. first instalment' : 'e.g. Dinner at the beach', 'aria-label': 'Note', autocomplete: 'off', oninput: ev => { st.note = ev.target.value; } }));
        upd();
      };
      paint();
      const save = h('button', { type: 'button', class: 'btn primary big' }, isEdit ? 'Save changes' : 'Add');
      save.onclick = () => {
        const a = Math.round((parseFloat(String(st.amount).replace(/,/g, '')) || 0) * 100) / 100; if (!(a > 0)) return api.fail('Enter an amount above zero.');
        if (!st.date) return api.fail('Choose the date.'); const at = new Date(st.date + 'T12:00:00').getTime();
        if (st.kind !== 'POOL' && !st.member) return api.fail('Choose who it was.'); if (st.kind !== 'CONTRIB' && !st.share.size) return api.fail('Choose at least one person who shares it.');
        const entry = { id: e ? e.id : rid(), kind: st.kind, at, amount: a, memberId: st.kind === 'POOL' ? null : st.member, shareIds: st.kind === 'CONTRIB' ? [] : [...st.share], note: st.note.trim() };
        if (!isEdit) return api.run(save, 'Saving…', async () => { const r = await X.submit({ type: 'trip.entry', book: b.name, entry }); if (r === 'queued') X.toast('No connection. Saved on this phone; it uploads when you are online.'); });
        api.run(save, 'Saving…', () => mutT(b.name, t => { if (!open(t)) throw new Error('This trip is settled.'); const x = (t.entries || []).find(y => y.id === e.id && !y.deletedAt); if (!x) throw new Error('This entry was removed on another phone.');
          (x.log = x.log || []).push({ at: Date.now(), by: X.who(), was: { amount: x.amount, at: x.at, memberId: x.memberId, shareIds: x.shareIds, note: x.note } }); Object.assign(x, { at: entry.at, amount: entry.amount, memberId: entry.memberId, shareIds: entry.shareIds, note: entry.note }); }));
      };
      const del = isEdit ? h('button', { type: 'button', class: 'btn danger' }, 'Remove') : null;
      if (del) del.onclick = () => { if (!confirm('Remove this entry? It stays in the removed list and can be brought back.')) return; api.run(del, 'Removing…', () => mutT(b.name, t => { if (!open(t)) throw new Error('This trip is settled.'); const x = (t.entries || []).find(y => y.id === e.id && !y.deletedAt); if (!x) throw new Error('Already removed.'); x.deletedAt = Date.now(); x.deletedBy = X.who(); })); };
      return h('div', null, box, h('div', { class: 'actions' }, save, del));
    });
  }
  const entryRow = (b, l) => { const e = l.e, sgn = e.kind === 'CONTRIB' ? '+' : '−';
    return h(ed() && open(b) ? 'button' : 'div', { type: 'button', class: 'trow' + (e.kind === 'CONTRIB' ? ' in' : ''), onclick: ed() && open(b) ? () => openEntry(b, e.kind, e) : null },
      h('div', { class: 'tl' }, h('b', null, l.note || l.type), h('div', { class: 'small' }, fdate(l.at) + ' · ' + l.type + (l.shared ? ' · shared by ' + l.shared : '') + (e.addedBy ? ' · added by ' + e.addedBy : '') + (e.log && e.log.length ? ' · edited' : ''))),
      h('div', { class: 'ta' }, sgn + ' ' + mm(l.amount))); };

  // ---------- Home ----------
  function pageHome(b) {
    const c = calcTrip(b), ms = liveMembers(b), recent = statementLines(b).slice(-5).reverse(), hold = holderOf(b);
    return h('div', null, X.bookHeader('Trip', b.name),
      b.status === 'SETTLED' ? h('div', { class: 'note' }, 'This trip is settled. Nothing can be added. You can reopen it from Settle up.') : null,
      ad() && open(b) ? h('div', { class: 'jbtns' },
        h('button', { type: 'button', class: 'jbig', onclick: () => openEntry(b, 'CONTRIB') }, h('span', { class: 'jico' }, '＋'), h('b', null, 'Contribution'), h('small', null, 'Money into the pool')),
        h('button', { type: 'button', class: 'jbig', onclick: () => openEntry(b, 'POOL') }, h('span', { class: 'jico' }, '−'), h('b', null, 'Expense'), h('small', null, 'From pool or a friend paid'))) : null,
      h('section', { class: 'card' }, h('h2', null, 'The pool'), h('div', { class: 'tgrid' },
        h('div', null, h('small', null, 'Put in'), h('b', null, mm(c.poolIn))), h('div', null, h('small', null, 'Spent'), h('b', null, mm(c.poolOut))), h('div', null, h('small', null, 'Left'), h('b', { class: c.poolLeft < 0 ? 'neg' : '' }, mm(c.poolLeft)))),
        hold ? h('p', { class: 'small' }, hold.name + ' holds the pool money.') : null,
        c.paidTotal ? h('p', { class: 'small' }, 'Friends also paid ' + mm(c.paidTotal) + ' themselves (split among the people who shared). Whole trip cost: ' + mm(c.total) + '.') : null),
      h('section', { class: 'card' }, h('h2', null, 'Each person'),
        h('div', { class: 'list' }, c.rows.map(r => h('a', { class: 'trow', href: '#/person/' + r.id }, h('div', { class: 'tl' }, h('b', null, r.name), h('div', { class: 'small' }, 'Put in ' + mm(r.contributed) + (r.paid ? ' · paid ' + mm(r.paid) : ''))),
          h('div', { class: 'ta ' + (r.bal > 0 ? 'pos' : r.bal < 0 ? 'neg' : '') }, r.bal > 0 ? 'gets ' + mm(r.bal) : r.bal < 0 ? 'pays ' + mm(-r.bal) : 'settled')))),
        h('div', { class: 'row' }, h('a', { class: 'btn', href: '#/members' }, ed() ? 'Members' : 'Members'), h('a', { class: 'btn primary', href: '#/settle' }, 'Settle up'))),
      recent.length ? h('section', { class: 'card' }, h('h2', null, 'Latest'), h('div', { class: 'list' }, recent.map(l => entryRow(b, l))), h('a', { class: 'btn', href: '#/statement' }, 'Full statement'))
        : empty(ad() ? 'Nothing yet. Add the first contribution.' : 'Nothing yet.'));
  }

  // ---------- Statement ----------
  function shareSheet(b) {
    X.sheetForm('Share the trip account', () => { const txt = statementText(b, money), ta = h('textarea', { rows: 12, readonly: 'readonly', 'aria-label': 'Text to share' }, txt);
      return h('div', null, h('p', { class: 'small' }, 'This is plain text with the summary, who pays whom and every entry. Copy it into WhatsApp or any chat.'), ta,
        h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn primary', onclick: async () => { try { await navigator.clipboard.writeText(txt); X.toast('Copied'); } catch { ta.select(); X.toast('Select and copy the text'); } } }, 'Copy'),
          h('a', { class: 'btn', href: 'https://wa.me/?text=' + encodeURIComponent(txt), target: '_blank', rel: 'noopener' }, 'Open WhatsApp'))); });
  }
  function pageStatement(b) {
    const ls = statementLines(b), c = calcTrip(b), removed = (b.entries || []).filter(e => e.deletedAt);
    const tbl = ls.length ? h('div', { class: 'tscroll' }, h('table', { class: 'ttable' }, h('thead', null, h('tr', null, ['Date', 'What', 'Amount', 'Pool left'].map(t => h('th', null, t)))),
      h('tbody', null, ls.map(l => h('tr', { class: l.e.kind === 'CONTRIB' ? 'in' : '' }, h('td', null, fdate(l.at)), h('td', null, h('b', null, l.note || l.type), h('div', { class: 'small' }, (l.note ? l.type : '') + (l.shared ? (l.note ? ' · ' : '') + 'shared by ' + l.shared : '') + (l.e.addedBy ? ' · added by ' + l.e.addedBy : ''))),
        h('td', { class: 'num' }, (l.e.kind === 'CONTRIB' ? '+' : '−') + mm(l.amount)), h('td', { class: 'num' }, l.pool == null ? '' : mm(l.pool)))),
        h('tr', { class: 'tot' }, h('td', { colspan: 2 }, 'Pool in ' + mm(c.poolIn) + ' · spent ' + mm(c.poolOut)), h('td', null), h('td', { class: 'num' }, mm(c.poolLeft)))))) : empty('No entries yet.');
    return h('div', null, X.bookHeader('Statement', b.name),
      h('div', { class: 'row noprint' }, h('button', { type: 'button', class: 'btn primary', onclick: () => shareSheet(b) }, 'Share (WhatsApp text)'), h('button', { type: 'button', class: 'btn', onclick: () => window.print() }, '🖨 Print / PDF'),
        h('button', { type: 'button', class: 'btn', onclick: () => X.download('trip-' + b.name.replace(/[^\w]+/g, '-') + '.xlsx', buildTripXlsx(b)) }, 'Excel')),
      h('section', { class: 'card' }, h('h2', null, b.name), tbl,
        c.transfers.length ? h('div', null, h('h3', null, 'To settle up'), c.transfers.map(t => h('div', { class: 'small' }, memberName(b, t.from) + ' pays ' + memberName(b, t.to) + ' ' + mm(t.amount)))) : (ls.length ? h('p', { class: 'small' }, 'Everyone is settled.') : null)),
      removed.length ? h('section', { class: 'card noprint' }, h('h2', null, 'Removed entries (' + removed.length + ')'), removed.map(e => h('div', { class: 'trow dim' }, h('div', { class: 'tl' }, h('b', null, (e.note || SHORT[e.kind])), h('div', { class: 'small' }, fdate(e.at) + ' · ' + mm(P(e.amount)) + (e.deletedBy ? ' · removed by ' + e.deletedBy : ''))),
        ed() && open(b) ? h('button', { type: 'button', class: 'btn', onclick: () => mutT(b.name, t => { const x = (t.entries || []).find(y => y.id === e.id); if (x) { delete x.deletedAt; delete x.deletedBy; } }).then(() => X.route()).catch(er => X.toast(er.message, true)) }, 'Bring back') : null))) : null);
  }
  function pagePerson(b, id) {
    const m = (b.members || []).find(x => x.id === id); if (!m) return h('div', null, X.bookHeader('Person', b.name), empty('This person was not found.'));
    const ls = memberLines(b, id), c = calcTrip(b), r = c.rows.find(x => x.id === id) || { net: 0, bal: 0, settled: 0 };
    return h('div', null, X.bookHeader(m.name, b.name),
      h('div', { class: 'row noprint' }, h('a', { class: 'btn', href: '#/dashboard' }, '← Trip'), h('button', { type: 'button', class: 'btn', onclick: () => window.print() }, '🖨 Print / PDF')),
      h('section', { class: 'card' }, ls.length ? h('div', { class: 'tscroll' }, h('table', { class: 'ttable' }, h('thead', null, h('tr', null, ['Date', 'What', 'In', 'Out', 'Balance'].map(t => h('th', null, t)))),
        h('tbody', null, ls.map(l => h('tr', null, h('td', null, fdate(l.at)), h('td', null, l.text), h('td', { class: 'num' }, l.plus ? mm(l.plus) : ''), h('td', { class: 'num' }, l.minus ? mm(l.minus) : ''), h('td', { class: 'num' }, mm(l.run)))),
          h('tr', { class: 'tot' }, h('td', { colspan: 4 }, 'Total owed to ' + m.name + (c.holderId === id ? ' (before handing over the pool left)' : '')), h('td', { class: 'num' }, mm(r.net)))))) : empty('Nothing for this person yet.'),
        c.holderId === id && c.poolLeft ? h('p', { class: 'small' }, m.name + ' holds ' + mm(c.poolLeft) + ' of pool money, which is taken into account below.') : null,
        r.settled ? h('p', { class: 'small' }, (r.settled > 0 ? 'Already received ' : 'Already paid ') + mm(Math.abs(r.settled)) + '.') : null,
        h('p', null, h('b', { class: r.bal > 0 ? 'pos' : r.bal < 0 ? 'neg' : '' }, r.bal > 0 ? m.name + ' gets ' + mm(r.bal) : r.bal < 0 ? m.name + ' pays ' + mm(-r.bal) : m.name + ' is settled'))));
  }

  // ---------- Members ----------
  function pageMembers(b) {
    const ms = liveMembers(b), used = id => liveEntries(b).some(e => e.memberId === id || (e.shareIds || []).includes(id)) || livePayments(b).some(p => p.fromId === id || p.toId === id);
    const inp = h('input', { type: 'text', placeholder: 'Friend’s name', 'aria-label': 'New member name', autocomplete: 'off' }), add = h('button', { type: 'button', class: 'btn primary' }, 'Add');
    add.onclick = () => { const n = inp.value.trim().replace(/\s+/g, ' '); if (!n) return X.toast('Type a name.', true); if (ms.some(m => m.name.toLowerCase() === n.toLowerCase())) return X.toast('This name is already in the trip.', true); if (!guard(b)) return;
      add.disabled = true; mutT(b.name, t => { t.members.push({ id: rid(), name: n }); }).then(() => X.route()).catch(e => { X.toast(e.message, true); add.disabled = false; }); };
    return h('div', null, X.bookHeader('Members', b.name), h('div', { class: 'row noprint' }, h('a', { class: 'btn', href: '#/dashboard' }, '← Trip')),
      h('section', { class: 'card' }, h('p', { class: 'small' }, 'Up to 5 friends can open this trip with the shared password. Friends who do not use Arthik can still be added by name; someone else enters their money.'),
        h('div', { class: 'list' }, ms.map(m => h('div', { class: 'trow' }, h('div', { class: 'tl' }, h('b', null, m.name), h('div', { class: 'small' }, (b.holderId === m.id || (!b.holderId && ms[0] === m)) ? 'Holds the pool money' : '')),
          ed() ? h('div', { class: 'row' }, b.holderId === m.id ? null : h('button', { type: 'button', class: 'btn', onclick: () => guard(b) && mutT(b.name, t => { t.holderId = m.id; }).then(() => X.route()).catch(e => X.toast(e.message, true)) }, 'Holds the pool'),
            h('button', { type: 'button', class: 'btn', onclick: () => { const n = (prompt('New name', m.name) || '').trim(); if (!n || n === m.name) return; if (ms.some(x => x !== m && x.name.toLowerCase() === n.toLowerCase())) return X.toast('This name is already in the trip.', true); mutT(b.name, t => { const x = t.members.find(y => y.id === m.id); if (x) x.name = n; }).then(() => X.route()).catch(e => X.toast(e.message, true)); } }, 'Rename'),
            h('button', { type: 'button', class: 'btn danger', onclick: () => { if (ms.length < 2) return X.toast('A trip needs at least one person.', true); if (used(m.id)) return X.toast(m.name + ' has entries, so cannot be removed.', true); if (!guard(b) || !confirm('Remove ' + m.name + '?')) return; mutT(b.name, t => { const x = t.members.find(y => y.id === m.id); if (x) x.deletedAt = Date.now(); if (t.holderId === m.id) t.holderId = (t.members.find(y => !y.deletedAt && y.id !== m.id) || {}).id; }).then(() => X.route()).catch(e => X.toast(e.message, true)); } }, 'Remove')) : null))),
        ed() && open(b) ? h('div', { class: 'row' }, inp, add) : null));
  }

  // ---------- Settle up ----------
  function pageSettle(b) {
    const c = calcTrip(b), pays = livePayments(b).slice().sort((x, y) => y.at - x.at);
    const markPaid = t => { if (!guard(b)) return; const p = { id: rid(), fromId: t.from, toId: t.to, amount: R(t.amount), at: Date.now() };
      X.submit({ type: 'trip.payment', book: b.name, payment: p }).then(r => { if (r === 'queued') X.toast('No connection. Saved on this phone.'); X.route(); }).catch(e => X.toast(e.message, true)); };
    return h('div', null, X.bookHeader('Settle up', b.name),
      b.status === 'SETTLED' ? h('div', { class: 'note' }, 'This trip is settled and locked.') : null,
      h('section', { class: 'card' }, h('h2', null, 'Who pays whom'), c.transfers.length ? h('div', { class: 'list' }, c.transfers.map(t => h('div', { class: 'trow' }, h('div', { class: 'tl' }, h('b', null, memberName(b, t.from) + ' → ' + memberName(b, t.to)), h('div', { class: 'small' }, 'to pay ' + mm(t.amount))),
        ad() && open(b) ? h('button', { type: 'button', class: 'btn primary', onclick: () => markPaid(t) }, 'Mark paid') : null)))
        : empty(liveEntries(b).length ? 'Everyone is settled.' : 'Nothing to settle yet.'),
        c.holderId && c.poolLeft ? h('p', { class: 'small' }, memberName(b, c.holderId) + ' holds ' + mm(c.poolLeft) + ' of pool money; it is returned through the payments above (each person gets back what they put in minus their share of the cost).') : null),
      pays.length ? h('section', { class: 'card' }, h('h2', null, 'Already paid'), pays.map(p => h('div', { class: 'trow' }, h('div', { class: 'tl' }, h('b', null, memberName(b, p.fromId) + ' → ' + memberName(b, p.toId)), h('div', { class: 'small' }, fdate(p.at) + (p.addedBy ? ' · noted by ' + p.addedBy : ''))), h('div', { class: 'ta' }, mm(P(p.amount))),
        ed() && open(b) ? h('button', { type: 'button', class: 'btn', onclick: () => { if (!confirm('Undo this payment?')) return; mutT(b.name, t => { const x = (t.payments || []).find(y => y.id === p.id); if (x) x.deletedAt = Date.now(); }).then(() => X.route()).catch(e => X.toast(e.message, true)); } }, 'Undo') : null))) : null,
      ed() ? h('section', { class: 'card' }, h('h2', null, 'Trip status'), b.status === 'SETTLED' ? h('div', null, h('p', { class: 'small' }, 'Settled trips are locked so no number can change.'),
        h('button', { type: 'button', class: 'btn', onclick: () => { if (!confirm('Reopen this trip so entries can be changed again?')) return; mutT(b.name, t => { t.status = 'OPEN'; }).then(() => X.route()).catch(e => X.toast(e.message, true)); } }, 'Reopen the trip'))
        : h('div', null, h('p', { class: 'small' }, 'When everyone has paid, close the trip. It is locked, so nobody can change a number later. You can reopen it.'),
          h('button', { type: 'button', class: 'btn primary', onclick: () => { const left = c.transfers.length; if (!confirm(left ? left + ' payment(s) are still pending. Close the trip anyway?' : 'Close this trip as settled?')) return; mutT(b.name, t => { t.status = 'SETTLED'; t.settledAt = Date.now(); }).then(() => X.route()).catch(e => X.toast(e.message, true)); } }, 'Close the trip (settled)'))) : null);
  }

  function page(b, pg, arg) {
    if (pg === 'statement') return pageStatement(b);
    if (pg === 'person') return pagePerson(b, arg);
    if (pg === 'members') return pageMembers(b);
    if (pg === 'settle') return pageSettle(b);
    return pageHome(b);
  }
  return { page };
}
