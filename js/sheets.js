// Excel export / import of one book. Export writes everything as plain tables; import reads them back,
// shows what would be added or changed, and never deletes anything.
import { buildWorkbook, readXlsx } from './broker.js';

const DAY = 86400000;
const pad = n => String(n).padStart(2, '0');
const dstr = ts => { const d = new Date(ts); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
const isDateKey = k => /(Date|At|On|Day)$/.test(k) || /^(createdAt|startDate|maturityDate)$/.test(k);
const isScalar = v => v == null || ['string', 'number', 'boolean'].includes(typeof v);
const label = k => k === 'excludeFromNetWorth' ? 'Count in Net Worth' : k.replace(/([A-Z])/g, ' $1').replace(/^./, c => c.toUpperCase());
const norm = s => String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]/g, '');
const SHEETNAME = k => k.replace(/([A-Z])/g, ' $1').replace(/^./, c => c.toUpperCase()).slice(0, 31);
const SKIP_ARR = new Set(['netWorthSnapshots', 'recurringRules', 'accounts', 'categories', 'transactions', 'budgets', 'expenseReceivables']);
const idOf = (x, i) => x.uid || x.name || x.personName || x.title || ('#' + (i + 1));
const cell = (k, v) => v == null ? '' : k === 'excludeFromNetWorth' ? (v ? 'No' : 'Yes') : typeof v === 'boolean' ? (v ? 'Yes' : 'No') : (isDateKey(k) && typeof v === 'number' && v > 1e11) ? dstr(v) : v;
const yes = v => /^(y|yes|true|1)$/i.test(String(v).trim());
const toDate = v => { if (typeof v === 'number' && v < 200000) return Math.round((v - 25569) * DAY) + new Date().getTimezoneOffset() * 60000; const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v).trim()); if (m) return new Date(+m[1], +m[2] - 1, +m[3], 12).getTime(); const t = Date.parse(v); return isNaN(t) ? null : t; };

function table(items, keys, idCol = true) {
  const head = [...keys.map(label), 'Arthik ID'];
  return [head, ...items.map((x, i) => [...keys.map(k => cell(k, x[k])), idOf(x, i)])];
}
const keysOf = items => { const ks = []; items.forEach(x => Object.keys(x).forEach(k => { if (!ks.includes(k) && isScalar(x[k]) && k !== 'uid') ks.push(k); })); const ex = ks.indexOf('excludeFromNetWorth'); return ks; };
const widths = n => [...Array(n).fill(18), 0];

export async function exportBook(book) {
  const sheets = [];
  const help = [['Arthik — ' + book.name], [''],
    ['Edit the cells you want to change, save the file, then use Settings › Excel in Arthik to bring it back.'],
    ['Each row has a hidden "Arthik ID" column at the end. Keep it: it tells Arthik which item the row is.'],
    ['Change a value → that item is updated. Add a new row (leave the ID empty) → a new item is added. Rows you delete are NOT deleted in Arthik.'],
    ['Dates: write as YYYY-MM-DD. Yes/No columns: write Yes or No. "Count in Net Worth" = No keeps an item out of your Net Worth.'],
    ['Loan schedules, repayment histories and other detailed lists are not in Excel; they stay as they are.'],
    ['A blank cell means "leave as it is".']];
  sheets.push({ name: 'How to use', rows: help });
  if (book.bookType === 'WEALTH') {
    sheets.push({ name: 'Summary', widths: [24, 18], rows: [['Setting', 'Value'], ['Cash in hand', +book.cashInHand || 0], ['Cash counts in Net Worth', book.cashExcludedFromNetWorth ? 'No' : 'Yes']] });
    for (const k of Object.keys(book)) {
      if (SKIP_ARR.has(k) || !Array.isArray(book[k]) || !book[k].length || typeof book[k][0] !== 'object') continue;
      const ks = keysOf(book[k]); sheets.push({ name: SHEETNAME(k), widths: widths(ks.length), rows: table(book[k], ks), key: k });
    }
  } else {
    const an = id => ((book.accounts || []).find(a => a.localId === id) || {}).name || '', cn = id => ((book.categories || []).find(c => c.localId === id) || {}).name || '';
    sheets.push({ name: 'Accounts', widths: [24, 12, 10, 10, 0], rows: [['Name', 'Type', 'Default', 'Archived', 'Arthik ID'], ...(book.accounts || []).map(a => [a.name, a.type, a.isDefault ? 'Yes' : 'No', a.isArchived ? 'Yes' : 'No', a.localId])] });
    sheets.push({ name: 'Categories', widths: [24, 12, 0], rows: [['Name', 'Archived', 'Arthik ID'], ...(book.categories || []).map(c => [c.name, c.isArchived ? 'Yes' : 'No', c.localId])] });
    sheets.push({ name: 'Entries', widths: [12, 10, 12, 20, 20, 20, 36, 0], rows: [['Date', 'Type', 'Amount', 'Account', 'To account', 'Category', 'Note', 'Arthik ID'], ...[...(book.transactions || [])].sort((a, b) => a.occurredAt - b.occurredAt).map(t => [dstr(t.occurredAt), t.type, t.amount, an(t.accountLocalId), an(t.toAccountLocalId), cn(t.categoryLocalId), t.note || '', t.localId])] });
    sheets.push({ name: 'Budgets', widths: [24, 10, 12], rows: [['Category', 'Month', 'Limit'], ...(book.budgets || []).map(b => [cn(b.categoryLocalId), b.month, b.capAmount])] });
  }
  return buildWorkbook(sheets);
}

