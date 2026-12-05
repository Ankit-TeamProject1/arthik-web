import { askAI } from './ai.js';
// Voice entry for the Expense book: speech to text (the browser's own recogniser), then a simple rule parser
// (works offline, English and common Hindi / Hinglish words), and an optional AI parser for messy sentences.
// Nothing is saved here: the app shows a check card first.
const L = (words) => new RegExp('(?<![\\p{L}\\p{N}])(?:' + words + ')(?![\\p{L}\\p{N}])', 'iu');
const DAY = 86400000;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

export const canListen = () => !!(typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition));

/** Start listening. cb: { onText(text, final), onEnd(), onError(message) }. Returns { stop() }. */
export function listen(lang, cb) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) { cb.onError('This browser cannot listen. Type your sentence, or use the microphone on your keyboard.'); return { stop() {} }; }
  const r = new SR(); r.lang = lang === 'hi' ? 'hi-IN' : 'en-IN'; r.interimResults = true; r.continuous = false; r.maxAlternatives = 1;
  let text = '';
  r.onresult = e => { let t = '', fin = false; for (let i = 0; i < e.results.length; i++) { t += e.results[i][0].transcript + ' '; fin = e.results[i].isFinal; } text = t.trim(); cb.onText(text, fin); };
  r.onerror = e => { const m = { 'not-allowed': 'Microphone permission is blocked. Allow it in the browser address bar, or type your sentence.', 'service-not-allowed': 'Microphone permission is blocked. Allow it in the browser address bar, or type your sentence.', 'no-speech': 'I did not hear anything. Tap the microphone and try again.', 'network': 'Speech recognition needs the internet. Check your connection, or type your sentence.', 'audio-capture': 'No microphone was found.', 'language-not-supported': 'This language is not available for speech here.' }[e.error]; if (e.error !== 'aborted') cb.onError(m || 'Could not listen (' + e.error + ').'); };
  r.onend = () => cb.onEnd(text);
  try { r.start(); } catch (e) { cb.onError('Could not start the microphone.'); }
  return { stop() { try { r.stop(); } catch { /* already stopped */ } } };
}

const startOfDay = t => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
export const ymd = t => { const d = new Date(t); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };

/** Find a date phrase. Returns { date: 'YYYY-MM-DD', span: [from, to] } or null. */
export function findDate(text, now = Date.now()) {
  const s = text.toLowerCase(), today = startOfDay(now); let m;
  const at = (n, mm) => ({ date: ymd(today + n * DAY), span: [mm.index, mm.index + mm[0].length] });
  if ((m = L('day before yesterday|parso|parson|परसों|परसो').exec(s))) return at(-2, m);
  if ((m = L('yesterday|kal|कल').exec(s))) return at(-1, m);
  if ((m = L('today|aaj|आज').exec(s))) return at(0, m);
  const NW = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, ek: 1, do: 2, teen: 3, char: 4, paanch: 5 };
  if ((m = /(\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten)\s*(?:days?|din|दिन)\s*(?:ago|pehle|पहले)/iu.exec(s))) return at(-Math.min(NW[m[1].toLowerCase()] || +m[1], 365), m);
  const mon = MONTHS.join('|');
  if ((m = new RegExp('(?:on\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(' + mon + ')[a-z]*(?:\\s+(\\d{4}))?', 'i').exec(s)) || (m = new RegExp('(?:on\\s+)?(' + mon + ')[a-z]*\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:\\s+(\\d{4}))?', 'i').exec(s))) {
    const dayFirst = /^\d/.test(m[1]), dd = +(dayFirst ? m[1] : m[2]), mi = MONTHS.indexOf((dayFirst ? m[2] : m[1]).toLowerCase().slice(0, 3)), yy = m[3] ? +m[3] : new Date(now).getFullYear();
    let t = new Date(yy, mi, dd).getTime(); if (!m[3] && t > today + 7 * DAY) t = new Date(yy - 1, mi, dd).getTime();
    if (mi >= 0 && dd >= 1 && dd <= 31) return { date: ymd(t), span: [m.index, m.index + m[0].length] };
  }
  if ((m = new RegExp('(?:last|on)\\s+(' + WEEKDAYS.join('|') + ')', 'i').exec(s))) { const wd = WEEKDAYS.indexOf(m[1].toLowerCase()); let back = (new Date(today).getDay() - wd + 7) % 7; if (back === 0) back = 7; return at(-back, m); }
  return null;
}

