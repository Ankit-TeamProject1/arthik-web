// Merge an older Arthik backup into the data already open. Never deletes or overwrites; only adds what is missing.
const SKIP = new Set(['name', 'bookType', 'currencyCode', 'isArchived', 'cashInHand', 'netWorthSnapshots', 'accounts', 'categories', 'transactions', 'budgets', 'recurringRules', 'expenseReceivables']);
const ident = x => x && (x.uid || x.name || x.personName || x.title || null);
const sig = x => JSON.stringify(x, Object.keys(x || {}).sort());
const clone = x => JSON.parse(JSON.stringify(x));
const nextId = arr => (arr || []).reduce((m, x) => Math.max(m, x.localId || 0), 0) + 1;

export function planMerge(cur, bk) {
  const out = { books: [], items: 0, newBooks: 0, steps: [] };
  for (const b of bk.books || []) {
    const ex = (cur.books || []).find(x => x.name === b.name && x.bookType === b.bookType);
    if (!ex) { out.newBooks++; out.books.push({ name: b.name, kind: b.bookType, isNew: true, add: countBook(b) }); out.steps.push(d => { d.books.push(clone(b)); }); continue; }
    const add = {}; const inc = (k, n = 1) => { add[k] = (add[k] || 0) + n; };
    const accMap = {}, catMap = {};
    const todo = [];
    for (const a of b.accounts || []) { const m = (ex.accounts || []).find(x => x.name === a.name); if (m) accMap[a.localId] = m.localId; else { inc('accounts'); todo.push(1); } }
    for (const c of b.categories || []) { const m = (ex.categories || []).find(x => x.name === c.name); if (m) catMap[c.localId] = m.localId; else inc('categories'); }
    // transactions: duplicates are matched on date, amount, type, note and account name
    const accName = (book, id) => ((book.accounts || []).find(a => a.localId === id) || {}).name || '';
    const txSig = (book, t) => [t.type, t.amount, t.occurredAt, t.note || '', accName(book, t.accountLocalId), accName(book, t.toAccountLocalId)].join('|');
    const have = new Set((ex.transactions || []).map(t => txSig(ex, t)));
    const newTx = (b.transactions || []).filter(t => !have.has(txSig(b, t)));
    if (newTx.length) inc('entries', newTx.length);
    const arrays = {};
    if (b.bookType === 'WEALTH') for (const k of Object.keys(b)) {
      if (SKIP.has(k) || !Array.isArray(b[k])) continue;
      const mine = ex[k] || [], has = new Set(mine.map(x => ident(x) || sig(x)));
      const fresh = b[k].filter(x => !has.has(ident(x) || sig(x)));
      if (fresh.length) { arrays[k] = fresh; inc(k, fresh.length); }
    }
    if (b.bookType === 'EXPENSE') {
      const hasR = new Set((ex.expenseReceivables || []).map(x => x.personName + '|' + x.amount + '|' + x.createdAt));
      const fr = (b.expenseReceivables || []).filter(x => !hasR.has(x.personName + '|' + x.amount + '|' + x.createdAt)); if (fr.length) { arrays.expenseReceivables = fr; inc('expenseReceivables', fr.length); }
    }
    const total = Object.values(add).reduce((s, n) => s + n, 0);
    out.books.push({ name: b.name, kind: b.bookType, isNew: false, add, total });
    if (!total) continue;
    out.steps.push(d => {
      const t = d.books.find(x => x.name === b.name && x.bookType === b.bookType); if (!t) return;
      t.accounts = t.accounts || []; t.categories = t.categories || []; t.transactions = t.transactions || [];
      for (const a of b.accounts || []) if (!accMap[a.localId]) { const n = { ...clone(a), localId: nextId(t.accounts), isDefault: false }; t.accounts.push(n); accMap[a.localId] = n.localId; }
      for (const c of b.categories || []) if (!catMap[c.localId]) { const n = { ...clone(c), localId: nextId(t.categories) }; t.categories.push(n); catMap[c.localId] = n.localId; }
      const mp = (m, id) => id == null ? id : (m[id] != null ? m[id] : null);
      for (const x of newTx) t.transactions.push({ ...clone(x), localId: nextId(t.transactions), accountLocalId: mp(accMap, x.accountLocalId), toAccountLocalId: mp(accMap, x.toAccountLocalId), categoryLocalId: mp(catMap, x.categoryLocalId) });
      for (const [k, v] of Object.entries(arrays)) { t[k] = t[k] || []; for (const x of v) t[k].push(clone(x)); }
    });
  }
  out.apply = d => { for (const s of out.steps) s(d); };
  out.items = out.books.reduce((s, x) => s + (x.isNew ? x.add : x.total || 0), 0);
  return out;
}
function countBook(b) { let n = (b.transactions || []).length + (b.accounts || []).length; for (const k of Object.keys(b)) if (!SKIP.has(k) && Array.isArray(b[k])) n += b[k].length; return n; }