// ---- import ----
export async function planSheets(book, file) {
  const wb = await readXlsx(await file.arrayBuffer());
  const by = Object.fromEntries(wb.map(s => [s.name, s.rows]));
  const plan = { sheets: [], adds: 0, changes: 0, same: 0, errors: [], ops: [] };
  const head = rows => (rows[0] || []).map(x => x == null ? '' : String(x));
  const log = (sheet, text) => { let s = plan.sheets.find(x => x.name === sheet); if (!s) plan.sheets.push(s = { name: sheet, add: 0, change: 0, same: 0, notes: [] }); return s; };
  const err = (sh, r, m) => plan.errors.push(`${sh}, row ${r + 1}: ${m}`);
  if (book.bookType === 'WEALTH') {
    const sm = by['Summary'];
    if (sm) for (const r of sm.slice(1)) {
      const n = norm(r[0]); const s = log('Summary');
      if (n === 'cashinhand' && r[1] != null && r[1] !== '' && !isNaN(+r[1])) { if (+r[1] !== (+book.cashInHand || 0)) { s.change++; plan.changes++; s.notes.push(`Cash in hand ${book.cashInHand || 0} → ${+r[1]}`); plan.ops.push(b => { b.cashInHand = +r[1]; }); } else { s.same++; plan.same++; } }
      if (n === 'cashcountsinnetworth' && r[1]) { const ex = !yes(r[1]); if (ex !== !!book.cashExcludedFromNetWorth) { s.change++; plan.changes++; s.notes.push('Cash ' + (ex ? 'left out of' : 'counted in') + ' Net Worth'); plan.ops.push(b => { if (ex) b.cashExcludedFromNetWorth = true; else delete b.cashExcludedFromNetWorth; }); } else { s.same++; plan.same++; } }
    }
    for (const k of Object.keys(book)) {
      if (SKIP_ARR.has(k) || !Array.isArray(book[k]) || !book[k].length || typeof book[k][0] !== 'object') continue;
      const nm = SHEETNAME(k), rows = by[nm]; if (!rows) continue;
      const hd = head(rows), idc = hd.findIndex(x => norm(x) === 'arthikid'), keys = keysOf(book[k]);
      const colKey = hd.map(x => keys.find(kk => norm(label(kk)) === norm(x) || norm(kk) === norm(x)) || null);
      if (idc < 0) { plan.errors.push(`${nm}: the hidden "Arthik ID" column is missing — this sheet was skipped.`); continue; }
      const sh = log(nm), cur = book[k];
      for (let ri = 1; ri < rows.length; ri++) {
        const r = rows[ri]; if (!r || !r.some(v => v != null && v !== '')) continue;
        const id = r[idc] == null ? '' : String(r[idc]);
        const hit = id ? cur.find((x, i) => idOf(x, i) === id) : null;
        const upd = {};
        let bad = null;
        colKey.forEach((key, ci) => {
          if (!key || ci === idc) return; const v = r[ci]; if (v == null || v === '') return;
          const sample = cur.map(x => x[key]).find(x => x != null), t = typeof sample;
          let nv;
          if (key === 'excludeFromNetWorth') nv = !yes(v);
          else if (t === 'boolean') nv = yes(v);
          else if (isDateKey(key) && (t === 'number' || t === 'undefined')) { nv = toDate(v); if (nv == null) { bad = `"${v}" is not a date (${label(key)})`; return; } }
          else if (t === 'number') { nv = +v; if (isNaN(nv)) { bad = `"${v}" is not a number (${label(key)})`; return; } }
          else nv = String(v);
          upd[key] = nv;
        });
        if (bad) { err(nm, ri, bad); continue; }
        if (hit) {
          const diff = Object.entries(upd).filter(([key, nv]) => { const ov = hit[key]; if (isDateKey(key) && typeof ov === 'number' && ov > 1e11) return dstr(ov) !== dstr(nv); return ov !== nv && !(ov == null && nv === ''); });
          if (!diff.length) { sh.same++; plan.same++; continue; }
          sh.change++; plan.changes++; if (sh.notes.length < 6) sh.notes.push(idOf(hit, 0) + ': ' + diff.map(([key, nv]) => label(key) + ' → ' + (isDateKey(key) && nv > 1e11 ? dstr(nv) : nv)).join(', '));
          plan.ops.push(b => { const t2 = b[k].find((x, i) => idOf(x, i) === id); if (t2) diff.forEach(([key, nv]) => { if (key === 'excludeFromNetWorth' && !nv) delete t2[key]; else t2[key] = nv; }); });
        } else {
          if (id && !/^#/.test(id) && !r[colKey.findIndex(c => c === 'name')]) { /* ids that point nowhere: treat as new if it has a name */ }
          const nameKey = keys.includes('name') ? 'name' : null;
          if (nameKey && !upd.name) { err(nm, ri, 'a new item needs a Name'); continue; }
          if (cur.some(x => nameKey && x.name === upd.name)) { sh.same++; plan.same++; continue; }
          sh.add++; plan.adds++; if (sh.notes.length < 6) sh.notes.push('New: ' + (upd.name || id));
          const tpl = cur[0], fresh = {};
          for (const [key, v] of Object.entries(tpl)) fresh[key] = Array.isArray(v) ? [] : (v && typeof v === 'object') ? null : typeof v === 'number' ? 0 : typeof v === 'boolean' ? false : typeof v === 'string' ? '' : null;
          if ('uid' in tpl) fresh.uid = 'x' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
          Object.assign(fresh, upd);
          plan.ops.push(b => { b[k].push(fresh); });
        }
      }
    }
  } else {
    const accs = () => book.accounts || [], cats = () => book.categories || [];
    // accounts / categories: rename or add
    const simple = (nm, arr, build) => { const rows = by[nm]; if (!rows) return; const sh = log(nm);
      for (let ri = 1; ri < rows.length; ri++) { const r = rows[ri]; if (!r || !r[0]) continue; const ex = arr().find(x => String(x.localId) === String(r[nm === 'Accounts' ? 4 : 2])) || arr().find(x => x.name === r[0]);
        if (ex) { const ch = []; const nn = String(r[0]); if (nn !== ex.name) ch.push('name ' + ex.name + ' → ' + nn);
          if (nm === 'Accounts' && r[1] && r[1] !== ex.type) ch.push('type → ' + r[1]);
          const arch = yes(r[nm === 'Accounts' ? 3 : 1]); if ((nm === 'Accounts' ? r[3] : r[1]) && arch !== !!ex.isArchived) ch.push(arch ? 'archived' : 'un-archived');
          if (!ch.length) { sh.same++; plan.same++; continue; } sh.change++; plan.changes++; sh.notes.push(ex.name + ': ' + ch.join(', '));
          plan.ops.push(b => { const t = (b[nm === 'Accounts' ? 'accounts' : 'categories']).find(x => x.localId === ex.localId); if (!t) return; t.name = nn; if (nm === 'Accounts' && r[1]) t.type = String(r[1]); const a2 = nm === 'Accounts' ? r[3] : r[1]; if (a2) t.isArchived = yes(a2); });
        } else { sh.add++; plan.adds++; sh.notes.push('New: ' + r[0]); plan.ops.push(b => build(b, r)); } } };
    simple('Accounts', accs, (b, r) => { b.accounts = b.accounts || []; b.accounts.push({ localId: Math.max(0, ...b.accounts.map(x => x.localId)) + 1, name: String(r[0]), type: String(r[1] || 'BANK'), isDefault: false, createdAt: Date.now(), isArchived: yes(r[3]) }); });
    simple('Categories', cats, (b, r) => { b.categories = b.categories || []; b.categories.push({ localId: Math.max(0, ...b.categories.map(x => x.localId)) + 1, name: String(r[0]), icon: 'tag', colorHex: '#2E5E4E', isArchived: yes(r[1]) }); });
    const er = by['Entries'];
    if (er) {
      const sh = log('Entries'), pendingAcc = new Set((by['Accounts'] || []).slice(1).map(r => r && r[0])), pendingCat = new Set((by['Categories'] || []).slice(1).map(r => r && r[0]));
      const accId = (b, n) => { const x = (b.accounts || []).find(a => a.name === n); return x ? x.localId : null; }, catId = (b, n) => { const x = (b.categories || []).find(c => c.name === n); return x ? x.localId : null; };
      const an = id => (accs().find(a => a.localId === id) || {}).name || '', cn = id => (cats().find(c => c.localId === id) || {}).name || '';
      for (let ri = 1; ri < er.length; ri++) {
        const r = er[ri]; if (!r || !r.some(v => v != null && v !== '')) continue;
        const [d, type, amt, ac, to, cat, note, id] = r; const ts = toDate(d), tp = String(type || '').toUpperCase();
        if (ts == null) { err('Entries', ri, `"${d}" is not a valid date`); continue; }
        if (!['EXPENSE', 'INCOME', 'TRANSFER'].includes(tp)) { err('Entries', ri, `Type must be EXPENSE, INCOME or TRANSFER`); continue; }
        if (!(+amt > 0)) { err('Entries', ri, 'Amount must be more than 0'); continue; }
        if (!ac || (!accs().some(a => a.name === ac) && !pendingAcc.has(ac))) { err('Entries', ri, `Account "${ac || ''}" does not exist`); continue; }
        if (tp === 'TRANSFER' && (!to || (!accs().some(a => a.name === to) && !pendingAcc.has(to)))) { err('Entries', ri, `To account "${to || ''}" does not exist`); continue; }
        if (cat && !cats().some(c => c.name === cat) && !pendingCat.has(cat)) { err('Entries', ri, `Category "${cat}" does not exist`); continue; }
        const hit = id != null && id !== '' ? (book.transactions || []).find(t => String(t.localId) === String(id)) : null;
        const make = (b, t) => { t.type = tp; t.amount = +amt; t.occurredAt = ts; t.accountLocalId = accId(b, ac); t.toAccountLocalId = tp === 'TRANSFER' ? accId(b, to) : null; t.categoryLocalId = cat ? catId(b, cat) : null; t.note = note ? String(note) : null; };
        if (hit) {
          const same = hit.type === tp && hit.amount === +amt && dstr(hit.occurredAt) === dstr(ts) && an(hit.accountLocalId) === ac && (tp !== 'TRANSFER' || an(hit.toAccountLocalId) === to) && cn(hit.categoryLocalId) === (cat || '') && (hit.note || '') === (note ? String(note) : '');
          if (same) { sh.same++; plan.same++; continue; }
          sh.change++; plan.changes++; if (sh.notes.length < 6) sh.notes.push(`${dstr(hit.occurredAt)} ${hit.note || tp} updated`);
          plan.ops.push(b => { const t = (b.transactions || []).find(x => x.localId === hit.localId); if (!t) return; const keepTime = dstr(t.occurredAt) === dstr(ts); const old = t.occurredAt; make(b, t); if (keepTime) t.occurredAt = old; });
        } else {
          if ((book.transactions || []).some(t => t.type === tp && t.amount === +amt && dstr(t.occurredAt) === dstr(ts) && (t.note || '') === (note ? String(note) : '') && an(t.accountLocalId) === ac)) { sh.same++; plan.same++; continue; }
          sh.add++; plan.adds++; if (sh.notes.length < 6) sh.notes.push(`New: ${dstr(ts)} ${note || tp} ${amt}`);
          plan.ops.push(b => { b.transactions = b.transactions || []; const t = { localId: Math.max(0, ...b.transactions.map(x => x.localId)) + 1 }; make(b, t); b.transactions.push(t); });
        }
      }
    }
    const bt = by['Budgets'];
    if (bt) { const sh = log('Budgets'); for (let ri = 1; ri < bt.length; ri++) { const r = bt[ri]; if (!r || !r[0]) continue; const c = cats().find(x => x.name === r[0]); if (!c) { err('Budgets', ri, `Category "${r[0]}" does not exist`); continue; } if (!/^\d{4}-\d{2}$/.test(String(r[1])) || !(+r[2] >= 0)) { err('Budgets', ri, 'Month must be YYYY-MM and Limit a number'); continue; }
      const ex = (book.budgets || []).find(x => x.categoryLocalId === c.localId && x.month === String(r[1]));
      if (ex && ex.capAmount === +r[2]) { sh.same++; plan.same++; continue; } if (ex) { sh.change++; plan.changes++; sh.notes.push(`${r[0]} ${r[1]}: ${ex.capAmount} → ${+r[2]}`); } else { sh.add++; plan.adds++; sh.notes.push(`New budget ${r[0]} ${r[1]}`); }
      plan.ops.push(b => { b.budgets = b.budgets || []; const t = b.budgets.find(x => x.categoryLocalId === c.localId && x.month === String(r[1])); if (t) t.capAmount = +r[2]; else b.budgets.push({ categoryLocalId: c.localId, month: String(r[1]), capAmount: +r[2] }); }); } }
  }
  plan.apply = b => plan.ops.forEach(f => f(b));
  return plan;
}
