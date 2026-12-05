// Performance check: past returns of your funds and shares against Nifty 50, plus a short "ideas to look at" list.
// All data is free and public: fund NAV history from mfapi.in, share and index history from Yahoo (through your price relay when the browser blocks it).
// This is a guide made from past numbers. It is not advice and does not predict the future.
import { getRaw, PriceError } from './prices.js';
import { askAI } from './ai.js';
const MFAPI = 'https://api.mfapi.in/mf/', YAHOO = 'https://query1.finance.yahoo.com/v8/finance/chart/';
const DAY = 86400000, YEAR = 365.25 * DAY;
export const NOT_COMPARED = /liquid|overnight|debt|bond|gilt|money market|short duration|low duration|ultra short|corporate|banking & psu|arbitrage|floater|income fund|credit risk|treasury|fixed|fmp|maturity/i;
export const IDEA_CATS = [['Flexi Cap', /flexi/i], ['Large Cap', /large cap|bluechip|blue chip/i], ['Mid Cap', /mid ?cap|midcap/i], ['Small Cap', /small ?cap/i], ['Multi Cap', /multi ?cap/i], ['Tax Saver (ELSS)', /elss|tax saver|taxsaver/i], ['Nifty 50 Index', /nifty 50|nifty50|index/i]];
export const STOCK_LIST = ['RELIANCE', 'TCS', 'HDFCBANK', 'INFY', 'ICICIBANK', 'HINDUNILVR', 'ITC', 'SBIN', 'BHARTIARTL', 'KOTAKBANK', 'LT', 'AXISBANK', 'ASIANPAINT', 'MARUTI', 'SUNPHARMA', 'TITAN', 'ULTRACEMCO', 'BAJFINANCE', 'NESTLEIND', 'WIPRO', 'HCLTECH', 'M&M', 'POWERGRID', 'NTPC', 'TATASTEEL', 'ONGC', 'COALINDIA', 'TECHM', 'ADANIPORTS', 'JSWSTEEL'];

const memo = new Map();
const ttl = 12 * 3600000;
const keep = (k, f) => { const m = memo.get(k); if (m && Date.now() - m.at < ttl) return m.p; const p = f().catch(e => { memo.delete(k); throw e; }); memo.set(k, { at: Date.now(), p }); return p; };

/** NAV history of one fund: [{t, v}] oldest first */
export function fundHistory(code, relay) {
  return keep('mf' + code, async () => {
    const j = await (await getRaw(MFAPI + encodeURIComponent(String(code).trim()), {}, relay)).json();
    const rows = (j && j.data || []).map(r => { const [d, m, y] = String(r.date).split('-').map(Number); return { t: Date.UTC(y, m - 1, d), v: parseFloat(r.nav) }; }).filter(r => r.t && r.v > 0).sort((a, b) => a.t - b.t);
    if (rows.length < 20) throw new PriceError('No NAV history for scheme ' + code);
    return { name: j.meta && j.meta.scheme_name || '', series: rows };
  });
}
/** Price history of a share or an index (index symbols start with ^): [{t, v}] oldest first */
export function stockHistory(sym, exch, relay) {
  const isIdx = String(sym).startsWith('^'), full = isIdx ? sym : String(sym).trim().toUpperCase() + (exch === 'BSE' || exch === 'BO' ? '.BO' : '.NS');
  return keep('st' + full, async () => {
    const j = await (await getRaw(YAHOO + encodeURIComponent(full) + '?range=5y&interval=1wk', {}, relay)).json();
    const r = j && j.chart && j.chart.result && j.chart.result[0]; if (!r || !r.timestamp) throw new PriceError('No price history for ' + sym);
    const adj = r.indicators && r.indicators.adjclose && r.indicators.adjclose[0] && r.indicators.adjclose[0].adjclose, cl = r.indicators && r.indicators.quote && r.indicators.quote[0] && r.indicators.quote[0].close, px = adj || cl || [];
    const rows = r.timestamp.map((t, i) => ({ t: t * 1000, v: px[i] })).filter(x => x.v > 0);
    if (rows.length < 20) throw new PriceError('No price history for ' + sym);
    return { name: sym, series: rows };
  });
}
/** Search fund names (mfapi.in): [{code, name}] */
export async function searchFunds(q, relay) {
  const j = await (await getRaw('https://api.mfapi.in/mf/search?q=' + encodeURIComponent(q), {}, relay)).json();
  return (Array.isArray(j) ? j : []).map(x => ({ code: String(x.schemeCode), name: String(x.schemeName || '') }));
}