/** Find the amount: digits with an optional k / thousand / lakh / crore word. Dates are removed before this is called. */
export function findAmount(text) {
  const re = /(?:₹|rs\.?|inr)?\s*(\d[\d,]*(?:\.\d+)?)\s*(k\b|thousand|hazaar|hazar|hajar|हज़ार|हजार|lakhs?|lacs?|लाख|crores?|करोड़)?/giu; let m;
  while ((m = re.exec(text))) {
    let v = parseFloat(m[1].replace(/,/g, '')); if (!(v > 0)) continue;
    const w = (m[2] || '').toLowerCase(); if (/^k$|thousand|haz|haj|हज/.test(w)) v *= 1000; else if (/lakh|lac|लाख/.test(w)) v *= 100000; else if (/crore|करोड़/.test(w)) v *= 10000000;
    return { amount: Math.round(v * 100) / 100, span: [m.index, m.index + m[0].length] };
  }
  return null;
}

const SYN = [
  [/petrol|diesel|fuel|cng|पेट्रोल|डीजल|डीज़ल/iu, /fuel|petrol|vehicle|transport|travel|car|bike/i],
  [/grocer|vegetable|sabzi|sabji|kirana|ration|milk|doodh|fruit|सब्जी|सब्ज़ी|दूध|राशन|किराना|फल/iu, /grocer|vegetable|food|kitchen|ration/i],
  [/lunch|dinner|breakfast|restaurant|cafe|coffee|tea|chai|zomato|swiggy|pizza|burger|snack|khana|खाना|चाय|नाश्ता/iu, /din|food|restaurant|eat|meal|cafe/i],
  [/uber|ola|cab|taxi|auto|rickshaw|bus|metro|train|flight|ticket|toll|parking|कैब|ऑटो|टिकट/iu, /travel|transport|commut|taxi|cab|fuel/i],
  [/electricity|bijli|water bill|wifi|internet|broadband|recharge|mobile bill|gas bill|dth|bill|बिजली|रिचार्ज|बिल/iu, /bill|utilit|electric|recharge|phone|internet/i],
  [/rent|kiraya|किराया/iu, /rent|housing/i],
  [/medicine|doctor|pharmacy|hospital|clinic|medical|chemist|dawai|दवा|दवाई|डॉक्टर|अस्पताल/iu, /medic|health|doctor|pharm|hospital/i],
  [/clothes|shirt|shoes|amazon|flipkart|myntra|shopping|kapde|कपड़े|शॉपिंग/iu, /shop|cloth|apparel|personal/i],
  [/movie|netflix|prime|hotstar|spotify|game|concert|film|मूवी|फिल्म/iu, /entertain|movie|leisure|fun|subscri/i],
  [/school|fees?|tuition|course|book|stationery|फीस|किताब|पढ़ाई/iu, /educ|school|learn|book/i],
  [/salary|pay ?day|सैलरी|वेतन/iu, /salary|income|wage|pay/i],
  [/gift|donation|charity|temple|दान|तोहफा|गिफ्ट/iu, /gift|donat|charity|other/i],
  [/emi|loan|insurance|premium|ईएमआई|किस्त|बीमा/iu, /emi|loan|insur|premium/i],
];
const FILLER = L('spent|spend|paid|pay|bought|buy|purchase|purchased|gave|give|given|received|got|earned|credited|transfer|transferred|moved|expense|income|rupees?|rs|inr|on|for|from|to|in|at|by|using|via|through|with|the|a|an|my|of|and|then|me|ne|ka|ki|ke|ko|se|par|mein|liye|kharch|kharcha|diya|mila|rupaye|rupay|pe|kiya|kiye|kar|karke|hai|tha|withdrew|withdraw|withdrawal|atm|deposited|deposit|खर्च|दिया|मिला|रुपये|रुपया|रुपए|से|का|की|के|को|पर|में|के लिए|किया');
const INCOME = L('received|earned|earning|salary|income|credited|refund|cashback|bonus|interest|dividend|mila|mile|aaya|aayi|kamaya|कमाया|मिला|मिले|सैलरी|आया|आए');
const SPENT = L('spent|spend|paid|pay|bought|buy|purchase|purchased|gave|expense|kharch|kharcha|diya|दिया|खर्च|खरीदा|भरा|भरे');
const TRANSFER = L('transfer|transferred|moved|shifted|withdrew|withdraw|withdrawal|atm|deposited|deposit');