const valueAt = (s, t) => { let lo = 0, hi = s.length - 1, ans = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (s[m].t <= t) { ans = m; lo = m + 1; } else hi = m - 1; } return ans < 0 ? null : s[ans]; };
/** Returns in percent: r1 = one-year gain, r3 / r5 = yearly average (CAGR). null where the history is too short. */
export function returnsOf(series, now = Date.now()) {
  const end = series[series.length - 1], out = { r1: null, r3: null, r5: null, last: end && end.t };
  if (!end) return out;
  [[1, 'r1'], [3, 'r3'], [5, 'r5']].forEach(([y, k]) => { const t0 = end.t - y * YEAR, a = valueAt(series, t0); if (!a || t0 - a.t > 21 * DAY || series[0].t > t0 + 21 * DAY) return;
    const g = end.v / a.v; out[k] = y === 1 ? (g - 1) * 100 : (Math.pow(g, 1 / y) - 1) * 100; });
  return out;
}
const f1 = x => (x >= 0 ? '+' : '−') + Math.abs(x).toFixed(1) + '%';
/** Compare with the index over the same periods and give a tag with plain reasons. */
export function judge(own, bench, comparable = true) {
  if (!comparable) return { tag: 'NA', label: 'Not compared', why: ['Debt, liquid and similar funds are not compared with shares. Look at the returns to see whether they suit you.'] };
  const ps = [['r1', '1 year'], ['r3', '3 years'], ['r5', '5 years']].filter(([k]) => own[k] != null && bench[k] != null);
  if (!ps.length) return { tag: 'NA', label: 'Not enough history', why: ['Less than a year of price history is available.'] };
  const d = ps.map(([k, l]) => ({ l, k, d: own[k] - bench[k] })), long = d[d.length - 1], ahead = d.filter(x => x.d > 2).length, behind = d.filter(x => x.d < -2).length;
  const why = d.map(x => `${x.l}: ${x.d >= 0 ? 'ahead of' : 'behind'} Nifty 50 by ${Math.abs(x.d).toFixed(1)} points`);
  let tag = 'OK', label = 'In line';
  if (ahead > behind && long.d > 2) { tag = 'GOOD'; label = 'Doing well'; }
  else if (behind > ahead && long.d < -2) { tag = 'LAG'; label = 'Lagging'; }
  else if (own.r1 != null && own.r1 < 0 && bench.r1 != null && bench.r1 > 0) { tag = 'WATCH'; label = 'Watch'; why.push('Down over the last year while the market was up.'); }
  if (tag === 'LAG') why.push('Lagging for a while is worth a look. Check whether the fund or company has changed, and its costs, before deciding anything.');
  return { tag, label, why };
}
const fundCat = n => (IDEA_CATS.find(([, re]) => re.test(n)) || [])[0] || '';
export const heldList = book => {
  const out = [], seen = new Set(), add = o => { const k = o.kind + (o.code || o.sym || o.name).toLowerCase(); if (seen.has(k)) return; seen.add(k); out.push(o); };
  (book.brokerHoldings || []).filter(x => !x.isArchived && ['MF', 'STOCK', 'ETF'].includes(x.kind)).forEach(x => x.kind === 'MF' ? add({ kind: 'MF', name: x.name, code: String(x.amfi || '').trim(), isin: x.isin }) : add({ kind: 'ST', name: x.name, sym: x.name, exch: 'NSE' }));
  (book.mutualFunds || []).filter(x => !x.isArchived).forEach(x => add({ kind: 'MF', name: x.schemeName, code: /^\d+$/.test(String(x.schemeCode || '').trim()) ? String(x.schemeCode).trim() : '', isin: '' }));
  (book.dematHoldings || []).filter(x => !x.isArchived).forEach(x => add({ kind: 'ST', name: x.stockSymbol, sym: x.stockSymbol, exch: x.exchangeCode || 'NSE' }));
  return out;
};
const tokens = s => String(s).toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(w => w.length > 2 && !/^(fund|plan|option|the|and|growth|direct|regular)$/.test(w));
async function resolveCode(it, relay) {
  if (it.code) return it.code;
  const hits = await searchFunds(it.name, relay), want = tokens(it.name), dir = /direct/i.test(it.name), reg = /regular/i.test(it.name);
  let best = null, bs = 0; hits.forEach(h => { const have = tokens(h.name); let s = want.filter(w => have.includes(w)).length / Math.max(1, want.length); if (/idcw|dividend|bonus/i.test(h.name) && !/idcw|dividend/i.test(it.name)) s -= 0.5; if (dir === /direct/i.test(h.name)) s += 0.15; if (reg === /regular/i.test(h.name)) s += 0.05; if (/growth/i.test(h.name)) s += 0.1; if (s > bs) { bs = s; best = h; } });
  if (!best || bs < 0.6) throw new PriceError('Could not match this fund by name. Add its AMFI scheme code to the holding.');
  return best.code;
}
/** Check every holding. onStep(done, total) reports progress. Returns [{item, own, bench, verdict, error}] */
export async function checkHoldings(items, relay, onStep) {
  const bench = returnsOf((await stockHistory('^NSEI', '', relay)).series), out = []; let done = 0;
  const one = async it => { try {
      let hist, comparable = true;
      if (it.kind === 'MF') { const code = await resolveCode(it, relay); hist = await fundHistory(code, relay); comparable = !NOT_COMPARED.test(it.name + ' ' + hist.name); }
      else hist = await stockHistory(it.sym, it.exch, relay);
      const own = returnsOf(hist.series); out.push({ item: it, own, bench, verdict: judge(own, bench, comparable) });
    } catch (e) { out.push({ item: it, error: e.message }); } onStep && onStep(++done, items.length); };
  const q = items.slice(); await Promise.all(Array.from({ length: Math.min(4, q.length) }, async () => { while (q.length) await one(q.shift()); }));
  return { bench, rows: out };
}
/** Ideas: best 3-year performers in the fund types you hold, and in a built-in list of large shares. */
export async function findIdeas(items, relay, onStep) {
  const held = new Set(items.map(i => (i.code || i.sym || i.name).toLowerCase())), heldNames = items.map(i => i.name.toLowerCase());
  const cats = [...new Set(items.filter(i => i.kind === 'MF').map(i => fundCat(i.name)).filter(Boolean))].slice(0, 3);
  const funds = [], stocks = []; let done = 0, total = 0; const step = () => onStep && onStep(++done, total);
  const rank = a => a.filter(x => x.r.r3 != null || x.r.r1 != null).sort((x, y) => (y.r.r3 ?? -99) - (x.r.r3 ?? -99) || (y.r.r1 ?? -99) - (x.r.r1 ?? -99));
  const pool = async (list, fn) => { const q = list.slice(); await Promise.all(Array.from({ length: Math.min(4, q.length) }, async () => { while (q.length) { try { await fn(q.shift()); } catch (e) { /* skip one that fails */ } step(); } })); };
  const cands = [];
  for (const c of cats) { const hits = await searchFunds(c + ' direct growth', relay); const seen = new Set();
    hits.filter(h => /direct/i.test(h.name) && /growth/i.test(h.name) && !/idcw|dividend|bonus|regular/i.test(h.name) && !held.has(h.code) && !heldNames.includes(h.name.toLowerCase())).slice(0, 12).forEach(h => { if (!seen.has(h.code)) { seen.add(h.code); cands.push({ cat: c, ...h }); } }); }
  const sl = STOCK_LIST.filter(s => !held.has(s.toLowerCase())); total = cands.length + sl.length;
  await pool(cands, async c => { const h = await fundHistory(c.code, relay); funds.push({ cat: c.cat, name: h.name || c.name, r: returnsOf(h.series) }); });
  await pool(sl, async s => { const h = await stockHistory(s, 'NSE', relay); stocks.push({ name: s, r: returnsOf(h.series) }); });
  const byCat = {}; rank(funds).forEach(x => { (byCat[x.cat] = byCat[x.cat] || []).length < 5 && byCat[x.cat].push(x); });
  return { funds: byCat, stocks: rank(stocks).slice(0, 8), cats };
}
export const fmtRet = x => x == null ? '–' : f1(x);