/** Split a spoken sentence into one piece per amount. */
export function splitParts(text) {
  const parts = text.split(/\s*(?:(?<!\d),|,(?!\d)|;|\.\s|\band\b|\bthen\b|\baur\b|\balso\b|और|फिर)\s*/iu).map(x => x.trim()).filter(Boolean), out = [];
  parts.forEach(p => { if (!/\d/.test(p) && out.length) out[out.length - 1] += ' ' + p; else out.push(p); });
  return out;
}

/** Rule parser. ctx = { cats: [{localId,name}], accs: [{localId,name,type,isDefault}], now?, lastAcc?, lastCat? } -> drafts */
export function parseRules(text, ctx) {
  const now = ctx.now || Date.now(), drafts = [], parts = splitParts(String(text || '').replace(/\s+/g, ' ').trim());
  const ownDate = findDate(String(text || ''), now);
  parts.forEach(raw => {
    let seg = raw; const dt = findDate(seg, now); let date = dt ? dt.date : null;
    if (dt) seg = seg.slice(0, dt.span[0]) + ' ' + seg.slice(dt.span[1]);
    const am = findAmount(seg); if (!am) return;
    const rest0 = (seg.slice(0, am.span[0]) + ' ' + seg.slice(am.span[1])).replace(/\s+/g, ' ').trim(), low = rest0.toLowerCase();
    // type
    let type = 'EXPENSE'; const inc = INCOME.test(low), exp = SPENT.test(low);
    if (TRANSFER.test(low)) type = 'TRANSFER'; else if (inc && !exp) type = 'INCOME'; else if (/\bgot\b/.test(low) && !exp) type = 'INCOME';
    // accounts, in the order they were said
    const hits = []; (ctx.accs || []).forEach(a => {
      const words = String(a.name).toLowerCase().split(/[^a-z0-9ऀ-ॿ]+/).filter(w => w.length >= 3 && !/^(account|bank|savings?|current|card|credit)$/.test(w));
      let pos = -1; words.forEach(w => { const i = low.search(new RegExp('(?<![\\p{L}\\p{N}])' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\p{L}\\p{N}])', 'iu')); if (i >= 0 && (pos < 0 || i < pos)) pos = i; });
      if (pos < 0 && a.type === 'CASH' && /cash|नकद|कैश/iu.test(low)) pos = low.search(/cash|नकद|कैश/iu);
      if (pos < 0 && a.type === 'CREDIT_CARD' && /credit card|\bcard\b|कार्ड/iu.test(low)) pos = low.search(/credit card|\bcard\b|कार्ड/iu);
      if (pos >= 0) hits.push({ a, pos }); });
    hits.sort((x, y) => x.pos - y.pos);
    let acc = null, to = null;
    if (type === 'TRANSFER') { if (/withdr|atm/i.test(low) && !hits.length) { acc = (ctx.accs.find(a => a.type === 'BANK' && a.isDefault) || ctx.accs.find(a => a.type === 'BANK') || {}).localId ?? null; to = (ctx.accs.find(a => a.type === 'CASH') || {}).localId ?? null; }
      else { const fromTo = /from\s+(.+?)\s+to\s+/i.test(low); acc = hits[0] ? hits[0].a.localId : null; to = hits[1] ? hits[1].a.localId : null; if (!fromTo && hits.length === 2 && /\bto\b/.test(low) && low.indexOf('to') < hits[0].pos) { acc = hits[1].a.localId; to = hits[0].a.localId; } } }
    else acc = hits[0] ? hits[0].a.localId : null;
    // category
    let cat = null; if (type !== 'TRANSFER') {
      const byName = (ctx.cats || []).find(c => { const n = String(c.name).toLowerCase(); return n.length >= 3 && (low.includes(n) || n.split(/[^a-z0-9]+/).some(w => w.length >= 4 && new RegExp('(?<![a-z0-9])' + w).test(low))); });
      if (byName) cat = byName.localId;
      else for (const [re, nm] of SYN) { if (re.test(low)) { const c = (ctx.cats || []).find(x => nm.test(x.name)); if (c) { cat = c.localId; break; } } }
    }
    // note: what is left after removing filler, account names and the category word
    let note = low; hits.forEach(h => { String(h.a.name).toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length >= 3).forEach(w => { note = note.replace(new RegExp('(?<![a-z0-9])' + w + '(?![a-z0-9])', 'g'), ' '); }); });
    note = note.replace(new RegExp(FILLER.source, 'giu'), ' ').replace(/\b(cash|card|upi|gpay|phonepe|paytm)\b/gi, ' ').replace(/\s+/g, ' ').trim();
    const cname = cat != null ? String((ctx.cats.find(c => c.localId === cat) || {}).name || '').toLowerCase() : '';
    if (!note || note === cname || cname.includes(note)) note = ''; if (note.length > 60) note = note.slice(0, 60).trim();
    drafts.push({ type, amount: am.amount, cat, acc, to, date: date || (ownDate ? ownDate.date : ymd(now)), note: note ? note.charAt(0).toUpperCase() + note.slice(1) : '', src: 'rules' });
  });
  // a trailing "from X" said once applies to the others that have no account
  const named = drafts.find(d => d.acc != null && d.type !== 'TRANSFER'); if (named) drafts.forEach(d => { if (d.acc == null && d.type !== 'TRANSFER') d.acc = named.acc; });
  const dflt = ctx.lastAcc != null ? ctx.lastAcc : (ctx.accs.find(a => a.isDefault) || ctx.accs[0] || {}).localId;
  drafts.forEach(d => { if (d.acc == null && d.type !== 'TRANSFER') { d.acc = dflt ?? null; d.accGuess = true; } });
  return drafts;
}

export const isComplete = d => d.amount > 0 && d.acc != null && (d.type === 'TRANSFER' ? d.to != null && d.to !== d.acc : d.cat != null) && /^\d{4}-\d{2}-\d{2}$/.test(d.date);

/** AI parser: your own free Gemini key, called from the browser. Only the sentence and your category / account NAMES are sent. */
export async function parseAI(key, text, ctx) {
  const norm = s => String(s || '').trim().toLowerCase();
  const today = ymd(ctx.now || Date.now());
  const raw = await askAI(key, 'You turn a spoken sentence about money into entries for an expense tracker used in India. The sentence may be English, Hindi or Hinglish. Reply with ONLY a JSON array, no other text. Each item: {"type":"EXPENSE"|"INCOME"|"TRANSFER","amount":number in rupees,"category":one of the given category names or null,"account":one of the given account names or null,"toAccount":for TRANSFER only, one of the given account names or null,"date":"YYYY-MM-DD","note":short text or ""}. Use only the given names, exactly as written. Resolve words like yesterday or last Friday from today\'s date. One item per separate amount. If nothing can be understood reply [].', `Today is ${today}.\nCategories: ${(ctx.cats || []).map(c => c.name).join(' | ')}\nAccounts: ${(ctx.accs || []).map(a => a.name).join(' | ')}\nSentence: ${text}`, { max: 800, json: true });
  const m = raw.match(/\[[\s\S]*\]/); if (!m) throw new Error('The AI answer could not be read.');
  let arr; try { arr = JSON.parse(m[0]); } catch { throw new Error('The AI answer could not be read.'); }
  const idOf = (list, name) => { const n = norm(name); const x = n && list.find(y => norm(y.name) === n); return x ? x.localId : null; };
  return (Array.isArray(arr) ? arr : []).slice(0, 8).map(x => ({ type: ['EXPENSE', 'INCOME', 'TRANSFER'].includes(x.type) ? x.type : 'EXPENSE', amount: Math.round(Math.abs(+x.amount || 0) * 100) / 100,
    cat: idOf(ctx.cats || [], x.category), acc: idOf(ctx.accs || [], x.account), to: idOf(ctx.accs || [], x.toAccount), date: /^\d{4}-\d{2}-\d{2}$/.test(x.date) ? x.date : today, note: String(x.note || '').slice(0, 60), src: 'ai' })).filter(d => d.amount > 0);
}