/** Plain-language summary written by an AI model (the user's own free Gemini key, called straight from the browser).
 *  Only names and percentage returns are sent: no amounts, no quantities. */
export async function aiSummary(key, rows, bench) {
  const r1 = x => x == null ? 'n/a' : (Math.round(x * 10) / 10) + '%';
  const lines = rows.filter(x => x.own).map(x => `- ${x.item.name} (${x.item.kind === 'MF' ? 'mutual fund' : 'share'}): 1y ${r1(x.own.r1)}, 3y a year ${r1(x.own.r3)}, 5y a year ${r1(x.own.r5)}; rule check: ${x.verdict.label}`);
  if (!lines.length) throw new PriceError('Run the check first so there are numbers to summarise.');
  try { return await askAI(key, 'You help a person in India understand how their own mutual funds and shares did in the past. You are inside a personal money app. Write at most 200 words in simple, plain English. Structure: (1) what looks strong, (2) what has lagged and what to check before deciding anything (the fund or company itself, costs, how long they plan to hold, tax on selling), (3) one short line about spread if the list shows it. Never tell the person to buy or sell. Use wording such as "worth a closer look" or "only if it fits your goals". Do not predict the future. Do not invent numbers that are not in the list. Debt and liquid funds are not compared with Nifty 50. End with the sentence: This is not financial advice.', `Nifty 50 for comparison: 1y ${r1(bench.r1)}, 3y a year ${r1(bench.r3)}, 5y a year ${r1(bench.r5)}.\nMy holdings:\n${lines.join('\n')}`, { max: 700 }); }
  catch (e) { throw new PriceError(e.message); }
}
