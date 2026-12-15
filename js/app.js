import { APP_VERSION, AUTO_LOCK_MS } from './config.js';
import * as dbx from './dropbox.js';
import { optionList, sameName, KIND_LABEL } from './lists.js';
import { encrypt, decrypt, isEncrypted, recoveryInfo, addRecovery, dropRecovery, currentRecoveryKey, recoverPassword, carryRecovery } from './crypto.js';
import { planMerge } from './merge.js';
import { makeJewel, makeJewelBook } from './jewel.js';
import { makeTrip, makeTripBook, tripApply, liveMembers as tripMembers } from './trip.js';
import { exportBook, planSheets } from './sheets.js';
import { loanEmi, loanSchedule, loanPrepay, loanReset, ppfEpfValue, epfParts, ppfAmt } from './calc.js';
import { monthSeries, monthInsights, wealthHealth, monthName } from './insights.js';
import { stockPrice, marketPrices, metalRates, caratRate, testRelay } from './prices.js';
import { heldList, checkHoldings, findIdeas, fmtRet, aiSummary } from './perf.js';
import { initCalcBox } from './calcbox.js';
import { apyInfo, fyOf, fdInterestBetween, tdsLimit, fd } from './calc.js';
import { canListen, listen, parseRules, parseAI, isComplete, ymd } from './voice.js';
import { skipInBook, skipOccurrence, SKIPPABLE, RTYPES, recurringItems, eventItems, allDue, confirmInBook, declineInBook, rentPending, calendarEvents, buildIcs, googleLink, eventTitle } from './recurring.js';
import { readFile, parseStatement, parseTemplate, planUpdate, applyUpdate, newUid, planImport2 as planImport, applyImport2 as applyImport, buildHoldingsXlsx, classify, planOptionOf, KINDS, KIND_NAME } from './broker.js';
import { COVER_KIND, GOAL_MAP, ledgerBal, assetLabel, utcMonth, CATS, computeBook, computeExpense, activeBooks, wealthBooks, expenseBooks, setCurrency, setMask, money, pct, fmtDate, metalLabel, price2 } from './model.js';

const root = document.getElementById('app');
const S = { space: 'me', sid: 'me', pw: null, enc: null, rev: null, modified: null, data: null, bookIdx: 0, offline: false, error: '', busy: false };
const STASH = {};   // the personal file kept in memory while a shared space is open
const cl = () => S.space === 'shared'
  ? { download: () => dbx.shared.download(), upload: (t, r) => dbx.shared.upload(t, r), isSignedIn: () => dbx.shared.isSignedIn() }
  : { download: () => dbx.download(), upload: (t, r) => dbx.upload(t, r), isSignedIn: () => dbx.isSignedIn() };
const sharedCfg = () => dbx.sharedPath() || {};

// ---------- spaces: "My data" plus any number of shared spaces, each its own encrypted file and password ----------
const SP_KEY = 'arthik.spaces';
const spaces = () => { try { const l = JSON.parse(localStorage.getItem(SP_KEY) || '[]'); return Array.isArray(l) ? l : []; } catch { return []; } };
const saveSpaces = l => { try { localStorage.setItem(SP_KEY, JSON.stringify(l)); } catch {} };
const spaceById = id => spaces().find(x => x.id === id);
const folderLabel = path => { const parts = String(path || '').split('/').filter(Boolean); const f = parts.length > 1 ? parts[parts.length - 2] : parts[0] || 'Shared space'; return f.replace(/^Arthik\s+/i, '') || 'Shared space'; };
const sidOf = path => 's' + [...path.toLowerCase()].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7).toString(36);
function addSpace({ path, name, label, kind }) {
  const l = spaces(); let sp = l.find(x => x.path.toLowerCase() === path.toLowerCase());
  if (!sp) { sp = { id: sidOf(path), path }; l.push(sp); }
  if (kind) sp.kind = kind; sp.path = path; sp.name = name || sp.name || ''; sp.label = (label || '').trim() || sp.label || folderLabel(path); saveSpaces(l); return sp;
}
function dropSpace(id) { saveSpaces(spaces().filter(x => x.id !== id)); setRemembered(id, ''); delete STASH[id]; try { const a = sharedCfg(); const sp = spaceById(id); if (!sp && a.path && !spaces().some(x => x.path === a.path)) localStorage.removeItem('arthik.shared'); } catch {} }
function setActiveShared(sp) { try { localStorage.setItem('arthik.shared', JSON.stringify({ path: sp.path, name: sp.name })); } catch {} }
function migrateSpaces() { const c = sharedCfg(); if (c.path && !spaces().some(x => x.path.toLowerCase() === c.path.toLowerCase())) addSpace({ path: c.path, name: c.name || '' }); }
const spaceLabel = () => S.sid === 'me' ? 'My data' : ((spaceById(S.sid) || {}).label || 'Shared space');
// "Remember password on this device" (off unless the person turns it on, separately for every space)
const RP_KEY = id => 'arthik.rp.' + id;
const remembered = id => { try { return localStorage.getItem(RP_KEY(id)) || ''; } catch { return ''; } };
function setRemembered(id, pw) { try { pw ? localStorage.setItem(RP_KEY(id), pw) : localStorage.removeItem(RP_KEY(id)); } catch {} }

// ---------- tiny DOM helper (text is always set as text, never as HTML) ----------
// Never print the word "null": skip empty children everywhere replaceChildren / append are used.
['replaceChildren', 'append', 'prepend'].forEach(m => { const o = Element.prototype[m]; Element.prototype[m] = function (...k) { return o.apply(this, k.filter(x => x != null && x !== false)); }; });
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style' && typeof v === 'object') { for (const [sk, sv] of Object.entries(v)) { if (sk.startsWith('--')) el.style.setProperty(sk, sv); else el.style[sk] = sv; } }
    else el.setAttribute(k, v === true ? '' : v);
  }
  kids.flat().forEach(c => { if (c == null || c === false) return; el.append(c.nodeType ? c : document.createTextNode(String(c))); });
  return el;
}
const svgns = 'http://www.w3.org/2000/svg';
function svg(tag, attrs, ...kids) {
  const el = document.createElementNS(svgns, tag);
  for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, v);
  kids.forEach(k => el.append(k)); return el;
}
function mount(...nodes) { root.replaceChildren(...nodes); }

// ---------- local cache of the (still encrypted) file, for offline viewing ----------
const CACHE = 'arthik.cache';
const cacheKey = (space, sid) => space === 'shared' ? CACHE + '.' + sid : CACHE;
function cacheSave() { try { localStorage.setItem(cacheKey(S.space, S.sid), JSON.stringify({ enc: S.enc, rev: S.rev, modified: S.modified })); } catch {} }
function cacheLoad(space, sid) { try { return JSON.parse(localStorage.getItem(cacheKey(space || 'me', sid)) || 'null'); } catch { return null; } }

// ---------- auto-lock ----------
let lockTimer = null, lastActive = Date.now();
function touch() { lastActive = Date.now(); clearTimeout(lockTimer); if (S.data) lockTimer = setTimeout(lock, AUTO_LOCK_MS); }
['click', 'keydown', 'touchstart', 'scroll', 'mousemove'].forEach(e => addEventListener(e, touch, { passive: true }));
document.addEventListener('visibilitychange', () => { if (!document.hidden && S.data && Date.now() - lastActive > AUTO_LOCK_MS) lock(); });
function lock() { dueSeen.clear(); S.data = null; S.pw = null; Object.keys(STASH).forEach(k => delete STASH[k]); closeModal(); view.cache = null; clearTimeout(lockTimer); if (spaces().length) return screenSpaces('Locked.'); if (S.enc) screenUnlock('Locked.'); else screenWelcome(); }

// ---------- screens: welcome / sign-in ----------
function shell(...content) {
  return h('div', { class: 'center' }, h('div', { class: 'brand' }, h('img', { class: 'logo', src: 'icons/logo.png', alt: '', width: 40, height: 40 }), h('div', { class: 'brandname' }, 'Arthik')), ...content);
}
function card(...kids) { return h('section', { class: 'card auth' }, ...kids); }
function errBox() { return S.error ? h('div', { class: 'err', role: 'alert' }, S.error) : null; }

function screenWelcome() {
  mount(shell(card(
    h('div', { class: 'step' }, 'STEP 1 OF 2'),
    h('h1', null, 'Sign in to your Dropbox'),
    h('p', null, 'Your data lives in one encrypted file in your own Dropbox (Apps › Arthik). Arthik opens it here in your browser. There is no other server.'),
    errBox(),
    h('button', { class: 'btn primary big', onclick: () => dbx.startSignIn().catch(e => { S.error = e.message; screenWelcome(); }) }, 'Sign in with Dropbox'),
    h('div', { class: 'small' }, 'Works the same in Chrome on a laptop, Safari on iPhone and iPad.'),
    h('button', { class: 'link', onclick: () => screenJoin() }, 'Join a shared space (household)'),
    h('button', { class: 'link', onclick: screenViewFile }, 'Just look at a backup file (no sign-in, nothing is saved)'),
  )));
}

// Opens a backup file straight from the device. Nothing is uploaded or stored.
function screenViewFile() {
  const file = h('input', { type: 'file', accept: '.json,application/json,text/plain', 'aria-label': 'Backup file' });
  const pw = h('input', { type: 'password', placeholder: 'Backup password (only if protected)', autocomplete: 'off', 'aria-label': 'Backup password' });
  const msg = h('div', { class: 'err', hidden: true });
  const fail = (m) => { msg.textContent = m; msg.hidden = false; };
  const btn = h('button', { class: 'btn primary big', onclick: async () => {
    const f = file.files[0]; if (!f) return fail('Choose a backup file first.');
    let text = await f.text();
    if (isEncrypted(text)) {
      const r = await decrypt(text, pw.value);
      if (!r.ok) return fail(r.reason === 'wrong' ? 'That password is not correct.' : 'This file could not be read.');
      text = r.text;
    }
    try { const j = JSON.parse(text); if (!j.books) throw 0; S.data = j; } catch { return fail('This does not look like an Arthik backup file.'); }
    S.enc = null; S.bookIdx = 0; view.cache = null; touch(); route();
  } }, 'Open');
  mount(shell(card(h('h1', null, 'Look at a backup file'), h('p', null, 'The file stays on this device.'), file, pw, msg, btn,
    h('button', { class: 'link', onclick: screenWelcome }, 'Back'))));
}

// ---------- spaces: open one, switch between them, remembered passwords ----------
const snap = () => ({ space: S.space, sid: S.sid, data: S.data, pw: S.pw, enc: S.enc, rev: S.rev, modified: S.modified, bookIdx: S.bookIdx, offline: S.offline, queue: S.queue, qfail: S.qfail });
const openMine = () => openSpace('me');
async function openSpace(id) {
  if (S.data && S.sid === id) { touch(); return route(); }                   // already the one on screen
  if (S.data) STASH[S.sid] = snap();                                         // keep the one we are leaving, still unlocked
  S.error = '';
  if (STASH[id]) {                                                           // opened earlier in this session: no password again
    const st = STASH[id]; delete STASH[id]; Object.assign(S, st);
    if (S.space === 'shared') { const sp = spaceById(id); if (sp) setActiveShared(sp); }
    view.cache = null; em = 0; touch(); location.hash = '#/dashboard'; return route();
  }
  S.data = null; S.pw = null;
  if (id === 'me') return loadMine();
  const sp = spaceById(id); if (!sp) return screenSpaces();
  setActiveShared(sp);
  screenBusy('Opening ' + sp.label + '…');
  try {
    const f = await dbx.shared.download();
    if (!f) { S.error = 'The file for “' + sp.label + '” was not found at ' + sp.path + '. Check that the owner has shared the folder with this Dropbox account.'; return screenSpaces(); }
    S.space = 'shared'; S.sid = id; S.enc = f.text; S.rev = f.rev; S.modified = f.modified; S.offline = false; unlockOrAsk();
  } catch (e) {
    if (e.message === 'NOT_SIGNED_IN') { S.error = 'Please sign in to Dropbox again.'; return screenJoin(); }
    const c = isNetErr(e) ? cacheLoad('shared', id) : null;
    if (c) { S.space = 'shared'; S.sid = id; S.enc = c.enc; S.rev = c.rev; S.modified = c.modified; S.offline = true; return unlockOrAsk(); }
    S.error = e.message; screenSpaces();
  }
}
async function loadMine() {
  S.space = 'me'; S.sid = 'me';
  screenBusy('Loading…');
  try {
    const f = await dbx.download();
    if (!f) { S.enc = null; return screenSetup(false); }
    S.enc = f.text; S.rev = f.rev; S.modified = f.modified; S.offline = false; cacheSave();
  } catch (e) {
    if (e.message === 'NOT_SIGNED_IN') return screenWelcome();
    const c = cacheLoad('me', 'me'); if (!c) { S.error = e.message; return screenWelcome(); }
    S.enc = c.enc; S.rev = c.rev; S.modified = c.modified; S.offline = true;
  }
  unlockOrAsk();
}
async function unlockOrAsk() { const pw = remembered(S.sid); if (pw && await tryUnlock(pw, true)) return; screenUnlock(); }
async function tryUnlock(pwv, auto) {
  const r = await decrypt(S.enc, pwv);
  if (!r.ok) { if (auto) { setRemembered(S.sid, ''); S.error = 'The saved password no longer works (it may have been changed). Please enter the current one.'; } else S.error = r.reason === 'wrong' ? 'That password is not correct.' : 'This file could not be read.'; return false; }
  try { S.data = JSON.parse(r.text); } catch { S.error = 'This file could not be read.'; return false; }
  S.error = ''; S.pw = pwv; S.bookIdx = 0; view.cache = null; em = 0; await qRestore(); touch(); route(); if (S.queue.length) setTimeout(() => flushQueue(), 600);
  if (S.space === 'shared') { ensureMember(); if (isJewOnly()) { maybeSnapshot(); const sp = spaceById(S.sid); if (sp && sp.kind !== soloKind()) { sp.kind = soloKind(); saveSpaces(spaces().map(x => x.id === sp.id ? sp : x)); } } } else { autoPricesOnLogin(); maybeSnapshot(); guideOnFirstRun(); }
  return true;
}
const goHome = () => { S.error = ''; if (spaces().length) return screenSpaces(); if (dbx.isSignedIn()) return openSpace('me'); screenWelcome(); };

// The first screen when there is more than one space: tap one, type its password, press Enter.
function screenSpaces(note) {
  const meIn = dbx.isSignedIn(), shIn = dbx.shared.isSignedIn();
  const row = (id, title, sub, shared) => h('button', { class: 'srow', type: 'button', onclick: () => openSpace(id) },
    h('span', { class: 'sico' + (shared ? ' sh' : '') }, shared === 'jew' ? '💍' : shared === 'trip' ? '✈️' : shared ? '👥' : '🔒'),
    h('span', { class: 'stxt' }, h('b', null, title), h('small', null, sub)),
    remembered(id) ? h('span', { class: 'srem' }, 'Remembered') : null, h('span', { class: 'sgo', 'aria-hidden': 'true' }, '›'));
  mount(shell(card(
    h('div', { class: 'step' }, 'YOUR SPACES'), h('h1', null, 'Choose a space'),
    h('p', { class: 'small' }, 'Each space is its own encrypted file with its own password. Tap one to open it.'),
    note ? h('div', { class: 'note' }, note) : null, errBox(),
    h('div', { class: 'spaces' }, meIn ? row('me', 'My data', 'Only you · Dropbox › Apps › Arthik', false) : null,
      spaces().map(sp => row(sp.id, sp.label, (sp.kind === 'jew' ? 'Jewellery · ' : sp.kind === 'trip' ? 'Trip · ' : 'Shared · ') + sp.path + (sp.name ? ' · you are ' + sp.name : ''), sp.kind === 'jew' ? 'jew' : sp.kind === 'trip' ? 'trip' : true))),
    !meIn ? h('button', { class: 'link', onclick: () => dbx.startSignIn().catch(e => { S.error = e.message; screenSpaces(); }) }, 'Sign in to my own Dropbox for “My data”') : null,
    h('button', { class: 'link', onclick: () => screenJoin() }, '+ Join a shared space'),
    h('button', { class: 'link', onclick: signOutAll }, 'Sign out of Dropbox'))));
  S.error = '';
}
function signOutAll() {
  if (!confirm('Sign out of Dropbox on this device? Remembered passwords on this device are forgotten too. Your files in Dropbox are not touched.')) return;
  setRemembered('me', ''); spaces().forEach(sp => setRemembered(sp.id, ''));
  dbx.signOut(); dbx.shared.signOut(); saveSpaces([]);
  try { localStorage.removeItem('arthik.shared'); localStorage.removeItem(CACHE); } catch {}
  Object.keys(STASH).forEach(k => delete STASH[k]); S.data = null; S.enc = null; S.pw = null; S.space = 'me'; S.sid = 'me'; closeModal(); screenWelcome();
}

async function ensureMember() {
  const me = (sharedCfg().name || '').trim(); if (!me) return;
  if ((S.data.people || []).some(p => p.name.toLowerCase() === me.toLowerCase())) return;
  if ((S.data.people || []).length >= 5) { alert('This shared space already has 5 people, which is the limit. Ask the owner to make room.'); return lock(); }
  try { await mutate(d => { d.people = d.people || []; if (d.people.length >= 5) throw new Error('This shared space already has 5 people.'); d.people.push({ name: me, joinedAt: Date.now() }); }); toast('Welcome, ' + me); } catch (e) { toast(e.message); }
}
function screenJoin() {
  const cfg = {}, signed = dbx.shared.isSignedIn(), key = dbx.sharedKey();
  const k = h('input', { type: 'text', value: key, placeholder: 'App key of the shared Dropbox app', autocomplete: 'off', 'aria-label': 'Shared app key' });
  const path = h('input', { type: 'text', value: '/Arthik Shared/arthik-shared.json', autocomplete: 'off', 'aria-label': 'Shared file path' });
  const name = h('input', { type: 'text', value: '', placeholder: 'Your name (shown as “Added by”)', maxlength: 24, autocomplete: 'off', 'aria-label': 'Your name' });
  const label = h('input', { type: 'text', value: '', placeholder: 'Name for this space, e.g. Household', maxlength: 30, autocomplete: 'off', 'aria-label': 'Space name' });
  const msg = h('div', { class: 'err', hidden: true }); const fail = m => { msg.textContent = m; msg.hidden = false; };
  const found = h('div', { class: 'spaces' });
  const findBtn = h('button', { class: 'btn', type: 'button', onclick: async () => { findBtn.disabled = true; findBtn.textContent = 'Looking…'; msg.hidden = true;
    try { const r = await dbx.shared.findShared(); found.replaceChildren(...(r.length ? r.map(x => h('button', { class: 'srow', type: 'button', onclick: () => { path.value = x.path; if (!label.value) label.value = x.folder.replace(/^Arthik\s+(Jewellery\s*-\s*)?/i, ''); } }, h('span', { class: 'stxt' }, h('b', null, x.folder), h('small', null, x.path)))) : [h('p', { class: 'small' }, 'No Arthik folder found in this Dropbox yet. Ask the owner to share the folder with your Dropbox email, then press this again.')])); }
    catch (e) { fail(e.message); } findBtn.disabled = false; findBtn.textContent = 'Find folders shared with me'; } }, 'Find folders shared with me');
  const go = h('button', { class: 'btn primary big' }, signed ? 'Open the shared space' : 'Sign in with Dropbox');
  go.onclick = async () => {
    msg.hidden = true;
    if (!signed) { if (!k.value.trim()) return fail('Paste the app key you were given.'); dbx.setSharedKey(k.value); return dbx.shared.startSignIn().catch(e => fail(e.message)); }
    if (!path.value.trim().startsWith('/')) return fail('The path must start with / , for example /Arthik Shared/arthik-shared.json');
    if (!name.value.trim()) return fail('Enter your name.');
    const sp = addSpace({ path: path.value.trim(), name: name.value.trim(), label: label.value }); openSpace(sp.id);
  };
  mount(shell(card(h('div', { class: 'step' }, 'SHARED SPACE'), h('h1', null, 'Join a shared space'),
    h('p', null, signed ? 'Signed in. Now say which shared file to open and who you are.' : 'The person who set up the household gives you an app key, a folder and a password. Sign in with your own Dropbox first.'),
    S.error ? h('div', { class: 'err' }, S.error) : null,
    signed ? h('div', null, findBtn, found, h('label', null, 'Shared file (path in your Dropbox)'), path, h('label', null, 'Name for this space (only on this device)'), label, h('label', null, 'Your name'), name) : h('div', null, h('label', null, 'App key'), k),
    msg, go, signed ? h('button', { class: 'link', onclick: () => { dbx.shared.signOut(); screenJoin(); } }, 'Sign out of the shared Dropbox') : null,
    h('button', { class: 'link', onclick: goHome }, 'Back'))));
  S.error = '';
}

function screenBusy(msg) { mount(shell(card(h('p', { class: 'center-text' }, msg || 'Loading…')))); }

function screenUnlock(note) {
  const shared = S.space === 'shared', rem = !!remembered(S.sid), info = recoveryInfo(S.enc);
  const pw = h('input', { type: 'password', id: 'pw', autocomplete: 'current-password', placeholder: rem ? 'Password is remembered, just press Unlock' : (shared ? 'Space password' : 'Data password'), 'aria-label': 'Password' });
  const keep = h('input', { type: 'checkbox', id: 'keep' }); keep.checked = rem;
  const go = async () => {
    const v = pw.value || remembered(S.sid); if (!v) return;
    btn.disabled = true; btn.textContent = 'Unlocking…';
    const ok = await tryUnlock(v, !pw.value);
    if (!ok) return screenUnlock();
    setRemembered(S.sid, keep.checked ? v : '');
  };
  const btn = h('button', { class: 'btn primary big', onclick: go }, 'Unlock');
  pw.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
  mount(shell(card(
    h('div', { class: 'step' }, shared ? 'SHARED SPACE' : (spaces().length ? 'MY DATA' : 'STEP 2 OF 2')),
    h('h1', null, shared ? spaceLabel() : 'Unlock your data'),
    h('div', { class: 'meta' }, 'File: ', h('b', null, shared ? sharedCfg().path : 'Apps/Arthik/arthik-data.json'), S.modified ? ' · saved ' + new Date(S.modified).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''),
    S.offline ? h('div', { class: 'note' }, 'Dropbox could not be reached — showing your last saved copy.') : null,
    note ? h('div', { class: 'note' }, note) : null,
    errBox(),
    h('label', { for: 'pw' }, shared ? 'Space password' : 'Data password'), pw,
    h('label', { class: 'chk', for: 'keep' }, keep, h('span', null, 'Remember this password on this device')),
    btn,
    h('div', { class: 'small' }, info.has ? 'The password never leaves your device. The app locks itself after 5 minutes of inactivity.' : 'The password never leaves your device. No recovery key is set for this file, so if the password is forgotten it cannot be recovered. You can set one inside, under Settings. The app locks itself after 5 minutes of inactivity.'),
    info.has ? h('button', { class: 'link', onclick: screenRecover }, 'Forgot password?') : null,
    spaces().length ? h('button', { class: 'link', onclick: () => screenSpaces() }, '‹ All spaces') : null,
    h('button', { class: 'link', onclick: signOutAll }, 'Sign out of Dropbox'),
  )));
  setTimeout(() => pw.focus(), 50);
}
// Forgot the password: the recovery key (set earlier, inside the app) opens the file, then a new password can be chosen.
function screenRecover() {
  const info = recoveryInfo(S.enc);
  const k = h('input', { type: 'password', autocomplete: 'off', placeholder: 'Your recovery key', 'aria-label': 'Recovery key' });
  const msg = h('div', { class: 'err', hidden: true });
  const go = async () => {
    if (!k.value.trim()) return; msg.hidden = true; btn.disabled = true; btn.textContent = 'Checking…';
    const pwv = await recoverPassword(S.enc, k.value);
    if (!pwv) { msg.textContent = 'That recovery key is not correct.'; msg.hidden = false; btn.disabled = false; btn.textContent = 'Unlock with recovery key'; return; }
    if (!await tryUnlock(pwv, false)) { msg.textContent = S.error || 'Could not open the file.'; msg.hidden = false; btn.disabled = false; btn.textContent = 'Unlock with recovery key'; return; }
    S.viaRecovery = true; setTimeout(() => { toast('Opened with the recovery key. Choose a new password now.'); openChangePassword(); }, 400);
  };
  const btn = h('button', { class: 'btn primary big', onclick: go }, 'Unlock with recovery key');
  k.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
  mount(shell(card(h('div', { class: 'step' }, 'RECOVERY'), h('h1', null, 'Forgot your password?'),
    h('p', null, 'Enter the recovery key you set for ', h('b', null, spaceLabel()), '. It opens the file, then you choose a new password.'),
    info.hint ? h('div', { class: 'note' }, h('b', null, 'Your hint: '), info.hint) : h('div', { class: 'small' }, 'You did not write a hint.'),
    h('label', null, 'Recovery key'), k, msg, btn, h('button', { class: 'link', onclick: () => screenUnlock() }, 'Back'))));
  setTimeout(() => k.focus(), 50);
}

// ---------- first-time set-up: bring in the Android backup ----------
function screenSetup(replacing) {
  const file = h('input', { type: 'file', accept: '.json,application/json,text/plain', id: 'bf' });
  const p1 = h('input', { type: 'password', placeholder: 'Choose a data password', autocomplete: 'new-password', 'aria-label': 'Data password' });
  const p2 = h('input', { type: 'password', placeholder: 'Type it again', autocomplete: 'new-password', 'aria-label': 'Data password again' });
  const p0 = h('input', { type: 'password', placeholder: 'Backup password (only if the file is protected)', autocomplete: 'off', 'aria-label': 'Backup password' });
  const msg = h('div', { class: 'note', hidden: true });
  const btn = h('button', { class: 'btn primary big' }, replacing ? 'Replace my data' : 'Save to Dropbox');
  btn.onclick = async () => {
    S.error = ''; msg.hidden = true;
    const f = file.files[0];
    if (!f) return fail('Choose your Arthik backup file first.');
    let text = await f.text(), out;
    try {
      if (isEncrypted(text)) {
        if (!p0.value) return fail('This backup is password-protected. Enter its password.');
        const r = await decrypt(text, p0.value);
        if (!r.ok) return fail(r.reason === 'wrong' ? 'That backup password is not correct.' : 'This file could not be read.');
        JSON.parse(r.text); out = text;               // keep the file exactly as the Android app wrote it
      } else {
        const j = JSON.parse(text);
        if (!j.books || !j.schemaVersion) return fail('This does not look like an Arthik backup file.');
        if (j.schemaVersion > 3) return fail('This backup is from a newer version of Arthik.');
        if (p1.value.length < 8) return fail('Choose a data password of at least 8 characters.');
        if (p1.value !== p2.value) return fail('The two passwords do not match.');
        out = await encrypt(text, p1.value);
      }
    } catch { return fail('This file could not be read.'); }
    btn.disabled = true; btn.textContent = 'Saving…';
    try {
      const r = await dbx.upload(out, replacing ? S.rev : null);
      S.enc = out; S.rev = r.rev; S.modified = r.modified; cacheSave(); S.data = null;
      screenUnlock('Saved. Enter your data password to open it.');
    } catch (e) {
      if (e.message === 'CONFLICT') fail('A file already exists in Dropbox or changed on another device. Reload and try again.');
      else fail(e.message);
      btn.disabled = false; btn.textContent = replacing ? 'Replace my data' : 'Save to Dropbox';
    }
  };
  function fail(m) { msg.textContent = m; msg.hidden = false; msg.className = 'err'; }
  mount(shell(card(
    h('div', { class: 'step' }, replacing ? 'REPLACE DATA' : 'FIRST-TIME SET-UP'),
    h('h1', null, replacing ? 'Replace data from a backup' : 'Bring in your data'),
    h('p', null, replacing ? 'This overwrites the file in Dropbox with the backup you choose.' : 'No data file exists in your Dropbox yet. On your Android phone use Settings › Backup, then choose the saved .json file here.'),
    h('label', { for: 'bf' }, 'Backup file'), file,
    h('label', null, 'If the backup is password-protected'), p0,
    h('label', null, 'Data password for this web app'), p1, p2,
    h('div', { class: 'small' }, 'A protected backup keeps its own password. For an unprotected one, this password is what protects the file in Dropbox. Write it down: there is no recovery.'),
    msg, btn,
    replacing ? h('button', { class: 'link', onclick: () => route() }, 'Cancel') : null,
  )));
}

// ---------- main app ----------
const NAV_W = [
  { id: 'dashboard', label: 'Home' }, { id: 'goals', label: 'Goals' },
  { id: 'rent', label: 'Rent' }, { id: 'recurring', label: 'Recurring' }, { id: 'settings', label: 'Settings' },
];
const NAV_E = [
  { id: 'dashboard', label: 'Home' }, { id: 'transactions', label: 'Entries' }, { id: 'recurring', label: 'Recurring' }, { id: 'budgets', label: 'Budgets' }, { id: 'settings', label: 'Settings' },
];
const NAV_T = [{ id: 'dashboard', label: 'Home' }, { id: 'statement', label: 'Statement' }, { id: 'settle', label: 'Settle up' }, { id: 'settings', label: 'Settings' }];
const NAV_J = [{ id: 'dashboard', label: 'Home' }, { id: 'items', label: 'My items' }, { id: 'locations', label: 'Places' }, { id: 'settings', label: 'Settings' }];
const NAV_WM = [{ id: 'dashboard', label: 'Home' }, { id: 'recurring', label: 'Recurring' }, { id: 'more', label: 'More' }];
const NAV_EM = [{ id: 'dashboard', label: 'Home' }, { id: 'transactions', label: 'Entries' }, { id: 'recurring', label: 'Recurring' }, { id: 'more', label: 'More' }];
const view = { cache: null };
let em = 0; // Expense dashboard month offset (0 = this month, -1 = last month...)
const monthNow = () => { if (!em) return Date.now(); const d = new Date(); return new Date(d.getFullYear(), d.getMonth() + em, 15, 12).getTime(); };
function currentBook() { if (!S.data) return null; const w = activeBooks(S.data); return w[Math.min(S.bookIdx, w.length - 1)] || null; }
function computed() {
  const b = currentBook(); if (!b) return null;
  const mk = hidden() && b.bookType === 'WEALTH';
  if (!view.cache || view.cache.book !== b || view.cache.mk !== mk || view.cache.em !== em) view.cache = { book: b, mk, em, c: b.bookType === 'EXPENSE' ? computeExpense(b, monthNow()) : computeBook(b, S.data.rateHistory || []) };
  return view.cache.c;
}

function route() {
  if (!S.data) return screenUnlock();
  const hash = location.hash.replace(/^#\/?/, '') || 'dashboard';
  const [page, arg] = hash.split('/');
  const book = currentBook();
  let body;
  if (book) setCurrency(book.currencyCode);
  setMask(false);
  const isExp = !!book && book.bookType === 'EXPENSE', isJ = !!book && book.bookType === 'JEWELLERY', isT = !!book && book.bookType === 'TRIP';
  const NAV = isT ? NAV_T : isJ ? NAV_J : isExp ? NAV_E : NAV_W;
  if (!book) body = page === 'settings' ? pageSettings() : emptyState();
  else if (isJ) body = page === 'settings' ? pageSettingsJ(book) : J.page(book, page, arg);
  else if (isT) body = page === 'settings' ? pageSettingsJ(book) : T.page(book, page, arg);
  else if (isExp && page === 'transactions') body = pageEntries();
  else if (page === 'more') body = pageMore();
  else if (page === 'calendar') body = pageCalendar();
  else if (page === 'insights') body = pageInsights();
  else if (isExp && page === 'budgets') body = pageBudgets();
  else if (isExp && page === 'recurring') body = pageRecurring();
  else if (isExp && page === 'accounts') body = pageAccounts();
  else if (isExp && page === 'categories') body = pageCategories();
  else if (isExp && page === 'trash') body = pageTrash();
  else if (isExp && page !== 'settings') body = pageExpenseDashboard();
  else if (page === 'cat' && arg !== 'receivable') body = pageCategory(arg);
  else if (page === 'invest') body = pageInvest();
  else if (page === 'perf') body = pagePerf();
  else if (page === 'ledger') body = pageLedger(arg);
  else if (page === 'loan') body = pageLoan(arg);
  else if (page === 'dues' || page === 'liabilities' || page === 'cards' || (page === 'cat' && arg === 'receivable')) body = pageDues();
  else if (page === 'goals') body = pageGoals();
  else if (page === 'rent') body = pageRent();
  else if (page === 'recurring') body = pageWealthRecurring();
  else if (page === 'more') body = pageMore();
  else if (page === 'trash') body = pageTrash();
  else if (page === 'settings') body = pageSettings();
  else body = pageDashboard();
  const active = isT ? (['person', 'members'].includes(page) ? 'dashboard' : NAV_T.some(n => n.id === page) ? page : 'dashboard') : isJ ? (page === 'piece' ? 'items' : page === 'trash' ? 'locations' : NAV_J.some(n => n.id === page) ? page : 'dashboard') : ['cat', 'invest', 'perf', 'dues', 'ledger', 'loan', 'liabilities', 'cards'].includes(page) ? 'dashboard' :  ['accounts', 'categories', 'trash'].includes(page) ? 'settings' : (NAV.find(n => n.id === page) ? page : 'dashboard');
  const dueN = !book || isJ || isT ? 0 : isExp ? dueRules(book).length : wDue(book, true).length;
  const DG = !isExp && !isJ && !isT && book ? dueGroups(book) : { byCat: {}, byNav: {} };
  const mkNav = (list, act) => h('nav', { class: 'nav', 'aria-label': 'Main' }, list.map(n => h('a', { href: '#/' + n.id, class: n.id === act ? 'on' : '', 'aria-current': n.id === act ? 'page' : null }, h('span', { class: 'dot' }), n.label, n.id === 'recurring' && dueN ? h('span', { class: 'reddot', 'aria-label': dueN + ' due' }) : null, !isExp && n.id !== 'dashboard' && n.id !== 'recurring' && (n.id === 'more' ? DG.byNav.rent : DG.byNav[n.id]) ? h('span', { class: 'ordot', 'aria-label': 'something is due' }) : null)));
  const mList = isT ? NAV_T : isJ ? NAV_J : isExp ? NAV_EM : NAV_WM, mActive = isJ || isT ? active : mList.some(n => n.id === page) ? page : (['dashboard', 'cat', 'invest', 'perf', 'dues', 'ledger', 'loan', 'liabilities', 'cards'].includes(page) ? 'dashboard' : 'more');
  const nav = mkNav(mList, mActive), sideNav = mkNav(NAV, active);
  const brandRow = () => h('div', { class: 'brand sm' }, h('img', { class: 'logo', src: 'icons/logo.png', alt: '', width: 40, height: 40 }), h('div', { class: 'brandname' }, 'Arthik'));
  const side = h('aside', { class: 'side' }, brandRow(), h('div', { class: 'bookbox' }, spacePicker(), bookPicker()), sideNav);
  mount(h('div', { class: 'layout' }, side, h('main', { class: 'main' }, h('div', { class: 'mbar' }, brandRow(), h('div', { class: 'bookbox' }, spacePicker(), bookPicker())), queueBanner(), body, (isExp && canEdit() ? h('button', { class: 'fab micfab', 'aria-label': 'Speak an entry', title: 'Speak an entry (V)', onclick: openVoice }, '🎤') : null), (isExp && canAddNew() ? h('button', { class: 'fab', 'aria-label': 'Add an entry', onclick: () => openEntry(null) }, '+') : null), (!isExp && !isJ && !isT && canEdit() && ['dashboard', 'cat', 'invest', 'liabilities', 'goals', 'rent'].includes(page) ? h('button', { class: 'fab', 'aria-label': 'Add something', onclick: () => wealthFab(page, arg) }, '+') : null), h('div', { class: 'foot' }, 'Arthik web ' + APP_VERSION + (canEdit() ? ' · editing on' : ' · view only') + (matchMedia('(hover:hover)').matches ? (isExp ? (canEdit() ? ' · shortcuts: N new entry, / search' : ' · shortcut: / search') : ' · shortcut: H hide values') : ''))), nav));
  decorate(page);
  window.scrollTo(0, 0);
  if (isExp && canEdit() && !dueSeen.has(S.sid + '|' + book.name)) { dueSeen.add(S.sid + '|' + book.name); if (dueRules(book).length) setTimeout(showDue, 300); }
  if (book && !isExp && !isJ && !isT && canEdit() && !dueSeen.has(S.sid + '|' + book.name)) { dueSeen.add(S.sid + '|' + book.name); if (wDue(book).length) setTimeout(showWealthDue, 300); }
}
addEventListener('hashchange', () => { if (S.data) route(); });
// Laptop shortcuts: "/" search entries, "h" hide or show values, "g" then nothing else is needed.
addEventListener('keydown', e => {
  if (e.key === 'Escape') { const pk = document.querySelector('.overlay.picker'); if (pk) pk.remove(); else closeModal(); }
  if (!S.data || e.ctrlKey || e.metaKey || e.altKey) return;
  const tag = (e.target && e.target.tagName || '').toLowerCase(); if (['input', 'select', 'textarea'].includes(tag)) return;
  const b = currentBook(); if (!b) return;
  if (e.key === '/' && b.bookType === 'EXPENSE') { e.preventDefault(); if (!location.hash.includes('transactions')) location.hash = '#/transactions'; setTimeout(() => { const i = document.querySelector('input[type=search]'); if (i) i.focus(); }, 50); }
  else if ((e.key === 'n' || e.key === 'N') && b.bookType === 'EXPENSE' && canAddNew()) { e.preventDefault(); openEntry(null); }
  else if ((e.key === 'v' || e.key === 'V') && b.bookType === 'EXPENSE' && canEdit()) { e.preventDefault(); openVoice(); }
  else if ((e.key === 'h' || e.key === 'H') && b.bookType === 'WEALTH') { setHidden(!hidden()); view.cache = null; route(); }
});

function emptyState() {
  return h('div', null, h('h1', null, 'No books found'), h('p', null, 'There are no active books.'), (S.data.books || []).some(b => b.isArchived) ? h('p', null, h('a', { class: 'btn primary', href: '#/settings' }, 'Restore a deleted book')) : null);
}

function spacePicker() {
  const sp = spaces(); if (!sp.length) return null;                           // only "My data": nothing to switch
  const opts = [...(dbx.isSignedIn() || S.sid === 'me' ? [['me', 'My data']] : []), ...sp.map(x => [x.id, x.label])];
  const others = S.space === 'shared' ? (S.data.people || []).map(p => p.name).filter(n => n.toLowerCase() !== (sharedCfg().name || '').toLowerCase()) : [];
  return h('div', { class: 'spacebox' }, h('div', { class: 'spacelbl' }, 'Space'),
    h('select', { class: 'bookpick spacepick', 'aria-label': 'Space', onchange: e => { const v = e.target.value; e.target.value = S.sid; if (v === '__all') return screenSpaces(); openSpace(v); } },
      opts.map(([v, l]) => h('option', { value: v, selected: v === S.sid }, l)), h('option', { value: '__all' }, 'All spaces…')),
    S.space === 'shared' ? h('div', { class: 'bookkind' }, others.length ? 'Shared with ' + others.join(', ') : 'Shared space') : null);
}
function bookPicker() {
  const books = activeBooks(S.data);
  if (!books.length) return null;
  const cur = currentBook();
  const kind = h('div', { class: 'bookkind' }, cur.bookType === 'EXPENSE' ? 'Expense book' : cur.bookType === 'JEWELLERY' ? 'Jewellery book' : cur.bookType === 'TRIP' ? 'Trip book' : 'Wealth book');
  const canAdd = canEdit() && !isJewOnly();
  if (books.length < 2 && !canAdd) return h('div', null, h('div', { class: 'bookname' }, cur.name), kind);
  return h('div', null, h('select', { class: 'bookpick', 'aria-label': 'Book', onchange: e => { if (e.target.value === 'new') { e.target.value = String(S.bookIdx); return openNewBook(); } S.bookIdx = +e.target.value; em = 0; location.hash = '#/dashboard'; route(); } },
    books.map((b, i) => h('option', { value: i, selected: i === S.bookIdx }, b.name)), canAdd ? h('option', { value: 'new' }, '+ New book…') : null), kind);
}
function bookHeader(title, sub) {
  return h('header', { class: 'top' },
    h('div', null, sub ? h('div', { class: 'crumb' }, sub) : null, h('h1', null, title)),
    h('button', { class: 'btn ghost', onclick: lock }, 'Lock'));
}

// Mutual Funds and Demat are shown as one "Investments" group on the Home page
function mergedCats(c) {
  const mf = c.byKey.mf, dm = c.byKey.demat, out = [];
  c.cats.forEach(x => { if (x.key === 'mf') out.push({ key: 'invest', label: 'Investments', code: 'IV', color: dm.color, ill: 'demat', items: [...mf.items, ...dm.items], total: mf.total + dm.total, cost: mf.cost + dm.cost }); else if (x.key !== 'demat') out.push(x); });
  return out;
}
function donut(c) {
  const parts = mergedCats(c).filter(x => x.total > 0), tot = parts.reduce((s, x) => s + x.total, 0);
  const R = 52, C = 2 * Math.PI * R; let off = 0;
  const s = svg('svg', { viewBox: '0 0 140 140', class: 'donut', role: 'img', 'aria-label': 'Asset allocation' });
  s.append(svg('circle', { cx: 70, cy: 70, r: R, fill: 'none', stroke: 'rgba(128,128,128,.25)', 'stroke-width': 22 }));
  parts.forEach(p => { const len = tot ? p.total / tot * C : 0; s.append(svg('circle', { cx: 70, cy: 70, r: R, fill: 'none', stroke: p.color, 'stroke-width': 22, 'stroke-dasharray': `${len} ${C - len}`, 'stroke-dashoffset': -off, transform: 'rotate(-90 70 70)' })); off += len; });
  return { svg: s, parts, tot };
}

function trend(book, nw) {
  const pts = (book.netWorthSnapshots || []).map(s => ({ t: s.date, v: s.value }));
  const today = new Date(); today.setHours(0, 0, 0, 0);
  if (!pts.length || pts[pts.length - 1].t < today.getTime()) pts.push({ t: today.getTime(), v: nw });
  pts.sort((a, b) => a.t - b.t);
  if (pts.length < 2) return h('div', { class: 'small' }, 'The Net Worth trend appears once there is more than one day of history.');
  const W = 600, H = 150, min = Math.min(...pts.map(p => p.v)), max = Math.max(...pts.map(p => p.v)), span = max - min || 1, t0 = pts[0].t, t1 = pts[pts.length - 1].t || 1;
  const xy = pts.map(p => `${((p.t - t0) / ((t1 - t0) || 1) * (W - 10) + 5).toFixed(1)},${(H - 12 - (p.v - min) / span * (H - 24)).toFixed(1)}`).join(' ');
  return svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'trend', preserveAspectRatio: 'none', role: 'img', 'aria-label': 'Net Worth over time' }, svg('polyline', { points: xy, fill: 'none', stroke: '#387ed1', 'stroke-width': 4, 'stroke-linejoin': 'round', 'stroke-linecap': 'round', 'vector-effect': 'non-scaling-stroke' }));
}

const hidden = () => { try { return localStorage.getItem('arthik.hide') === '1'; } catch { return false; } };
const setHidden = (v) => { try { v ? localStorage.setItem('arthik.hide', '1') : localStorage.removeItem('arthik.hide'); } catch {} };
const mask = (t) => (hidden() ? '••••••' : t);

function pageMore() {
  const book = currentBook(), isExp = book.bookType === 'EXPENSE', c = computed();
  const links = isExp ? [['#/insights', 'Insights', 'This month vs last, charts, print'], ['#/budgets', 'Budgets', 'Monthly limits per category'], ['#/calendar', 'Calendar reminders', 'Add due dates to Google Calendar (optional)'], ['#/settings', 'Settings', 'Accounts, categories, backup, theme'], ['#/trash', 'Recently deleted', trashItems(book).length + ' item(s) you can restore']]
    : [['#/insights', 'Insights & health', 'Financial health, Net Worth chart, print'], ['#/goals', 'Goals', 'Savings goals and progress'], ['#/rent', 'Rent', 'Properties you rent out' + (dueGroups(book).byNav.rent ? ' · ' + dueGroups(book).byNav.rent + ' due' : '')], ['#/calendar', 'Calendar reminders', 'Add due dates to Google Calendar (optional)'], ['#/settings', 'Settings', 'Backup, theme, your data file'], ['#/trash', 'Recently deleted', trashItems(book).length + ' item(s) you can restore']];
  return h('div', null, bookHeader('More', book.name), h('div', { class: 'list' }, links.map(([href, t, sub]) => h('a', { class: 'item clk morelink', href }, h('div', { class: 'irow' }, h('div', { class: 'iname' }, t), h('div', { class: 'ival' }, '›')), h('div', { class: 'isub' }, sub)))));
}
// ---------- Insights (v0.8): month comparison, charts, financial health, print ----------
const short = n => { n = Math.abs(n); return n >= 1e7 ? (n / 1e7).toFixed(1).replace(/\.0$/, '') + 'Cr' : n >= 1e5 ? (n / 1e5).toFixed(1).replace(/\.0$/, '') + 'L' : n >= 1e3 ? (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'k' : String(Math.round(n)); };
function barChart(series) {
  const W = 600, H = 230, top = 22, bot = 28, max = Math.max(1, ...series.map(s => Math.max(s.spent, s.income))), ph = H - top - bot, gw = W / series.length;
  const s = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'bars', role: 'img', 'aria-label': 'Spent and income by month' });
  [0, .5, 1].forEach(f => s.append(svg('line', { x1: 0, x2: W, y1: top + ph * (1 - f), y2: top + ph * (1 - f), stroke: 'rgba(128,128,128,.25)', 'stroke-width': 1 })));
  series.forEach((m, i) => { const x = i * gw + gw * .14, bw = gw * .34;
    [[m.spent, '#e5484d', 0], [m.income, '#30a46c', 1]].forEach(([v, col, k]) => { const bh = v / max * ph, bx = x + k * (bw + 4);
      s.append(svg('rect', { x: bx, y: top + ph - bh, width: bw, height: Math.max(bh, v > 0 ? 2 : 0), rx: 4, fill: col }));
      if (v > 0) { const t = svg('text', { x: bx + bw / 2, y: top + ph - bh - 5, 'text-anchor': 'middle', 'font-size': 13, fill: 'currentColor' }); t.textContent = short(v); s.append(t); } });
    const l = svg('text', { x: i * gw + gw / 2, y: H - 8, 'text-anchor': 'middle', 'font-size': 14, fill: 'currentColor', opacity: .75 }); l.textContent = m.label; s.append(l); });
  return s;
}
const chg = (now, before) => before > 0 ? (now - before) / before * 100 : (now > 0 ? null : 0);
const arrow = (p, goodWhenDown) => p == null ? h('span', { class: 'small' }, 'new') : h('span', { class: 'cmp ' + ((p > 0) === !!goodWhenDown ? 'down' : 'up') + (Math.abs(p) < 1 ? ' flat' : '') }, (p > 0 ? '▲ ' : p < 0 ? '▼ ' : '') + Math.abs(Math.round(p)) + '%');
function healthRows(hh) {
  const ic = { good: '✅', ok: '🟡', low: '🔴', na: '⚪' };
  return hh.items.map(i => h('div', { class: 'hrow ' + i.status }, h('div', { class: 'hic' }, ic[i.status]), h('div', null, h('div', { class: 'iname' }, i.label), h('div', { class: 'isub' }, i.value), h('div', { class: 'tip' }, i.tip))));
}
const healthOf = book => wealthHealth(book, expenseBooks(S.data), S.data.rateHistory || []);
function healthCard(book, full) {
  const hh = healthOf(book), tone = hh.score == null ? '' : hh.score >= 70 ? 'up' : hh.score >= 40 ? 'amb' : 'down';
  return h('section', { class: 'card health' }, h('div', { class: 'irow' }, h('h2', { style: { margin: 0 } }, 'Financial health'), hh.score == null ? null : h('div', { class: 'score ' + tone }, hh.score + '/100')),
    full ? h('div', null, healthRows(hh), h('p', { class: 'small' }, 'A guide only, worked out from your own entries: bank and cash against your usual spending, debts against assets, and savings from your Expense books.'))
         : h('div', null, h('p', { class: 'small' }, hh.score == null ? 'Add some assets and Expense entries to see your score.' : hh.items.filter(i => i.status === 'low').length ? 'Needs attention: ' + hh.items.filter(i => i.status === 'low').map(i => i.label.toLowerCase()).join(', ') + '.' : 'Looking healthy on the checks that can be measured.'), h('a', { href: '#/insights', class: 'link' }, 'See details ›')));
}
function pageInsights() {
  const book = currentBook(), isExp = book.bookType === 'EXPENSE';
  const print = h('button', { class: 'btn noprint', type: 'button', onclick: () => window.print() }, '🖨 Print / Save as PDF');
  if (!isExp) {
    const c = computed();
    return h('div', null, backLink('#/dashboard', 'Home'), bookHeader('Insights', book.name), h('div', { class: 'row noprint' }, print),
      healthCard(book, true),
      h('section', { class: 'card' }, h('h2', null, 'Net Worth over time'), h('div', { class: 'big2' }, money(c.netWorth)), h('div', { class: 'big-trend' }, trend(book, c.netWorth))),
      h('section', { class: 'card alloc' }, donut(c).svg, h('ul', { class: 'legend' }, donut(c).parts.sort((a, b) => b.total - a.total).map(p => h('li', null, h('span', { class: 'sw', style: { background: p.color } }), p.label + ' ' + money(p.total))))),
      h('p', { class: 'small printonly' }, 'Printed from Arthik on ' + new Date().toLocaleDateString('en-IN')));
  }
  const now = monthNow(), I = monthInsights(book, now), series = monthSeries(book, now, 6), ml = monthLabel(em);
  const mn = h('div', { class: 'monthbar noprint' },
    h('button', { class: 'mnav', 'aria-label': 'Previous month', onclick: () => { em -= 1; route(); } }, '‹'),
    h('div', { class: 'mlabel' }, ml, em ? h('button', { class: 'link', onclick: () => { em = 0; route(); } }, 'Back to this month') : ''),
    h('button', { class: 'mnav', 'aria-label': 'Next month', disabled: em >= 0, onclick: () => { em = Math.min(0, em + 1); route(); } }, '›'));
  const rise = I.categories.map(x => ({ ...x, d: x.now - x.before })).sort((a, b) => b.d - a.d)[0], sp = chg(I.spent, I.pSpent);
  const said = !I.spent && !I.income ? 'No entries in ' + ml + '.' : (I.pSpent > 0 && sp != null ? `You spent ${Math.abs(Math.round(sp))}% ${sp > 0 ? 'more' : sp < 0 ? 'less' : 'the same'} than last month` + (rise && rise.d > 0 && sp > 0 ? `, mostly on ${rise.name} (+${money(rise.d)}).` : '.') : `You spent ${money(I.spent)} in ${ml}.`);
  const maxC = Math.max(1, ...I.categories.map(x => Math.max(x.now, x.before)));
  const cc = catColors(computed());
  const stat = (lbl, val, sub) => h('div', { class: 'stat' }, h('div', { class: 'lbl' }, lbl), h('div', { class: 'sval' }, val), sub ? h('div', { class: 'small' }, sub) : null);
  return h('div', null, bookHeader('Insights', ml), mn, h('div', { class: 'row noprint' }, print),
    h('section', { class: 'card' }, h('p', { class: 'said' }, said),
      h('div', { class: 'stats' }, stat('Spent', money(I.spent), I.pSpent ? [arrow(chg(I.spent, I.pSpent), true), ' vs ' + money(I.pSpent) + ' last month'] : null),
        stat('Income', money(I.income), I.pIncome ? [arrow(chg(I.income, I.pIncome), false), ' vs last month'] : null),
        stat('Saved', money(I.saved), I.rate == null ? 'No income recorded' : Math.round(I.rate) + '% of income'),
        stat('Per day', money(Math.round(I.perDay)), I.projected != null ? 'Month-end estimate ' + money(Math.round(I.projected)) : null))),
    h('section', { class: 'card' }, h('h2', null, 'Last 6 months'), barChart(series), h('div', { class: 'keyrow' }, h('span', null, h('i', { class: 'kd', style: { background: '#e5484d' } }), 'Spent'), h('span', null, h('i', { class: 'kd', style: { background: '#30a46c' } }), 'Income'))),
    h('section', { class: 'card' }, h('h2', null, 'Categories vs last month'),
      I.categories.length ? I.categories.map(x => h('div', { class: 'crow' }, h('div', { class: 'irow' }, h('div', { class: 'iname' }, x.name), h('div', { class: 'ival' }, money(x.now), ' ', arrow(chg(x.now, x.before), true))),
        h('div', { class: 'bar' }, h('span', { style: { width: (x.now / maxC * 100) + '%', background: cc[x.id] || null } })), x.before ? h('div', { class: 'small' }, 'Last month ' + money(x.before)) : null)) : h('p', { class: 'empty' }, 'No spending in ' + ml + '.')),
    I.biggest.length ? h('section', { class: 'card' }, h('h2', null, 'Biggest expenses'), I.biggest.map(t => h('div', { class: 'irow brow2' }, h('div', null, h('div', { class: 'iname' }, (computed().cat[t.categoryLocalId] || {}).name || 'No category'), h('div', { class: 'small' }, [fmtDate(t.occurredAt), t.note].filter(Boolean).join(' · '))), h('div', { class: 'ival down' }, money(t.amount))))) : null,
    h('p', { class: 'small printonly' }, 'Printed from Arthik on ' + new Date().toLocaleDateString('en-IN')));
}

function pageDashboard() {
  const c = computed(), book = currentBook();
  const d = donut(c);
  const last = (book.netWorthSnapshots || []).filter(s => s.date < Date.now() - 25 * 86400000).sort((a, b) => b.date - a.date)[0];
  const change = last && last.value ? (c.netWorth - last.value) / Math.abs(last.value) * 100 : null;
  const tile = (href, label, code, color, ill, value, share, gain, hasEx, split, dueN, cover) => h('a', { class: 'tile3d', href, style: { '--acc': color } },
    h('div', { class: 't3-top' }, h('span', { class: 'chip round', style: { background: color } }, code), h('img', { class: 't3-ill', src: 'icons/ill/' + ill + '.svg', alt: '', width: 56, height: 56 })),
    h('div', { class: 'tname' }, label, dueN ? h('span', { class: 'ttag warn' }, dueN + ' due') : null), h('div', { class: 'tval' }, value),
    split ? h('div', { class: 't3-split' }, h('span', null, 'Included ', h('b', null, split[0])), h('span', null, 'Not included ', h('b', null, split[1]))) : null,
    cover ? h('div', { class: 't3-split' }, h('span', null, 'Life cover ', h('b', null, cover[0])), h('span', null, 'Health cover ', h('b', null, cover[1]))) : null,
    cover && (cover[2] || cover[3]) ? h('div', { class: 't3-split' }, cover[2] ? h('span', null, 'Critical illness ', h('b', null, cover[2])) : null, cover[3] ? h('span', null, 'Accident ', h('b', null, cover[3])) : null) : null,
    h('div', { class: 't3-bar' }, h('span', { style: { width: Math.min(100, Math.max(0, share)) + '%', background: color } })),
    h('div', { class: 't3-foot' }, h('span', { class: 'tnote' }, share.toFixed(0) + '% of total'), gain !== null ? h('span', { class: 'badge ' + (gain >= 0 ? 'up' : 'down') }, pct(gain)) : (hasEx ? h('span', { class: 'excl' }, 'Some excluded') : null)));
  const DUE = dueGroups(book);
  const duesTile = x => { const lia = c.liabilities.reduce((a, l) => a + (+l.value || 0), 0), recv = x.items.reduce((a, i) => a + (+i.value || 0), 0), dn = DUE.byCat.dues;
    return h('a', { class: 'tile3d', href: '#/dues', style: { '--acc': x.color } },
      h('div', { class: 't3-top' }, h('span', { class: 'chip round', style: { background: x.color } }, 'DU'), h('img', { class: 't3-ill', src: 'icons/ill/recv.svg', alt: '', width: 56, height: 56 })),
      h('div', { class: 'tname' }, 'Dues', dn ? h('span', { class: 'ttag warn' }, dn + ' due') : null),
      h('div', { class: 't3-split' }, h('span', null, 'Owed to me ', h('b', null, money(recv)))), h('div', { class: 't3-split' }, h('span', null, 'I owe ', h('b', null, money(lia)))),
      h('div', { class: 't3-foot' }, h('span', { class: 'tnote' }, 'Loans, cards, money lent'))); };
  const tiles = mergedCats(c).filter(x => x.items.length || x.key === 'receivable' || (x.key === 'receivable' && c.liabilities.length)).map(x => { if (x.key === 'receivable') return duesTile(x);
    const gain = x.cost > 0 && ['invest'].includes(x.key) ? (x.total - x.cost) / x.cost * 100 : null;
    const exc = x.items.filter(i => i.excluded).reduce((s, i) => s + (+i.value || 0), 0);
    return tile(x.key === 'invest' ? '#/invest' : '#/cat/' + x.key, x.label, x.code, x.color, x.ill, money(x.total + exc), c.assets > 0 ? x.total / c.assets * 100 : 0, gain, false, [money(x.total), money(exc)], DUE.byCat[x.key], x.key === 'insurance' && (c.insurance.life || c.insurance.health) ? [mask(money(c.insurance.life)), mask(money(c.insurance.health)), c.insurance.ci ? mask(money(c.insurance.ci)) : '', c.insurance.ad ? mask(money(c.insurance.ad)) : ''] : null);
  });
  if (heldList(book).length) { const sv = perf.rows ? { good: perf.rows.filter(x => x.verdict && x.verdict.tag === 'GOOD').length, lag: perf.rows.filter(x => x.verdict && x.verdict.tag === 'LAG').length, n: perf.rows.length, at: perf.at } : perfSaved();
    tiles.push(h('a', { class: 'tile3d', href: '#/perf', style: { '--acc': '#7C3AED' } },
      h('div', { class: 't3-top' }, h('span', { class: 'chip round', style: { background: '#7C3AED' } }, 'PF'), h('img', { class: 't3-ill', src: 'icons/ill/demat.svg', alt: '', width: 56, height: 56 })),
      h('div', { class: 'tname' }, 'Performance', sv && sv.lag ? h('span', { class: 'ttag warn' }, sv.lag + ' lagging') : null),
      h('div', { class: 't3-split' }, sv ? h('span', null, 'Doing well ', h('b', null, String(sv.good)), ' · Lagging ', h('b', null, String(sv.lag))) : h('span', null, 'Funds and shares vs Nifty 50')),
      h('div', { class: 't3-foot' }, h('span', { class: 'tnote' }, sv ? 'Checked ' + fmtDate(sv.at) + ' · vs Nifty 50' : 'Tap to check · AI summary optional')))); }
  return h('div', null, bookHeader('Home', book.name), recoveryNudge(), backupBanner(), installHint(), wDueBanner(book),
    h('div', { class: 'toprow' },
    h('section', { class: 'card hero' },
      h('div', { class: 'irow' }, h('div', { class: 'lbl' }, 'Net Worth'),
        h('button', { class: 'eye', 'aria-pressed': hidden(), 'aria-label': hidden() ? 'Show Net Worth' : 'Hide Net Worth', onclick: () => { setHidden(!hidden()); route(); } }, hidden() ? 'Show' : 'Hide')),
      h('div', { class: 'big' }, mask(money(c.netWorth))),
      h('div', { class: 'hsub' }, h('span', null, 'Assets ', h('b', null, mask(money(c.assets)))), h('span', null, 'Liabilities ', h('b', null, mask(money(c.liabTotal))))),
      c.insurance && c.insurance.life > 0 ? h('div', { class: 'tnote' }, 'Life cover ', h('b', null, mask(money(c.insurance.life))), ' · protection only, not counted in Net Worth') : null,
      c.insurance && (c.insurance.ci > 0 || c.insurance.ad > 0) ? h('div', { class: 'tnote' }, c.insurance.ci > 0 ? ['Critical illness ', h('b', null, mask(money(c.insurance.ci))), ' '] : null, c.insurance.ad > 0 ? ['Accidental death ', h('b', null, mask(money(c.insurance.ad)))] : null) : null,
      change !== null && !hidden() ? h('div', { class: 'tnote ' + (change >= 0 ? 'up' : 'down') }, pct(change) + ' vs about a month ago') : null,
      hidden() ? null : trend(book, c.netWorth)),
    h('section', { class: 'card alloc' }, d.svg, h('ul', { class: 'legend' }, d.parts.sort((a, b) => b.total - a.total).map(p => h('li', null, h('span', { class: 'sw', style: { background: p.color } }), `${p.label} ${(p.total / d.tot * 100).toFixed(1)}%`))))),
    healthCard(book, false),
    h('div', { class: 'irow' }, h('h2', null, 'Categories'), null), h('div', { class: 'grid g3d' }, tiles),
    comingUp(book),
    h('div', { class: 'small' }, 'Prices are the last ones saved. Use Refresh prices on Investments to update them.'));
}

// "+ Add new" on Wealth Home: every kind of item, even ones with nothing in them yet (their tile is hidden until the first item exists)
const ADD_LIST = [['fd', 'Fixed deposit / NSC'], ['rd', 'Recurring deposit'], ['ppf', 'PPF account'], ['epf', 'EPF account'], ['nps', 'NPS'], ['apy', 'Atal Pension (APY)'], ['hold', 'Investment holding (stocks, funds, ETF…)'],
  ['insurance', 'Insurance policy'], ['metal', 'Gold / silver'], ['asset', 'Property, vehicle or other asset'], ['bank', 'Bank balance'], ['receivable', 'Money I lent to someone'],
  ['kametti', 'Kametti / committee'], ['liability', 'Money I owe (one payment)'], ['loan', 'Bank loan with EMIs'], ['card', 'Credit card'], ['rent', 'Rented property'], ['goal', 'Goal']];
function wealthFab(page, arg) {   // the round + on Wealth screens: adds the kind you are looking at, else asks what to add
  if (page === 'cat' && arg === 'cash') return openCash();
  if (page === 'cat' && arg !== 'receivable' && WSPEC[arg]) return openWealth(arg, null);
  if (page === 'invest') return openWealth('hold', null);
  if (page === 'dues' || page === 'liabilities' || page === 'cards' || (page === 'cat' && arg === 'receivable')) return duesAdd();
  if (page === 'goals') return openWealth('goal', null);
  if (page === 'rent') return openWealth('rent', null);
  openAddAnything();
}
function openAddAnything() {
  sheetForm('What do you want to add?', api => h('div', { class: 'stack' }, ADD_LIST.filter(([k]) => WSPEC[k]).map(([k, t]) => h('button', { type: 'button', class: 'btn big', onclick: () => { api.close(); openWealth(k, null); } }, t))));
}

// ---- sorting of cards (by opening date by default) ----
let sortMode = 'new'; try { sortMode = localStorage.getItem('arthik.sort') || 'new'; } catch {}
const SORTS = [['new', 'Opening date · newest first'], ['old', 'Opening date · oldest first'], ['val', 'Value · highest first'], ['name', 'Name · A to Z']];
function openDate(it) {
  const s = it.src; if (!s) return null;
  const d = s.startDate ?? s.accountOpenDate ?? s.policyStartDate;
  if (d) return d;
  const e = (s.entries || s.installments || s.deposits || s.contributions || []).map(x => x.purchaseDate ?? x.entryDate ?? x.installmentDate ?? x.depositDate ?? x.contributionDate).filter(Boolean);
  return e.length ? Math.min(...e) : (s.lastUpdatedAt ?? s.lastUpdatedByUserAt ?? null);
}
function sortItems(items) {
  const a = items.slice(), nm = (x, y) => String(x.name).localeCompare(String(y.name));
  if (sortMode === 'val') return a.sort((x, y) => y.value - x.value);
  if (sortMode === 'name') return a.sort(nm);
  const dir = sortMode === 'old' ? 1 : -1;
  return a.sort((x, y) => { const dx = openDate(x), dy = openDate(y); if (dx == null && dy == null) return nm(x, y); if (dx == null) return 1; if (dy == null) return -1; return dx === dy ? nm(x, y) : (dx - dy) * dir; });
}
const sortBar = () => h('div', { class: 'sortbar' }, h('label', { class: 'small' }, 'Sort by '), h('select', { 'aria-label': 'Sort cards by', onchange: e => { sortMode = e.target.value; try { localStorage.setItem('arthik.sort', sortMode); } catch {} route(); } }, SORTS.map(([v, l]) => h('option', { value: v, selected: v === sortMode }, l))));
const backLink = (href, label) => h('a', { href, class: 'btn ghost back' }, '← ' + label);
const DECO = Object.fromEntries(CATS.map(c => [c.key, [c.color, c.ill]]));
Object.assign(DECO, { liability: ['#EF4444', 'liab'], loan: ['#F97316', 'loan'], card: ['#E11D48', 'card'], goal: ['#10B981', 'goal'], rent: ['#22C55E', 'rent'], rec: ['#8B5CF6', 'rec'],
  cal: ['#3B82F6', 'cal'], settings: ['#6366F1', 'settings'], trash: ['#64748B', 'trash'], entries: ['#0EA5E9', 'entries'], budget: ['#F59E0B', 'budget'], cats: ['#EC4899', 'manual'], due: ['#F59E0B', 'bell'], hold: ['#10B981', 'demat'] });
const PAGE_DECO = { cards: 'card', liabilities: 'liability', goals: 'goal', rent: 'rent', recurring: 'rec', calendar: 'cal', trash: 'trash', budgets: 'budget', accounts: 'bank', categories: 'cats', settings: 'settings', transactions: 'entries', dashboard: 'bank' };
const MORE_DECO = { '#/budgets': 'budget', '#/calendar': 'cal', '#/settings': 'settings', '#/trash': 'trash', '#/cards': 'card', '#/goals': 'goal', '#/rent': 'rent' };
// Soft colour + picture on every card that has none yet (cards built by itemCard already have them)
function decorate(page) {
  document.querySelectorAll('.main .item:not(.acc), .main .tile:not(.acc)').forEach(el => {
    const k = el.dataset.deco || (el.classList.contains('morelink') ? MORE_DECO[el.getAttribute('href')] : PAGE_DECO[page]) || 'rec', d = DECO[k] || DECO.rec;
    el.classList.add('acc'); el.style.setProperty('--acc', d[0]);
    const host = el.querySelector('.iname') || el.querySelector('.tname');
    if (host && !host.querySelector('.iill')) { const im = document.createElement('img'); im.className = 'iill'; im.src = 'icons/ill/' + d[1] + '.svg'; im.alt = ''; im.width = 36; im.height = 36; host.prepend(im); }
  });
}
// "Due" pills on every tile that has a repeating schedule or a dated event (same rules as the Recurring tab)
function wPill(src) {
  const book = currentBook(); if (!book || book.bookType !== 'WEALTH' || !src) return null;
  const now = Date.now(), k = book.name + ':' + Math.floor(now / 30000);
  if (!view.pill || view.pill.k !== k || view.pill.d !== S.data) { const m = new Map(); [...recurringItems(book, now), ...eventItems(book, now, S.data.rateHistory || [])].forEach(i => { if (!m.has(i.ref)) m.set(i.ref, []); m.get(i.ref).push(i); }); view.pill = { k, d: S.data, m }; }
  const list = view.pill.m.get(src); if (!list) return null;
  const sn = snoozes(), dueL = list.filter(i => i.due && !i.held);
  if (dueL.length) { if (dueL.every(i => sn[wKey(book.name, i)] > now)) return h('span', { class: 'ttag' }, 'Snoozed'); const n = dueL.reduce((a, i) => a + (i.pend || 1), 0), t0 = new Date().setHours(0, 0, 0, 0); return h('span', { class: 'ttag down' }, n === 1 && dueL[0].due >= t0 ? 'Due today' : n + ' due'); }
  const nx = list.filter(i => !i.held && i.next && i.next > now && i.next - now <= 7 * 86400000).sort((a, b) => a.next - b.next)[0];
  return nx ? h('span', { class: 'ttag blue' }, 'Due ' + fmtDate(nx.next)) : null;
}
function comingUp(book) {
  const now = Date.now(), lim = now + 30 * 86400000;
  const ev = calendarEvents(book, now, S.data.rateHistory || []).filter(e => e.date <= lim).slice(0, 6); if (!ev.length) return null;
  const deco = k => /^LIAB/.test(k) ? 'liability' : /^LOAN/.test(k) ? 'loan' : /^INS/.test(k) ? 'insurance' : /^FD/.test(k) ? 'fd' : /^RD/.test(k) ? 'rd' : /^PPF/.test(k) ? 'ppf' : /^SIP/.test(k) ? 'mf' : /^EPF/.test(k) ? 'epf' : /^NPS/.test(k) ? 'nps' : /^APY/.test(k) ? 'apy' : /^KAMETTI/.test(k) ? 'kametti' : /^RENT/.test(k) ? 'rent' : 'rec';
  return h('div', null, h('h2', null, 'Coming up (next 30 days)'), h('div', { class: 'list' }, ev.map(e => h('a', { class: 'item clk', href: '#/recurring', 'data-deco': deco(e.key) },
    h('div', { class: 'irow' }, h('div', { class: 'iname' }, e.verb + ' ' + e.name), h('div', { class: 'ival' }, e.amount ? money(e.amount) : '')), h('div', { class: 'isub' }, fmtDate(e.date))))));
}
function itemCard(it, key, look, pick) {
  const ed = !pick && canEdit() && key && WSPEC[key] && it.src && !it.ledger, lb = !pick && key === 'loan' && it.kind === 'Loan' && it.src, lk = !pick && it.ledger && it.src;
  const dd = look || DECO[key], cdef = dd ? { color: dd[0], ill: dd[1] } : null;
  return h('div', { class: 'item' + (cdef ? ' acc' : '') + (ed || pick || lk || lb ? ' clk' : ''), style: cdef ? { '--acc': cdef.color } : null, role: ed || pick || lk || lb ? 'button' : null, tabindex: ed || pick || lk || lb ? 0 : null, onclick: pick || (it.ledger && it.src ? () => { location.hash = '#/ledger/' + it.src.uid; } : lb ? () => { location.hash = '#/loan/' + encodeURIComponent(it.src.name); } : ed ? () => openWealth(key, it) : null), onkeydown: pick ? e => { if (e.key === 'Enter') pick(); } : ed ? e => { if (e.key === 'Enter') openWealth(key, it); } : null },
    it.excluded ? h('div', { class: 'excl' }, 'Not in Net Worth') : null,
    h('div', { class: 'irow' }, h('div', { class: 'iname' }, cdef ? h('img', { class: 'iill', src: 'icons/ill/' + cdef.ill + '.svg', alt: '', width: 36, height: 36 }) : null, it.name, wPill(it.src)), h('div', { class: 'ival' }, money(it.value))),
    it.sub ? h('div', { class: 'isub' }, it.sub) : null,
    openDate(it) && ['new', 'old'].includes(sortMode) ? h('div', { class: 'iline dim' }, 'Opened ' + fmtDate(openDate(it))) : null,
    (it.lines || []).map(l => h('div', { class: 'iline' }, l)),
    S.space === 'shared' && it.src && it.src.addedBy ? h('div', { class: 'iline dim' }, 'Added by ' + it.src.addedBy) : null,
    ed && (key === 'ppf' || key === 'epf') ? h('div', { class: 'actions', style: { marginTop: '8px' } }, h('button', { type: 'button', class: 'btn', onclick: ev => { ev.stopPropagation(); openPfWithdraw(key, it); } }, '− Withdraw')) : null);
}

// "Last updated" line shown at the top of Investments and Gold & Silver.
const fmtStamp = ts => new Date(ts).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });
function syncLine(kind) {
  const cfg = priceCfg(), book = currentBook(); let ts = kind === 'metal' ? cfg.metalAt : cfg.marketAt;
  if (!ts && book) { const arr = kind === 'metal' ? (book.metalHoldings || []).map(x => x.lastUpdatedAt) : (book.brokerHoldings || []).map(x => x.priceDate); ts = Math.max(0, ...arr.filter(Boolean)); }
  return h('div', { class: 'synced' }, ts ? '🔄 ' + (kind === 'metal' ? 'Gold & silver rates' : 'Prices') + ' last updated: ' + fmtStamp(ts) : '🔄 ' + (kind === 'metal' ? 'Gold & silver rates' : 'Prices') + ' not updated yet');
}

// FD / NSC page: interest for the financial year, bank TDS limits and what matures soon.
function fdSummary(book) {
  const now = Date.now(), fy = fyOf(now), fds = (book.fixedDeposits || []).filter(x => !x.isArchived), fmt = fmtDate, DAYS = 864e5;
  if (!fds.length) return null;
  let total = 0; const banks = {};
  fds.forEach(x => { const i = fdInterestBetween(x, fy.start, fy.end); total += i; if (x.kind === 'NSC') return; const b = String(x.bankName || 'Unnamed bank').trim(), k = b.toLowerCase() + '|' + (x.seniorCitizen ? 's' : 'g'); (banks[k] = banks[k] || { bank: b, senior: !!x.seniorCitizen, sum: 0 }).sum += i; });
  const warns = Object.values(banks).map(b => ({ ...b, lim: tdsLimit(b.senior, fy.y) })).filter(b => b.sum > b.lim * 0.8).sort((a, b) => b.sum / b.lim - a.sum / a.lim);
  const soon = fds.map(x => ({ x, mat: fd.maturityDate(x) })).filter(o => o.mat > now && o.mat <= now + 365 * DAYS).sort((a, b) => a.mat - b.mat);
  const amt = o => o.x.payoutMode === 'PAYOUT' ? o.x.principalAmount : fd.maturityValue(o.x), within = d => soon.filter(o => o.mat <= now + d * DAYS);
  const rows = [];
  rows.push(h('div', { class: 'hsub' }, h('span', null, 'Interest for the financial year ' + fy.label + ' ', h('b', null, '≈ ' + money(Math.round(total)))), h('span', { class: 'small' }, 'whole year, Apr to Mar, all deposits')));
  warns.forEach(b => { const over = b.sum > b.lim; rows.push(h('div', { class: 'small autonote', style: 'margin:6px 0' }, (over ? '⚠ ' : 'ℹ ') + b.bank + ': about ' + money(Math.round(b.sum)) + ' interest in ' + fy.label + (over ? ', above the ' + money(b.lim) + ' limit (' + (b.senior ? 'age 60+' : 'under 60') + '). The bank can deduct about 10% TDS (about ' + money(Math.round(b.sum * 0.1)) + '; 20% if your PAN is not given). If your total income is below the taxable limit you can give the bank Form 15G (Form 15H if 60+). TDS is credited to your tax account; it is not extra tax.' : ', close to the ' + money(b.lim) + ' limit where the bank starts deducting TDS.'))); });
  if (soon.length) { const s30 = within(30), s90 = within(90);
    rows.push(h('div', { class: 'lbl', style: 'margin-top:10px' }, 'Maturing soon'));
    rows.push(h('div', { class: 'hsub' }, h('span', null, '30 days ', h('b', null, money(Math.round(s30.reduce((t, o) => t + amt(o), 0)))), ' (' + s30.length + ')'), h('span', null, '90 days ', h('b', null, money(Math.round(s90.reduce((t, o) => t + amt(o), 0)))), ' (' + s90.length + ')'), h('span', null, '1 year ', h('b', null, money(Math.round(soon.reduce((t, o) => t + amt(o), 0)))), ' (' + soon.length + ')')));
    soon.slice(0, 6).forEach(o => rows.push(h('div', { class: 'small', style: 'margin:3px 0' }, fmt(o.mat) + ' · ' + (o.x.name || o.x.kind) + ' · ' + money(Math.round(amt(o))) + (o.x.payoutMode === 'PAYOUT' ? ' (principal back)' : '')))); if (soon.length > 6) rows.push(h('div', { class: 'small' }, '+ ' + (soon.length - 6) + ' more'));
  }
  rows.push(h('div', { class: 'small', style: 'margin-top:6px;opacity:.75' }, 'Estimates from the rate and dates you entered. Your bank statement and Form 26AS are the final word.'));
  return h('div', { class: 'card' }, ...rows);
}

function pageCategory(key) {
  const c = computed(), cat = c.byKey[key] || c.cats[0];
  return h('div', null, backLink('#/dashboard', 'Home'), bookHeader(cat.label, 'Wealth'), cat.key === 'metal' ? syncLine('metal') : null,
    (() => { const exc = cat.items.filter(i => i.excluded).reduce((s, i) => s + (+i.value || 0), 0);
      return h('section', null, h('div', { class: 'lbl' }, 'Total'), h('div', { class: 'big2' }, money(cat.total + exc)),
        h('div', { class: 'hsub' }, h('span', null, 'Included in Net Worth ', h('b', null, money(cat.total))), h('span', null, 'Not included ', h('b', null, money(exc))))); })(),
    cat.key === 'fd' ? fdSummary(currentBook()) : null,
    cat.key === 'insurance' ? h('div', { class: 'card' }, h('div', { class: 'hsub' }, h('span', null, 'Life cover ', h('b', null, money(c.insurance.life))), h('span', null, 'Health cover ', h('b', null, money(c.insurance.health))), c.insurance.ci > 0 ? h('span', null, 'Critical illness ', h('b', null, money(c.insurance.ci))) : null, c.insurance.ad > 0 ? h('span', null, 'Accidental death ', h('b', null, money(c.insurance.ad))) : null, h('span', null, 'Premiums per year ', h('b', null, money(c.insurance.premiumYear)))),
      h('p', { class: 'small' }, 'Cover is protection, not money you hold, so it is not part of Net Worth. Only the surrender or fund value counts. Your policies are also listed in Bima Central (the insurance repository). ', h('a', { href: 'https://app.bimacentral.in/', target: '_blank', rel: 'noopener noreferrer' }, 'Open Bima Central'), ' to check them, then add or update them here.')) : null,
    canEdit() && WSPEC[cat.key] ? h('button', { class: 'btn primary', style: { margin: '0 0 12px' }, onclick: () => openWealth(cat.key, null) }, '+ Add ' + WSPEC[cat.key].noun) : null,
    canEdit() && cat.key === 'cash' ? h('button', { class: 'btn primary', style: { margin: '0 0 12px' }, onclick: openCash }, 'Update cash in hand') : null,
    cat.items.length > 1 ? sortBar() : null,
    cat.items.length ? h('div', { class: 'list' }, sortItems(cat.items).map(it => itemCard(it, it.hold ? 'hold' : cat.key))) : h('p', { class: 'empty' }, canEdit() ? 'Nothing here yet. Use the button above to add one.' : 'Nothing here yet.'),
    );
}

// ---------- Investments: mutual funds, stocks, SGB, ETF and bonds in one place ----------
let invBroker = '', invKind = '';
const invSel = { on: false, keys: new Set() };
const hkey = x => [x.broker, x.accountId, x.name, x.plan, x.option, x.kind].map(v => String(v || '').trim().toLowerCase()).join('|');
const brokerOf = it => String(it.hold ? it.broker : (it.src && (it.src.accountName || it.src.platformName)) || '').trim();
const acctOf = it => String(it.hold && it.src ? it.src.accountId || '' : '').trim();
const acctKey = (b, a) => b + '||' + (a || '');
const acctLabel = k => { const [b, a] = k.split('||'); return b + (a ? ' · ' + a : ''); };
const KIND_LOOK = { MF: ['#7C3AED', 'mf'], STOCK: ['#2563EB', 'demat'], SGB: ['#D97706', 'gold'], ETF: ['#0D9488', 'bank'], BOND: ['#16A34A', 'fd'], OTHER: ['#64748B', 'manual'] };
const kindOf = it => it.hold ? it.kind : it._cat === 'mf' ? 'MF' : classify({ name: it.name, isin: '', sector: '', itype: '' });
// ---------- Live prices ----------
const priceCfg = () => (S.data && S.data.priceSettings) || {};
const todayKey = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
let priceBusy = false, marketAt = 0, priceHint = '';
async function syncMetals(quiet) {
  const cfg = priceCfg(); if (priceBusy) return; priceBusy = true;
  try {
    const rates = await metalRates(cfg.goldKey, cfg.relay); let n = 0;
    await mutate(d => { const now = Date.now(); wealthBooks(d).forEach(b => {
      (b.metalHoldings || []).filter(m => !m.isArchived).forEach(m => { const p = caratRate(m, rates); if (p) { m.currentPricePerGram = p; m.lastUpdatedAt = now; n++; } });
      (b.brokerHoldings || []).filter(x => !x.isArchived && x.kind === 'SGB').forEach(x => { x.price = Math.round(rates.gold['24K'] * 100) / 100; x.priceDate = now; n++; }); });
      d.priceSettings = { ...(d.priceSettings || {}), metalDay: todayKey(), metalAt: now }; });
    if (!quiet || n) toast(n ? 'Gold & silver rates updated (' + n + ' items) ✓' : 'Gold & silver rates fetched — no gold/silver items to update'); return true;
  } catch (e) { toast('Gold & silver: ' + e.message, true); return false; }
  finally { priceBusy = false; }
}
async function syncMarket(manual) {
  if (priceBusy || !S.data) return; priceBusy = true; marketAt = Date.now(); priceHint = '';
  try {
    const all = []; wealthBooks(S.data).forEach(b => (b.brokerHoldings || []).forEach(x => { if (x.uid && ['MF', 'STOCK', 'ETF'].includes(x.kind)) all.push(x); }));
    if (!all.length) { if (manual) toast('No stocks, ETFs or funds to refresh'); return; }
    if (manual) toast('Fetching prices…');
    const r = await marketPrices(all, priceCfg().relay);
    if (r.blocked) { priceHint = 'Live prices need the price relay. Set it up in Settings › Prices.'; toast(priceHint, true); route(); return; }
    if (r.prices.size) await mutate(d => { const now = Date.now(); d.priceSettings = { ...(d.priceSettings || {}), marketAt: now }; wealthBooks(d).forEach(b => (b.brokerHoldings || []).forEach(x => { const p = r.prices.get(x.uid); if (p) { x.price = p; x.priceDate = now; } })); });
    toast(r.prices.size + ' prices updated ✓' + (r.failed.length ? ' · ' + r.failed.length + ' could not be fetched (old price kept). Reason: ' + (r.why || []).slice(0, 2).join('; ') : ''), !!r.failed.length && !r.prices.size);
    view.cache = null; route();
  } catch (e) { toast('Prices: ' + e.message, true); }
  finally { priceBusy = false; }
}
function autoPricesOnLogin() { const c = priceCfg(); if (c.goldKey && c.metalDay !== todayKey() && canEdit()) syncMetals(true); }
function openPriceSettings() {
  sheetForm('Live prices', api => {
    const c = priceCfg(), relay = h('input', { type: 'url', value: c.relay || '', placeholder: 'https://arthik-relay.yourname.workers.dev', autocomplete: 'off', 'aria-label': 'Price relay address' }), key = h('input', { type: 'password', value: c.goldKey || '', placeholder: 'GoldAPI.io key (for gold & silver)', autocomplete: 'off', 'aria-label': 'GoldAPI key' }), aik = h('input', { type: 'password', value: c.aiKey || '', placeholder: 'Gemini key (optional, free)', autocomplete: 'off', 'aria-label': 'Anthropic API key' });
    const save = h('button', { type: 'button', class: 'btn primary big' }, 'Save');
    save.onclick = () => { const rv = relay.value.trim(); if (rv && !/^https:\/\//i.test(rv)) return api.fail('The relay address must start with https://');
      api.run(save, 'Saving…', () => mutate(d => { d.priceSettings = { ...(d.priceSettings || {}), relay: rv.replace(/\/+$/, ''), goldKey: key.value.trim(), aiKey: aik.value.trim() }; })).then(ok => ok && toast('Saved ✓')); };
    return h('div', null,
      h('p', { class: 'small' }, 'Stocks, ETFs and mutual funds use free Yahoo and AMFI data; gold and silver use GoldAPI.io (your own free key). Browsers block these sites, so a tiny free “price relay” is needed — the setup code is in the file relay-worker.js in this app’s zip.'),
      h('div', { class: 'flbl' }, 'Price relay address'), relay, h('div', { class: 'flbl' }, 'GoldAPI key (stored encrypted in your data file)'), key,
      h('div', { class: 'flbl' }, 'Free Gemini key for AI help: Performance summary and voice entry (optional, stored encrypted in your data file). Get it free at aistudio.google.com/apikey'), aik, h('p', { class: 'small' }, 'The AI summary sends only fund and share names and their percentage returns to Google Gemini, never amounts or quantities. Voice entry sends only your sentence and your category and account names. The free plan has daily limits, and Google may use free-plan prompts to improve its products, so keep the sentences about everyday spending.'),
      h('p', { class: 'small' }, c.metalAt ? 'Gold & silver last updated ' + new Date(c.metalAt).toLocaleString('en-IN') + '. They refresh once a day on your first sign-in.' : 'Gold & silver refresh once a day on your first sign-in, once a key is saved.'),
      h('div', { class: 'actions' }, save, h('button', { type: 'button', class: 'btn', onclick: async e => { const b = e.currentTarget; b.textContent = 'Testing…'; try { const p = await testRelay(relay.value.trim().replace(/\/+$/, '')); toast('Relay works ✓ (TCS ₹' + p + ')'); } catch (er) { toast(er.message, true); } b.textContent = 'Test relay'; } }, 'Test relay'), h('button', { type: 'button', class: 'btn', onclick: () => { api.close(); syncMetals(false); } }, 'Sync gold & silver now'), h('button', { type: 'button', class: 'btn', onclick: () => { api.close(); syncMarket(true); } }, 'Refresh stocks & funds now')));
  });
}

function pageInvest() {
  const c = computed(), all = [...c.byKey.mf.items.map(i => ({ ...i, _cat: 'mf' })), ...c.byKey.demat.items.map(i => ({ ...i, _cat: 'demat' }))];
  const saved = (currentBook().brokerAccounts || []).filter(a => a.broker).map(a => acctKey(a.broker, a.accountId));
  const accts = []; [...all.filter(i => brokerOf(i)).map(i => acctKey(brokerOf(i), acctOf(i))), ...saved].forEach(k => { if (!accts.some(x => x.toLowerCase() === k.toLowerCase())) accts.push(k); });
  accts.sort((a, b) => a.localeCompare(b)); const unlinked = all.some(i => !brokerOf(i));
  if (invBroker && invBroker !== '-' && !accts.some(b => b.toLowerCase() === invBroker.toLowerCase())) invBroker = '';
  const inAcct = i => invBroker === '-' ? !brokerOf(i) : acctKey(brokerOf(i), acctOf(i)).toLowerCase() === invBroker.toLowerCase();
  const byB = all.filter(i => !invBroker || inAcct(i));
  const kinds = KINDS.map(([k, l]) => [k, l, byB.filter(i => kindOf(i) === k)]).filter(x => x[2].length);
  if (invKind && !kinds.some(x => x[0] === invKind)) invKind = '';
  const list = byB.filter(i => !invKind || kindOf(i) === invKind), cnt = a => a.filter(i => !i.excluded);
  const val = cnt(list).reduce((a, i) => a + i.value, 0), cost = cnt(list).reduce((a, i) => a + (i.cost || 0), 0), gain = cost > 0 ? (val - cost) / cost * 100 : null;
  const tab = (label, on, fn, n) => h('button', { type: 'button', class: 'chip2' + (on ? ' on' : ''), onclick: () => { fn(); route(); } }, label, n != null ? h('span', { class: 'cnt' }, ' ' + n) : null);
  if (canEdit() && !priceBusy && Date.now() - marketAt > 5 * 60000 && all.length) setTimeout(() => syncMarket(false), 50);
  return h('div', null, backLink('#/dashboard', 'Home'), bookHeader('Investments', 'Mutual funds, stocks, SGB, ETF and bonds'), syncLine('market'),
    canEdit() ? h('div', { class: 'row', style: { margin: '0 0 8px' } }, h('button', { class: 'btn', onclick: () => syncMarket(true) }, '🔄 Refresh prices'), h('a', { class: 'btn', href: '#/perf' }, '📈 Performance'), h('button', { class: 'link', onclick: openPriceSettings }, 'Price settings')) : null, priceHint ? h('p', { class: 'small' }, priceHint) : null,
    h('section', null, h('div', { class: 'lbl' }, 'Value' + (invBroker ? ' · ' + (invBroker === '-' ? 'not linked' : acctLabel(invBroker)) : '') + (invKind ? ' · ' + KIND_NAME[invKind] : '')), h('div', { class: 'big2' }, money(val)),
      h('div', { class: 'isub' }, 'Invested ' + money(cost) + (gain === null ? '' : ' · ' + (val >= cost ? 'Gain ' : 'Loss ') + money(Math.abs(val - cost)) + ' (' + pct(gain) + ')'))),
    canEdit() ? h('div', { class: 'row', style: { margin: '0 0 12px' } }, h('button', { class: 'btn primary', onclick: () => openUpload() }, 'Upload broker statement'),
      h('button', { class: 'btn primary', onclick: () => openWealth('hold', null, { broker: invBroker && invBroker !== '-' ? invBroker.split('||')[0] : '', accountId: invBroker && invBroker !== '-' ? invBroker.split('||')[1] : '', kind: invKind || 'STOCK' }) }, '+ Add holding'),
      h('button', { class: 'btn ghost', onclick: openExcelMenu }, 'Excel ▾'), list.some(i => i.hold) ? h('button', { class: 'btn ghost', onclick: () => { invSel.on = true; invSel.keys.clear(); route(); } }, 'Select') : null) : null,
    invSel.on ? invSelBar(list) : null,
    canEdit() && legacyList(currentBook()).length ? h('div', { class: 'okbox' }, h('b', null, legacyList(currentBook()).length + ' older entr' + (legacyList(currentBook()).length > 1 ? 'ies' : 'y') + ' in the old format. '), 'Move them into the new list to manage everything in one place. ', h('button', { class: 'btn', type: 'button', onclick: openConvertOld }, 'Move to new list')) : null,
    accts.length || unlinked ? h('div', { class: 'tabrow', role: 'tablist', 'aria-label': 'Account' }, tab('All accounts', !invBroker, () => { invBroker = ''; }), accts.map(b => tab(acctLabel(b), b.toLowerCase() === invBroker.toLowerCase(), () => { invBroker = b; })), unlinked && accts.length ? tab('Not linked', invBroker === '-', () => { invBroker = '-'; }) : null, canEdit() ? h('button', { type: 'button', class: 'chip2 addacc', onclick: openAddAccount }, '+ Account') : null) : (canEdit() ? h('div', { class: 'tabrow' }, h('button', { type: 'button', class: 'chip2 addacc', onclick: openAddAccount }, '+ Account')) : null),
    canEdit() && invBroker && invBroker !== '-' ? h('div', { class: 'row', style: { margin: '4px 0 8px' } }, h('span', { class: 'small' }, 'Account: ' + acctLabel(invBroker)),
      h('button', { class: 'btn danger', type: 'button', onclick: () => { if (byB.length) return toast('This account still has ' + byB.length + ' holding(s). Delete or move them first (Select), then remove the account.', true);
        if (!confirm('Remove the account “' + acctLabel(invBroker) + '”? It has no holdings.')) return; const key = invBroker.toLowerCase();
        mutateWealth(b => { b.brokerAccounts = (b.brokerAccounts || []).filter(x => acctKey(x.broker, x.accountId).toLowerCase() !== key); }).then(() => { invBroker = ''; toast('Account removed ✓'); route(); }).catch(e => toast(e.message, true)); } }, 'Remove this account')) : null,
    kinds.length ? h('div', { class: 'tabrow', role: 'tablist', 'aria-label': 'Type' }, tab('All', !invKind, () => { invKind = ''; }, byB.length), kinds.map(([k, l, a]) => { const b = tab(l, invKind === k, () => { invKind = k; }, a.length); b.style.setProperty('--kc', (KIND_LOOK[k] || KIND_LOOK.OTHER)[0]); b.classList.add('kc'); return b; })) : null,
    list.length > 1 ? sortBar() : null,
    list.length ? h('div', { class: 'list' }, sortItems(list).map(it => { const look = KIND_LOOK[kindOf(it)] || KIND_LOOK.OTHER; if (!invSel.on) return itemCard(it, it.hold ? 'hold' : it._cat, look);
      if (!it.hold) { const c0 = itemCard(it, it._cat, look, () => toast('Older entry: use Move to new list first, then select it.')); c0.style.opacity = '.55'; return c0; }
      const k = hkey(it.src), card = itemCard(it, 'hold', look, () => { invSel.keys.has(k) ? invSel.keys.delete(k) : invSel.keys.add(k); route(); }); card.classList.add('pickable'); if (invSel.keys.has(k)) card.classList.add('picked'); card.prepend(h('span', { class: 'pickbox', 'aria-hidden': 'true' })); return card; })) : h('p', { class: 'empty' }, canEdit() ? 'Nothing here yet. Upload your broker statement, or add a holding.' : 'Nothing here yet.'));
}
// bulk edit of holdings: select, then move to another account, change type, set Client ID, or delete
function invSelBar(list) {
  const vis = list.filter(i => i.hold).map(i => hkey(i.src)), n = vis.filter(k => invSel.keys.has(k)).length;
  const cls = btn => h('button', { type: 'button', class: 'btn' + (btn[2] || ''), disabled: !n && !btn[3], onclick: btn[1] }, btn[0]);
  return h('div', { class: 'okbox' }, h('b', null, n + ' selected'), h('div', { class: 'selbar', style: { marginTop: '8px' } },
    [['Select all (' + vis.length + ')', () => { vis.forEach(k => invSel.keys.add(k)); route(); }, '', 1], ['Clear', () => { invSel.keys.clear(); route(); }, '', 1], ['Cancel', () => { invSel.on = false; invSel.keys.clear(); route(); }, ' ghost', 1]].map(cls)),
    h('div', { class: 'selbar' }, [['Move to account…', () => openBulk('move'), ' primary'], ['Set Client ID…', () => openBulk('cid'), ' primary'], ['Change type…', () => openBulk('type'), ' primary'], ['Delete', () => openBulk('del'), ' danger']].map(cls)));
}
function openBulk(mode) {
  const book = currentBook(), keys = new Set(invSel.keys), picked = (book.brokerHoldings || []).filter(x => !x.isArchived && keys.has(hkey(x)));
  if (!picked.length) return;
  const value = picked.reduce((a, x) => a + (+x.units || 0) * ((+x.price > 0 ? +x.price : +x.avgPrice) || 0), 0), st = { broker: '', account: '', kind: picked[0].kind }, newPicks = [];
  const title = { move: 'Move to account', cid: 'Set Client ID', type: 'Change type', del: 'Delete holdings' }[mode];
  sheetForm(title + ' (' + picked.length + ')', api => {
    const bBtn = h('button', { type: 'button', class: 'btn pickbtn' }), aBtn = h('button', { type: 'button', class: 'btn pickbtn' });
    const paint = () => { bBtn.textContent = st.broker || 'Keep each holding\'s broker'; aBtn.textContent = st.account || 'Choose client ID / account…'; }; paint();
    bBtn.onclick = () => openBankPicker(st.broker, optionList('broker', S.data), (n, isNew) => { st.broker = n; if (isNew) newPicks.push({ kind: 'broker', name: n }); paint(); }, 'broker');
    aBtn.onclick = () => openBankPicker(st.account, optionList('clientid', S.data), (n, isNew) => { st.account = n; if (isNew) newPicks.push({ kind: 'clientid', name: n }); paint(); }, 'clientid');
    const okBtn = h('button', { type: 'button', class: 'btn big ' + (mode === 'del' ? 'danger' : 'primary') }, mode === 'del' ? 'Delete ' + picked.length + ' (restorable)' : 'Apply to ' + picked.length);
    const warn = h('div', { class: 'small' });
    const dups = () => { if (mode !== 'move' && mode !== 'cid') return []; return picked.filter(x => { const b2 = st.broker || x.broker, a2 = mode === 'cid' || mode === 'move' ? st.account : x.accountId; return (book.brokerHoldings || []).some(y => !y.isArchived && !keys.has(hkey(y)) && sameName(y.broker, b2) && sameName(y.accountId, a2) && sameName(y.name, x.name) && (y.plan || '') === (x.plan || '') && (y.option || '') === (x.option || '') && y.kind === x.kind); }); };
    okBtn.onclick = () => {
      if ((mode === 'move' || mode === 'cid') && !st.account.trim()) return api.fail('Choose the client ID / account.');
      const d0 = dups(); if (d0.length && !confirm(d0.length + ' holding(s) already exist with the same name in that account (for example ' + d0[0].name + '). Moving would create duplicates. Continue?')) return;
      api.run(okBtn, 'Saving…', () => mutateWealth((b, d) => {
        newPicks.forEach(({ kind, name }) => { d.customLists = d.customLists || {}; d.customLists[kind] = d.customLists[kind] || []; if (!optionList(kind, d).some(x => sameName(x, name))) d.customLists[kind].push(name); });
        const hit = (b.brokerHoldings || []).filter(x => !x.isArchived && keys.has(hkey(x))); if (!hit.length) throw new Error('These holdings were changed on another device. Nothing was changed.');
        hit.forEach(x => { if (mode === 'del') { x.isArchived = true; x.deletedAt = Date.now(); } else if (mode === 'type') x.kind = st.kind; else { if (mode === 'move' && st.broker) x.broker = st.broker; x.accountId = st.account.trim(); } });
      })).then(ok => { if (ok) { invSel.on = false; invSel.keys.clear(); toast(picked.length + (mode === 'del' ? ' deleted ✓' : ' updated ✓')); route(); } });
    };
    return h('div', null,
      h('p', { class: 'small' }, picked.length + ' holding' + (picked.length > 1 ? 's' : '') + ' · about ' + money(value) + '. ' + picked.slice(0, 4).map(x => x.name).join(', ') + (picked.length > 4 ? '…' : '')),
      mode === 'move' ? h('div', null, h('div', { class: 'flbl' }, 'Broker / platform (optional)'), bBtn) : null,
      mode === 'move' || mode === 'cid' ? h('div', null, h('div', { class: 'flbl' }, 'Client ID / account'), aBtn, h('p', { class: 'small' }, 'Type a new name in the list to create a new account.')) : null,
      mode === 'type' ? h('div', null, h('div', { class: 'flbl' }, 'New type'), chipRow(KINDS, () => st.kind, v => { st.kind = v; })) : null,
      mode === 'del' ? h('p', null, 'These holdings move to Recently deleted. You can bring them back from there (Settings, then Recently deleted, Select several).') : null,
      warn, h('div', { class: 'actions' }, okBtn));
  });
}
// a named account (broker + client ID / nickname) that exists before any holding is saved in it
function openAddAccount() {
  const st = { broker: '', account: '' };
  sheetForm('Add account', api => {
    const bBtn = h('button', { type: 'button', class: 'btn pickbtn' }), aBox = h('input', { type: 'text', placeholder: 'Client ID or a nickname, e.g. Zerodha 1', 'aria-label': 'Account name', autocomplete: 'off', oninput: e => { st.account = e.target.value; } });
    const newPicks = [], paintB = () => { bBtn.textContent = st.broker || 'Choose broker / platform…'; }; paintB();
    bBtn.onclick = () => openBankPicker(st.broker, optionList('broker', S.data), (n, isNew) => { st.broker = n; if (isNew) newPicks.push({ kind: 'broker', name: n }); paintB(); }, 'broker');
    return h('div', null, h('p', { class: 'small' }, 'An account keeps its holdings separate. Uploads into a new account never change holdings saved in another account.'),
      h('div', { class: 'flbl' }, 'Broker / platform'), bBtn, h('div', { class: 'flbl' }, 'Account name'), aBox,
      h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn primary big', onclick: ev => {
        const nm = st.account.trim().replace(/\s+/g, ' '); if (!st.broker) return api.fail('Choose the broker / platform.'); if (!nm) return api.fail('Type the account name.');
        if ((currentBook().brokerAccounts || []).some(a => sameName(a.broker, st.broker) && sameName(a.accountId, nm)) || (currentBook().brokerHoldings || []).some(x => !x.isArchived && sameName(x.broker, st.broker) && sameName(x.accountId, nm))) return api.fail('This account already exists.');
        api.run(ev.currentTarget, 'Saving…', () => mutateWealth((b, d) => { b.brokerAccounts = b.brokerAccounts || []; b.brokerAccounts.push({ broker: st.broker, accountId: nm });
          newPicks.forEach(({ kind, name }) => { d.customLists = d.customLists || {}; d.customLists[kind] = d.customLists[kind] || []; if (!optionList(kind, d).some(x => sameName(x, name))) d.customLists[kind].push(name); }); })).then(ok => { if (ok) { invBroker = acctKey(st.broker, nm); toast('Account added ✓'); route(); } }); } }, 'Add account')));
  });
}
// older Mutual Fund / Demat entries (Android format) that can be moved into the new holdings list
function legacyList(book) {
  const out = [];
  (book.mutualFunds || []).filter(x => !x.isArchived).forEach(x => out.push({ arr: 'mutualFunds', idf: 'schemeName', src: x, name: x.schemeName, broker: x.platformName || '', kind: 'MF' }));
  (book.dematHoldings || []).filter(x => !x.isArchived).forEach(x => out.push({ arr: 'dematHoldings', idf: 'stockSymbol', src: x, name: x.stockSymbol, broker: x.accountName || '', kind: classify({ name: x.stockSymbol, isin: '', sector: '', itype: '' }) }));
  return out;
}
function toHolding(l) {
  const x = l.src;
  if (l.arr === 'mutualFunds') { const es = (x.entries || []).filter(e => !e.isDeleted), u = es.reduce((a, e) => a + (e.unitsAllotted || 0), 0), inv = es.reduce((a, e) => a + (e.investedAmount || 0), 0), po = planOptionOf(x.schemeName);
    return { broker: l.broker, accountId: '', kind: 'MF', name: x.schemeName, isin: '', units: +u.toFixed(4), avgPrice: u > 0 ? +(inv / u).toFixed(4) : 0, price: +x.lastFetchedNav > 0 ? +x.lastFetchedNav : 0, priceDate: x.lastFetchedAt || null, tag: '', plan: po.plan, option: po.option, amfi: x.schemeCode || '', folio: x.folioNumber || '', note: '', sip: x.sip || null, entries: JSON.parse(JSON.stringify(es)), excludeFromNetWorth: !!x.excludeFromNetWorth, isArchived: false }; }
  return { broker: l.broker, accountId: '', kind: l.kind, name: x.stockSymbol, isin: '', units: +x.unitsHeld || 0, avgPrice: +x.avgBuyPrice || 0, price: +x.lastFetchedPrice > 0 ? +x.lastFetchedPrice : 0, priceDate: x.lastFetchedAt || null, tag: '', plan: '', option: '', amfi: '', folio: '', note: '', sip: null, entries: JSON.parse(JSON.stringify(x.entries || [])), excludeFromNetWorth: !!x.excludeFromNetWorth, isArchived: false };
}
function openConvertOld() {
  const book = currentBook(), list = legacyList(book);
  const clash = l => (book.brokerHoldings || []).some(h2 => !h2.isArchived && sameName(h2.name, l.name) && sameName(h2.broker || '', l.broker));
  const ok = list.filter(l => !clash(l)), skip = list.filter(clash);
  sheetForm('Move older entries to the new list', api => h('div', null,
    h('p', { class: 'small' }, 'Each older entry becomes a holding with the same name, units, average price and last price. The older entry is then moved to Recently deleted (you can bring it back from there). Your total and Net Worth do not change.'),
    h('div', { class: 'okbox' }, h('b', null, ok.length + ' will be moved'), ok.map(l => h('div', { class: 'small' }, `${KIND_NAME[l.kind] || l.kind} · ${l.name}${l.broker ? ' · ' + l.broker : ''}`))),
    skip.length ? h('div', { class: 'warnbox' }, h('b', null, skip.length + ' left as they are (a holding with the same name and account already exists)'), skip.map(l => h('div', { class: 'small' }, l.name))) : null,
    h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn primary big', disabled: !ok.length, onclick: ev => api.run(ev.currentTarget, 'Moving…', () => mutateWealth(b => {
      b.brokerHoldings = b.brokerHoldings || [];
      ok.forEach(l => { const o = (b[l.arr] || []).find(y => !y.isArchived && y[l.idf] === l.name); if (!o) return; b.brokerHoldings.push(toHolding({ ...l, src: o })); o.isArchived = true; o.deletedAt = Date.now(); });
    })).then(done => { if (done) toast(ok.length + ' moved ✓'); }) }, 'Confirm and move ' + ok.length))));
}
// every holding shown on the Investments page as template rows (older Mutual Fund / Demat entries included, marked in Notes)
function holdingRows(book) {
  const rows = (book.brokerHoldings || []).filter(x => !x.isArchived).map(x => [x.broker, x.accountId, x.kind, x.name, x.plan, x.option, x.isin, x.amfi, x.folio, x.units, x.avgPrice, x.price || '', x.priceDate ? dstr(x.priceDate) : '', x.tag, x.note || '', x.uid || '']);
  (book.mutualFunds || []).filter(x => !x.isArchived).forEach(x => { const es = x.entries || [], u = es.reduce((a, e) => a + (e.unitsAllotted || 0), 0), inv = es.reduce((a, e) => a + (e.investedAmount || 0), 0), po = planOptionOf(x.schemeName);
    rows.push([x.platformName || '', '', 'MF', x.schemeName, po.plan, po.option, '', x.schemeCode || '', x.folioNumber || '', +u.toFixed(4), u > 0 ? +(inv / u).toFixed(4) : 0, x.lastFetchedNav || '', x.lastFetchedAt ? dstr(x.lastFetchedAt) : '', '', 'older Mutual Fund entry', '']); });
  (book.dematHoldings || []).filter(x => !x.isArchived).forEach(x => rows.push([x.accountName || '', '', classify({ name: x.stockSymbol, isin: '', sector: '', itype: '' }), x.stockSymbol, '', '', '', '', '', x.unitsHeld, x.avgBuyPrice, x.lastFetchedPrice || '', x.lastFetchedAt ? dstr(x.lastFetchedAt) : '', '', 'older Demat entry', '']));
  return rows;
}
function openExcelMenu() {
  sheetForm('Excel', api => h('div', null, h('p', { class: 'small' }, 'Fill many holdings in one go, or keep an editable copy of what you have.'),
    h('div', { class: 'stack' }, h('button', { class: 'btn', type: 'button', onclick: () => { download('arthik-holdings-sample.xlsx', buildHoldingsXlsx([], true)); closeModal(); } }, 'Download sample Excel (blank template)'),
      h('button', { class: 'btn', type: 'button', onclick: async ev => { if (!holdingRows(currentBook()).length) { api.fail('There are no holdings in this book yet, so there is nothing to download.'); return; }
        if (canEdit() && (currentBook().brokerHoldings || []).some(x => !x.isArchived && !x.uid)) { const b0 = ev.currentTarget; b0.disabled = true; try { await mutateWealth(b => (b.brokerHoldings || []).forEach(x => { if (!x.uid) x.uid = newUid(); })); } catch (e) { b0.disabled = false; api.fail(e.message); return; } }
        const rows = holdingRows(currentBook()); download('arthik-holdings-' + new Date().toISOString().slice(0, 10) + '.xlsx', buildHoldingsXlsx(rows, false)); closeModal(); toast(rows.length + ' holdings downloaded ✓'); } }, 'Download my holdings (Excel)'),
      canEdit() ? h('button', { class: 'btn', type: 'button', onclick: () => { api.close(); openUpdateOnly(); } }, 'Update my saved holdings from an edited file') : null,
      canEdit() ? h('button', { class: 'btn primary', type: 'button', onclick: () => openUpload() }, 'Upload a filled Excel / broker file') : null),
    h('p', { class: 'small' }, '“Update my saved holdings” changes only what you edited in a downloaded file (for example, filling in Client IDs) and never adds or removes anything. ' + 'Older Mutual Fund and Demat entries are included and marked in Notes. Re-uploading them would add them again as new holdings, so delete the older ones after you upload.')));
}
function openUpdateOnly() {
  const st = { plan: null };
  sheetForm('Update my saved holdings', api => {
    const box = h('div'), fileIn = h('input', { type: 'file', accept: '.xlsx,.xlsm,.csv', 'aria-label': 'Edited holdings file' });
    const read = h('button', { type: 'button', class: 'btn primary big' }, 'Read the file');
    const paint = () => {
      const pl = st.plan; if (!pl) { box.replaceChildren(); return; }
      const warn = (t, a) => a.length ? h('div', { class: 'warnbox' }, t + ' ' + a.slice(0, 5).join(', ') + (a.length > 5 ? '…' : '')) : null;
      const go = h('button', { type: 'button', class: 'btn primary big', disabled: !pl.change.length }, 'Confirm and save ' + pl.change.length + ' change' + (pl.change.length === 1 ? '' : 's'));
      go.onclick = () => api.run(go, 'Saving…', () => mutateWealth(b => { const p2 = planUpdate(b.brokerHoldings, st.parsed); applyUpdate(b, p2); })).then(ok => ok && toast(pl.change.length + ' updated ✓'));
      box.replaceChildren(h('div', { class: 'okbox' }, h('b', null, pl.change.length + ' will change · ' + pl.same + ' unchanged'), pl.change.length ? h('ul', { class: 'plist plbox' }, pl.change.map(c => h('li', null, c.name + ' · ' + c.text.join(' · ')))) : h('div', { class: 'small' }, 'Nothing differs from what is saved.')),
        warn('Skipped (no Arthik ID in the row, use a normal upload for these):', pl.noId), warn('Not found any more (changed or deleted since the download):', pl.notFound),
        h('div', { class: 'small' }, 'Nothing is added or removed. Only the cells you changed are applied.'), h('div', { class: 'actions' }, go));
    };
    read.onclick = async () => {
      const f = fileIn.files && fileIn.files[0]; if (!f) return api.fail('Choose your edited file first.');
      read.disabled = true; read.textContent = 'Reading…';
      try { const sheets = await readFile(f), p = parseTemplate(sheets); if (!p || !p.holdings.length) throw new Error('This does not look like a holdings file downloaded from Arthik.'); st.parsed = p; st.plan = planUpdate(currentBook().brokerHoldings, p); paint(); api.fail(''); }
      catch (e) { api.fail(e.message); } finally { read.disabled = false; read.textContent = 'Read the file'; }
    };
    return h('div', null, h('p', { class: 'small' }, 'Use the file from Excel ▾ → Download my holdings. Change any cell you need (Client ID, broker, notes, quantity, prices…) and choose it here. The hidden Arthik ID column finds each holding, even if its Client ID changed.'),
      h('div', { class: 'flbl' }, 'Edited file'), fileIn, h('div', { class: 'actions' }, read), box);
  });
}
const SUPPORTED_BROKERS = [['Zerodha', 'Zerodha (Kite)']];
function openUpload() {
  const book = currentBook();
  const st = { broker: (invBroker && invBroker !== '-' && SUPPORTED_BROKERS.some(b => b[0].toLowerCase() === invBroker.split('||')[0].toLowerCase())) ? SUPPORTED_BROKERS.find(b => b[0].toLowerCase() === invBroker.split('||')[0].toLowerCase())[0] : '', account: invBroker && invBroker !== '-' ? invBroker.split('||')[1] || '' : '', parsed: null, plan: null, rm: false };
  sheetForm('Upload broker statement', api => {
    const box = h('div');
    const fileIn = h('input', { type: 'file', accept: '.xlsx,.xlsm,.csv', 'aria-label': 'Statement file' });
    const bBtn = h('select', { 'aria-label': 'Broker', onchange: e => { st.broker = e.target.value; if (st.parsed) previewPaint(); } }, h('option', { value: '' }, 'Choose broker…'), SUPPORTED_BROKERS.map(b => h('option', { value: b[0], selected: st.broker === b[0] }, b[1]))), acc = h('button', { type: 'button', class: 'btn pickbtn' });
    const ctlBox = h('div'); const pickLabel = () => { bBtn.value = st.broker || ''; acc.textContent = st.account || 'Choose client ID / account…'; };
    acc.onclick = () => openBankPicker(st.account, optionList('clientid', S.data), (n, isNew) => { st.account = n; if (isNew) newPicks.push({ kind: 'clientid', name: n }); pickLabel(); if (st.parsed) previewPaint(); }, 'clientid');
    bBtn.onclick = null;
    const newPicks = [];
    const read = h('button', { type: 'button', class: 'btn primary big' }, 'Read the file');
    const go = h('button', { type: 'button', class: 'btn primary big' }, 'Confirm and save');
    const preview = h('div'); ctlBox.append(h('div', { class: 'flbl' }, 'Broker'), bBtn, h('div', { class: 'small' }, 'Only brokers whose statement we can read are listed. For any other broker, use the Arthik Excel template (Excel ▾ → sample): it works for every broker. More brokers are added when a sample statement is available.'), h('div', { class: 'flbl' }, 'Client ID'), acc);
    const previewPaint = () => {
      const p = st.parsed; if (!p) { preview.replaceChildren(); return; }
      st.plan = planImport(book.brokerHoldings, p, st.broker || '', st.account); bBtn.parentElement; ctlBox.hidden = !!p.multi;
      const pl = st.plan, nameOf = x => x.name;
      const sec = (t, a, f) => a.length ? h('div', null, h('div', { class: 'flbl' }, t + ' (' + a.length + ')'), h('ul', { class: 'plist plbox' }, a.map(x => h('li', null, f(x))))) : null;
      const diff = (o, n) => { const t = []; if (Math.abs(o.units - n.units) > 1e-6) t.push(`units ${+(+o.units).toFixed(4)} → ${+(+n.units).toFixed(4)}`); if (Math.abs((o.avgPrice || 0) - n.avgPrice) > 1e-4) t.push(`avg ${price2(o.avgPrice)} → ${price2(n.avgPrice)}`); if (n.price > 0 && Math.abs((o.price || 0) - n.price) > 1e-4) t.push(`price ${price2(o.price)} → ${price2(n.price)}`); return t.join(', '); };
      const whose = x => (x.broker || st.broker) + (x.accountId || st.account ? ' / ' + (x.accountId || st.account) : '');
      const fNew = x => `${KIND_NAME[x.kind]} · ${nameOf(x)} · ${+x.units.toFixed(4)} @ ${price2(x.avgPrice)} · ${whose(x)}`, fChg = x => `${nameOf(x.now)} · ${diff(x.old, x.now)}`, fGone = x => `${x.name} · ${x.broker || ''}${x.accountId ? ' / ' + x.accountId : ''}`;
      const legacy = [...(book.mutualFunds || []).filter(x => !x.isArchived).map(x => x.schemeName), ...(book.dematHoldings || []).filter(x => !x.isArchived).map(x => x.stockSymbol)];
      const dup = p.holdings.filter(x => legacy.some(l => sameName(l, x.name)));
      const warns = () => [
        pl.byName.length ? h('div', { class: 'warnbox' }, 'Matched by name only (no ISIN or AMFI code): ' + pl.byName.slice(0, 4).join(', ') + (pl.byName.length > 4 ? '…' : '') + '. Please check these are the right plan and option.') : null,
        pl.dupes.length ? h('div', { class: 'warnbox' }, 'Possible duplicates in the file (same fund, different plan or option): ' + pl.dupes.slice(0, 3).join(' | ')) : null,
        pl.dupIsin.length ? h('div', { class: 'warnbox' }, 'The same ISIN appears more than once in this file, so it would be added as separate holdings: ' + pl.dupIsin.slice(0, 3).join(' | ') + '. Merge those rows into one if they are the same holding.') : null,
        pl.elsewhere.length ? h('div', { class: 'warnbox' }, 'Possibly the same holding saved under another broker or client ID: ' + pl.elsewhere.slice(0, 3).join(' | ') + (pl.elsewhere.length > 3 ? '…' : '') + '. Check this is not a duplicate.') : null,
        dup.length ? h('div', { class: 'warnbox' }, dup.length + ' of these also exist as older Mutual Fund / Demat entries (' + dup.slice(0, 3).map(x => x.name).join(', ') + (dup.length > 3 ? '…' : '') + '). After importing, delete the old ones to avoid counting twice.') : null];
      const summary = () => [pl.add.length ? 'add ' + pl.add.length + ' new' : '', pl.update.length ? 'update ' + pl.update.length : '', pl.same.length ? 'refresh the price date of ' + pl.same.length + ' unchanged' : '', st.rm && pl.missing.length ? 'move ' + pl.missing.length + ' to Recently deleted' : ''].filter(Boolean).join(', ');
      const lists = () => [sec('New: will be added', pl.add, fNew), sec('Changed: will be updated', pl.update, fChg), st.rm ? sec('Will be moved to Recently deleted', pl.missing, fGone) : null,
        pl.same.length ? h('div', { class: 'small' }, pl.same.length + ' unchanged (only their price date is refreshed).') : null];
      const confirmPaint = () => {
        const back = h('button', { type: 'button', class: 'btn' }, '← Back'); back.onclick = previewPaint;
        preview.replaceChildren(h('div', { class: 'okbox' }, h('b', null, 'Please confirm. '), 'This will ' + (summary() || 'change nothing') + '. Nothing else in your data is touched.'), ...lists().filter(Boolean), ...warns().filter(Boolean), h('div', { class: 'actions' }, back, go));
      };
      go.textContent = 'Confirm and save'; go.disabled = false;
      const review = h('button', { type: 'button', class: 'btn primary big' }, 'Review changes'); review.onclick = () => { if (!st.broker && !st.parsed.multi) return api.fail('Choose the broker this statement is from.'); if (!(pl.add.length + pl.update.length + pl.same.length + (st.rm ? pl.missing.length : 0))) return api.fail('There is nothing to import.'); confirmPaint(); };
      preview.replaceChildren(
        h('div', { class: 'okbox' }, 'Found ' + p.holdings.length + ' holdings' + (p.asOn ? ' as on ' + fmtDate(p.asOn) : '') + (p.clientId ? ' · client ' + p.clientId : '') + '. Nothing is saved yet. Next you will see every change and confirm it.'),
        p.notes.map(n => h('div', { class: 'small' }, n)),
        ...lists().filter(Boolean),
        pl.missing.length ? h('div', null, !st.rm ? sec('Saved earlier but not in this file (kept)', pl.missing, fGone) : null, toggleRow('Also move these to Recently deleted', () => st.rm, v => { st.rm = v; previewPaint(); })) : null,
        ...warns().filter(Boolean), h('div', { class: 'actions' }, review));
    };
    read.onclick = async () => {
      const f = fileIn.files && fileIn.files[0]; if (!f) return api.fail('Choose your statement file first.');
      read.disabled = true; read.textContent = 'Reading…';
      try { const sheets = await readFile(f); const p = parseStatement(sheets); if (!p.holdings.length) throw new Error(p.notes.join(' ') || 'No holdings found.');
        st.parsed = p; if (!st.broker && p.broker) st.broker = p.broker; if (!st.account && p.clientId) { st.account = p.clientId; } pickLabel(); previewPaint(); }
      catch (e) { st.parsed = null; preview.replaceChildren(); api.fail(e.message); }
      read.disabled = false; read.textContent = 'Read the file';
    };
    go.onclick = () => {
      if (!st.broker && !st.parsed.multi) return api.fail('Choose the broker this statement is from.');
      const asOn = st.parsed.asOn, ctx = { broker: st.broker, accountId: st.parsed.multi ? '' : st.account.trim(), asOn };
      api.run(go, 'Saving…', () => mutateWealth((b, d) => { newPicks.forEach(({ kind, name }) => { d.customLists = d.customLists || {}; d.customLists[kind] = d.customLists[kind] || []; if (!optionList(kind, d).some(x => sameName(x, name))) d.customLists[kind].push(name); });
        const plan = planImport(b.brokerHoldings, st.parsed, ctx.broker, ctx.accountId); applyImport(b, plan, ctx, st.rm); })).then(ok => ok && toast('Imported ✓ ' + (st.plan ? st.plan.add.length + ' added, ' + st.plan.update.length + ' updated' : '')));
    };
    return h('div', null, h('p', { class: 'small' }, 'Choose the holdings file from your broker (Excel or CSV), or the Arthik sample Excel after filling it. It is read inside this page; the file itself is never uploaded or saved.'),
      h('div', { class: 'flbl' }, 'Statement file'), fileIn, ctlBox,
      h('div', { class: 'actions' }, read), preview);
  });
}

const isCard = l => String(l.src && l.src.liabilityType || '').toLowerCase().replace(/[^a-z]/g, '') === 'creditcard';
let liabKind = '';
const liabKindOf = l => l.ledger ? 'LEDGER' : isCard(l) ? 'CARD' : l.kind === 'Loan' ? 'LOAN' : 'OTHER';
function openAddLiability() {
  sheetForm('Add liability', api => h('div', null, h('div', { class: 'flbl' }, 'What is it?'),
    h('div', { class: 'stack' },
      h('button', { type: 'button', class: 'btn big', onclick: () => { api.close(); openWealth('loan', null); } }, 'Bank loan with EMIs (home, car, education, personal)'),
      h('button', { type: 'button', class: 'btn big', onclick: () => { api.close(); openWealth('card', null); } }, 'Credit card'),
      h('button', { type: 'button', class: 'btn big', onclick: () => { api.close(); openWealth('liability', null, { liabilityType: 'PERSONAL_LOAN' }); } }, 'Other money I owe')),
    h('p', { class: 'small' }, 'A bank loan gets a full EMI schedule you can tick off. A credit card tracks the bill and its pay-by date. Other money is a single amount you owe, with an optional pay-by date or your own EMI.')));
}
let duesTab = 'ledger';
function duesAdd() { if (duesTab === 'ledger') return openLedgerAccount(null); if (duesTab === 'loan') return openWealth('loan', null); return openWealth('card', null); }
const liveLedger = book => (book.wealthLedger || []).filter(x => !x.isArchived);
const gotOwe = bal => bal > 0 ? 'You will get ' + money(bal) : bal < 0 ? 'You owe ' + money(-bal) : 'Settled';
const balCls = bal => bal > 0 ? 'ldg-get' : bal < 0 ? 'ldg-owe' : 'ldg-zero';
// older records that are not in a ledger yet: money lent, and "Others" dues without an EMI
function oldDues(c) {
  const recv = ((c.byKey.receivable && c.byKey.receivable.items) || []).filter(i => !i.ledger);
  const oth = c.liabilities.filter(l => liabKindOf(l) === 'OTHER' && !(l.src && l.src.emiAmount > 0));
  return { recv, oth };
}
function pageDues() {
  const c = computed(), book = currentBook(), all = c.liabilities, rc = (c.byKey.receivable && c.byKey.receivable.items) || [];
  const total = all.reduce((a, l) => a + (+l.value || 0), 0), recTotal = rc.reduce((a, r) => a + (+r.value || 0), 0), net = recTotal - total;
  const accts = liveLedger(book), old = oldDues(c), oldAll = rc.filter(i => !i.ledger).concat(all.filter(l => liabKindOf(l) === 'OTHER' && !(l.src && l.src.emiAmount > 0)));
  const loans = all.filter(l => liabKindOf(l) === 'LOAN' || (liabKindOf(l) === 'OTHER' && l.src && l.src.emiAmount > 0)), cards = all.filter(l => liabKindOf(l) === 'CARD');
  const tabs = [['ledger', 'Ledger', accts.length + oldAll.length], ['loan', 'Loans (EMI)', loans.length], ['card', 'Credit cards', cards.length]];
  if (!tabs.some(t => t[0] === duesTab)) duesTab = 'ledger';
  const addLabel = { ledger: '+ New ledger account', loan: '+ Add bank loan', card: '+ Add credit card' }[duesTab];
  const tab = ([k, l, n]) => h('button', { type: 'button', class: 'chip2' + (k === duesTab ? ' on' : ''), onclick: () => { duesTab = k; route(); } }, l, h('span', { class: 'cnt' }, ' ' + n));
  let body;
  if (duesTab === 'ledger') {
    const get = accts.reduce((a, x) => a + Math.max(0, ledgerBal(x)), 0) + oldAll.filter(i => rc.includes(i)).reduce((a, i) => a + (+i.value || 0), 0), owe = accts.reduce((a, x) => a + Math.max(0, -ledgerBal(x)), 0) + oldAll.filter(i => !rc.includes(i)).reduce((a, i) => a + (+i.value || 0), 0);
    const sorted = accts.slice().sort((x, y) => Math.abs(ledgerBal(y)) - Math.abs(ledgerBal(x)));
    body = [h('section', { class: 'ldgsum' }, h('div', null, h('div', { class: 'lbl' }, 'You will get'), h('div', { class: 'big2 ldg-get' }, money(get))), h('div', null, h('div', { class: 'lbl' }, 'You owe'), h('div', { class: 'big2 ldg-owe' }, money(owe)))),
      canEdit() ? h('div', { class: 'row', style: { margin: '0 0 12px' } }, h('button', { class: 'btn primary', onclick: duesAdd }, addLabel)) : null,
      sorted.length ? h('div', { class: 'list' }, sorted.map(ledgerCard)) : h('p', { class: 'empty' }, 'No ledger account yet. Open one for each person you lend to or borrow from, then add “I gave” and “I got” entries.'),
      oldAll.length ? h('section', { class: 'card oldrec' }, h('div', { class: 'irow' }, h('h3', null, 'Older records (not in a ledger yet)'), canEdit() && (old.recv.length + old.oth.length) ? h('button', { class: 'btn', onclick: openLedgerConvert }, 'Convert to ledger') : null),
        h('p', { class: 'small' }, 'These are your earlier “money lent” and “Others” entries. Convert them to see each person in one simple account. You see a preview first and nothing changes until you confirm.'),
        h('div', { class: 'list' }, oldAll.map(it => itemCard({ ...it, sub: (it.kind === 'Liability' ? 'I owe · ' : 'Money lent · ') + (it.sub || '') }, it.key === 'receivable' ? 'receivable' : it.key)))) : null];
  } else {
    const list = duesTab === 'loan' ? loans : cards, sum = list.reduce((a, x) => a + (+x.value || 0), 0);
    body = [h('section', null, h('div', { class: 'lbl' }, (duesTab === 'loan' ? 'Loans (EMI)' : 'Credit cards') + ' · total I owe'), h('div', { class: 'big2' }, money(sum))),
      canEdit() ? h('div', { class: 'row', style: { margin: '0 0 12px' } }, h('button', { class: 'btn primary', onclick: duesAdd }, addLabel)) : null,
      list.length > 1 ? sortBar() : null,
      list.length ? h('div', { class: 'list' }, sortItems(list).map(l => itemCard({ ...l, sub: (l.kind === 'Loan' ? 'Loan · ' : '') + (l.sub || '') }, isCard(l) ? 'card' : l.key))) : h('p', { class: 'empty' }, 'Nothing here.')];
  }
  return h('div', null, backLink('#/dashboard', 'Home'), bookHeader('Dues', 'What is owed to me and what I owe'),
    h('section', { class: 'duesnet' }, h('div', { class: 'lbl' }, net >= 0 ? 'Net position · you are owed more' : 'Net position · you owe more'), h('div', { class: 'big2' }, (net < 0 ? '−' : '') + money(Math.abs(net))),
      h('div', { class: 'hsub' }, h('span', null, 'Owed to me ', h('b', null, money(recTotal))), h('span', null, 'I owe ', h('b', null, money(total))))),
    h('div', { class: 'tabrow', role: 'tablist', 'aria-label': 'Dues' }, tabs.map(tab)), body);
}
function ledgerCard(a) {
  const bal = ledgerBal(a), es = a.entries || [], last = es.reduce((m, e) => Math.max(m, e.date || 0), 0);
  return h('a', { class: 'item acc clk ldgcard', href: '#/ledger/' + a.uid, style: { '--acc': bal < 0 ? '#dc2626' : '#22C55E' } },
    h('div', { class: 'irow' }, h('div', { class: 'iname' }, a.name), h('div', { class: 'ival ' + balCls(bal) }, bal === 0 ? 'Settled' : money(Math.abs(bal)))),
    h('div', { class: 'isub' }, bal > 0 ? 'You will get' : bal < 0 ? 'You owe' : 'Nothing pending', a.note ? ' · ' + a.note : '', a.excludeFromNetWorth ? ' · not in Net Worth' : ''),
    h('div', { class: 'iline dim' }, es.length + ' entr' + (es.length === 1 ? 'y' : 'ies') + (last ? ' · last ' + fmtDate(last) : '')));
}
function pageLedger(uid) {
  const book = currentBook(), a = liveLedger(book).find(x => x.uid === uid);
  if (!a) return h('div', null, backLink('#/dues', 'Dues'), h('p', { class: 'empty' }, 'This account was not found. It may have been deleted.'));
  const es = (a.entries || []).slice().sort((x, y) => (x.date || 0) - (y.date || 0)), bal = ledgerBal(a); let run = 0;
  const rows = es.map(e => { run += (e.dir === 'GAVE' ? 1 : -1) * (+e.amount || 0); return { e, run: Math.round(run * 100) / 100 }; }).reverse();
  return h('div', null, backLink('#/dues', 'Dues'), bookHeader(a.name, 'Ledger account'),
    h('section', { class: 'duesnet ' + balCls(bal) }, h('div', { class: 'lbl' }, bal > 0 ? 'You will get' : bal < 0 ? 'You owe' : 'All settled'), h('div', { class: 'big2' }, money(Math.abs(bal))), a.note ? h('div', { class: 'hsub' }, h('span', null, a.note)) : null),
    canEdit() ? h('div', { class: 'ldgbtns' },
      h('button', { class: 'btn ldgbtn gave', onclick: () => openLedgerEntry(a.uid, 'GAVE', null) }, h('b', null, 'I gave'), h('small', null, 'Debit · money went out')),
      h('button', { class: 'btn ldgbtn got', onclick: () => openLedgerEntry(a.uid, 'GOT', null) }, h('b', null, 'I got'), h('small', null, 'Credit · money came in'))) : null,
    canEdit() ? h('div', { class: 'row', style: { margin: '8px 0' } }, h('button', { class: 'btn ghost', onclick: () => openLedgerAccount(a) }, '✎ Edit name or delete')) : null,
    rows.length ? h('div', { class: 'ldgwrap' }, h('table', { class: 'ldgtab' },
      h('thead', null, h('tr', null, ['Date', 'Notes', 'Amount', 'Cr/Dr', 'Balance'].map((t, i) => h('th', { class: i >= 2 ? 'r' : '' }, t)))),
      h('tbody', null, rows.slice().reverse().map(({ e, run: r }) => h('tr', { class: canEdit() ? 'clk' : '', tabindex: canEdit() ? 0 : null, onclick: canEdit() ? () => openLedgerEntry(a.uid, e.dir, e) : null },
        h('td', { class: 'dt' }, shortDate(e.date)), h('td', { class: 'nt' }, e.note || '—'), h('td', { class: 'r' }, money(e.amount)), h('td', { class: 'r ' + (e.dir === 'GAVE' ? 'ldg-owe' : 'ldg-get') }, e.dir === 'GAVE' ? 'Dr' : 'Cr'), h('td', { class: 'r' }, money(Math.abs(r)) + ' ' + (r >= 0 ? 'Dr' : 'Cr'))))),
      h('tfoot', null, h('tr', null, h('td', { colspan: 4 }, 'Closing balance'), h('td', { class: 'r' }, money(Math.abs(bal)) + ' ' + (bal >= 0 ? 'Dr' : 'Cr'))))),
      h('p', { class: 'small' }, 'Dr (debit) = money you gave, they owe you. Cr (credit) = money you got. A balance ending in Dr means you will get it; ending in Cr means you owe it. Tap a row to edit.')) : h('p', { class: 'empty' }, 'No entries yet. Use “I gave” when you hand over money, “I got” when money comes to you.'));
}
const shortDate = t => { const d = new Date(t); return d.getDate() + ' ' + ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()] + ' ' + String(d.getFullYear()).slice(2); };
function openLedgerEntry(uid, dir0, e0) {
  const st = { dir: dir0, amt: e0 ? String(e0.amount) : '', date: dstr(e0 ? e0.date : Date.now()), note: e0 ? e0.note || '' : '' };
  sheetForm(e0 ? 'Edit entry' : dir0 === 'GAVE' ? 'I gave' : 'I got', api => {
    const amt = h('input', { type: 'text', inputmode: 'decimal', value: st.amt, placeholder: '₹ amount', 'aria-label': 'Amount', autocomplete: 'off', oninput: ev => { st.amt = ev.target.value.replace(/,/g, ''); } });
    const dt = h('input', { type: 'date', value: st.date, 'aria-label': 'Date', onchange: ev => { st.date = ev.target.value; } });
    const note = h('input', { type: 'text', value: st.note, maxlength: 120, placeholder: 'Note (optional)', 'aria-label': 'Note', oninput: ev => { st.note = ev.target.value; } });
    const dirRow = e0 ? chipRow([['GAVE', 'I gave'], ['GOT', 'I got']], () => st.dir, v => { st.dir = v; }) : null;
    const save = h('button', { type: 'button', class: 'btn primary big' }, 'Save'), del = e0 ? h('button', { type: 'button', class: 'btn danger' }, 'Delete entry') : null;
    save.onclick = () => { const v = Math.round(parseFloat(st.amt) * 100) / 100; if (!(v > 0)) return api.fail('Enter an amount above zero.'); if (!st.date) return api.fail('Pick a date.');
      api.run(save, 'Saving…', () => mutateWealth(b => { const a = (b.wealthLedger || []).find(x => x.uid === uid && !x.isArchived); if (!a) throw new Error('This account was not found any more.'); a.entries = a.entries || [];
        const rec = { uid: e0 && e0.uid ? e0.uid : newUid(), dir: st.dir, amount: v, date: tsOf(st.date), note: st.note.trim() };
        if (e0) { const i = a.entries.findIndex(x => x.uid === e0.uid); if (i < 0) throw new Error('This entry was not found any more.'); a.entries[i] = rec; } else a.entries.push(rec); })).then(ok => ok && toast('Saved ✓')); };
    if (del) del.onclick = () => { if (!confirm('Delete this entry?')) return; api.run(del, 'Deleting…', () => mutateWealth(b => { const a = (b.wealthLedger || []).find(x => x.uid === uid && !x.isArchived); if (!a) throw new Error('This account was not found any more.'); a.entries = (a.entries || []).filter(x => x.uid !== e0.uid); })).then(ok => ok && toast('Deleted')); };
    return h('div', null, dirRow ? h('div', null, h('div', { class: 'flbl' }, 'Type'), dirRow) : h('p', { class: 'small' }, dir0 === 'GAVE' ? 'You handed over money (or paid for them). Their balance goes up.' : 'You received money (or they paid you back). Their balance goes down.'),
      h('div', { class: 'flbl' }, 'Amount'), amt, h('div', { class: 'flbl' }, 'Date'), dt, h('div', { class: 'flbl' }, 'Note'), note, h('div', { class: 'actions' }, save, del));
  });
}
function openLedgerAccount(a0) {
  const book = currentBook(), st = { name: a0 ? a0.name : '', note: a0 ? a0.note || '' : '', open: '', dir: 'GAVE', nw: a0 ? !a0.excludeFromNetWorth : true };
  sheetForm(a0 ? 'Edit account' : 'New ledger account', api => {
    const name = h('input', { type: 'text', value: st.name, maxlength: 60, placeholder: 'e.g. Rahul', 'aria-label': 'Name', autocomplete: 'off', oninput: ev => { st.name = ev.target.value; } });
    const note = h('input', { type: 'text', value: st.note, maxlength: 80, placeholder: 'Note (optional), e.g. friend, office', 'aria-label': 'Note', oninput: ev => { st.note = ev.target.value; } });
    const op = h('input', { type: 'text', inputmode: 'decimal', placeholder: '₹ amount (optional)', 'aria-label': 'Opening amount', autocomplete: 'off', oninput: ev => { st.open = ev.target.value.replace(/,/g, ''); } });
    const save = h('button', { type: 'button', class: 'btn primary big' }, 'Save'), del = a0 ? h('button', { type: 'button', class: 'btn danger' }, 'Delete account') : null;
    save.onclick = () => { const nm = st.name.trim().replace(/\s+/g, ' '); if (!nm) return api.fail('Type a name.');
      if (liveLedger(book).some(x => x !== a0 && x.uid !== (a0 && a0.uid) && x.name.trim().toLowerCase() === nm.toLowerCase())) return api.fail('An account with this name already exists. Open it and add entries there.');
      const ov = st.open ? Math.round(parseFloat(st.open) * 100) / 100 : 0; if (st.open && !(ov > 0)) return api.fail('The opening amount must be above zero, or leave it empty.');
      const uid = a0 ? a0.uid : newUid();
      api.run(save, 'Saving…', () => mutateWealth(b => { b.wealthLedger = b.wealthLedger || [];
        if (a0) { const a = b.wealthLedger.find(x => x.uid === a0.uid && !x.isArchived); if (!a) throw new Error('This account was not found any more.'); a.name = nm; a.note = st.note.trim(); a.excludeFromNetWorth = !st.nw; }
        else b.wealthLedger.push({ uid, name: nm, note: st.note.trim(), createdAt: Date.now(), isArchived: false, excludeFromNetWorth: !st.nw, entries: ov > 0 ? [{ uid: newUid(), dir: st.dir, amount: ov, date: Date.now(), note: 'Opening balance' }] : [] }); }))
        .then(ok => { if (ok) { toast('Saved ✓'); if (!a0) location.hash = '#/ledger/' + uid; } }); };
    if (del) del.onclick = () => { if (!confirm('Delete this account? It moves to Recently deleted and you can bring it back.')) return; api.run(del, 'Deleting…', () => mutateWealth(b => { const a = (b.wealthLedger || []).find(x => x.uid === a0.uid && !x.isArchived); if (!a) throw new Error('This account was not found any more.'); a.isArchived = true; a.deletedAt = Date.now(); })).then(ok => { if (ok) { toast('Deleted'); location.hash = '#/dues'; } }); };
    return h('div', null, h('div', { class: 'flbl' }, 'Name'), name, h('div', { class: 'flbl' }, 'Note'), note, toggleRow('Count in Net Worth', () => st.nw, v => { st.nw = v; }),
      a0 ? null : h('div', null, h('div', { class: 'flbl' }, 'Already some balance? (optional)'), chipRow([['GAVE', 'They owe me'], ['GOT', 'I owe them']], () => st.dir, v => { st.dir = v; }), op),
      h('div', { class: 'actions' }, save, del));
  });
}
// ---- convert earlier "money lent" and "Others" dues into ledger accounts (preview first) ----
function convertPlan(c) {
  const old = oldDues(c), out = [], adj = (entries, target) => { const bal = ledgerBal({ entries }), d = Math.round((target - bal) * 100) / 100; if (Math.abs(d) >= 0.01) entries.push({ uid: newUid(), dir: d > 0 ? 'GAVE' : 'GOT', amount: Math.abs(d), date: Date.now(), note: 'Adjustment to match your earlier balance' }); return entries; };
  old.recv.forEach(it => { const x = it.src, reps = x.repayments || [], repSum = reps.reduce((a, r) => a + (+r.amount || 0), 0), cur = +x.currentAmount || 0, lent = +x.originalAmount > 0 ? +x.originalAmount : cur + repSum, d0 = x.createdAt || x.lastUpdatedAt || Date.now();
    const es = [{ uid: newUid(), dir: 'GAVE', amount: lent, date: d0, note: +x.originalAmount > 0 ? 'Amount lent' : 'Opening balance' }, ...reps.map(r => ({ uid: newUid(), dir: 'GOT', amount: +r.amount || 0, date: r.date || Date.now(), note: r.note || 'Repayment' })).filter(r => r.amount > 0)];
    const note = [x.note, +x.monthlyInstallment > 0 ? 'instalment ' + money(x.monthlyInstallment) + '/month' : ''].filter(Boolean).join(' · ');
    out.push({ side: 'recv', ref: x, name: x.personName, note, excl: !!x.excludeFromNetWorth, entries: adj(es, cur) }); });
  old.oth.forEach(it => { const x = it.src, pays = x.payments || [], paySum = pays.reduce((a, r) => a + (+r.amount || 0), 0), cur = +x.outstandingBalance || 0, owed = +x.originalAmount > 0 ? +x.originalAmount : cur + paySum, d0 = x.createdAt || x.lastUpdatedAt || Date.now();
    const es = [{ uid: newUid(), dir: 'GOT', amount: owed, date: d0, note: +x.originalAmount > 0 ? 'Amount owed' : 'Opening balance' }, ...pays.map(r => ({ uid: newUid(), dir: 'GAVE', amount: +r.amount || 0, date: r.date || Date.now(), note: r.note || 'Payment' })).filter(r => r.amount > 0)];
    const note = [liabLabel0(x), +x.monthlyInstallment > 0 ? 'instalment ' + money(x.monthlyInstallment) + '/month' : ''].filter(Boolean).join(' · ');
    out.push({ side: 'liab', ref: x, name: x.name, note, excl: !!x.excludeFromNetWorth, entries: adj(es, -cur) }); });
  return out;
}
const liabLabel0 = x => (LIAB_T.find(t => t[0] === x.liabilityType) || [0, ''])[1];
function openLedgerConvert() {
  const c = computed(), plan = convertPlan(c); if (!plan.length) return toast('Nothing to convert.');
  const groups = new Map(); plan.forEach(p => { const k = p.name.trim().toLowerCase(), g = groups.get(k) || { name: p.name.trim(), items: [], entries: [], note: '', excl: true }; g.excl = g.excl && p.excl; g.items.push(p); g.entries.push(...p.entries); g.note = g.note || p.note; groups.set(k, g); });
  const existing = n => liveLedger(currentBook()).find(x => x.name.trim().toLowerCase() === n.toLowerCase());
  sheetForm('Convert to ledger', api => h('div', null,
    h('p', { class: 'small' }, 'Each person below becomes one ledger account with the old amounts as entries. Net Worth does not change (records that were switched off for Net Worth stay switched off). If a person both owes you and is owed by you, the two are joined into one balance. The old records go to Recently deleted, so you can bring them back.'),
    h('div', { class: 'okbox' }, [...groups.values()].map(g => { const bal = ledgerBal({ entries: g.entries }), ex = existing(g.name); return h('div', { class: 'irow', style: { margin: '4px 0' } }, h('div', null, h('b', null, g.name), h('div', { class: 'small' }, g.entries.length + (g.entries.length === 1 ? ' entry' : ' entries') + (g.items.length > 1 ? ' · lent and owed joined' : '') + (ex ? ' · added to your existing account' : '') + (g.excl && !ex ? ' · stays out of Net Worth, as now' : ''))), h('div', { class: 'ival ' + balCls(bal) }, gotOwe(bal))); })),
    h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn primary big', onclick: ev => api.run(ev.currentTarget, 'Converting…', () => mutateWealth(b => { b.wealthLedger = b.wealthLedger || [];
      groups.forEach(g => { let a = b.wealthLedger.find(x => !x.isArchived && x.name.trim().toLowerCase() === g.name.toLowerCase());
        if (!a) { a = { uid: newUid(), name: g.name, note: g.note || '', createdAt: Date.now(), isArchived: false, excludeFromNetWorth: !!g.excl, entries: [] }; b.wealthLedger.push(a); } a.entries = (a.entries || []).concat(g.entries);
        g.items.forEach(p => { const arr = p.side === 'recv' ? b.wealthReceivables : b.liabilities, key = p.side === 'recv' ? 'personName' : 'name';
          const o = (arr || []).find(x => !x.isArchived && ((p.ref.uid && x.uid === p.ref.uid) || (!p.ref.uid && x[key] === p.ref[key]))); if (!o) throw new Error('An older record changed meanwhile. Open Dues again and retry.'); o.isArchived = true; o.deletedAt = Date.now(); o.convertedToLedger = a.uid; }); });
    })).then(ok => ok && toast(groups.size + ' account' + (groups.size > 1 ? 's' : '') + ' created ✓')) }, 'Confirm and convert'))));
}

// ---------- Loan book: one page per EMI loan (statement, rate changes, prepayment, fees, bank-statement match) ----------
const loanOf = (book, arg) => { let nm = arg; try { nm = decodeURIComponent(arg || ''); } catch { /* keep as is */ } return (book.loans || []).find(x => !x.isArchived && x.name === nm); };
function loanStats(l) {
  const pays = (l.payments || []).slice().sort((a, b) => a.installmentNumber - b.installmentNumber || (b.isPrepayment ? 1 : 0) - (a.isPrepayment ? 1 : 0)), paid = pays.filter(p => p.isPaid && !p.isPrepayment), pre = pays.filter(p => p.isPrepayment), unpaid = pays.filter(p => !p.isPaid && !p.isPrepayment);
  const sm = (a, f) => a.reduce((x, p) => x + (+p[f] || 0), 0), next = unpaid[0], rh = l.rateHistory || [];
  return { pays, paid, pre, unpaid, next, paidAmt: sm(paid, 'emiAmount'), preAmt: sm(pre, 'emiAmount'), interestPaid: sm(paid, 'interestComponent'), principalRepaid: sm(paid, 'principalComponent') + sm(pre, 'principalComponent'),
    outstanding: next ? next.openingBalance : 0, interestLeft: sm(unpaid, 'interestComponent'), nEmis: paid.length + unpaid.length, end: pays.length ? pays[pays.length - 1].dueDate : null,
    prevRate: rh.length ? rh[rh.length - 1].old : null, feeTotal: sm(l.fees || [], 'amount') };
}
let loanShowAll = false;
function pageLoan(arg) {
  const book = currentBook(), l = loanOf(book, arg);
  if (!l) return h('div', null, backLink('#/dues', 'Dues'), h('p', { class: 'empty' }, 'This loan was not found. It may have been deleted.'));
  const S0 = loanStats(l), rate = +l.annualInterestRatePercent || 0, ed = canEdit(), cell = (k, v, cls) => h('div', { class: 'lcell' }, h('div', { class: 'k' }, k), h('div', { class: 'v' + (cls ? ' ' + cls : '') }, v));
  const rows = loanShowAll ? S0.pays : S0.pays.filter(p => p.isPrepayment ? false : !p.isPaid).slice(0, 6).concat([]);
  const lastPaid = S0.paid.slice(-1);
  const shown = loanShowAll ? S0.pays : [...lastPaid, ...S0.unpaid.slice(0, 6)];
  const events = [...S0.pre.map(p => ({ at: p.paidDate || p.dueDate, t: 'Part prepayment ' + money(p.emiAmount), s: p.prepaymentReduceTenure ? 'EMI kept, fewer months' : 'Same months, lower EMI' })),
    ...(l.rateHistory || []).map(r => ({ at: r.date, t: 'Rate changed ' + r.old + '% → ' + r.rate + '%', s: r.keep === 'tenure' ? 'Months kept, EMI changed' : 'EMI kept, months changed' })),
    ...(l.fees || []).map(f => ({ at: f.date, t: (f.note || 'Fee / penalty') + ' ' + money(f.amount), s: 'Fee, not part of the loan balance', fee: f })),
    ...(l.corrections || []).map(c => ({ at: c.date, t: 'Matched with bank statement', s: 'Outstanding ' + money(c.was) + ' → ' + money(c.now) }))].sort((a, b) => (b.at || 0) - (a.at || 0));
  const statementRow = p => { const due = !p.isPaid && !p.isPrepayment && S0.next === p;
    return h('div', { class: 'lrow' + (p.isPaid ? ' paid' : '') + (due ? ' next' : '') },
      h('div', { class: 'irow' }, h('div', { class: 'iname' }, p.isPrepayment ? 'Prepayment' : 'EMI ' + p.installmentNumber, ' · ', fmtDate(p.isPaid && p.paidDate ? p.paidDate : p.dueDate)), h('div', { class: 'ival' }, money(p.emiAmount))),
      p.isPrepayment ? h('div', { class: 'iline' }, 'Principal ' + money(p.principalComponent) + ' · Balance after ' + money(p.closingBalance)) : h('div', { class: 'iline' }, 'Opening ' + money(p.openingBalance) + ' · Interest ' + money(p.interestComponent)),
      p.isPrepayment ? null : h('div', { class: 'iline' }, 'Principal ' + money(p.principalComponent) + ' · Closing ' + money(p.closingBalance)),
      !p.isPrepayment ? h('div', { class: 'lact' }, p.isPaid ? h('span', { class: 'ttag' }, 'Paid ✓') : h('span', { class: 'ttag warn' }, due ? 'Next due' : 'Upcoming'),
        ed && (p.isPaid || due) ? h('button', { type: 'button', class: 'btn ' + (p.isPaid ? 'ghost' : ''), onclick: () => loanToggle(l.name, p.installmentNumber, !p.isPaid) }, p.isPaid ? 'Undo' : 'Mark paid') : null) : null); };
  return h('div', null, backLink('#/dues', 'Dues'), bookHeader(l.name, (l.lenderName ? l.lenderName + ' · ' : '') + 'Loan book'),
    h('section', { class: 'duesnet' }, h('div', { class: 'lbl' }, 'Outstanding principal'), h('div', { class: 'big2' }, money(S0.outstanding)),
      h('div', { class: 'hsub' }, h('span', null, 'Interest rate ', h('b', null, rate + '%' + (S0.prevRate != null ? ' (was ' + S0.prevRate + '%)' : ''))), h('span', null, S0.next ? 'EMI ' : 'Loan ', h('b', null, S0.next ? money(S0.next.emiAmount) : 'closed')))),
    h('div', { class: 'lgrid' }, cell('Loan amount paid out', money(l.principal)), cell('Started', fmtDate(l.startDate)),
      cell('EMIs paid', S0.paid.length + ' of ' + S0.nEmis + ' · ' + money(S0.paidAmt)), cell('Months left', String(S0.unpaid.length)),
      cell('Interest paid so far', money(S0.interestPaid)), cell('Principal repaid', money(S0.principalRepaid)),
      cell('This month’s interest', S0.next ? money(S0.next.interestComponent) : '—'), cell('Interest still to pay', money(S0.interestLeft)),
      cell('Ends around', S0.end ? fmtDate(S0.end) : '—'), cell('Prepaid so far', money(S0.preAmt)), ...(S0.feeTotal > 0 ? [cell('Fees and penalties', money(S0.feeTotal))] : [])),
    ed ? h('div', { class: 'lactions' }, S0.next ? h('button', { class: 'btn primary', onclick: () => loanToggle(l.name, S0.next.installmentNumber, true) }, 'Mark EMI ' + S0.next.installmentNumber + ' paid') : null,
      h('button', { class: 'btn', onclick: () => openLoanRate(l) }, 'Rate changed'), h('button', { class: 'btn', onclick: () => openLoanPrepay(l) }, 'Part prepayment'),
      h('button', { class: 'btn', onclick: () => openLoanFee(l) }, 'Fee / penalty'), h('button', { class: 'btn', onclick: () => openLoanMatch(l) }, 'Match bank statement'), h('button', { class: 'btn ghost', onclick: () => openWealth('loan', { src: l }) }, '✎ Loan details')) : null,
    h('div', { class: 'lbl', style: { marginTop: '14px' } }, 'Monthly statement'),
    h('div', { class: 'list' }, shown.map(statementRow)),
    S0.pays.length > shown.length || loanShowAll ? h('button', { class: 'link', type: 'button', onclick: () => { loanShowAll = !loanShowAll; route(); } }, loanShowAll ? 'Show fewer' : 'Show all ' + S0.pays.length + ' rows') : null,
    events.length ? h('div', null, h('div', { class: 'lbl', style: { marginTop: '14px' } }, 'Changes and extra payments'), h('div', { class: 'list' }, events.map(ev => h('div', { class: 'item' + (ev.fee && ed ? ' clk' : ''), onclick: ev.fee && ed ? () => openLoanFee(l, ev.fee) : null }, h('div', { class: 'iname' }, ev.t), h('div', { class: 'isub' }, ev.s), ev.at ? h('div', { class: 'iline dim' }, fmtDate(ev.at)) : null)))) : null,
    h('p', { class: 'small' }, 'Banks charge interest on actual days, so the app can differ a little from your bank. Use “Match bank statement” to correct it.'));
}
const loanMut = (name, fn) => mutateWealth(b => { const l = (b.loans || []).find(x => !x.isArchived && x.name === name); if (!l) throw new Error('This loan was not found any more.'); fn(l); });
async function loanToggle(name, n, paid) { try { await loanMut(name, l => { const p = (l.payments || []).find(x => x.installmentNumber === n && !x.isPrepayment); if (!p) throw new Error('That EMI was not found.'); p.isPaid = paid; p.paidDate = paid ? Date.now() : null; }); toast(paid ? 'EMI marked paid ✓' : 'Undone'); route(); } catch (e) { toast(e.message + ' Nothing was changed.', true); } }
const numIn = (ph, label, get, set) => h('input', { type: 'text', inputmode: 'decimal', value: get(), placeholder: ph, 'aria-label': label, autocomplete: 'off', oninput: ev => { set(ev.target.value.replace(/,/g, '')); } });
function openLoanRate(l) {
  const S0 = loanStats(l), st = { rate: '', keep: 'emi', date: dstr(Date.now()) }; if (!S0.next) return toast('This loan has no unpaid EMI left.', true);
  sheetForm('Interest rate changed', api => {
    const prev = h('div'), save = h('button', { type: 'button', class: 'btn primary big' }, 'Apply'); let res = null;
    const upd = () => { const nr = parseFloat(st.rate); res = nr >= 0 && st.rate !== '' ? loanReset(l.payments, { rate: nr, keep: st.keep }) : null; save.disabled = !res || !!res.error;
      prev.replaceChildren(!st.rate ? h('p', { class: 'small' }, 'Enter the new rate to see the effect.') : res && res.error ? h('p', { class: 'err' }, res.error) : h('div', { class: 'okbox' }, st.keep === 'emi' ? h('b', null, 'EMI stays ' + money(S0.next.emiAmount) + ' · ' + res.months + ' months left instead of ' + res.monthsBefore) : h('b', null, 'New EMI ' + money(res.emi) + ' · ' + res.months + ' months left'),
        h('div', { class: 'small' }, 'Interest still to pay: ' + money(res.interestLeftBefore) + ' → ' + money(res.interestLeftAfter)))); };
    save.onclick = () => { if (!res || res.error) return; const nr = parseFloat(st.rate), old = +l.annualInterestRatePercent || 0;
      api.run(save, 'Saving…', () => loanMut(l.name, x => { x.payments = res.payments; x.annualInterestRatePercent = nr; x.emiAmount = Math.round(res.emi); x.rateHistory = (x.rateHistory || []).concat([{ uid: newUid(), date: tsOf(st.date), rate: nr, old, keep: st.keep }]); })).then(ok => ok && toast('Rate updated ✓')); };
    upd();
    return h('div', null, h('p', { class: 'small' }, 'Current rate ' + (+l.annualInterestRatePercent || 0) + '% a year. The new rate starts from the next unpaid EMI (' + fmtDate(S0.next.dueDate) + ').'),
      h('div', { class: 'flbl' }, 'New rate (% per year)'), numIn('e.g. 8.75', 'New rate', () => st.rate, v => { st.rate = v; upd(); }),
      h('div', { class: 'flbl' }, 'Changed on'), h('input', { type: 'date', value: st.date, 'aria-label': 'Changed on', onchange: ev => { st.date = ev.target.value; } }),
      h('div', { class: 'flbl' }, 'What does your bank do?'), chipRow([['emi', 'Keep EMI, months change'], ['tenure', 'Keep months, EMI changes']], () => st.keep, v => { st.keep = v; upd(); }), prev, h('div', { class: 'actions' }, save));
  });
}
function openLoanPrepay(l) {
  const S0 = loanStats(l), st = { amt: '', date: dstr(Date.now()), reduce: true }; if (!S0.next) return toast('This loan has no unpaid EMI left.', true);
  sheetForm('Part prepayment', api => {
    const prev = h('div'), save = h('button', { type: 'button', class: 'btn primary big' }, 'Apply'); let res = null;
    const upd = () => { const amt = parseFloat(st.amt), bal = S0.outstanding, ok = amt > 0 && amt <= bal + 0.5; res = amt > 0 ? loanPrepay(l.payments, amt, st.date ? tsOf(st.date) : Date.now(), st.reduce, +l.annualInterestRatePercent || 0) : null; save.disabled = !ok || !res;
      prev.replaceChildren(!(amt > 0) ? h('p', { class: 'small' }, 'Outstanding principal now ' + money(bal) + '.') : amt > bal + 0.5 ? h('p', { class: 'err' }, 'That is more than the outstanding ' + money(bal) + '.') : h('div', { class: 'okbox' }, res.closes ? h('b', null, 'This closes the loan.') : h('b', null, st.reduce ? 'Same EMI ' + money(res.firstEmi) + ' · ' + res.months + ' months left instead of ' + res.monthsBefore : 'New EMI ' + money(res.firstEmi) + ' · ' + res.months + ' months'), h('div', { class: 'small' }, 'Interest still to pay: ' + money(res.interestLeftBefore) + ' → ' + money(res.interestLeftAfter) + ' · you save ' + money(res.saved)))); };
    save.onclick = () => { if (!res) return; api.run(save, 'Saving…', () => loanMut(l.name, x => { x.payments = res.payments; if (res.firstEmi) x.emiAmount = Math.round(res.firstEmi); })).then(ok => ok && toast('Prepayment saved ✓')); }; upd();
    return h('div', null, h('div', { class: 'flbl' }, 'Extra amount paid'), numIn('₹ amount', 'Prepayment amount', () => st.amt, v => { st.amt = v; upd(); }), h('div', { class: 'flbl' }, 'Date'), h('input', { type: 'date', value: st.date, 'aria-label': 'Date', onchange: ev => { st.date = ev.target.value; upd(); } }),
      h('div', { class: 'flbl' }, 'After this payment'), chipRow([[true, 'Shorter tenure'], [false, 'Lower EMI']], () => st.reduce, v => { st.reduce = v; upd(); }), prev, h('div', { class: 'actions' }, save));
  });
}
function openLoanFee(l, f0) {
  const st = { amt: f0 ? String(f0.amount) : '', date: dstr(f0 ? f0.date : Date.now()), note: f0 ? f0.note || '' : '' };
  sheetForm(f0 ? 'Edit fee' : 'Fee or penalty', api => {
    const save = h('button', { type: 'button', class: 'btn primary big' }, 'Save'), del = f0 ? h('button', { type: 'button', class: 'btn danger' }, 'Delete') : null;
    save.onclick = () => { const v = Math.round(parseFloat(st.amt) * 100) / 100; if (!(v > 0)) return api.fail('Enter an amount above zero.'); if (!st.date) return api.fail('Pick a date.');
      api.run(save, 'Saving…', () => loanMut(l.name, x => { x.fees = x.fees || []; const rec = { uid: f0 ? f0.uid : newUid(), date: tsOf(st.date), amount: v, note: st.note.trim() }; if (f0) { const i = x.fees.findIndex(y => y.uid === f0.uid); if (i < 0) throw new Error('This fee was not found any more.'); x.fees[i] = rec; } else x.fees.push(rec); })).then(ok => ok && toast('Saved ✓')); };
    if (del) del.onclick = () => { if (!confirm('Delete this fee?')) return; api.run(del, 'Deleting…', () => loanMut(l.name, x => { x.fees = (x.fees || []).filter(y => y.uid !== f0.uid); })).then(ok => ok && toast('Deleted')); };
    return h('div', null, h('p', { class: 'small' }, 'Processing fee, late fee, foreclosure charge and so on. It is kept in the history and the fee total. It does not change the loan balance.'),
      h('div', { class: 'flbl' }, 'Amount'), numIn('₹ amount', 'Amount', () => st.amt, v => { st.amt = v; }), h('div', { class: 'flbl' }, 'Date'), h('input', { type: 'date', value: st.date, 'aria-label': 'Date', onchange: ev => { st.date = ev.target.value; } }),
      h('div', { class: 'flbl' }, 'What was it for'), h('input', { type: 'text', value: st.note, maxlength: 80, placeholder: 'e.g. Late payment fee', 'aria-label': 'Note', oninput: ev => { st.note = ev.target.value; } }), h('div', { class: 'actions' }, save, del));
  });
}
function openLoanMatch(l) {
  const S0 = loanStats(l), st = { bal: '', emi: '', keep: 'emi' }; if (!S0.next) return toast('This loan has no unpaid EMI left.', true);
  sheetForm('Match bank statement', api => {
    const prev = h('div'), save = h('button', { type: 'button', class: 'btn primary big' }, 'Apply'); let res = null;
    const upd = () => { const b = parseFloat(st.bal), e = parseFloat(st.emi); res = b > 0 ? loanReset(l.payments, { rate: +l.annualInterestRatePercent || 0, balance: b, keep: st.keep, emi: e > 0 ? e : 0 }) : null; save.disabled = !res || !!res.error;
      prev.replaceChildren(!(b > 0) ? h('p', { class: 'small' }, 'The app thinks the outstanding principal is ' + money(S0.outstanding) + '.') : res && res.error ? h('p', { class: 'err' }, res.error) : h('div', { class: 'okbox' }, h('b', null, 'Outstanding ' + money(S0.outstanding) + ' → ' + money(b)), h('div', { class: 'small' }, 'EMI ' + money(res.emi) + ' · ' + res.months + ' months left (was ' + res.monthsBefore + ')'))); };
    save.onclick = () => { if (!res || res.error) return; const b = parseFloat(st.bal);
      api.run(save, 'Saving…', () => loanMut(l.name, x => { x.payments = res.payments; x.emiAmount = Math.round(res.emi); x.corrections = (x.corrections || []).concat([{ uid: newUid(), date: Date.now(), was: S0.outstanding, now: b }]); })).then(ok => ok && toast('Matched ✓')); }; upd();
    return h('div', null, h('p', { class: 'small' }, 'Type what your bank statement shows. The schedule from the next EMI is rebuilt from it.'),
      h('div', { class: 'flbl' }, 'Outstanding principal per bank'), numIn('₹ amount', 'Outstanding principal', () => st.bal, v => { st.bal = v; upd(); }),
      h('div', { class: 'flbl' }, 'EMI per bank (optional)'), numIn('₹ amount, leave empty to keep ' + money(S0.next.emiAmount), 'EMI per bank', () => st.emi, v => { st.emi = v; upd(); }),
      h('div', { class: 'flbl' }, 'Then'), chipRow([['emi', 'Keep EMI, months change'], ['tenure', 'Keep months, EMI changes']], () => st.keep, v => { st.keep = v; upd(); }), prev, h('div', { class: 'actions' }, save));
  });
}

// ---------- performance check and ideas (past returns only; not advice) ----------
const perf = { rows: null, bench: null, ideas: null, busy: '', msg: '', at: 0, ai: '', aiErr: '', aiBusy: false };
const perfKey = () => 'arthik.perf.' + (currentBook() ? currentBook().name : '');
const perfSaved = () => { try { return JSON.parse(localStorage.getItem(perfKey()) || 'null'); } catch { return null; } };
async function runAi() {
  if (perf.aiBusy || !perf.rows) return; perf.aiBusy = true; perf.aiErr = ''; route();
  try { perf.ai = await aiSummary(priceCfg().aiKey, perf.rows, perf.bench); } catch (e) { perf.aiErr = e.message; }
  perf.aiBusy = false; route();
}
async function runPerf(kind) {
  if (perf.busy) return; const items = heldList(currentBook()), relay = priceCfg().relay; perf.busy = kind; perf.msg = 'Starting…'; route();
  try {
    const step = (d, t) => { perf.msg = d + ' of ' + t + ' done'; const el = document.querySelector('.perfmsg'); if (el) el.textContent = perf.msg; };
    if (kind === 'check') { const r = await checkHoldings(items, relay, step); perf.rows = r.rows; perf.bench = r.bench; perf.at = Date.now(); perf.ai = ''; perf.aiErr = '';
      const cnt = t => r.rows.filter(x => x.verdict && x.verdict.tag === t).length; try { localStorage.setItem(perfKey(), JSON.stringify({ good: cnt('GOOD'), lag: cnt('LAG'), watch: cnt('WATCH'), n: r.rows.length, at: perf.at })); } catch { /* storage full or blocked */ } }
    else perf.ideas = await findIdeas(items, relay, step);
    perf.msg = '';
  } catch (e) { perf.msg = e.blocked ? 'The browser blocked the price sites. Set up the price relay in Settings › Prices (and re-paste relay-worker.js once, it now allows mfapi.in).' : e.message; }
  perf.busy = ''; route();
}
function pagePerf() {
  const book = currentBook(), items = heldList(book), tagCls = { GOOD: 'up', LAG: 'down', WATCH: 'warn', OK: '', NA: '' };
  const line = (r) => h('div', { class: 'perfr' }, [['1 year', r.r1], ['3 years a year', r.r3], ['5 years a year', r.r5]].map(([l, v]) => h('span', null, l + ' ', h('b', { class: v == null ? '' : v >= 0 ? 'up' : 'down' }, fmtRet(v)))));
  const card = x => h('div', { class: 'item perfc' }, h('div', { class: 'irow' }, h('div', { class: 'iname' }, x.item.name), x.verdict ? h('span', { class: 'ttag ' + tagCls[x.verdict.tag] }, x.verdict.label) : h('span', { class: 'ttag' }, 'No data')),
    x.error ? h('p', { class: 'small' }, x.error) : [line(x.own), h('ul', { class: 'perfwhy' }, x.verdict.why.map(w => h('li', null, w)))]);
  const order = { LAG: 0, WATCH: 1, OK: 2, GOOD: 3, NA: 4 }, rows = perf.rows && [...perf.rows].sort((a, b) => (a.verdict ? order[a.verdict.tag] : 5) - (b.verdict ? order[b.verdict.tag] : 5));
  const idea = x => h('div', { class: 'item perfc' }, h('div', { class: 'irow' }, h('div', { class: 'iname' }, x.name)), line(x.r));
  return h('div', null, backLink('#/invest', 'Investments'), bookHeader('Performance', 'How your funds and shares did, compared with Nifty 50'),
    h('div', { class: 'okbox' }, h('b', null, 'A guide from past numbers, not advice. '), 'Past returns do not promise future returns. Use this to decide what to look at more closely, then check costs, your goals and your tax before you buy or sell anything. I am not a financial advisor.'),
    !items.length ? h('p', { class: 'empty' }, 'Add some mutual funds or shares in Investments first.') : [
      h('div', { class: 'row', style: { margin: '8px 0' } }, h('button', { class: 'btn primary', disabled: !!perf.busy, onclick: () => runPerf('check') }, perf.rows ? '🔄 Check again' : 'Check my ' + items.length + ' holdings'), perf.busy ? h('span', { class: 'small perfmsg' }, perf.msg) : null),
      !perf.busy && perf.msg ? h('p', { class: 'err' }, perf.msg) : null,
      perf.bench ? h('section', null, h('div', { class: 'lbl' }, 'Nifty 50 (the yardstick)'), line(perf.bench)) : null,
      rows ? h('div', { class: 'list' }, rows.map(card)) : null,
      ...(rows ? [h('section', { class: 'card perfai' }, h('div', { class: 'irow' }, h('h3', null, '✨ AI summary'), priceCfg().aiKey ? h('button', { class: 'btn', disabled: perf.aiBusy, onclick: runAi }, perf.aiBusy ? 'Writing…' : perf.ai ? 'Write again' : 'Write summary') : h('button', { class: 'btn', onclick: openPriceSettings }, 'Add AI key')),
        perf.ai ? perf.ai.split(/\n+/).filter(Boolean).map(t => h('p', { class: 'small aip' }, t)) : h('p', { class: 'small' }, priceCfg().aiKey ? 'A short plain-language summary of the numbers above. Only names and percentage returns are sent, never amounts.' : 'Optional. Add your own free Gemini key in Price settings to get a short plain-language summary. Without it, the tags above still work.'),
        perf.aiErr ? h('p', { class: 'err' }, perf.aiErr) : null)] : []),
      rows ? h('p', { class: 'small' }, 'Small-cap and mid-cap funds swing more than Nifty 50, so they can look better or worse than they really are. Debt and liquid funds are not compared. Funds are matched by AMFI code, or by name when the code is empty.') : null,
      h('h3', { class: 'dsec' }, 'Ideas to look at'),
      h('p', { class: 'small' }, 'Best 3-year performers among direct growth funds in the types you hold, and among 30 large Indian shares. Free public data, built on your phone. Not a recommendation.'),
      h('div', { class: 'row', style: { margin: '8px 0' } }, h('button', { class: 'btn', disabled: !!perf.busy, onclick: () => runPerf('ideas') }, perf.ideas ? '🔄 Find again' : 'Find ideas')),
      ...(perf.ideas ? [...Object.keys(perf.ideas.funds).flatMap(c => [h('div', { class: 'lbl' }, c + ' funds'), h('div', { class: 'list' }, perf.ideas.funds[c].map(idea))]),
        !perf.ideas.cats.length ? h('p', { class: 'small' }, 'No fund type was recognised in your holdings, so only shares are listed.') : null,
        ...(perf.ideas.stocks.length ? [h('div', { class: 'lbl' }, 'Large shares'), h('div', { class: 'list' }, perf.ideas.stocks.map(idea))] : [])] : [])]);
}

// ---------- voice entry (Expense book): speak or type a sentence, check the cards, then save ----------
function openVoice() {
  closeModal();
  const book = currentBook(), bname = book.name, accs = (book.accounts || []).filter(a => !a.isArchived), cats = (book.categories || []).filter(x => !x.isArchived);
  let lastAcc = null; try { lastAcc = +localStorage.getItem('arthik.lastacc.' + bname) || null; } catch { /* storage blocked */ }
  const ctx = { cats, accs, lastAcc }, st = { lang: (() => { try { return localStorage.getItem('arthik.voicelang') === 'hi' ? 'hi' : 'en'; } catch { return 'en'; } })(), drafts: [], how: '', busy: '', rec: null };
  const aiKey = () => priceCfg().aiKey || '';
  const ta = h('textarea', { rows: 2, 'aria-label': 'What you said', placeholder: st.lang === 'hi' ? 'जैसे: कल 300 रुपये सब्जी, कैश से' : 'e.g. spent 250 on groceries from HDFC yesterday', maxlength: 400 });
  const msg = h('div', { class: 'err', hidden: true }), info = h('div', { class: 'small voiceinfo' }), list = h('div', { class: 'vlist' }), foot = h('div', null);
  const say = (m, bad) => { msg.textContent = m || ''; msg.hidden = !m; msg.className = bad === false ? 'okbox' : 'err'; };
  const mic = h('button', { type: 'button', class: 'micbtn', 'aria-label': 'Tap and speak' }, '🎤'), micTxt = h('div', { class: 'small', style: { textAlign: 'center' } }, 'Tap and speak');
  const langRow = h('div', { class: 'chips', style: { justifyContent: 'center' } });
  const paintLang = () => langRow.replaceChildren(...[['en', 'English'], ['hi', 'हिंदी']].map(([k, l]) => h('button', { type: 'button', class: 'chip2' + (st.lang === k ? ' on' : ''), onclick: () => { st.lang = k; try { localStorage.setItem('arthik.voicelang', k); } catch { /* storage blocked */ } ta.placeholder = k === 'hi' ? 'जैसे: कल 300 रुपये सब्जी, कैश से' : 'e.g. spent 250 on groceries from HDFC yesterday'; paintLang(); } }, l)));
  paintLang();
  const stop = () => { if (st.rec) { st.rec.stop(); st.rec = null; } mic.classList.remove('on'); micTxt.textContent = 'Tap and speak'; };
  mic.onclick = () => { if (st.rec) return stop(); say(''); ta.value = ''; st.drafts = []; paint();
    mic.classList.add('on'); micTxt.textContent = 'Listening… tap to stop';
    st.rec = listen(st.lang, { onText: t => { ta.value = t; }, onEnd: t => { st.rec = null; mic.classList.remove('on'); micTxt.textContent = 'Tap and speak'; if ((t || ta.value).trim()) { ta.value = t || ta.value; understand(); } }, onError: m => { stop(); say(m, true); } }); };
  if (!canListen()) { mic.hidden = true; micTxt.textContent = 'This browser cannot listen. Type your sentence, or use the microphone on your keyboard.'; }
  const dateWhen = v => { const [y, m, dd] = v.split('-').map(Number), n = new Date(); return ymd(n) === v ? n.getTime() : new Date(y, m - 1, dd, 12).getTime(); };
  async function understand() {
    const text = ta.value.trim(); say(''); st.drafts = []; if (!text) { say('Say or type something first.', true); return paint(); }
    let d = parseRules(text, ctx); st.how = 'rules';
    if ((!d.length || !d.every(isComplete)) && aiKey()) { st.busy = 'Asking AI to understand…'; paint();
      try { const a = await parseAI(aiKey(), text, ctx); if (a.length) { d = a; st.how = 'ai'; } } catch (e) { say(e.message + ' Showing the simple reading instead.', true); } st.busy = ''; }
    st.drafts = d; if (!d.length) say('I could not find an amount. Try: "spent 250 on groceries from HDFC".', true); paint();
  }
  const sel = (opts, get, set, ph, bad) => { const e = h('select', { class: bad ? 'bad' : '', onchange: ev => { set(ev.target.value === '' ? null : +ev.target.value); paintFoot(); ev.target.className = ev.target.value === '' ? 'bad' : ''; } }, ph ? h('option', { value: '' }, ph) : null, opts.map(o => h('option', { value: String(o.localId), selected: get() === o.localId }, niceName(o.name)))); return e; };
  function card(d, i) {
    const tr = d.type === 'TRANSFER';
    return h('div', { class: 'vcard' },
      h('div', { class: 'vrow' }, h('select', { 'aria-label': 'Type', onchange: e => { d.type = e.target.value; paint(); } }, [['EXPENSE', 'Expense'], ['INCOME', 'Income'], ['TRANSFER', 'Transfer']].map(([k, l]) => h('option', { value: k, selected: d.type === k }, l))),
        h('input', { type: 'text', inputmode: 'decimal', class: 'vamt', value: String(d.amount || ''), 'aria-label': 'Amount', oninput: e => { d.amount = Math.round(parseFloat(String(e.target.value).replace(/,/g, '')) * 100) / 100 || 0; paintFoot(); } }),
        h('button', { type: 'button', class: 'x', 'aria-label': 'Remove this entry', onclick: () => { st.drafts.splice(i, 1); paint(); } }, '×')),
      h('div', { class: 'vrow' }, tr ? null : sel(cats, () => d.cat, v => { d.cat = v; }, 'Choose category', d.cat == null),
        sel(accs, () => d.acc, v => { d.acc = v; d.accGuess = false; }, null, false), tr ? sel(accs.filter(a => a.localId !== d.acc), () => d.to, v => { d.to = v; }, 'To account', d.to == null) : null),
      h('div', { class: 'vrow' }, h('input', { type: 'date', value: d.date, 'aria-label': 'Date', onchange: e => { d.date = e.target.value; paintFoot(); } }), h('input', { type: 'text', value: d.note || '', maxlength: 120, placeholder: 'Comment (optional)', 'aria-label': 'Comment', oninput: e => { d.note = e.target.value; } })),
      d.accGuess ? h('div', { class: 'small' }, 'No account was said, so your usual one is used. Change it if needed.') : null);
  }
  const save = h('button', { type: 'button', class: 'btn primary big' }, 'Save');
  function paintFoot() { const n = st.drafts.length, ok = n && st.drafts.every(isComplete); save.disabled = !ok || !!st.busy; save.textContent = n > 1 ? 'Save ' + n + ' entries' : 'Save entry'; foot.hidden = !n; }
  function paint() { list.replaceChildren(...st.drafts.map(card)); info.textContent = st.busy || (st.drafts.length ? (st.how === 'ai' ? 'Understood with AI. Please check every card.' : 'Please check every card before saving.') : ''); paintFoot(); }
  foot.append(save);
  save.onclick = async () => {
    const dr = st.drafts.filter(isComplete); if (!dr.length || dr.length !== st.drafts.length) return say('Fill the red boxes first.', true);
    save.disabled = true; save.textContent = 'Saving…'; say('');
    try {
      await mutate(d => { const b = findBook(d, bname); if (!b) throw new Error('This book was not found any more.'); b.transactions = b.transactions || []; let id = b.transactions.reduce((mx, x) => Math.max(mx, x.localId || 0), 0);
        dr.forEach(x => { const tr = x.type === 'TRANSFER'; b.transactions.push({ localId: ++id, type: x.type, amount: x.amount, accountLocalId: x.acc, toAccountLocalId: tr ? x.to : null, categoryLocalId: tr ? null : x.cat, note: String(x.note || '').trim() || null, occurredAt: dateWhen(x.date), settle: null }); }); });
      const last = dr[dr.length - 1]; try { localStorage.setItem('arthik.lastacc.' + bname, String(last.acc)); if (last.cat != null) localStorage.setItem('arthik.lastcat.' + bname, String(last.cat)); } catch { /* storage blocked */ }
      closeModal(); toast(dr.length > 1 ? dr.length + ' entries saved ✓' : 'Entry saved ✓'); route();
    } catch (e) { say(e.message + ' Nothing was saved. You can try again.', true); paintFoot(); save.textContent = dr.length > 1 ? 'Save ' + dr.length + ' entries' : 'Save entry'; }
  };
  const go = h('button', { type: 'button', class: 'btn', onclick: () => { stop(); understand(); } }, 'Understand');
  const sheet = h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Speak an entry' },
    h('div', { class: 'sheethead' }, h('h2', null, 'Speak an entry'), h('button', { class: 'x', 'aria-label': 'Close', onclick: () => { stop(); closeModal(); } }, '×')),
    langRow, h('div', { style: { textAlign: 'center', margin: '10px 0' } }, mic, micTxt), ta, h('div', { class: 'row', style: { margin: '8px 0' } }, go), msg, info, list, foot,
    h('p', { class: 'small' }, 'Nothing is saved until you press Save. Words like "kal" can mean yesterday or tomorrow, so check the date. ' + (aiKey() ? 'AI is used when the simple reading is not enough (only your sentence and your category and account names are sent).' : 'For long or mixed Hindi-English sentences you can add a free Gemini key in Price settings (optional).')));
  const ov = h('div', { class: 'overlay', onclick: e => { if (e.target === ov) { stop(); closeModal(); } } }, sheet);
  ov.addEventListener('keydown', e => { if (e.key === 'Escape') { stop(); closeModal(); } });
  document.body.append(ov); paint(); paintFoot();
}

function pageGoals() {
  const c = computed();
  return h('div', null, bookHeader('Goals', 'Progress'),
    canEdit() ? h('button', { class: 'btn primary', style: { margin: '0 0 12px' }, onclick: () => openWealth('goal', null) }, '+ Add goal') : null,
    c.goals.length ? h('div', { class: 'list' }, c.goals.map(g => h('div', { class: 'item clk', role: 'button', tabindex: 0, onclick: () => openGoalDetail(g), onkeydown: e => { if (e.key === 'Enter') openGoalDetail(g); } },
      h('div', { class: 'irow' }, h('div', { class: 'iname' }, g.name), h('div', { class: 'ival' }, g.pct.toFixed(0) + '%' + (g.pct >= 100 ? ' ✓' : ''))),
      h('div', { class: 'bar', role: 'progressbar', 'aria-valuenow': g.pct.toFixed(0), 'aria-valuemin': 0, 'aria-valuemax': 100 }, h('span', { style: { width: Math.min(100, g.pct) + '%' } })),
      h('div', { class: 'iline' }, `${money(g.current)} of ${money(g.target)}${g.targetDate ? ' · by ' + fmtDate(g.targetDate) : ''}`),
      g.linked.length ? h('div', { class: 'isub' }, g.linked.length + (g.linked.length > 1 ? ' linked items' : ' linked item') + ' · tap to see') : null))) : h('p', null, 'No goals yet.'));
}
function openGoalDetail(g) {
  sheetForm(g.name, api => h('div', null,
    h('div', { class: 'irow' }, h('div', { class: 'lbl' }, 'Progress'), h('b', null, g.pct.toFixed(0) + '%' + (g.pct >= 100 ? ' ✓' : ''))),
    h('div', { class: 'bar' }, h('span', { style: { width: Math.min(100, g.pct) + '%' } })),
    h('div', { class: 'iline' }, `${money(g.current)} of ${money(g.target)}${g.targetDate ? ' · by ' + fmtDate(g.targetDate) : ''}`),
    h('div', { class: 'flbl', style: { marginTop: '14px' } }, 'Linked items'),
    g.linked.length ? h('div', { class: 'erows' }, g.linked.map(l => h('div', { class: 'erow' }, h('span', null, `${l.name} · ${l.cat}` + (l.excluded ? ' (not counted: Net Worth switch is off)' : '')), h('b', null, money(l.value)))))
      : h('p', { class: 'small' }, 'Nothing linked yet. Pick this goal when you add an asset, or tick items in Edit goal.'),
    canEdit() ? h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn primary big', onclick: () => { api.close(); openWealth('goal', { src: g.src }); } }, 'Edit goal')) : null));
}

function pageRent() {
  const c = computed();
  return h('div', null, bookHeader('Rent receivable', 'Tracking only — not in Net Worth'),
    canEdit() ? h('button', { class: 'btn primary', style: { margin: '0 0 12px' }, onclick: () => openWealth('rent', null) }, '+ Add rented property') : null,
    c.rent.length > 1 ? sortBar() : null,
    c.rent.length ? h('div', { class: 'list' }, sortItems(c.rent.map(r => ({ src: r, name: r.propertyName, value: r.monthlyRent }))).map(x => x.src).map(r => {
      const pays = (r.payments || []).filter(p => p.entryType === 'RENT').sort((a, b) => b.receivedDate - a.receivedDate);
      return h('div', { class: 'item' + (canEdit() ? ' clk' : ''), role: canEdit() ? 'button' : null, tabindex: canEdit() ? 0 : null, onclick: canEdit() ? () => openWealth('rent', { src: r }) : null }, h('div', { class: 'irow' }, h('div', { class: 'iname' }, r.propertyName), h('div', { class: 'ival' }, money(r.monthlyRent) + '/mo')),
        h('div', { class: 'isub' }, [r.tenantName, r.tenantPhone].filter(Boolean).join(' · ')),
        h('div', { class: 'iline' }, `Shift date ${fmtDate(r.startDate)} · security deposit ${money(r.securityDeposit)}`),
        pays.length ? h('div', { class: 'isub' }, `Last received ${fmtDate(pays[0].receivedDate)} · ${money(pays[0].amount)}` + (pays.length > 1 ? ` · ${pays.length} in all (tap to see)` : '')) : h('div', { class: 'isub' }, 'Nothing received yet'));
    })) : h('p', null, 'No rented properties.'));
}


// ---------- Expense book pages ----------
const dayLabel = (ts) => new Date(ts).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
const PALETTE = ['#3B82F6', '#F59E0B', '#14B8A6', '#EC4899', '#8B5CF6', '#10B981', '#F97316', '#0EA5E9', '#EF4444', '#6366F1', '#EAB308', '#22C55E'];
const TYPE = { INCOME: { label: 'Income', cls: 'up', sign: '+' }, EXPENSE: { label: 'Expense', cls: 'down', sign: '−' }, TRANSFER: { label: 'Transfer', cls: 'blue', sign: '' } };
// Each category gets its own colour: the one saved in the app, unless several categories share the same one
// (the default), in which case they are told apart with a palette.
function catColors(c) {
  if (c._cc) return c._cc;
  const cats = Object.values(c.cat), parsed = {}, count = {};
  cats.forEach(x => { const m = typeof x.colorHex === 'string' && x.colorHex.trim().match(/^#?([0-9a-f]{6}|[0-9a-f]{8})$/i);
    const col = m ? '#' + (m[1].length === 8 ? m[1].slice(2) : m[1]).toUpperCase() : null; parsed[x.localId] = col; if (col) count[col] = (count[col] || 0) + 1; });
  const out = {}; cats.forEach((x, i) => { const col = parsed[x.localId]; out[x.localId] = col && count[col] === 1 ? col : PALETTE[i % PALETTE.length]; });
  return (c._cc = out);
}
const CAT_PIC = [[/groc|vegetab|fruit|milk|kirana|supermarket/i, '🛒'], [/fuel|petrol|diesel|cng/i, '⛽'], [/din|food|restaurant|eat|swiggy|zomato|cafe|snack|lunch|dinner/i, '🍽️'], [/rent|home|house|maintenance|society/i, '🏠'], [/electric|water|gas|bill|utilit|wifi|internet|broadband/i, '💡'],
  [/car|bike|auto|cab|taxi|transport|travel|metro|bus|train|toll|parking/i, '🚗'], [/health|medic|doctor|pharm|hospital|gym|fitness/i, '💊'], [/movie|entertain|netflix|ott|music|game|fun/i, '🎬'], [/shop|cloth|apparel|fashion|amazon|flipkart/i, '🛍️'], [/flight|trip|holiday|vacation|hotel/i, '✈️'],
  [/school|educat|fees|course|book|tuition/i, '🎓'], [/salary|income|bonus|pay\b|wage/i, '💼'], [/gift|donat|charity|festival/i, '🎁'], [/phone|mobile|recharge|dth/i, '📱'], [/insur|premium|emi|loan|invest|sip|saving/i, '🏦'], [/interest|dividend|refund|cashback/i, '💰']];
const catPic = (name, type) => { const m = CAT_PIC.find(([re]) => re.test(name || '')); return m ? m[1] : type === 'TRANSFER' ? '🔁' : type === 'INCOME' ? '💰' : '🧾'; };
function txRow(t, c) {
  const a = c.acc[t.accountLocalId], to = c.acc[t.toAccountLocalId], cat = c.cat[t.categoryLocalId], ty = TYPE[t.type] || TYPE.EXPENSE;
  const mode = t.type !== 'TRANSFER' && a ? ` (${a.name})` : '';
  const title = t.type === 'TRANSFER' ? `${a ? a.name : '?'} → ${to ? to.name : '?'}${t.note ? ' · ' + t.note : ''}` : (cat ? cat.name : 'Uncategorised') + (t.note ? ' · ' + t.note : '') + mode;
  const dot = t.type === 'TRANSFER' ? 'var(--pri)' : (cat ? catColors(c)[cat.localId] : 'var(--line2)');
  const ed = canEdit() && !t.__ro;
  const el = h('div', { class: 'tx soft' + (ed ? ' clk' : ''), style: { '--tc': dot }, role: ed ? 'button' : null, tabindex: ed ? 0 : null, onclick: ed ? () => openEntry(t) : null, onkeydown: ed ? e => { if (e.key === 'Enter') openEntry(t); } : null },
    h('span', { class: 'txpic', 'aria-hidden': 'true' }, catPic(cat && cat.name, t.type)),
    h('div', { class: 'txm' }, h('div', { class: 'txt' }, title, h('span', { class: 'ttag ' + ty.cls }, ty.label), t.settle ? h('span', { class: 'ttag ' + (t.settle.paid ? '' : t.settle.kind === 'I_OWE' ? 'down' : 'blue') }, (t.settle.kind === 'I_OWE' ? 'I owe ' : 'Owed by ') + t.settle.person + (t.settle.paid ? ' · settled' : '')) : null), h('div', { class: 'isub' }, dayLabel(t.occurredAt))),
    h('div', { class: 'txa ' + ty.cls }, ty.sign + money(t.amount)));
  if (S.space === 'shared' && t.addedBy) { const m = el.querySelector('.txm'); if (m) m.append(h('div', { class: 'small' }, 'Added by ' + t.addedBy)); }
  return el;
}

const sentence = x => { const t = String(x || '').replace(/_/g, ' ').trim().toLowerCase(); return t.charAt(0).toUpperCase() + t.slice(1); };
const niceName = x => { const t = String(x || '').trim(); return t && t === t.toLowerCase() ? t.charAt(0).toUpperCase() + t.slice(1) : t; };
const accType = a => { const ty = sentence(a.type); return ty && ty.replace(/\s/g, '').toLowerCase() !== String(a.name || '').replace(/\s/g, '').toLowerCase() ? ty : ''; };

// ---------- small helpers: backup age, install hint, due pills ----------
function backupBanner() {
  if (canEdit() && S.space !== 'shared') {   // nudge: no full backup downloaded for 14 days (or never)
    const last = S.data && (S.data.lastBackupAt || 0); let snooze = 0; try { snooze = +localStorage.getItem('arthik.backupsnooze') || 0; } catch {}
    const days = last ? Math.floor((Date.now() - last) / 86400000) : null;
    if ((last && days < 14) || Date.now() < snooze || !S.data || !activeBooks(S.data).length) return null;
    return h('div', { class: 'fresh old' }, h('span', null, '⚠ ' + (last ? `Your last backup was ${days} days ago.` : 'You have not downloaded a backup yet.') + ' Your data lives only in Dropbox, so a copy on your device is a good idea. '),
      h('button', { class: 'btn', type: 'button', onclick: openBackup }, 'Download backup'), h('button', { class: 'link', type: 'button', onclick: () => { try { localStorage.setItem('arthik.backupsnooze', String(Date.now() + 3 * 86400000)); } catch {} route(); } }, 'Remind me in 3 days'));
  }
  const t = S.data && S.data.exportedAt; if (!t) return null;   // when editing is on, the web file is the live copy
  const days = Math.floor((Date.now() - t) / 86400000);
  const old = days >= 14;
  return h('div', { class: 'fresh' + (old ? ' old' : '') }, old ? '⚠ ' : '', `Data from your backup of ${fmtDate(t)}` + (days <= 0 ? ' (today)' : ` (${days} day${days === 1 ? '' : 's'} old)`) + (old ? '. Take a fresh backup on your Android phone and use Settings › Replace from a backup file.' : ''));
}
function installHint() {
  try {
    const ua = navigator.userAgent, ios = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const standalone = window.navigator.standalone || matchMedia('(display-mode: standalone)').matches;
    if (!ios || standalone || localStorage.getItem('arthik.hint') === '1') return null;
    return h('div', { class: 'note hint' }, h('b', null, 'Tip: '), 'tap the Share button in Safari, then “Add to Home Screen”. Arthik then opens like a normal app, without the browser bars. ',
      h('button', { class: 'link', onclick: e => { try { localStorage.setItem('arthik.hint', '1'); } catch {} e.target.closest('.hint').remove(); } }, 'Got it'));
  } catch { return null; }
}
function duePill(a, c) {
  if (a.type !== 'CREDIT_CARD') return null;
  const rules = (c.rulesAll || []).filter(r => !r.isPaused && (r.accountLocalId === a.localId || r.toAccountLocalId === a.localId)).sort((x, y) => x.nextRunAt - y.nextRunAt);
  const r = rules[0]; if (!r) return null;
  const sod = new Date(); sod.setHours(0, 0, 0, 0);
  const days = Math.round((new Date(r.nextRunAt).setHours(0, 0, 0, 0) - sod.getTime()) / 86400000);
  const txt = days < 0 ? `Overdue by ${-days} day${days === -1 ? '' : 's'}` : days === 0 ? 'Due today' : `Due in ${days} day${days === 1 ? '' : 's'}`;
  return h('div', { class: 'pill ' + (days < 0 ? 'bad' : days <= 3 ? 'warn' : 'ok') }, txt, ' · ', money(r.amount));
}
const monthLabel = (off) => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth() + off, 1).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }); };

// ---------- editing: safe saving ----------
const canEdit = () => !!(S.data && S.enc && S.pw && !S.offline && cl().isSignedIn());
let saving = false;
// Applies fn to the data and saves it. If the file in Dropbox changed on another device meanwhile,
// it re-reads the newest file, applies the same change again on top of it, and retries - nothing is overwritten.
const NO_STAMP = new Set(['accounts', 'categories', 'budgets', 'recurringRules', 'netWorthSnapshots', 'people', 'rateHistory']);
function stampAdded(d) {   // in a shared space every new entry / item remembers who added it
  if (S.space !== 'shared') return; const who = sharedCfg().name || 'Someone';
  for (const b of d.books || []) for (const [k, v] of Object.entries(b)) if (Array.isArray(v) && !NO_STAMP.has(k)) for (const x of v) if (x && typeof x === 'object' && !Array.isArray(x) && !x.addedBy) x.addedBy = who;
}
async function mutate(fn) {
  if (saving) throw new Error('Another save is still running. Try again in a moment.');
  saving = true;
  let base = JSON.stringify(S.data);   // the last copy we know is saved; used to undo if saving fails
  try {
    for (let i = 0; i < 4; i++) {
      fn(S.data); stampAdded(S.data);
      const text = carryRecovery(await encrypt(JSON.stringify(S.data), S.pw), S.enc);
      try {
        const r = await cl().upload(text, S.rev);
        S.enc = text; S.rev = r.rev; S.modified = r.modified; cacheSave(); view.cache = null; return;
      } catch (e) {
        if (e.message !== 'CONFLICT') throw e;
        const f = await cl().download(); if (!f) throw new Error('The file was removed from Dropbox. Nothing was saved.');
        const d = await decrypt(f.text, S.pw);
        if (!d.ok) throw new Error('The password was changed on another device. Lock and unlock with the new password. Nothing was saved.');
        S.data = JSON.parse(d.text); S.enc = f.text; S.rev = f.rev; S.modified = f.modified; base = d.text; view.cache = null;
      }
    }
    throw new Error('The file keeps changing on another device. Try again.');
  } catch (e) { S.data = JSON.parse(base); view.cache = null; throw e; }
  finally { saving = false; }
}
const findBook = (d, name) => activeBooks(d).find(b => b.name === name && b.bookType === 'EXPENSE');

// ---------- offline: new entries wait on this device and upload later (Expense and Trip books only) ----------
// Only NEW entries can be queued (they cannot clash with other devices). Edits and deletes need a connection.
// The waiting list is stored encrypted with your data password. Every entry has its own id, so it is never added twice.
S.queue = []; S.qfail = [];
const QKEY = () => 'arthik.q.' + S.sid;
function isNetErr(e) { return e instanceof TypeError || /failed to fetch|load failed|networkerror|network request failed|could not reach/i.test((e && e.message) || ''); }
function applyOp(d, op) {
  if (op.type === 'exp.entry') {
    const b = findBook(d, op.book); if (!b) throw new Error('The book “' + op.book + '” was not found any more.');
    b.transactions = b.transactions || []; if (b.transactions.some(x => x.uid && x.uid === op.rec.uid)) return;
    b.transactions.push({ localId: b.transactions.reduce((mx, x) => Math.max(mx, x.localId || 0), 0) + 1, ...op.rec });
  } else tripApply(d, op);
}
async function qPersist() { try { if (!S.queue.length) localStorage.removeItem(QKEY()); else localStorage.setItem(QKEY(), await encrypt(JSON.stringify(S.queue), S.pw)); } catch {} }
async function qRestore() {
  S.queue = []; S.qfail = [];
  try { const t = localStorage.getItem(QKEY()); if (t) { const r = await decrypt(t, S.pw); if (r.ok) S.queue = JSON.parse(r.text); } } catch {}
  for (const op of S.queue) { try { applyOp(S.data, op); } catch {} }
}
const queueable = () => { const b = S.data && currentBook(); return !!b && (b.bookType === 'EXPENSE' || b.bookType === 'TRIP'); };
const canAddNew = () => canEdit() || (S.offline && !!S.data && !!S.pw && queueable());
async function submitOp(op) {
  if (!S.offline) { try { await mutate(d => applyOp(d, op)); return 'saved'; } catch (e) { if (!isNetErr(e)) throw e; } }
  if (!S.data || !S.pw) throw new Error('Unlock first.');
  applyOp(S.data, op);
  S.queue.push(op); await qPersist(); view.cache = null; return 'queued';
}
let flushing = false;
async function flushQueue(manual) {
  if (flushing || !S.queue.length || !S.pw || !S.data) return; flushing = true; let sent = 0;
  try {
    if (S.offline) {
      const f = await cl().download(); if (!f) throw new Error('The file was not found in Dropbox.');
      const d = await decrypt(f.text, S.pw); if (!d.ok) throw new Error('The password was changed on another device. Lock and unlock with the new password. Your entries are still kept on this phone.');
      S.data = JSON.parse(d.text); S.enc = f.text; S.rev = f.rev; S.modified = f.modified; S.offline = false; cacheSave(); view.cache = null;
    }
    while (S.queue.length) {
      const op = S.queue[0];
      try { await mutate(d => applyOp(d, op)); sent++; } catch (e) { if (isNetErr(e) || /still running/.test(e.message)) throw e; S.qfail.push({ op, msg: e.message }); }
      S.queue.shift(); await qPersist();
    }
    if (sent) toast(sent + (sent === 1 ? ' entry' : ' entries') + ' uploaded ✓');
  } catch (e) { if (manual) toast(isNetErr(e) ? 'Still no connection. Your entries are safe on this phone.' : e.message, true); }
  finally { flushing = false; view.cache = null; if (S.data) route(); }
}
addEventListener('online', () => { if (S.data && S.queue.length) flushQueue(); });
setInterval(() => { if (S.data && S.queue.length && navigator.onLine !== false) flushQueue(); }, 60000);
function queueBanner() {
  if (!S.data || !queueable()) return null;
  const parts = [];
  if (S.offline) parts.push(h('div', { class: 'note' }, 'You are offline. New entries are kept on this phone and uploaded when you are back online.'));
  if (S.queue.length) parts.push(h('div', { class: 'note qbar' }, h('span', null, '⏳ ' + S.queue.length + (S.queue.length === 1 ? ' entry' : ' entries') + ' waiting to upload'), h('button', { type: 'button', class: 'btn', onclick: () => flushQueue(true) }, 'Upload now')));
  S.qfail.forEach((f, i) => parts.push(h('div', { class: 'note bad' }, 'One waiting entry could not be added: ' + f.msg, h('button', { type: 'button', class: 'btn', onclick: () => { S.qfail.splice(i, 1); route(); } }, 'OK'))));
  return parts.length ? h('div', null, parts) : null;
}

let toastT = null;
function toast(msg, bad) {
  document.querySelectorAll('.toast').forEach(x => x.remove());
  const t = h('div', { class: 'toast' + (bad ? ' bad' : ''), role: 'status' }, msg); document.body.append(t);
  clearTimeout(toastT); toastT = setTimeout(() => t.remove(), bad ? 6000 : 2500);
}
function closeModal() { document.querySelectorAll('.overlay').forEach(x => x.remove()); }
const dstr = ts => { const d = new Date(ts); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };

function openEntry(t) {
  closeModal();
  const book = currentBook(), bname = book.name, c = computed();
  const isEdit = !!t;
  const accs = (book.accounts || []).filter(a => !a.isArchived || (t && (t.accountLocalId === a.localId || t.toAccountLocalId === a.localId)));
  const cats = (book.categories || []).filter(x => !x.isArchived || (t && t.categoryLocalId === x.localId));
  let lastAcc = null; try { lastAcc = +localStorage.getItem('arthik.lastacc.' + bname) || null; } catch {}
  const st = {
    type: t ? t.type : 'EXPENSE', cat: t ? t.categoryLocalId : (() => { try { const k = +localStorage.getItem('arthik.lastcat.' + bname); return cats.some(x => x.localId === k) ? k : null; } catch { return null; } })(),
    acc: t ? t.accountLocalId : ((accs.find(a => a.localId === lastAcc) || accs.find(a => a.isDefault) || accs[0] || {}).localId),
    to: t ? t.toAccountLocalId : null,
  };
  const amount = h('input', { type: 'text', inputmode: 'decimal', class: 'amt', placeholder: '0', value: t ? String(t.amount) : '', 'aria-label': 'Amount', autocomplete: 'off' });
  const date = h('input', { type: 'date', value: dstr(t ? t.occurredAt : Date.now()), max: dstr(Date.now() + 86400000 * 366), 'aria-label': 'Date' });
  const note = h('input', { type: 'text', value: (t && t.note) || '', placeholder: 'Comment (optional)', maxlength: 120, 'aria-label': 'Comment' });
  const msg = h('div', { class: 'err', hidden: true });
  const stl = { kind: t && t.settle ? t.settle.kind : '', person: t && t.settle ? t.settle.person : '' };
  const people = [...new Set((book.transactions || []).map(x => x.settle && x.settle.person).filter(Boolean))];
  const rcv = { on: false, acc: t ? t.accountLocalId : null }, rcvBox = h('div', null);
  const stlBox = h('div', null), person = h('input', { type: 'text', 'aria-label': 'Person', placeholder: 'Whose money? e.g. Ankit', value: stl.person, list: 'ppl', autocomplete: 'off', maxlength: 40, oninput: e => { stl.person = e.target.value; } });
  const stlPaint = () => { const ex = st.type === 'EXPENSE'; stlBox.hidden = !ex; if (!ex) return;
    const paidInfo = t && t.settle && t.settle.paid ? h('div', { class: 'small' }, 'Marked paid on ' + fmtDate(t.settle.paidAt) + '. ' + (t.settle.receivedTxId ? 'The money received was recorded as an Income entry.' : 'No accounting entry was made.')) : null;
    stlBox.replaceChildren(h('div', { class: 'flbl' }, 'Settle with someone? (optional)'),
      chipRow([['', 'No'], ['OWED_TO_ME', 'Owed to me (I paid for them)'], ['I_OWE', 'I owe (they paid for me)']], () => stl.kind, v => { stl.kind = v; stlPaint(); }),
      stl.kind ? h('div', null, h('div', { class: 'flbl' }, stl.kind === 'I_OWE' ? 'Who paid for you?' : 'Who do they owe?'), person, h('datalist', { id: 'ppl' }, people.map(p => h('option', { value: p }))),
        h('div', { class: 'small' }, stl.kind === 'I_OWE' ? 'This entry reduces your account now. When you pay them back, press "Mark as paid": no second entry is made.' : 'This entry reduces your account now. When they pay you back, press "Mark as paid": no second entry is made.')) : null, paidInfo); };
  const typeBox = h('div', { class: 'seg', role: 'tablist' }), catBox = h('div', null), accBox = h('div', null), toBox = h('div', null);
  const chips = (list, key, box, label, extra) => { box.replaceChildren(h('div', { class: 'flbl' }, label), h('div', { class: 'chips' }, list.map(x => {
    const id = x.localId, on = st[key] === id, col = extra ? extra(x) : null;
    return h('button', { type: 'button', class: 'chip2' + (on ? ' on' : ''), style: on && col ? { background: col, borderColor: col } : null, onclick: () => { st[key] = id; paint(); } },
      col ? h('span', { class: 'sw', style: { background: on ? '#fff' : col } }) : null, key === 'cat' ? x.name : niceName(x.name)); }))); };
  function paint() {
    typeBox.replaceChildren(...[['EXPENSE', 'Expense'], ['INCOME', 'Income'], ['TRANSFER', 'Transfer']].map(([k, l]) =>
      h('button', { type: 'button', class: 'segb ' + TYPE[k].cls + (st.type === k ? ' on' : ''), onclick: () => { st.type = k; paint(); } }, l)));
    const tr = st.type === 'TRANSFER';
    catBox.hidden = tr; if (!tr) chips(cats, 'cat', catBox, 'Category', x => catColors(c)[x.localId]);
    chips(accs, 'acc', accBox, tr ? 'From account' : 'Account (cash, bank, card…)');
    toBox.hidden = !tr; if (tr) chips(accs.filter(a => a.localId !== st.acc), 'to', toBox, 'To account');
    stlPaint();
  }
  const save = h('button', { type: 'button', class: 'btn primary big' }, isEdit ? 'Save changes' : 'Save entry');
  const fail = m => { msg.textContent = m; msg.hidden = false; };
  save.onclick = async () => {
    msg.hidden = true;
    const amt = Math.round(parseFloat(String(amount.value).replace(/,/g, '')) * 100) / 100;
    if (!(amt > 0)) return fail('Enter an amount greater than zero.');
    if (st.acc == null) return fail('Choose an account.');
    const tr = st.type === 'TRANSFER';
    if (tr && (st.to == null || st.to === st.acc)) return fail('Choose a different account to transfer to.');
    if (!tr && st.cat == null) return fail('Choose a category.');
    if (!date.value) return fail('Choose a date.');
    const [y, m, dd] = date.value.split('-').map(Number), now = new Date();
    const same = isEdit && dstr(t.occurredAt) === date.value;
    const when = same ? t.occurredAt : (dstr(now) === date.value ? now.getTime() : new Date(y, m - 1, dd, 12).getTime());
    const who = String(stl.person || '').trim().replace(/\s+/g, ' ');
    if (st.type === 'EXPENSE' && stl.kind && !who) return fail('Type the name of the person.');
    const rec = { type: st.type, amount: amt, accountLocalId: st.acc, toAccountLocalId: tr ? st.to : null, categoryLocalId: tr ? null : st.cat, note: note.value.trim() || null, occurredAt: when };
    const keepPaid = t && t.settle && t.settle.kind === stl.kind;
    rec.settle = st.type === 'EXPENSE' && stl.kind ? { kind: stl.kind, person: who, paid: keepPaid ? !!t.settle.paid : false, paidAt: keepPaid ? t.settle.paidAt : null } : null;
    save.disabled = true; save.textContent = 'Saving…';
    try {
      let queued = false;
      if (isEdit) await mutate(d => {
        const b = findBook(d, bname); if (!b) throw new Error('This book was not found any more.');
        b.transactions = b.transactions || [];
        const i = b.transactions.findIndex(x => x.localId === t.localId); if (i < 0) throw new Error('This entry was deleted on another device. Nothing was changed.'); b.transactions[i] = { ...b.transactions[i], ...rec };
      });
      else queued = (await submitOp({ type: 'exp.entry', book: bname, rec: { uid: newUid(), ...rec } })) === 'queued';
      try { localStorage.setItem('arthik.lastacc.' + bname, String(st.acc)); } catch {}
      try { if (st.cat != null) localStorage.setItem('arthik.lastcat.' + bname, String(st.cat)); } catch {}
      closeModal(); toast(queued ? 'No connection. Saved on this phone; it uploads when you are online.' : isEdit ? 'Changes saved ✓' : 'Entry saved ✓'); route();
    } catch (e) { fail(e.message + ' Your entry was NOT saved. You can try again.'); save.disabled = false; save.textContent = isEdit ? 'Save changes' : 'Save entry'; }
  };
  const del = isEdit ? h('button', { type: 'button', class: 'btn danger', onclick: async () => {
    if (!confirm('Delete this entry? You can bring it back from Settings > Recently deleted.')) return;
    del.disabled = true;
    try { await mutate(d => { const b = findBook(d, bname); if (!b) return; const x = (b.transactions || []).find(y => y.localId === t.localId); if (x) { x.isDeleted = true; x.deletedAt = Date.now(); } }); closeModal(); toast('Entry deleted · restore it from Settings'); route(); }
    catch (e) { fail(e.message + ' Nothing was deleted.'); del.disabled = false; }
  } }, 'Delete') : null;
  const paintRcv = () => {
    if (!(isEdit && t.settle && t.settle.kind === 'OWED_TO_ME' && !t.settle.paid)) return;
    rcvBox.replaceChildren(toggleRow('Also record the money received (adds an Income entry)', () => rcv.on, v => { rcv.on = v; paintRcv(); }),
      rcv.on ? h('div', null, h('div', { class: 'flbl' }, 'Received into'), h('div', { class: 'chips' }, accs.filter(a => !a.isArchived).map(a => h('button', { type: 'button', class: 'chip2' + (rcv.acc === a.localId ? ' on' : ''), onclick: () => { rcv.acc = a.localId; paintRcv(); } }, niceName(a.name)))),
        h('div', { class: 'small' }, 'Off by default. If you leave it off, only the tile is marked paid and your balance does not change.')) : null);
  };
  paintRcv();
  const paidBtn = isEdit && t.settle ? h('button', { type: 'button', class: 'btn' + (t.settle.paid ? '' : ' primary') }, t.settle.paid ? 'Mark as not paid' : 'Mark as paid') : null;
  if (paidBtn) paidBtn.onclick = async () => { paidBtn.disabled = true; try { await mutate(d => { const b = findBook(d, bname); const x = b && (b.transactions || []).find(y => y.localId === t.localId); if (!x || !x.settle) throw new Error('This entry was changed on another device.'); if (x.settle.paid) { const r = x.settle.receivedTxId && b.transactions.find(y => y.localId === x.settle.receivedTxId); if (r) { r.isDeleted = true; r.deletedAt = Date.now(); } x.settle = { ...x.settle, paid: false, paidAt: null, receivedTxId: null }; }
        else { let rid = null; if (rcv.on && x.settle.kind === 'OWED_TO_ME') { rid = b.transactions.reduce((mx, y) => Math.max(mx, y.localId || 0), 0) + 1; b.transactions.push({ localId: rid, type: 'INCOME', amount: x.amount, accountLocalId: rcv.acc != null ? rcv.acc : x.accountLocalId, toAccountLocalId: null, categoryLocalId: x.categoryLocalId, note: 'Received from ' + x.settle.person, occurredAt: Date.now() }); } x.settle = { ...x.settle, paid: true, paidAt: Date.now(), receivedTxId: rid }; } }); closeModal(); toast(t.settle.paid ? 'Marked as not paid' : 'Marked as paid ✓ (no new entry made)'); route(); } catch (e) { fail(e.message + ' Nothing was changed.'); paidBtn.disabled = false; } };
  const sheet = h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': isEdit ? 'Edit entry' : 'Add entry' },
    h('div', { class: 'sheethead' }, h('h2', null, isEdit ? 'Edit entry' : 'Add entry'), h('button', { class: 'x', 'aria-label': 'Close', onclick: closeModal }, '×')),
    typeBox, h('div', { class: 'flbl' }, 'Amount'), amount, catBox, accBox, toBox, stlBox, rcvBox,
    h('div', { class: 'two' }, h('div', null, h('div', { class: 'flbl' }, 'Date'), date), h('div', null, h('div', { class: 'flbl' }, 'Comment'), note)),
    msg, h('div', { class: 'actions' }, save, paidBtn, del));
  const ov = h('div', { class: 'overlay', onclick: e => { if (e.target === ov) closeModal(); } }, sheet);
  ov.addEventListener('keydown', e => { if (e.key === 'Escape' && !document.querySelector('.overlay.picker')) closeModal(); if (e.key === 'Enter' && e.target.tagName === 'INPUT') save.click(); });
  document.body.append(ov); paint(); setTimeout(() => amount.focus(), 50);
}

// ---------- editing: accounts, categories, budgets ----------
const ACC_TYPES = [['BANK', 'Bank'], ['CASH', 'Cash'], ['CREDIT_CARD', 'Credit card'], ['PLUXEE', 'Pluxee']];
const nextId = list => (list || []).reduce((m, x) => Math.max(m, x.localId || 0), 0) + 1;
// Runs fn(book) on the current Expense book (found again by name after any reload) and saves safely.
const mutateBook = fn => { const name = currentBook().name; return mutate(d => { const b = findBook(d, name); if (!b) throw new Error('This book was not found any more.'); fn(b); }); };
// A simple bottom-sheet form. build(api) returns the body nodes; api.fail(msg), api.busy(btn, label, promiseFn)
function sheetForm(title, build) {
  closeModal();
  const msg = h('div', { class: 'err', hidden: true });
  const api = { fail: m => { msg.textContent = m; msg.hidden = false; }, close: closeModal,
    run: async (btn, label, fn) => { const old = btn.textContent; msg.hidden = true; btn.disabled = true; btn.textContent = label;
      try { await fn(); closeModal(); route(); return true; } catch (e) { api.fail(e.message + ' Nothing was changed.'); btn.disabled = false; btn.textContent = old; return false; } } };
  const body = build(api);
  const sheet = h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h('div', { class: 'sheethead' }, h('h2', null, title), h('button', { class: 'x', 'aria-label': 'Close', onclick: closeModal }, '×')), body, msg);
  const ov = h('div', { class: 'overlay', onclick: e => { if (e.target === ov) closeModal(); } }, sheet);
  ov.addEventListener('keydown', e => { if (e.key === 'Escape' && !document.querySelector('.overlay.picker')) closeModal(); if (e.key === 'Enter' && e.target.tagName === 'INPUT') { const sv = ov.querySelector('.btn.primary'); if (sv) sv.click(); } });
  document.body.append(ov); setTimeout(() => { const i = ov.querySelector('input[type=text]'); if (i) i.focus(); }, 50);
}
const chipRow = (opts, get, set, colorOf) => { const box = h('div', { class: 'chips' });
  const paint = () => box.replaceChildren(...opts.map(([v, l]) => { const on = get() === v; const col = colorOf ? colorOf(v) : null;
    return h('button', { type: 'button', class: 'chip2' + (on ? ' on' : ''), style: on && col ? { background: col, borderColor: col } : null, onclick: () => { set(v); paint(); } }, col ? h('span', { class: 'sw', style: { background: on ? '#fff' : col } }) : null, l); }));
  paint(); return box; };

function openAccount(a) {
  const book = currentBook(), isEdit = !!a;
  const used = isEdit && ((book.transactions || []).some(t => t.accountLocalId === a.localId || t.toAccountLocalId === a.localId) || (book.recurringRules || []).some(r => r.accountLocalId === a.localId || r.toAccountLocalId === a.localId));
  sheetForm(isEdit ? 'Edit account' : 'Add account', api => {
    const st = { type: a ? a.type : 'BANK', def: a ? !!a.isDefault : !(book.accounts || []).some(x => !x.isArchived) };
    const name = h('input', { type: 'text', value: a ? a.name : '', placeholder: 'e.g. HDFC Savings, Wallet', maxlength: 40, 'aria-label': 'Account name' });
    const defBtn = h('button', { type: 'button', class: 'chip2' }, '');
    const paintDef = () => { defBtn.className = 'chip2' + (st.def ? ' on' : ''); defBtn.textContent = st.def ? '★ Default account' : '☆ Make this the default account'; };
    defBtn.onclick = () => { st.def = !st.def; paintDef(); }; paintDef();
    const save = h('button', { type: 'button', class: 'btn primary big' }, isEdit ? 'Save changes' : 'Add account');
    save.onclick = () => {
      const nm = name.value.trim(); if (!nm) return api.fail('Enter a name for the account.');
      if ((book.accounts || []).some(x => x.localId !== (a && a.localId) && !x.isArchived && x.name.trim().toLowerCase() === nm.toLowerCase())) return api.fail('You already have an account with this name.');
      api.run(save, 'Saving…', () => mutateBook(b => {
        b.accounts = b.accounts || [];
        let acc; if (isEdit) { acc = b.accounts.find(x => x.localId === a.localId); if (!acc) throw new Error('This account was removed on another device.'); }
        else { acc = { localId: nextId(b.accounts), isDefault: false, createdAt: Date.now(), isArchived: false }; b.accounts.push(acc); }
        acc.name = nm; acc.type = st.type;
        if (st.def) { b.accounts.forEach(x => x.isDefault = false); acc.isDefault = true; } else acc.isDefault = false;
        if (!b.accounts.some(x => x.isDefault && !x.isArchived)) { const f = b.accounts.find(x => !x.isArchived); if (f) f.isDefault = true; }
      })).then(ok => ok && toast(isEdit ? 'Account saved ✓' : 'Account added ✓'));
    };
    const extra = [];
    if (isEdit) {
      const arch = h('button', { type: 'button', class: 'btn' }, a.isArchived ? 'Restore' : 'Archive');
      arch.onclick = () => {
        if (!a.isArchived && (book.accounts || []).filter(x => !x.isArchived).length < 2) return api.fail('You need at least one active account.');
        api.run(arch, 'Please wait…', () => mutateBook(b => { const acc = b.accounts.find(x => x.localId === a.localId); if (!acc) return; acc.isArchived = !acc.isArchived; if (acc.isArchived) acc.isDefault = false;
          if (!b.accounts.some(x => x.isDefault && !x.isArchived)) { const f = b.accounts.find(x => !x.isArchived); if (f) f.isDefault = true; } })).then(ok => ok && toast(a.isArchived ? 'Account restored' : 'Account archived'));
      }; extra.push(arch);
      if (!used) { const del = h('button', { type: 'button', class: 'btn danger' }, 'Delete');
        del.onclick = () => { if (!confirm('Delete this account? It has no entries, so nothing else changes.')) return;
          api.run(del, 'Deleting…', () => mutateBook(b => { b.accounts = b.accounts.filter(x => x.localId !== a.localId); if (!b.accounts.some(x => x.isDefault && !x.isArchived)) { const f = b.accounts.find(x => !x.isArchived); if (f) f.isDefault = true; } })).then(ok => ok && toast('Account deleted')); }; extra.push(del); }
    }
    return h('div', null, h('div', { class: 'flbl' }, 'Name'), name, h('div', { class: 'flbl' }, 'Type'), chipRow(ACC_TYPES, () => st.type, v => { st.type = v; }), h('div', { class: 'flbl' }, 'Default'), h('div', { class: 'chips' }, defBtn),
      isEdit && used ? h('p', { class: 'small' }, 'This account has entries, so it can be archived but not deleted. Archived accounts stay in your history.') : null,
      h('div', { class: 'actions' }, save, extra));
  });
}
function openCategory(x) {
  const book = currentBook(), isEdit = !!x, c = computed();
  const used = isEdit && ((book.transactions || []).some(t => t.categoryLocalId === x.localId) || (book.budgets || []).some(t => t.categoryLocalId === x.localId) || (book.recurringRules || []).some(t => t.categoryLocalId === x.localId));
  sheetForm(isEdit ? 'Edit category' : 'Add category', api => {
    const cur = isEdit ? (catColors(c)[x.localId] || PALETTE[0]) : PALETTE[(book.categories || []).length % PALETTE.length];
    const st = { color: cur };
    const name = h('input', { type: 'text', value: x ? x.name : '', placeholder: 'e.g. Groceries, Travel', maxlength: 30, 'aria-label': 'Category name' });
    const sw = h('div', { class: 'swatches' });
    const paintSw = () => sw.replaceChildren(...PALETTE.map(col => h('button', { type: 'button', class: 'swatch' + (st.color === col ? ' on' : ''), style: { background: col }, 'aria-label': 'Colour ' + col, onclick: () => { st.color = col; paintSw(); } })));
    paintSw();
    const save = h('button', { type: 'button', class: 'btn primary big' }, isEdit ? 'Save changes' : 'Add category');
    save.onclick = () => {
      const nm = name.value.trim(); if (!nm) return api.fail('Enter a name for the category.');
      if ((book.categories || []).some(y => y.localId !== (x && x.localId) && !y.isArchived && y.name.trim().toLowerCase() === nm.toLowerCase())) return api.fail('You already have a category with this name.');
      api.run(save, 'Saving…', () => mutateBook(b => {
        b.categories = b.categories || []; let cat;
        if (isEdit) { cat = b.categories.find(y => y.localId === x.localId); if (!cat) throw new Error('This category was removed on another device.'); }
        else { cat = { localId: nextId(b.categories), icon: 'category', isArchived: false }; b.categories.push(cat); }
        cat.name = nm; cat.colorHex = st.color;
      })).then(ok => ok && toast(isEdit ? 'Category saved ✓' : 'Category added ✓'));
    };
    const extra = [];
    if (isEdit) {
      const arch = h('button', { type: 'button', class: 'btn' }, x.isArchived ? 'Restore' : 'Archive');
      arch.onclick = () => api.run(arch, 'Please wait…', () => mutateBook(b => { const cat = b.categories.find(y => y.localId === x.localId); if (cat) cat.isArchived = !cat.isArchived; })).then(ok => ok && toast(x.isArchived ? 'Category restored' : 'Category archived'));
      extra.push(arch);
      if (!used) { const del = h('button', { type: 'button', class: 'btn danger' }, 'Delete');
        del.onclick = () => { if (!confirm('Delete this category? It has no entries or budgets, so nothing else changes.')) return;
          api.run(del, 'Deleting…', () => mutateBook(b => { b.categories = b.categories.filter(y => y.localId !== x.localId); })).then(ok => ok && toast('Category deleted')); }; extra.push(del); }
    }
    return h('div', null, h('div', { class: 'flbl' }, 'Name'), name, h('div', { class: 'flbl' }, 'Colour'), sw,
      isEdit && used ? h('p', { class: 'small' }, 'This category is used by entries or budgets, so it can be archived but not deleted. Archiving hides it from new entries; old entries keep it.') : null,
      h('div', { class: 'actions' }, save, extra));
  });
}
function openBudget(cat, cap) {
  const book = currentBook(), c = computed(), month = utcMonth(monthNow()), isEdit = cap != null;
  const cats = (book.categories || []).filter(x => !x.isArchived);
  const has = id => (book.budgets || []).some(b => b.month === month && b.categoryLocalId === id);
  sheetForm(isEdit ? 'Edit budget' : 'Set a budget', api => {
    const st = { cat: cat ? cat.localId : (cats.find(x => !has(x.localId)) || {}).localId };
    const amt = h('input', { type: 'text', inputmode: 'decimal', class: 'amt', value: isEdit ? String(cap) : '', placeholder: '0', 'aria-label': 'Monthly limit', autocomplete: 'off' });
    const save = h('button', { type: 'button', class: 'btn primary big' }, 'Save budget');
    save.onclick = () => {
      const v = Math.round(parseFloat(String(amt.value).replace(/,/g, '')) * 100) / 100;
      if (st.cat == null) return api.fail('Choose a category.'); if (!(v > 0)) return api.fail('Enter a limit greater than zero.');
      api.run(save, 'Saving…', () => mutateBook(b => { b.budgets = b.budgets || []; const ex = b.budgets.find(y => y.month === month && y.categoryLocalId === st.cat);
        if (ex) ex.capAmount = v; else b.budgets.push({ categoryLocalId: st.cat, month, capAmount: v }); })).then(ok => ok && toast('Budget saved ✓'));
    };
    const extra = [];
    if (isEdit) { const del = h('button', { type: 'button', class: 'btn danger' }, 'Remove budget');
      del.onclick = () => api.run(del, 'Removing…', () => mutateBook(b => { b.budgets = (b.budgets || []).filter(y => !(y.month === month && y.categoryLocalId === cat.localId)); })).then(ok => ok && toast('Budget removed')); extra.push(del); }
    return h('div', null, h('div', { class: 'flbl' }, 'Month'), h('p', { class: 'small', style: { margin: 0 } }, monthLabel(em)),
      isEdit ? h('div', null, h('div', { class: 'flbl' }, 'Category'), h('p', { style: { margin: 0, fontWeight: 600 } }, cat.name)) :
        h('div', null, h('div', { class: 'flbl' }, 'Category'), chipRow(cats.map(x => [x.localId, x.name + (has(x.localId) ? ' (has budget)' : '')]), () => st.cat, v => { st.cat = v; }, v => catColors(c)[v])),
      h('div', { class: 'flbl' }, 'Monthly limit'), amt, h('div', { class: 'actions' }, save, extra));
  });
}

// One table for all budgets of the month: type an amount against each category, leave the rest blank.
function avg3Budgets() {
  const c = computed(), now = new Date(), out = {}; const starts = [1, 2, 3].map(k => new Date(now.getFullYear(), now.getMonth() + em - k, 1).getTime()), lo = starts[2], hi = new Date(now.getFullYear(), now.getMonth() + em, 1).getTime();
  c.txs.forEach(t => { if (t.type === 'EXPENSE' && t.categoryLocalId != null && t.occurredAt >= lo && t.occurredAt < hi) out[t.categoryLocalId] = (out[t.categoryLocalId] || 0) + t.amount; });
  Object.keys(out).forEach(k => { out[k] = Math.max(10, Math.round(out[k] / 3 / 10) * 10); }); return out;
}
function openBudgetTable(avg) {
  const book = currentBook(), c = computed(), month = utcMonth(monthNow());
  const cats = (book.categories || []).filter(x => !x.isArchived);
  const cur = Object.fromEntries((book.budgets || []).filter(b => b.month === month).map(b => [b.categoryLocalId, b.capAmount]));
  if (avg && typeof avg === 'object') Object.assign(cur, avg);
  sheetForm('Budgets for ' + monthLabel(em), api => {
    const inputs = cats.map(x => ({ x, el: h('input', { type: 'text', inputmode: 'decimal', class: 'bamt', value: cur[x.localId] != null ? String(cur[x.localId]) : '', placeholder: '—', 'aria-label': 'Budget for ' + x.name, autocomplete: 'off' }) }));
    const save = h('button', { type: 'button', class: 'btn primary big' }, 'Save budgets');
    save.onclick = () => {
      const vals = {};
      for (const { x, el } of inputs) { const raw = el.value.trim().replace(/,/g, ''); if (!raw) continue; const v = Math.round(parseFloat(raw) * 100) / 100; if (!(v > 0)) return api.fail('“' + x.name + '”: enter a number above zero, or leave it blank.'); vals[x.localId] = v; }
      api.run(save, 'Saving…', () => mutateBook(b => { b.budgets = (b.budgets || []).filter(y => y.month !== month || !cats.some(x => x.localId === y.categoryLocalId));
        Object.entries(vals).forEach(([id, v]) => b.budgets.push({ categoryLocalId: +id, month, capAmount: v })); })).then(ok => ok && toast('Budgets saved ✓'));
    };
    return h('div', null, avg && typeof avg === 'object' ? h('p', { class: 'small' }, '📊 Filled from your average spend over the previous 3 months (rounded to ₹10). Change any box, then press Save — nothing is saved until you do.') : null, h('p', { class: 'small' }, 'Type a monthly limit for each category you want to track. Leave a box blank for no budget (blanking an existing one removes it).'),
      h('div', { class: 'btable' }, inputs.map(({ x, el }) => h('label', { class: 'brow' }, h('span', { class: 'bname' }, h('span', { class: 'sw', style: { background: catColors(c)[x.localId] } }), x.name), h('span', { class: 'bin' }, '₹', el)))),
      h('div', { class: 'actions' }, save));
  });
}
function copyBudgets() {
  const month = utcMonth(monthNow()), prev = utcMonth(new Date(new Date().getFullYear(), new Date().getMonth() + em - 1, 15, 12).getTime());
  return mutateBook(b => { b.budgets = b.budgets || []; (b.budgets.filter(x => x.month === prev)).forEach(x => { if (!b.budgets.some(y => y.month === month && y.categoryLocalId === x.categoryLocalId)) b.budgets.push({ categoryLocalId: x.categoryLocalId, month, capAmount: x.capAmount }); }); });
}

function pageAccounts() {
  const book = currentBook(), c = computed(), all = book.accounts || [], bal = Object.fromEntries(c.accounts.map(a => [a.localId, a.balance]));
  const row = a => h('div', { class: 'item' + (canEdit() ? ' clk' : ''), role: canEdit() ? 'button' : null, tabindex: canEdit() ? 0 : null, onclick: canEdit() ? () => openAccount(a) : null, onkeydown: e => { if (canEdit() && e.key === 'Enter') openAccount(a); } },
    h('div', { class: 'irow' }, h('div', { class: 'iname' }, niceName(a.name), a.isDefault && !a.isArchived ? h('span', { class: 'ttag blue' }, 'Default') : null), a.isArchived ? null : h('div', { class: 'ival' + (bal[a.localId] < 0 ? ' down' : '') }, money(bal[a.localId] || 0))),
    h('div', { class: 'isub' }, sentence(a.type)));
  const act = all.filter(a => !a.isArchived), arch = all.filter(a => a.isArchived);
  return h('div', null, bookHeader('Accounts', book.name), h('a', { href: '#/settings', class: 'link' }, '‹ Settings'),
    canEdit() ? h('button', { class: 'btn primary', style: { margin: '12px 0' }, onclick: () => openAccount(null) }, '+ Add account') : null,
    act.length ? h('div', { class: 'list' }, act.map(row)) : h('section', { class: 'card empty' }, h('p', null, 'No accounts yet.')),
    arch.length ? h('div', null, h('h2', null, 'Archived'), h('div', { class: 'list' }, arch.map(row))) : null);
}
function pageCategories() {
  const book = currentBook(), c = computed(), all = book.categories || [];
  const row = x => h('div', { class: 'item' + (canEdit() ? ' clk' : ''), role: canEdit() ? 'button' : null, tabindex: canEdit() ? 0 : null, onclick: canEdit() ? () => openCategory(x) : null, onkeydown: e => { if (canEdit() && e.key === 'Enter') openCategory(x); } },
    h('div', { class: 'irow' }, h('div', { class: 'iname' }, h('span', { class: 'sw', style: { background: catColors(c)[x.localId] } }), x.name)));
  const act = all.filter(a => !a.isArchived), arch = all.filter(a => a.isArchived);
  return h('div', null, bookHeader('Categories', book.name), h('a', { href: '#/settings', class: 'link' }, '‹ Settings'),
    canEdit() ? h('button', { class: 'btn primary', style: { margin: '12px 0' }, onclick: () => openCategory(null) }, '+ Add category') : null,
    act.length ? h('div', { class: 'list' }, act.map(row)) : h('section', { class: 'card empty' }, h('p', null, 'No categories yet.')),
    arch.length ? h('div', null, h('h2', null, 'Archived'), h('div', { class: 'list' }, arch.map(row))) : null);
}

// ---------- Phase 3: editing Wealth items (FD, RD, PPF, EPF, Bank, Cash) ----------
const F = {  // field helpers
  text: (k, label, o = {}) => ({ k, label, t: 'text', ...o }), num: (k, label, o = {}) => ({ k, label, t: 'num', ...o }),
  pick: (k, label, kind, o = {}) => ({ k, label, t: 'pick', kind, ...o }),
  date: (k, label, o = {}) => ({ k, label, t: 'date', ...o }), chips: (k, label, opts, o = {}) => ({ k, label, t: 'chips', opts, ...o }),
};
const COMPOUND = [['MONTHLY', 'Monthly'], ['QUARTERLY', 'Quarterly'], ['ANNUALLY', 'Yearly'], ['CUMULATIVE', 'At maturity']];
const fdDays = s => ((+s._ty || 0) * 12 + (+s._tm || 0)) * 30.4375 + (+s._td || 0);
const fdAutoWhy = s => s.payoutMode === 'PAYOUT' ? 'interest is paid out regularly, so it works as simple interest.' : (fdDays(s) > 0 && fdDays(s) < 180 ? 'a short FD (under 180 days) normally uses simple interest.' : 'a cumulative FD compounds, usually every quarter.');
const FREQ_NAME = { MONTHLY: 'every month', QUARTERLY: 'every quarter', ANNUALLY: 'every year', CUMULATIVE: 'at maturity' };
function fdNote(s) {
  if (s.kind === 'NSC') return 'NSC (National Savings Certificate): runs for 5 years, interest is added to the investment each year (compounded yearly) and paid at maturity. It qualifies for the Section 80C tax deduction (up to ₹1.5 lakh a year, old tax regime). Check the current rate at the post office. No TDS is cut.';
  if (s.payoutMode === 'PAYOUT') return 'Interest is paid out to you regularly, so it works as simple interest on the amount invested.';
  return s.interestType === 'SIMPLE' ? 'Interest is worked out as simple interest (usual for FDs under 6 months).' : 'Interest is added to the deposit and earns interest too, compounded ' + (FREQ_NAME[s.compoundingFrequency] || 'every quarter') + '. This is how most banks work.';
}
function fdAuto(s) { if (s.kind === 'NSC') return; s.interestType = s.payoutMode === 'PAYOUT' || (fdDays(s) > 0 && fdDays(s) < 180) ? 'SIMPLE' : 'COMPOUND'; if (s.interestType === 'COMPOUND' && !['MONTHLY', 'QUARTERLY', 'ANNUALLY', 'CUMULATIVE'].includes(s.compoundingFrequency)) s.compoundingFrequency = 'QUARTERLY'; }
const INS_BASIS = { TERM: 'NONE', HEALTH: 'NONE', ULIP: 'MARKET', PENSION: 'GUARANTEED', MONEY_BACK: 'GUARANTEED', ENDOWMENT: 'BONUS', OTHER: 'OTHER' };
// ----- calculator for amounts you update by hand: shows the current value, add / subtract, the updated value, Save / Discard -----
const CALC_KEYS = new Set(['currentBalance', 'currentValue', 'outstandingBalance', 'currentAmount', 'totalContributed']);
function calcField(input, st, f, repaint) {
  const panel = h('div', { class: 'calcpanel' }), row = h('div', { class: 'numrow' }, input);
  const btn = h('button', { type: 'button', class: 'calcbtn', title: 'Calculator: add or subtract', 'aria-label': 'Calculator for ' + (typeof f.label === 'function' ? f.label(st) : f.label) }, '🧮');
  const val = () => { const v = parseFloat(String(st[f.k] == null ? '' : st[f.k]).replace(/,/g, '')); return isFinite(v) ? Math.round(v * 100) / 100 : 0; };
  btn.onclick = () => {
    if (panel.childNodes.length) { panel.replaceChildren(); return; }
    const c = { amt: '', mode: 'ADD' }, cur = val();
    const num = () => { const t = c.amt.replace(/,/g, '').trim(); if (!t) return 0; const v = parseFloat(t); return isFinite(v) && v >= 0 ? Math.round(v * 100) / 100 : NaN; };
    const after = () => { const v = num(); return isNaN(v) ? NaN : Math.round((cur + (c.mode === 'ADD' ? v : -v)) * 100) / 100; };
    const amt = h('input', { type: 'text', inputmode: 'decimal', class: 'amt', placeholder: '0', 'aria-label': 'Amount to add or subtract', autocomplete: 'off', oninput: e => { c.amt = e.target.value; draw(); } });
    const mode = h('div'), res = h('div', { class: 'cashline big' }), save = h('button', { type: 'button', class: 'btn primary' }, 'Save'), disc = h('button', { type: 'button', class: 'btn ghost' }, 'Discard');
    const draw = () => { const n = after(), bad = isNaN(n) || n < 0;
      mode.replaceChildren(chipRow([['ADD', '＋ Add'], ['SUB', '－ Subtract']], () => c.mode, v => { c.mode = v; draw(); }, v => v === 'ADD' ? '#16A34A' : '#DC2626'));
      res.replaceChildren(h('span', null, 'Updated balance'), h('b', { class: bad ? 'down' : (n > cur ? 'up' : n < cur ? 'down' : '') }, isNaN(n) ? '—' : money(n)));
      save.disabled = bad; };
    save.onclick = () => { const n = after(); if (isNaN(n) || n < 0) return; st[f.k] = String(n); st._force = [f.k]; toast('Updated balance ' + money(n) + ' is in the box. Press Save below to keep it.'); repaint(); };
    disc.onclick = () => panel.replaceChildren();
    panel.append(h('div', { class: 'cashline' }, h('span', null, 'Current balance'), h('b', null, money(cur))), h('div', { class: 'flbl' }, 'Amount to add or subtract'), amt, mode, res, h('div', { class: 'actions' }, disc, save));
    draw(); amt.focus();
  };
  row.append(btn);
  return h('div', null, row, panel);
}
// ----- buy / sell transactions for mutual funds, shares and broker holdings (all share one entry shape) -----
// An entry: {units (+buy / -sell), investedAmount (cost; for a sell it is the cost removed), navAtPurchase (price), saleAmount (sells), purchaseDate, isSip, txType}
function reCost(ents, ou, oc) {
  let u = ou, c = oc; const order = ents.map((e, i) => [e, i]).sort((a, b) => ((a[0].purchaseDate || 0) - (b[0].purchaseDate || 0)) || a[1] - b[1]);
  for (const [e] of order) { const q = +e.unitsAllotted || 0;
    if (q >= 0) { u += q; c += +e.investedAmount || 0; }
    else { const sl = -q; if (sl > u + 1e-6) return { err: 'You are selling ' + +sl.toFixed(4) + ' but only ' + +Math.max(0, u).toFixed(4) + ' were held on ' + fmtDate(e.purchaseDate) + '.' };
      const avg = u > 1e-9 ? c / u : 0; e.investedAmount = -Math.round(sl * avg * 100) / 100; u -= sl; c += e.investedAmount; } }
  if (u < 1e-6) { u = 0; c = 0; } return { u, c };
}
const txTypeOf = e => e.txType || ((+e.unitsAllotted || 0) < 0 ? 'SELL' : e.isSip ? 'SIP' : 'BUY');
const r2 = v => Math.round(v * 100) / 100;
const txOpening = (st, uK, aK) => { const es = st.entries || []; st._openU = (+st[uK] || 0) - es.reduce((a, e) => a + (+e.unitsAllotted || 0), 0); st._openC = (+st[uK] || 0) * (+st[aK] || 0) - es.reduce((a, e) => a + (+e.investedAmount || 0), 0); };
const txAfter = (uK, aK) => (st, ents) => { const r = reCost(ents, st._openU || 0, st._openC || 0); if (r.err) return r.err;
  if (uK) { st[uK] = String(Math.round(r.u * 10000) / 10000); st[aK] = r.u > 1e-9 ? String(Math.round(r.c / r.u * 10000) / 10000) : '0'; st._force = [uK, aK]; } return ''; };
const txSum = (uK, aK, what) => (st, ents) => { const r = reCost(JSON.parse(JSON.stringify(ents)), st._openU || 0, st._openC || 0); if (r.err) return ''; const gain = ents.filter(e => (+e.unitsAllotted || 0) < 0 && e.saleAmount != null).reduce((a, e) => a + (e.saleAmount - Math.abs(e.investedAmount)), 0);
  return 'Now: ' + +r.u.toFixed(4) + ' ' + what + (r.u > 0 ? ' · average ' + price2(r.c / r.u) + ' · cost ' + money(r.c) : '') + (ents.some(e => (+e.unitsAllotted || 0) < 0) ? ' · profit booked on sales ' + money(gain) : '') + (st._openU > 1e-9 ? ' · opening balance ' + +st._openU.toFixed(4) + ' ' + what + ' (before the entries below)' : ''); };
const txLine = e => { const q = +e.unitsAllotted || 0, sell = q < 0, amt = sell ? e.saleAmount : e.investedAmount; return `${sell ? 'Sold' : e.isSip ? 'SIP' : 'Bought'} ${+Math.abs(q).toFixed(4)} @ ${price2(e.navAtPurchase)} = ${money(amt != null ? amt : Math.abs(e.investedAmount))}` + (sell && e.saleAmount != null ? (e.saleAmount - Math.abs(e.investedAmount) >= 0 ? ' · profit ' : ' · loss ') + money(Math.abs(e.saleAmount - Math.abs(e.investedAmount))) : ''); };
const qtyEntries = (types, what, uK, aK) => ({ key: 'entries', label: 'Transactions', tab: 'Transactions', inputs: [{ k: 'qty', label: 'Quantity' }, { k: 'price', label: 'Price per unit' }], addLabel: 'Add transaction', typeKey: 'txType', typeOf: txTypeOf, types,
  read: e => ({ vals: { qty: String(Math.abs(e.unitsAllotted)), price: String(e.navAtPurchase) }, type: txTypeOf(e) }),
  build: ne => { const q = +ne.vals.qty, pr = +ne.vals.price; if (!(q > 0) || !(pr > 0)) return 'Enter the quantity and the price (both above zero).'; const sell = ne.type === 'SELL';
    return { txType: ne.type, unitsAllotted: sell ? -Math.round(q * 10000) / 10000 : Math.round(q * 10000) / 10000, navAtPurchase: pr, investedAmount: sell ? 0 : r2(q * pr), ...(sell ? { saleAmount: r2(q * pr) } : { saleAmount: null }), purchaseDate: tsOf(ne.date), isSip: ne.type === 'SIP' }; },
  dateKey: 'purchaseDate', line: txLine, after: txAfter(uK, aK), sum: txSum(uK, aK, what) });


// APY: live helper under the form. Shows pension at 60, the government chart amount, missed months and co-contribution.
function apyBox(st, ds) {
  const n = k => { const v = parseFloat(String(st[k] == null ? '' : st[k]).replace(/,/g, '')); return isFinite(v) ? v : 0; };
  const i = apyInfo({ startDate: ds.startDate ? tsOf(ds.startDate) : null, joinAge: n('joinAge') || null, pensionSlab: st.pensionSlab, monthlyContribution: n('monthlyContribution'), totalContributedSoFar: n('totalContributedSoFar'), recurringDayOfMonth: n('recurringDayOfMonth') || null, govtCo: st.govtCo });
  const rows = [];
  if (i.age == null) rows.push('Enter your age when you joined to see your pension date and to check the monthly amount against the government chart.');
  else if (!i.ageOk) rows.push('APY is open from age 18 to 40.');
  else {
    rows.push('Pension ' + money(i.slab) + ' a month from ' + fmtDate(i.sixty) + ' (age 60, ' + i.yearsLeft + ' years to go, ' + i.yearsPay + ' years of paying). If you pass away your nominee gets about ' + money(i.nominee) + '.');
    if (i.chart != null) rows.push(i.matches === false ? '⚠ The government chart says ' + money(i.chart) + ' a month for age ' + i.age + ' and a ' + money(i.slab) + ' pension. Your box says ' + money(n('monthlyContribution')) + '. Banks round a little and the chart can change, so check your passbook.' : (i.matches ? '✓ Monthly amount matches the government chart (' + money(i.chart) + ').' : ''));
  }
  if (i.expected != null) { if (i.missed > 0) rows.push('⚠ About ' + i.missed + ' month' + (i.missed > 1 ? 's' : '') + ' look unpaid (' + money(i.missed * n('monthlyContribution')) + '): ' + i.expected + ' due since the start, ' + i.paid + ' covered by “Total contributed”. Record them from Due now, or correct the total if your bank already took them. Late payment can cost a small fee, and the bank may freeze the account if payments stay missed (ask your bank).'); else rows.push('✓ Contributions look up to date (' + i.paid + ' months covered).'); }
  if (i.expected != null) { const mc = n('monthlyContribution'), tot = n('totalContributedSoFar'), left = Math.round((tot - i.paid * mc) * 100) / 100;
    rows.push('Note: months covered = Total contributed ÷ monthly amount, and it assumes you paid the same amount every month since the start. If your slab or the bank amount changed, or a late fee was added, this count is only approximate.');
    if (i.ahead > 0) rows.push('ℹ “Total contributed” is ' + money(i.ahead * mc) + ' (' + i.ahead + ' month' + (i.ahead > 1 ? 's' : '') + ') more than the months due so far. Check the total, or you may have paid ahead.');
    if (mc > 0 && tot > 0 && left > 1 && left < mc - 1) rows.push('ℹ “Total contributed” is not a whole number of ' + money(mc) + ' payments (about ' + money(left) + ' left over). The count above rounds down, so it is approximate.'); }
  if (i.govt) rows.push('Government co-contribution, about ' + money(i.govt) + ' (50% of your yearly payment, up to ₹1,000, for the 5 years 2015-16 to 2019-20), is added to the value in Net Worth.');
  return h('div', { class: 'small autonote' }, ...rows.filter(Boolean).map(t => h('div', { style: 'margin:4px 0' }, t)));
}

// ---- Credit card EMI plans: a spend converted to EMI. Schedule is kept on the card; paying an EMI lowers the pending value. ----
function cardEmiBox(st, paint, api) {
  const plans = st.emiPlans || (st.emiPlans = []), r2 = v => Math.round(v * 100) / 100;
  const f = st._emi || (st._emi = { open: false, name: '', amt: '', months: '', rate: '', date: dstr(Date.now()) });
  const pending = () => parseFloat(st.outstandingBalance) || 0;
  const setPending = v => { st.outstandingBalance = String(Math.max(0, r2(v))); st._force = ['outstandingBalance']; };
  const build = () => { const a = parseFloat(f.amt), m = Math.round(parseFloat(f.months)), r = f.rate === '' ? 0 : parseFloat(f.rate);
    if (!(a > 0) || !(m >= 1 && m <= 120) || !(r >= 0 && r <= 100) || !f.date) return null;
    const sch = loanSchedule(a, r, m, tsOf(f.date)).map(p => ({ n: p.installmentNumber, dueDate: p.dueDate, emi: r2(p.emiAmount), interest: r2(p.interestComponent), principal: r2(p.principalComponent), isPaid: false, paidDate: null }));
    return { amount: a, months: m, rate: r, schedule: sch, interest: r2(sch.reduce((x, p) => x + p.interest, 0)) }; };
  const inp = (label, k, mode, ph) => h('input', { type: 'text', inputmode: mode || 'decimal', placeholder: ph || label, value: f[k] || '', 'aria-label': label, autocomplete: 'off', oninput: e => { f[k] = e.target.value.replace(/,/g, ''); prev(); } });
  const pv = h('div', { class: 'small autonote' });
  const prev = () => { const b = build(); pv.textContent = b ? 'EMI ' + money(b.schedule[0].emi) + ' a month for ' + b.months + ' months. Interest in all ' + money(b.interest) + ', so you pay ' + money(b.amount + b.interest) + '. The ' + money(b.amount) + ' is already inside “Amount still to pay” (it was a spend). Only the interest ' + money(b.interest) + ' is added.' : 'Fill the amount and months to see the EMI. Rate can stay empty for a no-cost EMI.'; };
  const rows = plans.map((pl, pi) => { const un = pl.schedule.filter(p => !p.isPaid), nx = un[0];
    const payBtn = nx ? h('button', { type: 'button', class: 'btn primary', onclick: () => { nx.isPaid = true; nx.paidDate = Date.now(); (st.payments = st.payments || []).push({ amount: nx.emi, date: Date.now(), kind: 'PAY', adj: true, paymentMode: 'TRANSFER', note: 'EMI ' + nx.n + '/' + pl.schedule.length + ' · ' + pl.name, emiRef: pl.uid + ':' + nx.n }); setPending(pending() - nx.emi); api.fail(''); paint(); } }, 'EMI ' + nx.n + ' paid · ' + money(nx.emi)) : null;
    const rm = h('button', { type: 'button', class: 'link', onclick: () => { const ri = un.reduce((x, p) => x + p.interest, 0); if (!confirm('Remove the EMI plan “' + pl.name + '”?' + (ri > 0 ? ' The interest not yet paid (' + money(ri) + ') is taken off Amount still to pay.' : ''))) return; plans.splice(pi, 1); setPending(pending() - ri); api.fail(''); paint(); } }, 'Remove plan');
    return h('div', { class: 'item' }, h('div', { class: 'irow' }, h('div', { class: 'iname' }, pl.name), h('div', { class: 'ival' }, money(pl.amount))),
      h('div', { class: 'isub' }, pl.months + ' months · ' + pl.rate + '% · ' + (pl.schedule.length - un.length) + ' of ' + pl.schedule.length + ' paid' + (nx ? ' · next ' + fmtDate(nx.dueDate) : ' · finished')),
      h('details', { class: 'small' }, h('summary', null, 'Schedule'), pl.schedule.map(p => h('div', { class: 'erow' }, h('span', null, '#' + p.n + ' · ' + fmtDate(p.dueDate) + (p.isPaid ? ' · paid' : '')), h('b', null, money(p.emi))))),
      h('div', { class: 'actions' }, payBtn, rm)); });
  const add = h('button', { type: 'button', class: 'btn', onclick: () => { const b = build(); if (!b) return api.fail('Fill the amount (above 0), the months (1 to 120) and a valid rate.');
    plans.push({ uid: newUid(), name: f.name.trim() || 'EMI plan', amount: b.amount, months: b.months, rate: b.rate, startDate: tsOf(f.date), schedule: b.schedule, interestTotal: b.interest });
    setPending(pending() + b.interest); st._emi = null; api.fail(''); paint(); } }, 'Create EMI plan');
  const box = h('div', null, h('div', { class: 'flbl' }, 'EMI plans' + (plans.length ? ' (' + plans.length + ')' : '')), ...rows,
    f.open ? h('div', { class: 'item' }, h('div', { class: 'flbl' }, 'Convert a spend to EMI'), inp('What was bought (optional)', 'name', 'text', 'e.g. Phone'), h('div', { class: 'two' }, inp('EMI amount (total spend)', 'amt', 'decimal', 'Amount converted'), inp('Months', 'months', 'numeric', 'Months')),
      h('div', { class: 'two' }, inp('Interest % a year', 'rate', 'decimal', 'Rate % (optional)'), h('input', { type: 'date', value: f.date, 'aria-label': 'Converted on', oninput: e => { f.date = e.target.value; prev(); } })), pv,
      h('div', { class: 'actions' }, add, h('button', { type: 'button', class: 'btn ghost', onclick: () => { f.open = false; paint(); } }, 'Cancel')))
      : h('button', { type: 'button', class: 'btn', onclick: () => { f.open = true; paint(); } }, '+ Convert a spend to EMI'),
    plans.length ? h('div', { class: 'small' }, 'Tick “EMI paid” each month. It adds a payment entry and lowers the pending value. Due now also reminds you.') : null);
  prev(); return box;
}

const WSPEC = {
  fd: { auto: fdAuto, arr: 'fixedDeposits', nameKey: 'name', autoName: ['bankName', 'accountOrCertificateNumber'], autoHint: 'the bank name or the account / certificate number', noun: 'FD / NSC', fields: [
      F.chips('kind', 'Type', [['FD', 'Fixed Deposit'], ['NSC', 'NSC']]), F.pick('bankName', 'Bank name', 'bank'), F.text('accountOrCertificateNumber', 'Account / certificate no.', { ph: 'e.g. 5010 or last 4 digits' }),
      F.num('principalAmount', 'Amount invested', { req: 1, min: 0.01, rs: 1 }), F.date('startDate', 'Start date', { req: 1 }), F.num('interestRate', 'Interest rate (% per year)', { req: 1 }),
      { k: 'tenure', label: 'Tenure (fill any: years, months, days)', t: 'tenure' },
      F.chips('payoutMode', 'Interest is', [['CUMULATIVE', 'Added to the deposit (cumulative)'], ['PAYOUT', 'Paid out to you regularly']], { show: s => s.kind !== 'NSC' }),
      { k: '_note', t: 'note', text: fdNote },
      F.chips('interestType', 'Interest type', [['COMPOUND', 'Compound'], ['SIMPLE', 'Simple']], { show: s => s.kind !== 'NSC' && s.payoutMode !== 'PAYOUT' && false }),
      F.chips('compoundingFrequency', 'Compounds', COMPOUND, { show: s => s.kind !== 'NSC' && s.interestType === 'COMPOUND' && s.payoutMode !== 'PAYOUT' && false }),
      F.chips('payoutFrequency', 'Paid out', COMPOUND.slice(0, 3), { show: s => s.kind !== 'NSC' && s.payoutMode === 'PAYOUT' }),
      F.chips('_link', 'When interest is paid out, also add it as income to (optional)', () => [['', 'Nowhere'], ...(S.data.books || []).filter(b => b.bookType === 'EXPENSE' && !b.isArchived).flatMap(b => (b.accounts || []).filter(a => !a.isArchived).map(a => [b.name + '||' + a.name, a.name + ' · ' + b.name]))], { show: s => s.kind !== 'NSC' && s.payoutMode === 'PAYOUT' }),
      F.chips('autoRenewMode', 'On maturity', [['DISABLED', 'Do nothing'], ['PRINCIPAL_ONLY', 'Renew principal'], ['PRINCIPAL_PLUS_INTEREST', 'Renew with interest']], { show: s => s.kind !== 'NSC' }),
      F.chips('seniorCitizen', 'Holder is 60 or older? (decides the TDS limit)', [['false', 'No'], ['true', 'Yes']], { show: s => s.kind !== 'NSC' }),
      F.num('closePenalty', 'If closed early, interest is lower by (% points, optional, usually 1)', { nullable: 1, show: s => s.kind !== 'NSC' }) ],
    onChip: (k, v, st) => { if (k === 'kind' && v === 'NSC') { st.payoutMode = 'CUMULATIVE'; st.interestType = 'COMPOUND'; st.compoundingFrequency = 'ANNUALLY'; st.autoRenewMode = 'DISABLED'; st._ty = '5'; st._tm = ''; st._td = ''; st._auto = false; st._force = ['tenure']; }
      if (k === 'kind' && v === 'FD') st._auto = true;
      if (k === '_adv') { if (v === '') { st._auto = true; fdAuto(st); } else st._auto = false; } },
    pre: st => { st._link = st.linkedAccount ? st.linkedAccount.bookName + '||' + st.linkedAccount.accountName : ''; st.seniorCitizen = String(!!st.seniorCitizen);
      const days = (+st.tenureMonths || 0) * 30.4375 + (+st.tenureExtraDays || 0), autoT = st.payoutMode === 'PAYOUT' || (days > 0 && days < 180) ? 'SIMPLE' : 'COMPOUND';
      st._adv = st.kind !== 'NSC' && st.payoutMode !== 'PAYOUT' && st.interestType && (st.interestType !== autoT || (autoT === 'COMPOUND' && st.compoundingFrequency && st.compoundingFrequency !== 'QUARTERLY')) ? '1' : ''; },
    post: (rec, st) => { const [bn, an] = String(rec._link || '').split('||'); rec.linkedAccount = rec.payoutMode === 'PAYOUT' && rec._link && an ? { bookName: bn, accountName: an } : null; delete rec._link; delete rec._adv; rec.seniorCitizen = rec.seniorCitizen === 'true';
      if (st.interestType) rec.interestType = st.interestType; if (st.compoundingFrequency) rec.compoundingFrequency = st.compoundingFrequency;
      if (rec.kind === 'NSC') { rec.payoutMode = 'CUMULATIVE'; rec.interestType = 'COMPOUND'; rec.compoundingFrequency = 'ANNUALLY'; rec.autoRenewMode = 'DISABLED'; rec.seniorCitizen = false; rec.closePenalty = null; } },
    make: () => ({ kind: 'FD', seniorCitizen: false, closePenalty: null, name: '', bankName: '', accountOrCertificateNumber: '', principalAmount: '', startDate: Date.now(), interestRate: '', tenureMonths: '', tenureExtraDays: 0, interestType: 'COMPOUND', compoundingFrequency: 'QUARTERLY', payoutMode: 'CUMULATIVE', payoutFrequency: 'MONTHLY', autoRenewMode: 'DISABLED', lastInterestPayoutAt: null, isArchived: false }) },
  rd: { arr: 'recurringDeposits', nameKey: 'name', autoName: ['bankName', 'accountOrCertificateNumber'], autoHint: 'the bank name or the account number', noun: 'RD', fields: [
      F.pick('bankName', 'Bank name', 'bank'), F.text('accountOrCertificateNumber', 'Account no.'),
      F.num('monthlyInstallment', 'Monthly instalment', { req: 1, min: 0.01, rs: 1 }), F.date('startDate', 'Start date', { req: 1 }), F.num('interestRate', 'Interest rate (% per year)', { req: 1 }),
      F.num('tenureMonths', 'Tenure (months)', { req: 1, int: 1, min: 1 }), F.chips('compoundingFrequency', 'Compounds', COMPOUND.slice(0, 3)),
      F.chips('autoRenewMode', 'On maturity', [['DISABLED', 'Do nothing'], ['PRINCIPAL_ONLY', 'Renew principal'], ['PRINCIPAL_PLUS_INTEREST', 'Renew with interest']]) ],
    entries: { key: 'installments', label: 'Instalments paid', tab: 'Instalments', dateKey: 'installmentDate', amtLabel: 'Amount', addLabel: 'Add instalment' },
    make: () => ({ name: '', bankName: '', accountOrCertificateNumber: '', monthlyInstallment: '', startDate: Date.now(), interestRate: '', tenureMonths: '', compoundingFrequency: 'QUARTERLY', autoRenewMode: 'DISABLED', installments: [], isArchived: false }) },
  ppf: { arr: 'ppfAccounts', nameKey: 'name', autoName: ['bankOrPostOfficeName', 'accountNumber'], autoHint: 'the bank / post office name or the account number', noun: 'PPF account', fields: [
      F.pick('bankOrPostOfficeName', 'Bank / post office name', 'bank'), F.text('accountNumber', 'Account no.'), F.date('accountOpenDate', 'Account opened on', { req: 1 }) ],
    extra: (st, paint, api, isEdit, src) => ppfTransferPanel(st, src),
    after: (b, tgt, st) => ppfTransferApply(b, tgt, st),
    entries: { key: 'deposits', label: 'Deposits, interest and withdrawals', tab: 'Entries', dateKey: 'depositDate', amtLabel: 'Amount', addLabel: 'Add entry', typeKey: 'type', types: [['DEPOSIT', 'Deposit'], ['INTEREST', 'Interest credited'], ['DEDUCTION', 'Withdrawal']] },
    make: () => ({ name: '', bankOrPostOfficeName: '', accountNumber: '', accountOpenDate: Date.now(), deposits: [], isArchived: false }) },
  epf: { arr: 'epfAccounts', nameKey: 'name', autoName: ['companyName', 'pfAccountNumber'], autoHint: 'the company name or the PF account number', noun: 'EPF account', fields: [
      F.text('companyName', 'Company name', { ph: 'e.g. Acme Ltd' }), F.text('pfAccountNumber', 'PF account no.'), F.text('uan', 'UAN (optional)'), F.date('accountOpenDate', 'Account opened on', { req: 1 }),
      F.num('monthlyEeContribution', 'Monthly employee + employer amount (optional)', { nullable: 1, rs: 1 }), F.num('monthlyPensionContribution', 'Monthly pension amount (optional)', { nullable: 1, rs: 1 }), F.num('_day', 'Posted on day of month (1-31, optional)', { nullable: 1, int: 1 }) ],
    pre: st => { st._day = st.recurringDepositDate ? String(new Date(st.recurringDepositDate).getDate()) : ''; },
    check: rec => rec._day != null && (rec._day < 1 || rec._day > 31) ? 'The day of month must be between 1 and 31.' : '',
    post: rec => { if (rec._day) { const n = new Date(), d = new Date(n.getFullYear(), n.getMonth(), 1, 12); d.setDate(Math.min(rec._day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate())); rec.recurringDepositDate = d.getTime(); } else rec.recurringDepositDate = null; delete rec._day; },
    entries: { key: 'contributions', label: 'Contributions', tab: 'Entries', dateKey: 'contributionDate', amtLabel: 'Amount', addLabel: 'Add contribution', typeKey: 'tileType', types: [['EMPLOYEE_EMPLOYER', 'Employee + employer'], ['PENSION', 'Pension'], ['INTEREST', 'Interest credited'], ['WITHDRAWAL', 'Withdrawal']], extra: { isTransfer: false },
      help: 'Withdrawals and interest apply to the employee + employer balance only.' },
    extra: (st, paint, api, isEdit, src) => epfTransferPanel(st, src),
    after: (b, tgt, st) => epfTransferApply(b, tgt, st),
    make: () => ({ name: '', companyName: '', uan: '', pfAccountNumber: '', accountOpenDate: Date.now(), monthlyEeContribution: null, monthlyPensionContribution: null, recurringDepositDate: null, contributions: [], isArchived: false }) },
  bank: { arr: 'bankBalances', nameKey: 'bankName', noun: 'bank balance', fields: [
      F.pick('bankName', 'Bank name', 'bank', { req: 1 }), F.text('accountDetails', 'Account details (optional)', { ph: 'e.g. xx1234' }), F.num('currentBalance', 'Current balance', { req: 1, rs: 1, zero: 1 }) ],
    make: () => ({ bankName: '', accountDetails: '', currentBalance: '', isArchived: false }) },
};

const FREQ3 = [['MONTHLY', 'Monthly'], ['QUARTERLY', 'Quarterly'], ['ANNUALLY', 'Yearly']];
Object.assign(WSPEC, {
  nps: { arr: 'npsAccounts', nameKey: 'name', noun: 'NPS account', fields: [
      F.text('name', 'Name', { req: 1, ph: 'e.g. NPS Tier 1' }), F.text('pran', 'PRAN (optional)'), F.pick('pfm', 'Pension fund manager (optional)', 'pfm'), F.chips('tier', 'Tier', [[1, 'Tier 1'], [2, 'Tier 2']]),
      F.num('totalContributed', 'Contribution value (total money you have put in)', { nullable: 1, rs: 1, zero: 1 }), F.num('currentValue', 'Current value (update this yourself)', { req: 1, rs: 1, zero: 1 }), F.num('monthlyContribution', 'Monthly contribution (optional)', { nullable: 1 }), F.num('recurringDayOfMonth', 'Contribution day of month (optional)', { nullable: 1, int: 1 }) ],
    check: rec => rec.recurringDayOfMonth != null && (rec.recurringDayOfMonth < 1 || rec.recurringDayOfMonth > 31) ? 'The day of month must be between 1 and 31.' : '',
    post: (rec, st, src) => { if (!src || src.currentValue !== rec.currentValue) rec.lastUpdatedAt = Date.now(); },
    make: () => ({ name: '', pran: '', pfm: '', tier: 1, totalContributed: null, currentValue: '', lastUpdatedAt: Date.now(), monthlyContribution: null, recurringDayOfMonth: null, lastContributionDate: null, isArchived: false }) },
  apy: { arr: 'apyAccounts', nameKey: 'name', noun: 'APY account', fields: [
      F.text('name', 'Name', { req: 1, ph: 'e.g. Atal Pension Yojana' }), F.text('pran', 'PRAN (optional)'), F.pick('bankName', 'Bank (optional)', 'bank'), F.text('accountNumber', 'Account no. (optional)'), F.text('ifsc', 'IFSC (optional)'),
      F.num('monthlyContribution', 'Monthly contribution', { req: 1, min: 0.01, rs: 1 }), F.chips('pensionSlab', 'Pension per month', [1000, 2000, 3000, 4000, 5000].map(v => [v, '₹' + v])),
      F.date('startDate', 'Started on', { req: 1 }), F.num('joinAge', 'Your age when you joined (18 to 40, optional)', { nullable: 1, int: 1 }), F.num('recurringDayOfMonth', 'Contribution day of month (optional)', { nullable: 1, int: 1 }), F.num('totalContributedSoFar', 'Total contributed so far', { req: 1, rs: 1, zero: 1 }),
      F.chips('govtCo', 'Government co-contribution? (joined before 31 Dec 2015)', [['false', 'No'], ['true', 'Yes, I received it']]) ],
    extra: (st, paint, api, isEdit, src, ds) => apyBox(st, ds), liveExtra: true,
    pre: st => { st.govtCo = String(!!st.govtCo); },
    post: rec => { rec.govtCo = rec.govtCo === 'true'; },
    check: rec => rec.joinAge != null && (rec.joinAge < 18 || rec.joinAge > 40) ? 'APY is open from age 18 to 40. Check your age when you joined.' : rec.recurringDayOfMonth != null && (rec.recurringDayOfMonth < 1 || rec.recurringDayOfMonth > 31) ? 'The day of month must be between 1 and 31.' : '',
    make: () => ({ name: '', pran: '', bankName: '', accountNumber: '', ifsc: '', monthlyContribution: '', pensionSlab: 1000, startDate: Date.now(), joinAge: null, govtCo: false, totalContributedSoFar: '', lastContributionDate: null, recurringDayOfMonth: null, isArchived: false }) },
  mf: { arr: 'mutualFunds', nameKey: 'schemeName', noun: 'mutual fund', fields: [
      F.text('schemeName', 'Fund name', { req: 1, ph: 'e.g. Parag Parikh Flexi Cap' }), F.text('fundHouse', 'Fund house (optional)'), F.pick('platformName', 'Platform (optional)', 'platform'), F.text('folioNumber', 'Folio no. (optional)'), F.text('schemeCode', 'AMFI scheme code (optional)'),
      F.num('lastFetchedNav', 'Latest NAV (update it now and then)', { nullable: 1 }),
      F.num('_sipAmt', 'Monthly SIP amount (optional)', { nullable: 1, rs: 1 }), F.date('_sipStart', 'SIP first date', { opt: 1 }), F.chips('_sipHeld', 'SIP status', [['false', 'Running'], ['true', 'Held (paused)']]) ],
    pre: st => { st._sipAmt = st.sip ? String(st.sip.sipAmount) : ''; st._sipStart = st.sip ? st.sip.startDate : null; st._sipHeld = String(!!(st.sip && st.sip.isHeld)); },
    check: rec => rec._sipAmt != null && rec._sipAmt > 0 && !rec._sipStart ? 'Choose the SIP first date (the day of month it is taken).' : '',
    entries: { key: 'entries', label: 'Purchases and redemptions', tab: 'Transactions', inputs: [{ k: 'invested', label: 'Amount (invested / received)' }, { k: 'nav', label: 'NAV on that day' }], addLabel: 'Add transaction', typeKey: 'txType', typeOf: txTypeOf, types: [['BUY', 'One-time'], ['SIP', 'SIP'], ['SELL', 'Redeem (sell)']],
      read: e => ({ vals: { invested: String((e.unitsAllotted || 0) < 0 ? (e.saleAmount != null ? e.saleAmount : Math.abs(e.investedAmount)) : e.investedAmount), nav: String(e.navAtPurchase) }, type: txTypeOf(e) }),
      build: ne => { const inv = +ne.vals.invested, nav = +ne.vals.nav; if (!(inv > 0) || !(nav > 0)) return 'Enter the amount and the NAV (both above zero).'; const units = Math.round(inv / nav * 1000) / 1000, sell = ne.type === 'SELL';
        return { txType: ne.type, investedAmount: sell ? 0 : r2(inv), navAtPurchase: nav, unitsAllotted: sell ? -units : units, ...(sell ? { saleAmount: r2(inv) } : { saleAmount: null }), purchaseDate: tsOf(ne.date), isSip: ne.type === 'SIP' }; },
      dateKey: 'purchaseDate', line: txLine, after: txAfter(null, null), sum: txSum(null, null, 'units') },
    post: (rec, st, src) => { const old = src ? src.lastFetchedNav : null; if (rec.lastFetchedNav != null && rec.lastFetchedNav !== old) rec.lastFetchedAt = Date.now(); if (rec.lastFetchedNav == null) rec.lastFetchedAt = null;
      if (rec._sipAmt > 0) rec.sip = { ...((src && src.sip) || {}), sipAmount: rec._sipAmt, startDate: rec._sipStart, isHeld: rec._sipHeld === 'true', lastConfirmedDate: (src && src.sip && src.sip.lastConfirmedDate) || null }; else rec.sip = null; delete rec._sipAmt; delete rec._sipStart; delete rec._sipHeld; },
    make: () => ({ schemeCode: '', schemeName: '', folioNumber: '', fundHouse: '', platformName: '', lastFetchedNav: null, lastFetchedAt: null, entries: [], sip: null, isArchived: false }) },
  demat: { arr: 'dematHoldings', nameKey: 'stockSymbol', noun: 'share holding', fields: [
      F.text('stockSymbol', 'Share / stock symbol', { req: 1, ph: 'e.g. TCS' }), F.chips('exchangeCode', 'Exchange', [['NSE', 'NSE'], ['BSE', 'BSE']]), F.pick('accountName', 'Demat account / broker (optional)', 'broker'),
      F.num('unitsHeld', 'Number of shares (worked out if you add transactions)', { req: 1, zero: 1 }), F.num('avgBuyPrice', 'Average buy price', { req: 1, zero: 1, rs: 1 }), F.num('lastFetchedPrice', 'Latest price (update it now and then)', { nullable: 1, rs: 1 }) ],
    pre: st => txOpening(st, 'unitsHeld', 'avgBuyPrice'),
    check: rec => !(rec.unitsHeld > 0) && !(rec.entries || []).length ? 'Enter the number of shares.' : '',
    entries: qtyEntries([['BUY', 'Buy'], ['SELL', 'Sell']], 'shares', 'unitsHeld', 'avgBuyPrice'),
    post: (rec, st, src) => { const old = src ? src.lastFetchedPrice : null; if (rec.lastFetchedPrice != null && rec.lastFetchedPrice !== old) rec.lastFetchedAt = Date.now(); if (rec.lastFetchedPrice == null) rec.lastFetchedAt = null; },
    make: () => ({ accountName: '', stockSymbol: '', exchangeCode: 'NSE', unitsHeld: '', avgBuyPrice: '', lastFetchedPrice: null, lastFetchedAt: null, entries: [], isArchived: false }) },
  hold: { arr: 'brokerHoldings', nameKey: 'name', idOf: x => (x.name || '') + (x.broker ? ' (' + x.broker + ')' : ''), noun: 'holding', fields: [
      F.pick('broker', 'Broker / platform', 'broker', { req: 1 }), F.pick('accountId', 'Client ID / account (optional)', 'clientid'),
      F.chips('kind', 'Type', KINDS), F.text('name', 'Name or symbol', { req: 1, ph: 'e.g. TCS, NIFTYBEES or Parag Parikh Flexi Cap' }),
      F.chips('plan', 'Plan', [['', 'Not set'], ['Direct', 'Direct'], ['Regular', 'Regular']], { show: s => s.kind === 'MF' }), F.chips('option', 'Option', [['', 'Not set'], ['Growth', 'Growth'], ['IDCW', 'IDCW'], ['Bonus', 'Bonus']], { show: s => s.kind === 'MF' }),
      F.text('isin', 'ISIN (optional)'), F.text('amfi', 'AMFI scheme code (optional)', { show: s => s.kind === 'MF' }), F.text('folio', 'Folio no. (optional)', { show: s => s.kind === 'MF' }),
      F.num('units', 'Quantity / units (worked out if you add transactions)', { req: 1, zero: 1 }), F.num('avgPrice', 'Average buy price per unit', { req: 1, zero: 1, rs: 1 }),
      F.num('price', 'Latest price / NAV (update now and then)', { nullable: 1, rs: 1 }),
      F.num('_sipAmt', 'Monthly SIP amount (optional)', { nullable: 1, rs: 1, show: s => s.kind === 'MF' }), F.date('_sipStart', 'SIP first date (if you set a SIP)', { opt: 1, show: s => s.kind === 'MF' }),
      F.chips('_sipHeld', 'SIP status', [['false', 'Running'], ['true', 'Held (paused)']], { show: s => s.kind === 'MF' }) ],
    pre: st => { st._sipAmt = st.sip ? String(st.sip.sipAmount) : ''; st._sipStart = st.sip ? st.sip.startDate : null; st._sipHeld = String(!!(st.sip && st.sip.isHeld)); txOpening(st, 'units', 'avgPrice'); },
    entries: qtyEntries([['BUY', 'Buy'], ['SELL', 'Sell'], ['SIP', 'SIP']], 'units', 'units', 'avgPrice'),
    check: rec => !(rec.units > 0) && !(rec.entries || []).length ? 'Enter the quantity.' : rec.kind === 'MF' && rec._sipAmt != null && rec._sipAmt > 0 && !rec._sipStart ? 'Choose the SIP first date (the day of month it is taken).' : '',
    post: (rec, st, src) => { if (rec.kind === 'MF' && rec._sipAmt > 0) rec.sip = { ...((src && src.sip) || {}), sipAmount: rec._sipAmt, startDate: rec._sipStart, isHeld: rec._sipHeld === 'true', lastConfirmedDate: (src && src.sip && src.sip.lastConfirmedDate) || null }; else rec.sip = null; delete rec._sipAmt; delete rec._sipStart; delete rec._sipHeld; if (!rec.entries) rec.entries = (src && src.entries) || [];
      const old = src ? src.price : null; if (rec.price != null && rec.price !== old) rec.priceDate = Date.now(); if (rec.price == null) rec.priceDate = null; rec.isin = (rec.isin || '').trim().toUpperCase(); if (rec.kind !== 'MF') { rec.plan = ''; rec.option = ''; rec.amfi = ''; rec.folio = ''; } },
    make: () => ({ uid: newUid(), broker: '', accountId: '', sip: null, entries: [], kind: 'STOCK', plan: '', option: '', amfi: '', folio: '', name: '', isin: '', units: '', avgPrice: '', price: null, priceDate: null, tag: '', isArchived: false }) },
  insurance: { arr: 'insurancePolicies', nameKey: 'policyName', noun: 'insurance policy', fields: [
      F.text('policyName', 'Policy name', { req: 1, ph: 'e.g. HDFC Term Plan' }), F.pick('insurerName', 'Insurance company', 'insurer', { req: 1 }), F.text('policyNumber', 'Policy number', { req: 1, ph: 'As printed on the policy' }), F.text('insuredPerson', 'Insured person (who is covered, optional)', { ph: 'e.g. Self, Wife, Son' }),
      F.chips('policyType', 'Type', [['TERM', 'Term'], ['HEALTH', 'Health'], ['ENDOWMENT', 'Endowment'], ['MONEY_BACK', 'Money back'], ['ULIP', 'ULIP'], ['PENSION', 'Pension / annuity'], ['OTHER', 'Other']]),
      F.chips('healthPlan', 'Health plan', [['INDIVIDUAL', 'Individual'], ['FLOATER', 'Family floater']], { show: s => s.policyType === 'HEALTH' }),
      F.chips('policyStatus', 'Policy status', [['ACTIVE', 'Active'], ['PAID_UP', 'Paid-up (no more premiums)'], ['LAPSED', 'Lapsed (stopped)']]),
      F.chips('payBasis', 'How does it pay?', [['NONE', 'No return (protection only)'], ['GUARANTEED', 'Guaranteed amounts'], ['BONUS', 'Bonus-linked'], ['MARKET', 'Market-linked'], ['OTHER', 'Own formula']]),
      F.num('sumAssured', st => st.policyType === 'HEALTH' ? 'Sum insured' : 'Sum assured', { req: 1, rs: 1, zero: 1 }),
      F.num('deathBenefit', 'Death benefit, if different from sum assured (optional)', { nullable: 1, rs: 1, show: s => s.policyType !== 'HEALTH' }),
      F.num('premiumAmount', 'Premium', { req: 1, rs: 1, zero: 1 }), F.chips('premiumFrequency', 'Paid', FREQ3),
      F.date('startDate', 'Start date (optional)', { opt: 1 }), F.date('nextDueDate', 'Next premium due (optional)', { opt: 1 }), F.date('premiumEndDate', 'Last premium date (optional) — when you stop paying', { opt: 1 }), F.date('maturityDate', 'Maturity / policy end date (optional) — when the policy ends or pays out', { opt: 1 }),
      F.num('bonusSoFar', 'Bonus added so far (optional)', { nullable: 1, rs: 1, show: s => s.payBasis === 'BONUS' }),
      F.num('maturityAmount', 'Expected amount at maturity (optional)', { nullable: 1, rs: 1, show: s => s.payBasis === 'BONUS' || s.payBasis === 'OTHER' || s.payBasis === 'GUARANTEED' }),
      F.text('formulaNote', 'How it pays out (your own note)', { ph: 'e.g. 10x annual premium at age 60', show: s => s.payBasis === 'OTHER' }),
      F.chips('hasCashValue', 'Has a cash / surrender value?', [['true', 'Yes'], ['false', 'No']], { show: s => s.payBasis !== 'MARKET' }),
      F.num('currentSurrenderValue', st => st.payBasis === 'MARKET' ? 'Fund value now' : 'Surrender value now', { rs: 1, zero: 1, show: s => s.payBasis === 'MARKET' || s.hasCashValue === 'true' }),
      F.text('nominee', 'Nominee (optional)'), F.text('waitingNote', 'Waiting period / exclusions (your note, optional)', { ph: 'e.g. 4 years for pre-existing illness', show: s => s.policyType === 'HEALTH' }) ],
    pre: st => { if (!st.policyStatus) st.policyStatus = 'ACTIVE'; if (!st.healthPlan) st.healthPlan = 'INDIVIDUAL'; if (!Array.isArray(st.extraCovers)) st.extraCovers = []; if (st.waitingNote == null) st.waitingNote = ''; if (st.insuredPerson == null) st.insuredPerson = '';
      st.hasCashValue = String(!!st.hasCashValue); if (!st.payBasis) st.payBasis = INS_BASIS[st.policyType] || 'NONE'; if (st.deathBenefit == null) st.deathBenefit = ''; if (st.bonusSoFar == null) st.bonusSoFar = ''; if (st.maturityAmount == null) st.maturityAmount = ''; },
    fix: st => { if (st._pt !== undefined && st._pt !== st.policyType && INS_BASIS[st.policyType]) st.payBasis = INS_BASIS[st.policyType]; st._pt = st.policyType; },
    check: (rec, st, src) => { if (rec.premiumEndDate && rec.maturityDate && rec.premiumEndDate > rec.maturityDate) return 'The last premium date cannot be after the maturity date.';
      const nk = v => String(v || '').replace(/\s+/g, '').toLowerCase(), b = currentBook();
      if (b && (b.insurancePolicies || []).some(x => !x.isArchived && x !== src && nk(x.insurerName) === nk(rec.insurerName) && nk(x.policyNumber) === nk(rec.policyNumber))) return 'Another policy of ' + rec.insurerName + ' already has this policy number.';
      return ''; },
    extra: (st, paint, api) => coversPanel(st, api),
    post: (rec, st, src) => { rec.extraCovers = (st.extraCovers || []).map(c => ({ kind: c.kind, amount: c.amount, note: c.note || '' })); rec.policyNumber = String(rec.policyNumber || '').trim(); if (!rec.healthPlan) rec.healthPlan = 'INDIVIDUAL'; if (rec.policyStatus !== 'ACTIVE' ) rec.nextDueDate = rec.policyStatus === 'LAPSED' || rec.policyStatus === 'PAID_UP' ? null : rec.nextDueDate; rec.hasCashValue = rec.payBasis === 'MARKET' || rec.hasCashValue === 'true'; if (!rec.hasCashValue) rec.currentSurrenderValue = 0; if (rec.payBasis !== 'GUARANTEED') rec.payouts = [];
      ['deathBenefit', 'bonusSoFar', 'maturityAmount'].forEach(k => { if (rec[k] === undefined) rec[k] = null; }); if (rec.formulaNote === undefined) rec.formulaNote = ''; rec.nominee = rec.nominee || '';
      if (rec.hasCashValue && (!src || +src.currentSurrenderValue !== +rec.currentSurrenderValue || !src.hasCashValue)) rec.valueUpdatedAt = Date.now(); },
    entries: { key: 'payouts', label: 'Payouts you will receive', tab: 'Payouts', dateKey: 'date', amtLabel: 'Amount', addLabel: 'Add payout', show: st => st.payBasis === 'GUARANTEED', extra: { received: false } },
    make: () => ({ policyName: '', policyNumber: '', insuredPerson: '', policyStatus: 'ACTIVE', healthPlan: 'INDIVIDUAL', waitingNote: '', extraCovers: [], insurerName: '', policyType: 'TERM', payBasis: 'NONE', startDate: null, maturityDate: null, premiumEndDate: null, sumAssured: '', deathBenefit: null, premiumAmount: '', premiumFrequency: 'ANNUALLY', premiumPaymentTermYears: null, nextDueDate: null, bonusSoFar: null, maturityAmount: null, formulaNote: '', nominee: '', payouts: [], hasCashValue: false, currentSurrenderValue: 0, valueUpdatedAt: null, isArchived: false }) },
  metal: { arr: 'metalHoldings', idOf: x => metalLabel(x), noun: 'gold / silver', fields: [
      F.chips('metalType', 'Metal', [['GOLD', 'Gold'], ['SILVER', 'Silver']]), F.chips('caratType', 'Purity', st => st.metalType === 'SILVER' ? ['999', '925'].map(v => [v, v]) : ['24K', '22K', '18K', '14K'].map(v => [v, v])),
      F.chips('form', 'Form', [['PHYSICAL', 'Physical'], ['DIGITAL', 'Digital']]), F.num('quantityGrams', 'Quantity (grams)', { req: 1, min: 0.001 }), F.num('currentPricePerGram', 'Price per gram now', { nullable: 1, rs: 1 }) ],
    fix: st => { const ok = st.metalType === 'SILVER' ? ['999', '925'] : ['24K', '22K', '18K', '14K']; if (!ok.includes(st.caratType)) st.caratType = ok[st.metalType === 'SILVER' ? 0 : 1]; },
    post: rec => { rec.lastUpdatedAt = Date.now(); },
    make: () => ({ metalType: 'GOLD', caratType: '22K', form: 'PHYSICAL', quantityGrams: '', currentPricePerGram: null, lastUpdatedAt: null, isArchived: false }) },
});

// Extra covers on an insurance policy (riders / add-ons that have their own amount). Shown separately; never added to Life cover or Net Worth.
function coversPanel(st, api) {
  const list = st.extraCovers = st.extraCovers || [], cv = st._cv = st._cv || { kind: 'CI', amount: '', note: '' };
  return h('div', { class: 'card inner covers' }, h('div', { class: 'flbl' }, 'Extra covers (riders or add-ons)'),
    h('p', { class: 'small' }, 'Critical illness, accidental death or any add-on with its own amount. They are shown separately and are not added to Life cover.'),
    h('div', { class: 'erows' }, list.map((c, i) => h('div', { class: 'erow' }, h('span', null, (COVER_KIND[c.kind] || 'Other') + ' · ' + money(c.amount) + (c.note ? ' · ' + c.note : '')),
      h('button', { class: 'x', type: 'button', 'aria-label': 'Remove cover', onclick: () => { if (!confirm('Remove this extra cover?')) return; list.splice(i, 1); st._repaint && st._repaint(); } }, '×')))),
    chipRow(Object.entries(COVER_KIND), () => cv.kind, v => { cv.kind = v; }),
    h('div', { class: 'two' }, h('input', { type: 'text', inputmode: 'decimal', placeholder: 'Cover amount', value: cv.amount, 'aria-label': 'Cover amount', autocomplete: 'off', oninput: e => { cv.amount = e.target.value.replace(/,/g, ''); } }),
      h('input', { type: 'text', placeholder: 'Note (optional)', value: cv.note, 'aria-label': 'Cover note', maxlength: 60, autocomplete: 'off', oninput: e => { cv.note = e.target.value; } })),
    h('button', { type: 'button', class: 'btn', onclick: () => { const a = Math.round(parseFloat(cv.amount) * 100) / 100; if (!(a > 0)) return api.fail('Enter the cover amount, above zero.'); list.push({ kind: cv.kind, amount: a, note: cv.note.trim() }); cv.amount = ''; cv.note = ''; api.fail(''); st._repaint && st._repaint(); } }, '+ Add cover'));
}
const ASSET_T = [['REAL_ESTATE', 'Real estate'], ['VEHICLE', 'Vehicle'], ['OTHER', 'Other']];
const LIAB_T = [['HOME_LOAN', 'Home loan'], ['CAR_LOAN', 'Car loan'], ['PERSONAL_LOAN', 'Personal loan'], ['OTHER', 'Other']];
const withCur = (list, k) => st => st[k] && !list.some(o => o[0] === st[k]) ? [...list, [st[k], assetLabel(st[k])]] : list;
// Loan prepayment: type an amount, see months and interest saved before applying (applies to the form; Save changes stores it).
const ppState = { open: false, amt: '', date: '', reduce: true };
function prepayPanel(st, repaint) {
  const unpaid = (st.payments || []).filter(p => !p.isPaid && !p.isPrepayment); if (!unpaid.length) return null;
  if (!ppState.open) return h('button', { class: 'btn', type: 'button', style: { margin: '10px 0' }, onclick: () => { ppState.open = true; ppState.amt = ''; ppState.date = dstr(Date.now()); repaint(); } }, '＋ Add prepayment (pay extra, save interest)');
  const rate = parseFloat(String(st.annualInterestRatePercent).replace(/,/g, '')) || 0, bal = unpaid[0].openingBalance;
  const prev = h('div'), apply = h('button', { class: 'btn primary', type: 'button' }, 'Apply'); let res = null;
  const upd = () => { const amt = parseFloat(String(ppState.amt).replace(/,/g, '')), ok = amt > 0 && amt <= bal + 0.5;
    res = amt > 0 ? loanPrepay(st.payments, amt, ppState.date ? tsOf(ppState.date) : Date.now(), ppState.reduce, rate) : null; apply.disabled = !ok || !res;
    prev.replaceChildren(!(amt > 0) ? h('p', { class: 'small' }, 'Outstanding principal now ' + money(bal) + '. Enter an amount to see the effect.') : amt > bal + 0.5 ? h('p', { class: 'err' }, 'That is more than the outstanding ' + money(bal) + '.')
      : h('div', { class: 'okbox' }, res.closes ? h('b', null, 'This closes the loan.') : h('b', null, ppState.reduce ? 'Same EMI ' + money(res.firstEmi) + ', ' + res.months + ' months left instead of ' + res.monthsBefore : 'New EMI ' + money(res.firstEmi) + ' for the same ' + res.months + ' months'),
        h('div', { class: 'small' }, 'Interest still to pay: ' + money(res.interestLeftBefore) + ' → ' + money(res.interestLeftAfter) + ' · you save ' + money(res.saved)))); };
  apply.onclick = () => { if (!res) return; st.payments = res.payments; ppState.open = false; repaint(); };
  const box = h('div', { class: 'item', style: { margin: '10px 0' } }, h('div', { class: 'flbl' }, 'Prepayment amount'),
    h('input', { type: 'text', inputmode: 'decimal', value: ppState.amt, placeholder: 'Extra amount you will pay now', 'aria-label': 'Prepayment amount', autocomplete: 'off', oninput: e => { ppState.amt = e.target.value; upd(); } }),
    h('div', { class: 'flbl' }, 'Date'), h('input', { type: 'date', value: ppState.date, 'aria-label': 'Prepayment date', onchange: e => { ppState.date = e.target.value; upd(); } }),
    h('div', { class: 'flbl' }, 'After this prepayment'), chipRow([[true, 'Shorter tenure'], [false, 'Lower EMI']], () => ppState.reduce, v => { ppState.reduce = v; upd(); }), prev,
    h('div', { class: 'actions' }, apply, h('button', { class: 'btn ghost', type: 'button', onclick: () => { ppState.open = false; repaint(); } }, 'Cancel')),
    h('p', { class: 'small' }, 'Apply updates the schedule here. Then press Save changes to keep it.'));
  upd(); return box;
}
const loanChanged = (a, b) => ['principal', 'annualInterestRatePercent', 'tenureMonths'].some(k => a[k] !== b[k]) || dstr(a.startDate) !== dstr(b.startDate);
const loanNums = s => ({ p: parseFloat(String(s.principal).replace(/,/g, '')), r: parseFloat(String(s.annualInterestRatePercent).replace(/,/g, '')) || 0, n: parseInt(s.tenureMonths, 10) });
Object.assign(WSPEC, {
  asset: { arr: 'manualAssets', nameKey: 'name', noun: 'asset', fields: [
      F.text('name', 'Name', { req: 1, ph: 'e.g. Flat in Pune, Honda City' }), F.chips('assetType', 'Type', null, { }), F.num('currentValue', 'Current value', { req: 1, rs: 1, zero: 1 }) ],
    post: rec => { rec.lastUpdatedByUserAt = Date.now(); },
    make: () => ({ name: '', assetType: 'REAL_ESTATE', currentValue: '', lastUpdatedByUserAt: Date.now(), isArchived: false }) },
  receivable: { arr: 'wealthReceivables', nameKey: 'personName', noun: 'money lent / owed to you', fields: [
      F.text('personName', 'Who owes you', { req: 1, ph: 'e.g. Rahul' }), F.text('note', 'Note (optional)', { ph: 'e.g. loan, deposit' }),
      F.num('originalAmount', 'Amount lent (optional)', { nullable: 1, rs: 1 }), F.num('currentAmount', 'Amount still to receive', { req: 1, rs: 1, zero: 1 }),
      F.num('monthlyInstallment', 'Monthly instalment (optional)', { nullable: 1, rs: 1 }), F.date('nextDueDate', 'Next instalment due on (optional)', { opt: 1 }) ],
    entries: { key: 'repayments', label: 'Repayments received', tab: 'Repayments', dateKey: 'date', amtLabel: 'Amount', addLabel: 'Add repayment' },
    post: rec => { rec.lastUpdatedAt = Date.now(); const lent = +rec.originalAmount;   // if the amount lent is known, the balance is lent minus everything repaid
      if (lent > 0 && Array.isArray(rec.repayments)) rec.currentAmount = Math.max(0, Math.round((lent - rec.repayments.reduce((s, x) => s + (+x.amount || 0), 0)) * 100) / 100);
      if (!(rec.monthlyInstallment > 0) || !(rec.currentAmount > 0)) rec.nextDueDate = rec.currentAmount > 0 ? rec.nextDueDate : null; },
    make: () => ({ uid: newUid(), personName: '', note: '', originalAmount: null, currentAmount: '', monthlyInstallment: null, nextDueDate: null, repayments: [], lastUpdatedAt: Date.now(), isArchived: false }) },
  ledger: { arr: 'wealthLedger', nameKey: 'name', noun: 'ledger account', fields: [], make: () => ({ uid: newUid(), name: '', note: '', entries: [], createdAt: Date.now(), isArchived: false }) },
  kametti: { arr: 'kamettiAccounts', nameKey: 'name', noun: 'Kametti', fields: [
      F.text('name', 'Name', { req: 1, ph: 'e.g. Kametti A' }), F.num('monthlyAmount', 'Monthly amount', { req: 1, min: 0.01, rs: 1 }), F.num('totalMonths', 'Total months', { req: 1, int: 1, min: 1 }), F.date('startDate', 'Started on', { req: 1 }) ],
    entries: { key: 'entries', label: 'Deposits and payout', tab: 'Entries', dateKey: 'entryDate', amtLabel: 'Amount', addLabel: 'Add entry', typeKey: 'isWon', types: [['false', 'Deposit'], ['true', 'Won (pot received)']],
      build: (ne, st, ents) => {
        if (ne.type === 'true') { const pot = (parseFloat(st.monthlyAmount) || 0) * (parseInt(st.totalMonths, 10) || 0); if (!(pot > 0)) return 'Fill the monthly amount and total months first; the pot is monthly amount x months.';
          if (ents.some(e => e.isWon)) return 'The Won payout is already recorded for this Kametti.'; return { amount: -Math.round(pot * 100) / 100, entryDate: tsOf(ne.date), isWon: true }; }
        const v = Math.round(parseFloat(ne.vals.amt) * 100) / 100; if (!(v > 0)) return 'Enter an amount above zero for the deposit.'; return { amount: v, entryDate: tsOf(ne.date), isWon: false }; } },
    make: () => ({ name: '', monthlyAmount: '', startDate: Date.now(), totalMonths: '', entries: [], isArchived: false }) },
  liability: { arr: 'liabilities', nameKey: 'name', noun: 'liability', fields: [
      F.text('name', 'Name', { req: 1, ph: 'e.g. HDFC credit card' }), F.chips('liabilityType', 'Type', null, {}),
      F.chips('_mode', 'How is it repaid?', [['FULL', 'One payment (no interest)'], ['EMI', 'EMIs with interest']]),
      F.num('outstandingBalance', 'Amount still to pay', { req: 1, rs: 1, zero: 1 }),
      F.num('originalAmount', 'Amount owed originally (optional)', { nullable: 1, rs: 1, show: s => s._mode === 'FULL' }),
      F.num('monthlyInstallment', 'Monthly instalment (optional)', { nullable: 1, rs: 1, show: s => s._mode === 'FULL' }),
      F.date('dueDate', 'Pay by / next instalment due (optional)', { opt: 1, show: s => s._mode === 'FULL' }),
      F.num('principalAmount', 'Original amount', { req: 1, rs: 1, min: 0.01, show: s => s._mode === 'EMI' }), F.num('interestRate', 'Interest rate (% per year)', { show: s => s._mode === 'EMI', zero: 1 }),
      F.num('emiAmount', 'EMI per month', { req: 1, rs: 1, min: 0.01, show: s => s._mode === 'EMI' }), F.num('tenureMonths', 'Tenure (months)', { req: 1, int: 1, min: 1, show: s => s._mode === 'EMI' }),
      F.date('startDate', 'Started on', { req: 1, show: s => s._mode === 'EMI' }) ],
    entries: { key: 'payments', label: 'Payments made', tab: 'Payments', dateKey: 'date', amtLabel: 'Amount', addLabel: 'Add payment', mode: { opts: [['CASH', 'Cash'], ['TRANSFER', 'Bank transfer'], ['UPI', 'UPI']] },
      show: st => st._mode === 'FULL' },
    pre: st => { st._mode = (+st.emiAmount > 0 || +st.tenureMonths > 0 || +st.interestRate > 0) ? 'EMI' : 'FULL'; },
    post: (rec, st, src) => { if (rec._mode === 'FULL') { const o = +rec.originalAmount; if (o > 0 && Array.isArray(rec.payments)) rec.outstandingBalance = Math.max(0, Math.round((o - rec.payments.reduce((a, x) => a + (+x.amount || 0), 0)) * 100) / 100); if (!(rec.monthlyInstallment > 0)) rec.monthlyInstallment = null; if (!(rec.outstandingBalance > 0) && rec.monthlyInstallment) rec.dueDate = null; rec.principalAmount = rec.outstandingBalance; rec.interestRate = 0; rec.tenureMonths = 0; rec.emiAmount = 0; rec.startDate = src ? src.startDate : Date.now(); rec.dueDate = rec.dueDate || null; } else rec.dueDate = null; delete rec._mode; },
    make: () => ({ name: '', liabilityType: 'CREDIT_CARD', originalAmount: null, monthlyInstallment: null, payments: [], principalAmount: '', interestRate: '', tenureMonths: '', emiAmount: '', startDate: Date.now(), outstandingBalance: '', dueDate: null, isArchived: false }) },
  card: { arr: 'liabilities', nameKey: 'name', noun: 'credit card', fields: [
      F.text('name', 'Card name', { req: 1, ph: 'e.g. HDFC credit card' }),
      F.num('outstandingBalance', 'Amount still to pay', { req: 1, rs: 1, zero: 1 }),
      F.date('dueDate', 'Pay by (optional)', { opt: 1 }),
      F.chips('repeatsMonthly', 'Repeats every month?', [['false', 'No (one bill)'], ['true', 'Yes, same day each month']]),
      F.num('repeatMonthsLeft', 'Number of EMIs / months to repeat (optional)', { nullable: 1, int: 1, min: 1, show: s => s.repeatsMonthly === 'true' }),
      { k: '_rnote', t: 'note', text: s => s.repeatsMonthly === 'true' ? 'After you mark a bill paid, the pay-by date moves to the same day next month and you are reminded again. Update the amount when the new bill arrives. With a number, the repeat stops by itself after that many payments; leave it empty to repeat until you stop it.' : '' } ],
    entries: { key: 'payments', label: 'Spends and payments', tab: 'Spends & payments', dateKey: 'date', amtLabel: 'Amount', addLabel: 'Add entry', typeKey: 'kind', types: [['PAY', 'Payment (lowers pending)'], ['SPEND', 'Spend (raises pending)']], typeOf: e => e.kind || 'PAY', extra: { adj: true }, effect: e => e.adj ? (e.kind === 'SPEND' ? 1 : -1) * (+e.amount || 0) : 0,
      read: e => ({ vals: { amt: String(Math.abs(e.amount)) }, type: e.kind || 'PAY', mode: e.paymentMode }), mode: { opts: [['CASH', 'Cash'], ['TRANSFER', 'Bank transfer'], ['UPI', 'UPI']] },
      sum: st => 'Pending now ' + money(parseFloat(st.outstandingBalance) || 0) + '. A payment lowers it and a spend raises it, automatically. Entries from before this version only stay as a record.', line: e => (e.kind === 'SPEND' ? 'Spend ' : 'Payment ') + money(e.amount) + (e.paymentMode ? ' · ' + ({ CASH: 'cash', TRANSFER: 'bank transfer', UPI: 'UPI' }[e.paymentMode] || '') : '') },
    extra: (st, paint, api) => cardEmiBox(st, paint, api),
    pre: st => { st.repeatsMonthly = String(!!st.repeatsMonthly); st.emiPlans = JSON.parse(JSON.stringify(st.emiPlans || [])); },
    check: rec => rec.repeatsMonthly === 'true' && !rec.dueDate ? 'Choose the pay-by date first; the reminder repeats on the same day every month.' : '',
    post: (rec, st, src) => { rec.repeatsMonthly = rec.repeatsMonthly === 'true'; if (!rec.repeatsMonthly || !(rec.repeatMonthsLeft > 0)) rec.repeatMonthsLeft = null; rec.liabilityType = 'CREDIT_CARD'; rec.emiPlans = st.emiPlans || []; if (!(+rec.emiAmount > 0)) { rec.principalAmount = rec.outstandingBalance; rec.interestRate = 0; rec.tenureMonths = 0; rec.emiAmount = 0; } rec.startDate = rec.startDate || (src ? src.startDate : Date.now()); rec.dueDate = rec.dueDate || null; },
    make: () => ({ name: '', liabilityType: 'CREDIT_CARD', payments: [], emiPlans: [], repeatsMonthly: false, repeatMonthsLeft: null, principalAmount: 0, interestRate: 0, tenureMonths: 0, emiAmount: 0, startDate: Date.now(), outstandingBalance: '', dueDate: null, isArchived: false }) },
  loan: { arr: 'loans', nameKey: 'name', noun: 'loan', fields: [
      F.text('name', 'Name', { req: 1, ph: 'e.g. Home loan' }), F.text('lenderName', 'Lender (optional)', { ph: 'e.g. SBI' }),
      F.pick('lenderName', 'Lender (optional)', 'bank'),
      F.num('principal', 'Loan amount', { req: 1, min: 0.01, rs: 1 }), F.num('annualInterestRatePercent', 'Interest rate (% per year)', { req: 1, zero: 1 }), F.num('tenureMonths', 'Tenure (months)', { req: 1, int: 1, min: 1 }),
      F.date('startDate', 'Loan start date', { req: 1 }),
      { k: '_note', t: 'note', text: s => { const { p, r, n } = loanNums(s); if (!(p > 0) || !(n > 0)) return ''; const e = loanEmi(p, r, n); return 'EMI will be ' + money(e) + ' a month · total interest about ' + money(e * n - p) + '. First EMI is due one month after the start date.'; } } ],
    check: (rec, st, src) => { if (!src) return ''; const ch = loanChanged(rec, src); if (ch && (src.payments || []).some(p => p.isPaid || p.isPrepayment)) return 'The amount, rate, tenure and start date cannot be changed after an EMI is marked paid. You can still change the name and lender, or delete the loan and add it again.'; return ''; },
    post: (rec, st, src) => { const ch = !src || loanChanged(rec, src);
      if (ch) { rec.payments = loanSchedule(rec.principal, rec.annualInterestRatePercent, rec.tenureMonths, rec.startDate); } else rec.payments = st.payments; rec.emiAmount = !ch && src && src.emiAmount ? src.emiAmount : Math.round(loanEmi(rec.principal, rec.annualInterestRatePercent, rec.tenureMonths)); },
    extra: (st, repaint, api, isEdit) => {
      if (!isEdit || !(st.payments || []).length) return null;
      const pays = st.payments, unpaid = pays.filter(p => !p.isPaid && !p.isPrepayment), paidN = pays.filter(p => p.isPaid).length;
      const showAll = st._all, rows = (showAll ? pays : unpaid.slice(0, 6));
      return h('div', null, h('div', { class: 'flbl' }, `EMIs: ${paidN} of ${pays.length} paid`),
        h('div', { class: 'erows' }, rows.map(p => p.isPrepayment ? h('div', { class: 'erow' }, h('span', null, 'Prepayment · ' + fmtDate(p.dueDate) + ' · ' + (p.prepaymentReduceTenure ? 'shorter tenure' : 'lower EMI')), h('b', null, money(p.emiAmount)))
          : h('div', { class: 'erow' }, h('span', null, '#' + p.installmentNumber + ' · ' + fmtDate(p.dueDate)), h('b', null, money(p.emiAmount)),
          h('button', { class: 'btn' + (p.isPaid ? ' ghost' : ''), type: 'button', onclick: () => { p.isPaid = !p.isPaid; p.paidDate = p.isPaid ? Date.now() : null; repaint(); } }, p.isPaid ? 'Paid ✓ (undo)' : 'Mark paid')))),
        prepayPanel(st, repaint),
        pays.length > rows.length || showAll ? h('button', { class: 'link', type: 'button', onclick: () => { st._all = !st._all; repaint(); } }, showAll ? 'Show fewer' : 'Show all ' + pays.length + ' EMIs') : null);
    },
    make: () => ({ name: '', lenderName: '', principal: '', annualInterestRatePercent: '', tenureMonths: '', startDate: Date.now(), emiAmount: 0, payments: [], isArchived: false }) },
  goal: { arr: 'goals', nameKey: 'name', noun: 'goal', noNW: 1, fields: [
      F.text('name', 'Goal name', { req: 1, ph: 'e.g. Home down payment' }), F.num('targetAmount', 'Target amount', { req: 1, min: 0.01, rs: 1 }), F.date('targetDate', 'Target date (optional)', { opt: 1 }) ],
    extra: (st, repaint) => {
      const rev = Object.fromEntries(Object.entries(GOAL_MAP).map(([a, b]) => [b, a])); st.linkedAssets = st.linkedAssets || [];
      const has = (t, n) => st.linkedAssets.some(l => l.type === t && l.name === n);
      const groups = computed().cats.filter(c => rev[c.key] && c.items.length);
      return h('div', null, h('div', { class: 'flbl' }, 'Money set aside for this goal (tick what counts)'),
        groups.length ? groups.map(c => h('div', null, h('div', { class: 'small', style: { marginTop: '8px' } }, c.label), c.items.map(i => { const t = rev[c.key], on = has(t, i.name);
          return h('label', { class: 'checkrow' }, h('input', { type: 'checkbox', checked: on, onchange: e => { if (e.target.checked) { if (!has(t, i.name)) st.linkedAssets.push({ type: t, name: i.name }); } else st.linkedAssets = st.linkedAssets.filter(l => !(l.type === t && l.name === i.name)); } }), h('span', null, i.name), h('b', null, money(i.value))); }))) : h('p', { class: 'small' }, 'Add some assets first, then link them here.'));
    },
    post: (rec, st) => { rec.linkedAssets = st.linkedAssets || []; },
    make: () => ({ name: '', targetAmount: '', targetDate: null, linkedAssets: [], isArchived: false }) },
  rent: { arr: 'rentReceivables', nameKey: 'propertyName', noun: 'rented property', noNW: 1, fields: [
      F.text('propertyName', 'Property', { req: 1, ph: 'e.g. Rohini flat' }), F.text('tenantName', 'Tenant name (optional)'), F.text('tenantPhone', 'Tenant phone (optional)'),
      F.num('monthlyRent', 'Monthly rent', { req: 1, min: 0.01, rs: 1 }), F.num('securityDeposit', 'Security deposit', { zero: 1, rs: 1 }), F.date('startDate', 'Tenant moved in on', { req: 1 }),
      F.chips('_link', 'When rent is received, also add it as income to (optional)', () => [['', 'Nowhere'], ...(S.data.books || []).filter(b => b.bookType === 'EXPENSE' && !b.isArchived).flatMap(b => (b.accounts || []).filter(a => !a.isArchived).map(a => [b.name + '||' + a.name, a.name + ' · ' + b.name]))]) ],
    pre: st => { st._link = st.linkedAccount ? st.linkedAccount.bookName + '||' + st.linkedAccount.accountName : ''; },
    post: rec => { const [bn, an] = String(rec._link || '').split('||'); rec.linkedAccount = rec._link && an ? { bookName: bn, accountName: an } : null; delete rec._link; },
    entries: { key: 'payments', label: 'Rent and deposit received', tab: 'Received', dateKey: 'receivedDate', amtLabel: 'Amount', addLabel: 'Add received', typeKey: 'entryType', types: [['RENT', 'Rent'], ['SECURITY', 'Security deposit']], mode: { opts: [['CASH', 'Cash'], ['TRANSFER', 'Bank transfer'], ['UPI', 'UPI']] },
      build: (ne, st, ents) => { const v = Math.round(parseFloat(ne.vals.amt) * 100) / 100; if (!(v > 0)) return 'Enter the amount received (above zero).'; const t = tsOf(ne.date); let due = t;
        if (ne.type === 'RENT' && typeof st.startDate === 'number') { const pd = rentPending({ startDate: st.startDate, payments: ents }, Date.now()).pending; if (pd.length) due = pd[0]; }
        return { amount: v, paymentMode: ne.mode, dueDate: due, receivedDate: t, entryType: ne.type }; },
      line: e => money(e.amount) + ' · ' + String(e.paymentMode || '').toLowerCase() },
    make: () => ({ propertyName: '', tenantName: '', tenantPhone: '', monthlyRent: '', securityDeposit: 0, startDate: Date.now(), payments: [], isArchived: false }) },
});
WSPEC.asset.fields[1].opts = withCur(ASSET_T, 'assetType'); WSPEC.liability.fields[1].opts = withCur(LIAB_T, 'liabilityType');
WSPEC.loan.fields.splice(1, 1); // keep only the lender picker
const wealthByName = (d, name) => activeBooks(d).find(b => b.name === name && b.bookType === 'WEALTH');
// Today's Net Worth point on the trend is recalculated after every Wealth change (so the Net Worth on/off switch shows up in the history too)
function snapToday(b, d) { const nw = Math.round(computeBook(b, d.rateHistory || []).netWorth * 100) / 100, t0 = new Date().setHours(0, 0, 0, 0), arr = b.netWorthSnapshots = b.netWorthSnapshots || [], x = arr.find(e => e.date >= t0); if (x) x.value = nw; else arr.push({ date: t0, value: nw }); }
const mutateWealth = fn => { const name = currentBook().name; return mutate(d => { const b = wealthByName(d, name); if (!b) throw new Error('This book was not found any more.'); fn(b, d); try { snapToday(b, d); } catch {} }); };
const tsOf = v => { const [y, m, d] = v.split('-').map(Number); return new Date(y, m - 1, d, 12).getTime(); };


// A searchable list of banks. Typing a name that is not in the list offers to add it.
function openBankPicker(cur, names, onPick, kind = 'bank') {
  const lab = KIND_LABEL[kind] || 'item';
  const all = cur && !names.some(n => sameName(n, cur)) ? [cur, ...names] : names;
  const q = h('input', { type: 'text', placeholder: 'Search, or type a new ' + lab + ' name…', 'aria-label': 'Search ' + lab + 's', autocomplete: 'off', autocapitalize: 'words' });
  const list = h('div', { class: 'blist', role: 'listbox' });
  const nice = t => t.replace(/\s+/g, ' ').trim().replace(/\w\S*/g, w => w === w.toLowerCase() || w === w.toUpperCase() && w.length > 4 ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : w);
  const done = (n, isNew) => { ov.remove(); onPick(n, isNew); };
  const paint = () => {
    const raw = q.value.trim(), t = raw.toLowerCase(), m = all.filter(n => !t || n.toLowerCase().includes(t));
    const rows = m.map(n => h('button', { type: 'button', role: 'option', class: 'bopt' + (sameName(n, cur) ? ' on' : ''), onclick: () => done(n, false) }, n, sameName(n, cur) ? ' ✓' : ''));
    if (raw && !all.some(n => sameName(n, raw))) { const addRow = h('button', { type: 'button', class: 'bopt add', onclick: () => done(kind === 'clientid' ? raw : nice(raw), true) }, '+ Add “' + (kind === 'clientid' ? raw : nice(raw)) + '” as a new ' + lab); if (rows.length) rows.push(addRow); else rows.unshift(addRow); }
    
    list.replaceChildren(...rows);
  };
  q.addEventListener('input', paint);
  q.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); const f = list.querySelector('.bopt'); if (f) f.click(); } });
  const sheet = h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Choose ' + lab },
    h('div', { class: 'sheethead' }, h('h2', null, 'Choose ' + (/^[aeiou]/.test(lab) ? 'an ' : 'a ') + lab), h('button', { class: 'x', type: 'button', 'aria-label': 'Close', onclick: () => ov.remove() }, '×')), q, list);
  const ov = h('div', { class: 'overlay picker', onclick: e => { if (e.target === ov) ov.remove(); } }, sheet);
  document.body.append(ov); paint(); setTimeout(() => q.focus(), 50);
}
function toggleRow(label, get, set) {
  const sw = h('button', { type: 'button', class: 'switch', role: 'switch' }, h('span', { class: 'knob' }));
  const paint = () => { sw.setAttribute('aria-checked', String(!!get())); sw.className = 'switch' + (get() ? ' on' : ''); };
  sw.onclick = () => { set(!get()); paint(); }; paint();
  return h('div', { class: 'switchrow' }, h('span', null, label), sw);
}
function openWealth(key, it, preset) {
  const spec = WSPEC[key], book = currentBook(), isEdit = !!it, src = isEdit ? it.src : null;
  const idOf = spec.idOf || (x => x[spec.nameKey]);
  const arr0 = book[spec.arr] || [], idx0 = isEdit ? arr0.indexOf(src) : -1, origName = isEdit ? idOf(src) : null;
  const st = JSON.parse(JSON.stringify(isEdit ? src : spec.make()));
  if (spec.pre) spec.pre(st);
  if (preset && !isEdit) Object.assign(st, preset);
  st._auto = !isEdit && !!spec.auto;
  if (spec.fields.some(f => f.t === 'tenure')) { const tm = +st.tenureMonths || 0; st._ty = tm ? String(Math.floor(tm / 12) || '') : ''; st._tm = tm % 12 ? String(tm % 12) : ''; st._td = +st.tenureExtraDays ? String(st.tenureExtraDays) : ''; }
  const ds = {}; spec.fields.forEach(f => { if (f.t === 'date') ds[f.k] = st[f.k] ? dstr(st[f.k]) : ''; if (f.t === 'num' && st[f.k] != null) st[f.k] = String(st[f.k]); if (f.t === 'chips' && st[f.k] != null && typeof f.opts !== 'function' && f.opts.some(o => typeof o[0] === 'string') && typeof st[f.k] !== 'string') st[f.k] = String(st[f.k]); });
  const ent = spec.entries, ents = ent ? (st[ent.key] || []) : null; if (ent) st[ent.key] = ents;
  const inputs = ent ? (ent.inputs || [{ k: 'amt', label: ent.amtLabel || 'Amount' }]) : [];
  const ne = { date: dstr(Date.now()), vals: {}, type: ent && ent.types ? ent.types[0][0] : null, mode: ent && ent.mode ? ent.mode.opts[0][0] : null };
  const ui = { tab: 'details', edit: null };   // which tab is open, and which entry (index) is being corrected
  const newPicks = [];
  const gType = key === 'hold' ? null : (Object.entries(GOAL_MAP).find(([, v]) => v === key) || [])[0] || null;
  const canGoal = !!gType || key === 'hold';
  const gl = { sel: '', name: '', target: '' };
  if (isEdit && canGoal) { const t0 = key === 'hold' ? (src.kind === 'MF' ? 'MUTUAL_FUND' : 'DEMAT') : gType, g0 = (book.goals || []).find(g => !g.isArchived && (g.linkedAssets || []).some(l => l.type === t0 && l.name === origName)); if (g0) gl.sel = g0.name; }
  const gl0 = gl.sel;
  sheetForm((isEdit ? 'Edit ' : 'Add ') + spec.noun, api => {
    const fl = f => typeof f.label === 'function' ? f.label(st) : f.label;
    const fieldsBox = h('div', null), entBox = h('div', null), extraBox = h('div', null);
    let liveX = () => {};
    const autoOf = o => (spec.autoName || []).map(k => String(o[k] == null ? '' : o[k]).trim()).filter(Boolean).join(' ');
    const prev = h('div', { class: 'small prevname' });
    const updPrev = () => { if (!spec.autoName) return; const n = autoOf(st) || (isEdit ? src.name : ''); prev.textContent = n ? 'Will be saved as: “' + n + '”' : 'The name is made from ' + spec.autoHint + '.'; };
    const renderField = f => {
        let ctl;
        if (f.t === 'note') { const t = f.text(st); return t ? h('div', { class: 'small autonote' }, t) : null; }
        if (f.t === 'chips') { const o = typeof f.opts === 'function' ? f.opts(st) : f.opts; ctl = chipRow(o, () => st[f.k], v => { st[f.k] = v; if (spec.onChip) spec.onChip(f.k, v, st); if (spec.auto) { if (f.k === 'payoutMode') st._auto = true; else if (f.k === 'interestType') st._auto = false; if (st._auto) spec.auto(st); } paint(); }); }
        else if (f.t === 'date') ctl = h('input', { type: 'date', value: ds[f.k], 'aria-label': fl(f), oninput: e => { ds[f.k] = e.target.value; liveX(); } });
        else if (f.t === 'pick') { const btn = h('button', { type: 'button', class: 'pickbtn' }, ''); const paintB = () => { btn.textContent = st[f.k] ? st[f.k] : 'Choose ' + (/^[aeiou]/.test(KIND_LABEL[f.kind]) ? 'an ' : 'a ') + KIND_LABEL[f.kind] + '…'; btn.className = 'pickbtn' + (st[f.k] ? '' : ' empty'); btn.append(h('span', { class: 'chev' }, '▾')); }; paintB();
          btn.onclick = () => openBankPicker(st[f.k], optionList(f.kind, S.data), (n, isNew) => { st[f.k] = n; if (isNew && !newPicks.some(x => x.kind === f.kind && sameName(x.name, n))) newPicks.push({ kind: f.kind, name: n }); paintB(); updPrev(); }, f.kind); ctl = btn; }
        else if (f.t === 'tenure') ctl = h('div', { class: 'ten3' }, [['_ty', 'Years'], ['_tm', 'Months'], ['_td', 'Days']].map(([k, l]) => h('label', { class: 'tenbox' }, h('input', { type: 'text', inputmode: 'numeric', value: st[k] || '', placeholder: '0', 'aria-label': l, autocomplete: 'off', oninput: e => { st[k] = e.target.value.replace(/\D/g, ''); if (spec.auto) { st._auto = true; paint(); } } }), h('span', null, l))));
        else ctl = h('input', { type: 'text', value: st[f.k] == null ? '' : String(st[f.k]), inputmode: f.t === 'num' ? 'decimal' : null, placeholder: f.ph || '', 'aria-label': fl(f), autocomplete: 'off', oninput: e => { st[f.k] = e.target.value; updPrev(); refreshNotes(); liveX(); } });
        if (f.t === 'num' && CALC_KEYS.has(f.k)) return h('div', null, h('div', { class: 'flbl' }, fl(f)), calcField(ctl, st, f, paint));
        return h('div', null, h('div', { class: 'flbl' }, fl(f)), ctl);
    };
    const wraps = spec.fields.map(() => h('div', null)); fieldsBox.append(...wraps);
    const refreshNotes = () => spec.fields.forEach((f, ix) => { if (f.t === 'note') { const n = renderField(f); wraps[ix].replaceChildren(...(n ? [n] : [])); } });
    const chg = fn => { const bak = JSON.stringify(ents); fn(); if (ent.after) { const m = ent.after(st, ents); if (m) { ents.splice(0, ents.length, ...JSON.parse(bak)); api.fail(m); paint(); return false; } }
      if (ent.effect) { const eff = a => a.reduce((sum, x) => sum + ent.effect(x), 0), d = eff(ents) - eff(JSON.parse(bak)); if (d) { st.outstandingBalance = String(Math.max(0, Math.round(((parseFloat(st.outstandingBalance) || 0) + d) * 100) / 100)); st._force = ['outstandingBalance']; } }
      api.fail(''); paint(); return true; };
    const paint = () => {
      if (spec.fix) spec.fix(st);
      if (spec.auto && st._auto) spec.auto(st);
      spec.fields.forEach((f, ix) => {
        const w = wraps[ix]; const vis = !f.show || f.show(st); w.hidden = !vis; if (!vis) return;
        if (w._done && typeof f.label === 'function') { const lb = w.querySelector('.flbl'); if (lb) lb.textContent = fl(f); }
        if (!(f.t === 'chips' || f.t === 'note') && w._done && !(st._force && st._force.includes(f.k))) return;
        w._done = true; const node = renderField(f); w.replaceChildren(...(node ? [node] : []));
      });
      if (spec.autoName) { updPrev(); if (!prev.parentNode) { let li = 0; spec.fields.forEach((f, ix) => { if (spec.autoName.includes(f.k)) li = ix; }); wraps[li].after(prev); } }
      st._force = null; st._repaint = paint;
      if (spec.extra) { liveX = () => { if (!spec.liveExtra) return; const x2 = spec.extra(st, paint, api, isEdit, src, ds); extraBox.replaceChildren(...(x2 ? [x2] : [])); }; const xn = spec.extra(st, paint, api, isEdit, src, ds); extraBox.replaceChildren(...(xn ? [xn] : [])); }
      if (ent) {
        const sorted = ents.map((e, i) => ({ e, i })).sort((a, b) => b.e[ent.dateKey] - a.e[ent.dateKey]);
        const dIn = h('input', { type: 'date', value: ne.date, 'aria-label': 'Date', oninput: e => { ne.date = e.target.value; } });
        const ins = inputs.map(inp => h('input', { type: 'text', inputmode: 'decimal', placeholder: inp.label, value: ne.vals[inp.k] || '', 'aria-label': inp.label, autocomplete: 'off', oninput: e => { ne.vals[inp.k] = e.target.value.replace(/,/g, ''); } }));
        const add = h('button', { type: 'button', class: 'btn', onclick: () => {
          if (!ne.date) return api.fail('Choose the date of the entry.');
          let row;
          if (ent.build) { row = ent.build(ne, st, ui.edit != null ? ents.filter((_, k) => k !== ui.edit) : ents); if (typeof row === 'string') return api.fail(row); }
          else { const v = Math.round(parseFloat(ne.vals.amt) * 100) / 100; if (!(v > 0)) return api.fail('Enter a date and an amount above zero for the entry.');
            row = { amount: v, [ent.dateKey]: tsOf(ne.date), ...(ent.typeKey ? { [ent.typeKey]: ne.type } : {}), ...(ent.mode ? { paymentMode: ne.mode } : {}), ...(ent.extra || {}), ...(key === 'ppf' ? { note: '' } : {}) }; }
          chg(() => { if (ui.edit != null && ents[ui.edit]) { const old = ents[ui.edit]; ents[ui.edit] = { ...old, ...row, ...(old.dueDate != null && row.dueDate != null ? { dueDate: old.dueDate } : {}), ...(ent.effect && !old.adj ? { adj: false } : {}) }; ui.edit = null; ne.date = dstr(Date.now()); ne.vals = {}; }
            else { ents.push(row); ne.vals = {}; } }); } }, ui.edit != null ? 'Save this entry' : '+ ' + ent.addLabel);
        const show = e => ent.line ? ent.line(e) : money(e.amount);
        const tname = e => ent.types ? ((ent.types.find(t => t[0] === (ent.typeOf ? ent.typeOf(e) : String(e[ent.typeKey]))) || [0, ''])[1]) : '';
        entBox.replaceChildren(h('div', { class: 'flbl' }, ent.label), ent.sum ? h('div', { class: 'small autonote' }, ent.sum(st, ents)) : null,
          ent.types ? chipRow(ent.types, () => ne.type, v => { ne.type = v; }) : null,
          ent.mode ? chipRow(ent.mode.opts, () => ne.mode, v => { ne.mode = v; }) : null,
          ui.edit != null ? h('div', { class: 'small autonote' }, 'Correcting an entry. Change what is wrong and tap “Save this entry”.') : null,
          h('div', { class: 'two' }, h('div', null, dIn), h('div', { class: 'stack' }, ins)), h('div', { class: 'actions' }, add, ui.edit != null ? h('button', { type: 'button', class: 'btn', onclick: () => { ui.edit = null; ne.vals = {}; ne.date = dstr(Date.now()); api.fail(''); paint(); } }, 'Cancel') : null),
          h('div', { class: 'erows' }, sorted.map(({ e, i }) => h('div', { class: 'erow clk' + (ui.edit === i ? ' on' : ''), role: 'button', tabindex: 0, 'aria-label': 'Edit this entry', onclick: () => startEdit(i), onkeydown: ev => { if (ev.key === 'Enter') startEdit(i); } }, h('span', null, fmtDate(e[ent.dateKey]), tname(e) ? ' · ' + tname(e) : ''), h('b', null, show(e)),
            h('button', { class: 'x', type: 'button', 'aria-label': 'Remove entry', onclick: ev => { ev.stopPropagation(); if (!confirm('Remove this entry?')) return; chg(() => { ents.splice(i, 1); if (ui.edit === i) ui.edit = null; else if (ui.edit > i) ui.edit--; }); } }, '×')))),
          sorted.length ? h('div', { class: 'small' }, 'Tap an entry to correct it.') : null);
        if (boxes.ready) showTabs();
      }
    };
    const startEdit = i => { const e = ents[i]; if (!e) return; ui.edit = i; ne.date = dstr(e[ent.dateKey]);
      if (ent.read) { const r = ent.read(e); ne.vals = r.vals || {}; if (r.type != null) ne.type = String(r.type); if (r.mode) ne.mode = r.mode; }
      else { ne.vals = { amt: String(Math.abs(e.amount)) }; if (ent.typeKey) ne.type = String(e[ent.typeKey]); if (ent.mode && e.paymentMode) ne.mode = e.paymentMode; }
      api.fail(''); paint(); };
    const boxes = { ready: false };
    const tabs = ent ? h('div', { class: 'tabrow', role: 'tablist' }) : null, showTabs = () => {
      if (!tabs) return; const mk = (id, label) => h('button', { type: 'button', role: 'tab', class: 'chip2' + (ui.tab === id ? ' on' : ''), 'aria-selected': String(ui.tab === id), onclick: () => { ui.tab = id; showTabs(); } }, label);
      const has = !ent.show || ent.show(st); if (!has) ui.tab = 'details'; tabs.hidden = !has;
      tabs.replaceChildren(mk('details', 'Details'), mk('list', (ent.tab || ent.label) + ' (' + ents.length + ')'));
      const d = ui.tab === 'details'; [fieldsBox, extraBox, boxes.goal, boxes.nw].forEach(x => { if (x) x.hidden = !d; }); entBox.hidden = d; };
    paint();
    const save = h('button', { type: 'button', class: 'btn primary big' }, isEdit ? 'Save changes' : 'Add');
    save.onclick = () => {
      const rec = {};
      if (spec.auto && st._auto) spec.auto(st);
      for (const f of spec.fields.filter(f => !f.show || f.show(st))) {
        if (f.t === 'note') continue;
        if (f.t === 'chips') { rec[f.k] = st[f.k]; continue; }
        if (f.t === 'tenure') { const y = +st._ty || 0, mo = +st._tm || 0, d = +st._td || 0; if (y * 12 + mo + d <= 0) return api.fail('Enter the tenure: years, months and/or days (any one is enough).'); if (y > 50) return api.fail('That tenure looks too long.'); rec.tenureMonths = y * 12 + mo; rec.tenureExtraDays = d; continue; }
        if (f.t === 'date') { if (!ds[f.k]) { if (f.opt) { rec[f.k] = null; continue; } return api.fail('Choose “' + fl(f) + '”.'); } rec[f.k] = tsOf(ds[f.k]); continue; }
        const raw = String(st[f.k] == null ? '' : st[f.k]).trim().replace(/,/g, '');
        if (f.t === 'text' || f.t === 'pick') { if (f.req && !raw) return api.fail((f.t === 'pick' ? 'Choose ' : 'Enter ') + fl(f).toLowerCase() + '.'); rec[f.k] = String(st[f.k] == null ? '' : st[f.k]).trim(); continue; }
        if (!raw) { if (f.req) return api.fail('Enter ' + fl(f).toLowerCase() + '.'); rec[f.k] = f.nullable ? null : (f.def != null ? f.def : 0); continue; }
        const v = parseFloat(raw); if (!isFinite(v)) return api.fail('“' + fl(f) + '” must be a number.');
        if (f.min != null && v < f.min) return api.fail('“' + fl(f) + '” must be at least ' + f.min + '.'); if (!f.zero && !f.min && v < 0) return api.fail('“' + fl(f) + '” cannot be negative.');
        rec[f.k] = f.int ? Math.round(v) : Math.round(v * 10000) / 10000;
      }
      if (rec.interestRate != null && rec.interestRate > 100) return api.fail('The interest rate looks too high.');
      if (ent) rec[ent.key] = ents;
      if (spec.autoName) { const nm = autoOf(rec); if (nm) rec.name = nm; else if (isEdit) rec.name = src.name; else return api.fail('Enter ' + spec.autoHint + '.'); }
      if (spec.auto && rec.interestType == null) rec.interestType = st.interestType;
      if (!spec.noNW) rec.excludeFromNetWorth = !!st.excludeFromNetWorth;
      if (spec.check) { const m = spec.check(rec, st, src, isEdit); if (m) return api.fail(m); }
      if (spec.post) spec.post(rec, st, src);
      if (canGoal && gl.sel === '__new') { if (!gl.name.trim()) return api.fail('Enter the name of the new goal.'); if (!(parseFloat(String(gl.target).replace(/,/g, '')) > 0)) return api.fail('Enter the target amount of the new goal.'); if ((book.goals || []).some(g => !g.isArchived && sameName(g.name, gl.name.trim()))) return api.fail('A goal with that name already exists. Pick it from the list.'); }
      api.run(save, 'Saving…', () => mutateWealth((b, d) => {
        newPicks.forEach(({ kind, name }) => { d.customLists = d.customLists || {}; d.customLists[kind] = d.customLists[kind] || []; if (!optionList(kind, d).some(x => sameName(x, name))) d.customLists[kind].push(name); });
        b[spec.arr] = b[spec.arr] || []; let tgt;
        if (isEdit) { tgt = b[spec.arr][idx0]; if (!tgt || idOf(tgt) !== origName || tgt.isArchived) tgt = b[spec.arr].find(x => idOf(x) === origName && !x.isArchived); if (!tgt) throw new Error('This item was changed or removed on another device.'); }
        else { tgt = spec.make(); b[spec.arr].push(tgt); }
        Object.assign(tgt, rec);
        if (spec.after) spec.after(b, tgt, st, d);
        if (canGoal && (gl.sel !== gl0 || (isEdit && origName !== idOf(tgt)))) {
          const ty = key === 'hold' ? (tgt.kind === 'MF' ? 'MUTUAL_FUND' : 'DEMAT') : gType, nm = key === 'hold' ? tgt.name : idOf(tgt); b.goals = b.goals || [];
          b.goals.forEach(g => { g.linkedAssets = (g.linkedAssets || []).filter(l => !(l.type === ty && (l.name === origName || l.name === nm))); });
          let g = null;
          if (gl.sel === '__new') { g = { name: gl.name.trim(), targetAmount: Math.round(parseFloat(String(gl.target).replace(/,/g, '')) * 100) / 100, targetDate: null, linkedAssets: [], isArchived: false }; b.goals.push(g); }
          else if (gl.sel) g = b.goals.find(x => !x.isArchived && x.name === gl.sel);
          if (g) g.linkedAssets.push({ type: ty, name: nm });
        }
      })).then(ok => ok && toast(isEdit ? 'Saved ✓' : 'Added ✓'));
    };
    const extra = [];
    if (isEdit) { const del = h('button', { type: 'button', class: 'btn danger' }, 'Delete');
      del.onclick = () => { if (!confirm('Delete “' + origName + '”? It leaves your Net Worth, but you can bring it back from Settings > Recently deleted.')) return;
        api.run(del, 'Deleting…', () => mutateWealth(b => { const a = b[spec.arr] || []; let i = a[idx0] && idOf(a[idx0]) === origName && !a[idx0].isArchived ? idx0 : a.findIndex(x => idOf(x) === origName && !x.isArchived); if (i < 0) throw new Error('This item was already removed.'); a[i].isArchived = true; a[i].deletedAt = Date.now(); })).then(ok => ok && toast('Deleted · restore it from Settings')); }; extra.push(del); }
    const goalBox = h('div', null);
    const paintGoal = () => {
      const goals = (book.goals || []).filter(g => !g.isArchived);
      const sel = h('select', { 'aria-label': 'Goal', onchange: e => { gl.sel = e.target.value; paintGoal(); } }, h('option', { value: '' }, 'No goal'),
        goals.map(g => h('option', { value: g.name, selected: gl.sel === g.name }, g.name)), h('option', { value: '__new', selected: gl.sel === '__new' }, '+ New goal…'));
      goalBox.replaceChildren(h('div', { class: 'flbl' }, 'Link to a goal (optional)'), sel,
        gl.sel === '__new' ? h('div', { class: 'two' }, h('input', { type: 'text', placeholder: 'Goal name', value: gl.name, 'aria-label': 'New goal name', autocomplete: 'off', oninput: e => { gl.name = e.target.value; } }),
          h('input', { type: 'text', inputmode: 'decimal', placeholder: 'Target amount', value: gl.target, 'aria-label': 'New goal target', autocomplete: 'off', oninput: e => { gl.target = e.target.value; } })) : null);
    };
    if (canGoal) paintGoal();
    boxes.goal = canGoal ? goalBox : null; boxes.nw = spec.noNW ? null : toggleRow('Count in Net Worth', () => !st.excludeFromNetWorth, v => { st.excludeFromNetWorth = !v; }); boxes.ready = true; showTabs();
    return h('div', null, tabs, fieldsBox, extraBox, entBox, boxes.goal, boxes.nw, h('div', { class: 'actions' }, save, extra));
  });
}
// ---- PPF: move the balance of an old account into this one ----
const ppfRates = () => (S.data.rateHistory || []).filter(r => r.instrument === 'PPF');
function ppfMoveValue(s) { const dep = (s.deposits || []).filter(d => d.type !== 'INTEREST').map(d => [d.depositDate, ppfAmt(d)]); return Math.round(ppfEpfValue(dep, ppfRates(), Date.now(), true) * 100) / 100; }
function ppfTransferPanel(st, src) {
  const book = currentBook();
  const cands = (book.ppfAccounts || []).filter(a => !a.isArchived && !(src && a.name === src.name)); if (!cands.length) return null;
  const xf = st._xf = st._xf || { src: '', keepDate: true };
  const s = cands.find(a => a.name === xf.src);
  const box = h('div', { class: 'card2' }, h('div', { class: 'flbl' }, 'Moving from an old PPF account? (optional)'),
    h('select', { 'aria-label': 'Transfer from', onchange: e => { xf.src = e.target.value; e.target.closest('.card2').replaceWith(ppfTransferPanel(st, src)); } },
      h('option', { value: '' }, 'No transfer'), cands.map(a => h('option', { value: a.name, selected: a.name === xf.src }, a.name))));
  if (s) box.append(h('div', { class: 'okbox' }, 'Balance to move: ', h('b', null, money(ppfMoveValue(s))), ' (with interest so far)'),
    toggleRow('Keep the old account’s opening date (' + fmtDate(s.accountOpenDate) + ')', () => xf.keepDate, x => { xf.keepDate = x; }),
    h('div', { class: 'small' }, 'Happens when you press Save. The move is not counted as a new deposit towards the yearly limit, and the old account is hidden so nothing is counted twice.'));
  return box;
}
function ppfTransferApply(b, tgt, st) {
  const xf = st._xf; if (!xf || !xf.src) return;
  const s = (b.ppfAccounts || []).find(a => a.name === xf.src && !a.isArchived); if (!s || s === tgt) throw new Error('The old account was not found any more.');
  const v = ppfMoveValue(s); tgt.deposits = tgt.deposits || [];
  if (v > 0) tgt.deposits.push({ amount: v, depositDate: Date.now(), type: 'DEPOSIT', isTransfer: true, note: 'Transfer from ' + s.name });
  if (xf.keepDate && s.accountOpenDate) tgt.accountOpenDate = s.accountOpenDate;
  s.isArchived = true; s.transferredTo = tgt.name;
}

// ---- PPF / EPF: quick withdrawal from the account card ----
function openPfWithdraw(key, it) {
  const isP = key === 'ppf', arr = isP ? 'ppfAccounts' : 'epfAccounts', name = it.src.name;
  sheetForm('Withdraw from ' + name, api => {
    const st = { amt: '', date: dstr(Date.now()), note: '' };
    const amt = h('input', { type: 'text', inputmode: 'decimal', placeholder: 'Amount withdrawn', autocomplete: 'off', 'aria-label': 'Amount withdrawn', oninput: e => { st.amt = e.target.value.replace(/,/g, ''); } });
    const date = h('input', { type: 'date', value: st.date, 'aria-label': 'Date', oninput: e => { st.date = e.target.value; } });
    const note = h('input', { type: 'text', placeholder: 'Note (optional)', maxlength: 60, 'aria-label': 'Note', oninput: e => { st.note = e.target.value; } });
    const save = h('button', { type: 'button', class: 'btn primary big' }, 'Record withdrawal');
    save.onclick = () => {
      const v = Math.round(parseFloat(st.amt) * 100) / 100; if (!(v > 0)) return api.fail('Enter an amount above zero.'); if (!st.date) return api.fail('Choose the date.');
      if (v > it.value + 0.5) return api.fail('That is more than the balance (' + money(it.value) + ').');
      api.run(save, 'Saving…', () => mutateWealth(b => { const a = (b[arr] || []).find(x => x.name === name && !x.isArchived); if (!a) throw new Error('This account was not found any more.');
        if (isP) (a.deposits = a.deposits || []).push({ amount: -v, depositDate: tsOf(st.date), type: 'DEDUCTION', note: st.note || 'Withdrawal' });
        else (a.contributions = a.contributions || []).push({ amount: v, contributionDate: tsOf(st.date), tileType: 'WITHDRAWAL', isTransfer: false, note: st.note || 'Withdrawal' }); })).then(ok => ok && toast('Withdrawal recorded ✓'));
    };
    return h('div', null, h('p', { class: 'small' }, 'Balance now ' + money(it.value) + '. ' + (isP ? '' : 'Applies to the employee + employer balance. ') + 'Interest from the next month is worked out on the lower balance.'), amt, date, note, h('div', { class: 'actions' }, save));
  });
}

// ---- EPF: move the balance of an old account into this one ----
const epfRates = () => (S.data.rateHistory || []).filter(r => r.instrument === 'EPF');
function epfMoveValues(s) {
  const P = epfParts(s.contributions || []);
  return { ee: s.eeTransferredOut ? null : Math.round(ppfEpfValue(P.pairs, epfRates(), Date.now()) * 100) / 100, pen: s.pensionTransferredOut ? null : P.pension };
}
function epfTransferPanel(st, src) {
  const book = currentBook();
  const cands = (book.epfAccounts || []).filter(a => !a.isArchived && !(src && a.name === src.name) && !(a.eeTransferredOut && a.pensionTransferredOut));
  if (!cands.length) return null;
  const xf = st._xf = st._xf || { src: '', ee: true, pen: true };
  const s = cands.find(a => a.name === xf.src);
  const box = h('div', { class: 'card2' }, h('div', { class: 'flbl' }, 'Moving from an old PF account? (optional)'),
    h('select', { 'aria-label': 'Transfer from', onchange: e => { xf.src = e.target.value; xf.ee = true; xf.pen = true; const n = e.target.closest('.card2'); n.replaceWith(epfTransferPanel(st, src)); } },
      h('option', { value: '' }, 'No transfer'), cands.map(a => h('option', { value: a.name, selected: a.name === xf.src }, a.name))));
  if (s) {
    const v = epfMoveValues(s);
    box.append(
      v.ee == null ? h('div', { class: 'small' }, 'Employee + employer balance already moved.') : toggleRow('Move employee + employer balance · ' + money(v.ee) + ' (with interest so far)', () => xf.ee, x => { xf.ee = x; }),
      v.pen == null ? h('div', { class: 'small' }, 'Pension already moved.') : toggleRow('Move pension · ' + money(v.pen), () => xf.pen, x => { xf.pen = x; }),
      h('div', { class: 'small' }, 'This happens when you press Save. The old account then shows these amounts as moved (no double counting) and is hidden once both are moved. Pension often arrives later: move it now or come back and do it later.'));
  }
  return box;
}
function epfTransferApply(b, tgt, st) {
  const xf = st._xf; if (!xf || !xf.src) return;
  const s = (b.epfAccounts || []).find(a => a.name === xf.src && !a.isArchived); if (!s || s === tgt) throw new Error('The old account was not found any more.');
  const v = epfMoveValues(s), now = Date.now(); tgt.contributions = tgt.contributions || [];
  if (xf.ee && v.ee != null) { if (v.ee > 0) tgt.contributions.push({ amount: v.ee, contributionDate: now, tileType: 'EMPLOYEE_EMPLOYER', isTransfer: true, note: 'Transfer from ' + s.name }); s.eeTransferredOut = true; }
  if (xf.pen && v.pen != null) { if (v.pen > 0) tgt.contributions.push({ amount: v.pen, contributionDate: now, tileType: 'PENSION', isTransfer: true, note: 'Transfer from ' + s.name }); s.pensionTransferredOut = true; }
  if (s.eeTransferredOut && s.pensionTransferredOut) { s.isArchived = true; s.transferredTo = tgt.name; }
}

function openCash() {
  const book = currentBook(), prev = Math.round((+book.cashInHand || 0) * 100) / 100, st = { amt: '', mode: 'ADD', ex: !!book.cashExcludedFromNetWorth };
  sheetForm('Cash in hand', api => {
    const num = () => { const s = String(st.amt).replace(/,/g, '').trim(); if (!s) return 0; const v = parseFloat(s); return isFinite(v) && v >= 0 ? Math.round(v * 100) / 100 : NaN; };
    const after = () => { const v = num(); return isNaN(v) ? NaN : Math.round((prev + (st.mode === 'ADD' ? v : -v)) * 100) / 100; };
    const amt = h('input', { type: 'text', inputmode: 'decimal', class: 'amt', value: '', placeholder: '0', 'aria-label': 'Amount to add or subtract', autocomplete: 'off', oninput: e => { st.amt = e.target.value; paint(); } });
    const prevBox = h('div', { class: 'cashline' }), mode = h('div', null), pv = h('div', { class: 'cashline big' });
    const save = h('button', { type: 'button', class: 'btn primary big' }, 'Save');
    const paint = () => { const n = after(), bad = isNaN(n) || n < 0;
      mode.replaceChildren(chipRow([['ADD', '＋ Add'], ['SUB', '－ Subtract']], () => st.mode, v => { st.mode = v; paint(); }, v => v === 'ADD' ? '#16A34A' : '#DC2626'));
      pv.replaceChildren(h('span', null, 'Balance after'), h('b', { class: bad ? 'down' : (n > prev ? 'up' : n < prev ? 'down' : '') }, isNaN(n) ? '—' : money(n)));
      save.disabled = bad; };
    prevBox.append(h('span', null, 'Previous balance'), h('b', null, money(prev)));
    save.onclick = () => { const n = after(); if (isNaN(n)) return api.fail('Enter the amount as a number.'); if (n < 0) return api.fail('You cannot subtract more than the cash you have (' + money(prev) + ').');
      api.run(save, 'Saving…', () => mutateWealth(b => { b.cashInHand = n; if (st.ex) b.cashExcludedFromNetWorth = true; else delete b.cashExcludedFromNetWorth; })).then(ok => ok && toast('Cash updated ✓ ' + money(n))); };
    paint();
    return h('div', null, prevBox, h('div', { class: 'flbl' }, 'Amount to add or subtract'), amt, mode, pv, toggleRow('Count in Net Worth', () => !st.ex, v => { st.ex = !v; }), h('div', { class: 'actions' }, save));
  });
}
// "Owed to me" (I paid for someone) and "I owe" (someone paid for me): tied to the entry, settled with Mark as paid (no new accounting entry)
// an older "money owed to you" row (it has no entry behind it): mark it collected, optionally adding the money received as Income
function openOldOwed(r) {
  const book = currentBook(), bname = book.name, accs = (book.accounts || []).filter(a => !a.isArchived), cats = (book.categories || []).filter(x => !x.isArchived);
  const st = { rec: false, acc: (accs.find(a => a.isDefault) || accs[0] || {}).localId, cat: (cats[0] || {}).localId };
  sheetForm('Money owed to you', api => {
    const box = h('div'), paint = () => box.replaceChildren(
      toggleRow('Also record the money received (adds an Income entry)', () => st.rec, v => { st.rec = v; paint(); }),
      st.rec ? h('div', null, h('div', { class: 'flbl' }, 'Received into'), h('div', { class: 'chips' }, accs.map(a => h('button', { type: 'button', class: 'chip2' + (st.acc === a.localId ? ' on' : ''), onclick: () => { st.acc = a.localId; paint(); } }, niceName(a.name)))),
        h('div', { class: 'flbl' }, 'Category'), h('div', { class: 'chips' }, cats.map(x => h('button', { type: 'button', class: 'chip2' + (st.cat === x.localId ? ' on' : ''), onclick: () => { st.cat = x.localId; paint(); } }, x.name)))) : h('div', { class: 'small' }, 'Off: the row is only marked collected and your balances do not change.'));
    paint();
    return h('div', null, h('div', { class: 'irow' }, h('b', null, r.personName), h('b', null, money(r.amount))), r.note ? h('div', { class: 'isub' }, r.note) : null, h('div', { class: 'isub' }, 'Added ' + fmtDate(r.createdAt)),
      h('div', { class: 'small', style: { margin: '10px 0' } }, 'This is an older entry from before the Owed to me option, so it has no linked entry. New ones are made from an expense entry.'), box,
      h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn primary big', onclick: ev => api.run(ev.currentTarget, 'Saving…', () => mutateBook(b => {
        const x = (b.expenseReceivables || []).find(y => !y.isCollected && y.personName === r.personName && y.createdAt === r.createdAt && y.amount === r.amount); if (!x) throw new Error('This row was changed on another device.');
        x.isCollected = true; x.collectedAt = Date.now();
        if (st.rec) { if (st.acc == null || st.cat == null) throw new Error('Choose the account and category.'); b.transactions = b.transactions || [];
          b.transactions.push({ localId: b.transactions.reduce((m, y) => Math.max(m, y.localId || 0), 0) + 1, type: 'INCOME', amount: x.amount, accountLocalId: st.acc, toAccountLocalId: null, categoryLocalId: st.cat, note: 'Received from ' + x.personName, occurredAt: Date.now() }); }
      })).then(ok => ok && toast('Marked collected ✓')) }, 'Mark as collected')));
  });
}
// everything with one person: entries they owe you or you owe them, open and settled, with the running balance
function openPerson(name) {
  const c = computed(), book = currentBook(), mine = (c.txs || []).filter(t => t.settle && sameName(t.settle.person, name)).sort((a, b) => b.occurredAt - a.occurredAt);
  const legacy = (book.expenseReceivables || []).filter(r => sameName(r.personName, name));
  const owedMe = mine.filter(t => !t.settle.paid && t.settle.kind === 'OWED_TO_ME').reduce((a, t) => a + t.amount, 0) + legacy.filter(r => !r.isCollected).reduce((a, r) => a + r.amount, 0);
  const iOwe = mine.filter(t => !t.settle.paid && t.settle.kind === 'I_OWE').reduce((a, t) => a + t.amount, 0), net = owedMe - iOwe;
  sheetForm(name, api => h('div', null,
    h('div', { class: 'okbox' }, net === 0 ? h('b', null, 'All settled with ' + name + '.') : h('b', null, net > 0 ? name + ' owes you ' + money(net) : 'You owe ' + name + ' ' + money(-net)),
      h('div', { class: 'small' }, `Owed to me ${money(owedMe)} · I owe ${money(iOwe)} (open entries only)`)),
    h('div', { class: 'flbl' }, 'All entries (' + (mine.length + legacy.length) + ')'),
    h('div', { class: 'erows' }, mine.map(t => h('div', { class: 'erow clk', role: 'button', tabindex: 0, onclick: () => { api.close(); openEntry(t); } },
      h('span', null, fmtDate(t.occurredAt) + ' · ' + (t.settle.kind === 'I_OWE' ? 'I owe' : 'Owed to me') + (t.note ? ' · ' + t.note : '') + (t.settle.paid ? ' · settled' : '')), h('b', null, money(t.amount)))),
      legacy.map(r => h('div', { class: 'erow' }, h('span', null, fmtDate(r.createdAt) + ' · Owed to me (older entry)' + (r.note ? ' · ' + r.note : '') + (r.isCollected ? ' · collected' : '')), h('b', null, money(r.amount)))))));
}
function settleBox(c) {
  const sum = a => a.reduce((x, t) => x + t.amount, 0), ed = canEdit();
  const tile = (t, kind) => h('div', { class: 'item acc' + (ed ? ' clk' : ''), 'data-deco': 'recv', style: { '--acc': kind === 'I_OWE' ? '#EF4444' : '#22C55E' }, role: ed ? 'button' : null, tabindex: ed ? 0 : null, onclick: ed ? () => openEntry(t) : null, onkeydown: ed ? e => { if (e.key === 'Enter') openEntry(t); } : null },
    h('div', { class: 'irow' }, h('div', { class: 'iname' }, h('button', { type: 'button', class: 'link plink', title: 'See everything with ' + t.settle.person, onclick: e => { e.stopPropagation(); openPerson(t.settle.person); } }, t.settle.person)), h('div', { class: 'ival' }, money(t.amount))),
    h('div', { class: 'isub' }, [(c.cat[t.categoryLocalId] || {}).name, t.note, fmtDate(t.occurredAt)].filter(Boolean).join(' · ')), ed ? h('div', { class: 'iline dim' }, 'Tap to open the entry and mark it paid') : null);
  const groupBy = list => { const out = []; list.forEach(t => { const g = out.find(x => sameName(x.name, t.settle.person)); if (g) g.rows.push(t); else out.push({ name: t.settle.person, rows: [t] }); }); return out; };
  const gtile = (g, kind) => h('div', { class: 'item acc clk', 'data-deco': 'recv', style: { '--acc': kind === 'I_OWE' ? '#EF4444' : '#22C55E' }, role: 'button', tabindex: 0, onclick: () => openPerson(g.name), onkeydown: e => { if (e.key === 'Enter') openPerson(g.name); } },
    h('div', { class: 'irow' }, h('div', { class: 'iname' }, g.name, h('span', { class: 'ttag' }, g.rows.length + ' entries')), h('div', { class: 'ival' }, money(sum(g.rows)))),
    h('div', { class: 'isub' }, g.rows.slice(0, 3).map(t => [(c.cat[t.categoryLocalId] || {}).name, t.note].filter(Boolean).join(' · ') + ' ' + money(t.amount)).join(' · ') + (g.rows.length > 3 ? ' · +' + (g.rows.length - 3) + ' more' : '')),
    h('div', { class: 'iline dim' }, 'Tap to see all entries and mark them paid'));
  const blk = (title, list, kind, extra) => list.length || (extra && extra.length) ? h('div', null, h('h2', null, title + ' · ' + money(sum(list) + (extra || []).reduce((x, r) => x + r.amount, 0))), h('div', { class: 'list' }, groupBy(list).map(g => g.rows.length === 1 ? tile(g.rows[0], kind) : gtile(g, kind)),
    (extra || []).map(r => h('div', { class: 'item' + (ed ? ' clk' : ''), role: ed ? 'button' : null, tabindex: ed ? 0 : null, onclick: ed ? () => openOldOwed(r) : null, onkeydown: ed ? e => { if (e.key === 'Enter') openOldOwed(r); } : null }, h('div', { class: 'irow' }, h('div', { class: 'iname' }, r.personName), h('div', { class: 'ival' }, money(r.amount))), r.note ? h('div', { class: 'isub' }, r.note) : null, ed ? h('div', { class: 'iline dim' }, 'Tap to mark it collected') : null)))) : null;
  return h('div', null, blk('Owed to me', c.owedTx, 'OWED_TO_ME', c.owed), blk('I owe', c.oweTx, 'I_OWE'));
}
function pageExpenseDashboard() {
  const c = computed(), book = currentBook();
  const dn = dueRules(book).length;
  const oldest = c.txs.length ? c.txs[c.txs.length - 1].occurredAt : Date.now(), od = new Date(oldest), nd = new Date();
  const minOff = (od.getFullYear() - nd.getFullYear()) * 12 + od.getMonth() - nd.getMonth();
  const cur = em === 0, ml = monthLabel(em);
  const go = d => h('button', { class: 'mnav', 'aria-label': d < 0 ? 'Previous month' : 'Next month', disabled: d < 0 ? em <= minOff : em >= 0, onclick: () => { em = Math.max(minOff, Math.min(0, em + d)); route(); } }, d < 0 ? '‹' : '›');
  return h('div', null, bookHeader('Home', book.name), recoveryNudge(), backupBanner(), installHint(), dn && canEdit() ? h('a', { class: 'banner', href: '#/recurring' }, h('b', null, dn + ' repeating entr' + (dn > 1 ? 'ies are' : 'y is') + ' due.'), ' Tap to review and record.') : null,
    h('div', { class: 'monthbar' }, go(-1), h('div', { class: 'mlabel' }, ml, cur ? '' : h('button', { class: 'link', onclick: () => { em = 0; route(); } }, 'Back to this month')), go(1)),
    h('div', { class: 'toprow' },
    h('section', { class: 'card hero' }, h('div', { class: 'lbl' }, cur ? 'This month spent' : ml + ' spent'), h('div', { class: 'big' }, money(c.month)),
      h('div', { class: 'hsub' }, cur ? h('span', null, 'Today ', h('b', { class: 'down' }, money(c.today))) : null, h('span', null, (cur ? 'Income this month ' : 'Income '), h('b', { class: 'up' }, money(c.monthIncome))))),
    h('section', { class: 'card' }, h('div', { class: 'lbl' }, cur ? 'Spending by category (this month)' : 'Spending by category (' + ml + ')'),
      !c.topCats.length ? h('p', { class: 'small' }, cur ? 'Nothing spent yet this month.' : 'No spending recorded in ' + ml + '.') : null,
      c.topCats.slice(0, 5).map(x => {
        const pctw = c.month > 0 ? x.spent / c.month * 100 : 0;
        const col = x.cat ? catColors(c)[x.cat.localId] : 'var(--mut)';
        return h('div', { class: 'catrow' }, h('div', { class: 'irow' }, h('span', null, h('span', { class: 'sw', style: { background: col } }), x.cat ? x.cat.name : 'Uncategorised'), h('b', null, money(x.spent))), h('div', { class: 'bar' }, h('span', { style: { width: pctw + '%', background: col } })));
      }), c.topCats.length > 5 ? h('div', { class: 'small' }, '+ ' + (c.topCats.length - 5) + ' more categories · ', h('a', { href: '#/transactions' }, 'see entries')) : null)),
    h('h2', null, 'Accounts'),
    h('div', { class: 'grid' }, c.accounts.map(a => h('div', { class: 'tile' }, h('div', { class: 'tile-top' }, h('span', { class: 'tname' }, niceName(a.name)), accType(a) ? h('span', { class: 'tnote' }, accType(a)) : null),
      h('div', { class: 'tval' + (a.balance < 0 ? ' down' : '') }, money(a.balance)), duePill(a, c)))),
    cur ? settleBox(c) : null,
    h('h2', null, 'Recent entries'),
    h('section', { class: 'card' }, c.txs.slice(0, 10).map(t => txRow(t, c)), c.txs.length ? h('a', { href: '#/transactions', class: 'btn ghost' }, 'See all entries') : h('p', null, canEdit() ? 'No entries yet. Tap the + button to add your first one.' : 'No entries yet.')),
    h('a', { class: 'btn insl', href: '#/insights' }, '📊 Insights — compare months, charts, print'),
    comingUp(book));
}

let efOpen = false;
const ef = { by: 'ALL', settle: 'ALL', q: '', type: 'ALL', month: 'ALL', cat: 'ALL', acc: 'ALL', amin: '', amax: '', dfrom: '', dto: '', limit: 100 };
function pageEntries() {
  const c = computed();
  const months = [...new Set(c.txs.map(t => { const d = new Date(t.occurredAt); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); }))];
  const q = ef.q.trim().toLowerCase();
  const rows = c.txs.filter(t => {
    if (ef.type !== 'ALL' && t.type !== ef.type) return false;
    if (ef.by !== 'ALL' && t.addedBy !== ef.by) return false;
    if (ef.cat !== 'ALL' && String(t.categoryLocalId) !== ef.cat) return false;
    if (ef.acc !== 'ALL' && String(t.accountLocalId) !== ef.acc && String(t.toAccountLocalId) !== ef.acc) return false;
    const d = new Date(t.occurredAt), mk = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
    if (ef.month !== 'ALL' && mk !== ef.month) return false;
    if (ef.amin !== '' && t.amount < +ef.amin) return false;
    if (ef.amax !== '' && t.amount > +ef.amax) return false;
    if (ef.dfrom && t.occurredAt < new Date(ef.dfrom + 'T00:00:00').getTime()) return false;
    if (ef.dto && t.occurredAt > new Date(ef.dto + 'T23:59:59.999').getTime()) return false;
    if (ef.settle !== 'ALL') { const sl = t.settle; if (!sl) return false; if (ef.settle === 'PAID' ? !sl.paid : (sl.paid || sl.kind !== ef.settle)) return false; }
    if (!q) return true;
    const cat = c.cat[t.categoryLocalId], a = c.acc[t.accountLocalId];
    return [t.note, cat && cat.name, a && a.name, String(t.amount), t.settle && t.settle.person].filter(Boolean).join(' ').toLowerCase().includes(q);
  });
  const shown = rows.slice(0, ef.limit);
  const spent = rows.filter(t => t.type === 'EXPENSE').reduce((s, t) => s + t.amount, 0), got = rows.filter(t => t.type === 'INCOME').reduce((s, t) => s + t.amount, 0);
  const search = h('input', { type: 'search', placeholder: 'Search note, category, account, person or amount', value: ef.q, 'aria-label': 'Search entries' });
  search.addEventListener('change', () => { ef.q = search.value; ef.limit = 100; route(); });
  const sel = (opts, cur, set, label) => h('select', { 'aria-label': label, onchange: e => { set(e.target.value); ef.limit = 100; route(); } }, opts.map(([v, l]) => h('option', { value: v, selected: v === cur }, l)));
  const rng = (label, key, type, ph) => h('label', { class: 'rng' }, h('span', null, label), h('input', { type, value: ef[key], placeholder: ph || '', inputmode: type === 'number' ? 'decimal' : null, 'aria-label': label, onchange: e => { ef[key] = e.target.value; ef.limit = 100; route(); } }));
  const nAct = [ef.type, ef.cat, ef.acc, ef.settle, ef.month, ef.by].filter(x => x !== 'ALL').length + [ef.amin, ef.amax, ef.dfrom, ef.dto].filter(Boolean).length;
  const anyRng = ef.amin !== '' || ef.amax !== '' || ef.dfrom || ef.dto;
  const groups = []; shown.forEach(t => { const k = dayLabel(t.occurredAt); const g = groups[groups.length - 1]; if (g && g.k === k) g.rows.push(t); else groups.push({ k, rows: [t] }); });
  return h('div', null, bookHeader('Entries', currentBook().name),
    h('div', { class: 'filters' }, search, h('button', { class: 'btn fbtn', type: 'button', onclick: () => { efOpen = !efOpen; route(); } }, (efOpen ? 'Hide filters' : 'Filters') + (nAct ? ' · ' + nAct : ''))),
    h('div', { class: 'filters fgrid' + (efOpen ? ' open' : '') },
      sel([['ALL', 'All types'], ['EXPENSE', 'Expenses'], ['INCOME', 'Income'], ['TRANSFER', 'Transfers']], ef.type, v => ef.type = v, 'Type'),
      sel([['ALL', 'All categories'], ...(c.catList || Object.values(c.cat)).map(x => [String(x.localId), x.name])], ef.cat, v => ef.cat = v, 'Category'),
      sel([['ALL', 'All accounts'], ...Object.values(c.acc).map(a => [String(a.localId), niceName(a.name) + (accType(a) ? ' (' + accType(a) + ')' : '')])], ef.acc, v => ef.acc = v, 'Account'),
      sel([['ALL', 'Owed / owing: all'], ['OWED_TO_ME', 'Owed to me (open)'], ['I_OWE', 'I owe (open)'], ['PAID', 'Settled']], ef.settle, v => ef.settle = v, 'Owed or owing'),
      S.space === 'shared' && (S.data.people || []).length > 1 ? sel([['ALL', 'Added by: everyone'], ...S.data.people.map(p => [p.name, 'Added by ' + p.name])], ef.by, v => ef.by = v, 'Added by') : null,
      sel([['ALL', 'All months'], ...months.map(m => [m, new Date(m + '-15').toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })])], ef.month, v => ef.month = v, 'Month')),
    h('div', { class: 'filters rngrow' + (efOpen ? ' open' : '') }, rng('Min ₹', 'amin', 'number', 'any'), rng('Max ₹', 'amax', 'number', 'any'), rng('From', 'dfrom', 'date'), rng('To', 'dto', 'date'),
      anyRng ? h('button', { class: 'btn', type: 'button', onclick: () => { ef.amin = ef.amax = ef.dfrom = ef.dto = ''; route(); } }, 'Clear range') : null),
    h('div', { class: 'hsub', style: { margin: '10px 0' } }, h('span', null, rows.length + ' entries'), h('span', null, 'Spent ', h('b', { class: 'down' }, money(spent))), h('span', null, 'Income ', h('b', { class: 'up' }, money(got)))),
    h('section', { class: 'card' }, groups.map(g => h('div', null, h('div', { class: 'dayh' }, g.k), g.rows.map(t => txRow(t, c)))), rows.length ? null : h('p', { class: 'empty' }, c.txs.length ? 'No entries match these filters. Try clearing the search or choosing “All”.' : 'No entries yet.')),
    rows.length > shown.length ? h('button', { class: 'btn', onclick: () => { ef.limit += 200; route(); } }, `Show more (${rows.length - shown.length} left)`) : null);
}

function pageBudgets() {
  const c = computed(), book = currentBook(), ml = monthLabel(em), ed = canEdit();
  const mn = h('div', { class: 'monthbar' },
    h('button', { class: 'mnav', 'aria-label': 'Previous month', onclick: () => { em -= 1; route(); } }, '‹'),
    h('div', { class: 'mlabel' }, ml, em ? h('button', { class: 'link', onclick: () => { em = 0; route(); } }, 'Back to this month') : ''),
    h('button', { class: 'mnav', 'aria-label': 'Next month', disabled: em >= 0, onclick: () => { em = Math.min(0, em + 1); route(); } }, '›'));
  const left = (book.categories || []).filter(x => !x.isArchived && !c.budgets.some(b => b.cat && b.cat.localId === x.localId));
  return h('div', null, bookHeader('Budgets', ml), mn,
    ed && (book.categories || []).some(x => !x.isArchived) ? h('button', { class: 'btn primary', style: { margin: '0 0 12px' }, onclick: () => openBudgetTable() }, c.budgets.length ? 'Edit all budgets' : '+ Set budgets') : null,
    ed && (book.categories || []).some(x => !x.isArchived) ? h('button', { class: 'btn', style: { margin: '0 0 12px 8px' }, onclick: () => { const a = avg3Budgets(); if (!Object.keys(a).length) return toast('No spending in the previous 3 months to average', true); openBudgetTable(a); } }, '📊 Fill from last 3 months’ average') : null,
    c.budgets.length ? h('div', { class: 'list' }, c.budgets.map(b => { const p = b.cap > 0 ? b.spent / b.cap * 100 : 0;
      return h('div', { class: 'item' + (ed ? ' clk' : ''), role: ed ? 'button' : null, tabindex: ed ? 0 : null, onclick: ed && b.cat ? () => openBudget(b.cat, b.cap) : null, onkeydown: e => { if (ed && b.cat && e.key === 'Enter') openBudget(b.cat, b.cap); } },
        h('div', { class: 'irow' }, h('div', { class: 'iname' }, b.cat ? b.cat.name : 'Category'), h('div', { class: 'ival ' + (p > 100 ? 'down' : '') }, Math.round(p) + '%')),
        h('div', { class: 'bar' + (p > 100 ? ' over' : ''), role: 'progressbar', 'aria-valuenow': Math.round(p), 'aria-valuemin': 0, 'aria-valuemax': 100 }, h('span', { style: { width: Math.min(100, p) + '%', background: p > 100 ? null : (b.cat ? catColors(c)[b.cat.localId] : null) } })),
        h('div', { class: 'iline' }, `${money(b.spent)} of ${money(b.cap)}` + (b.spent > b.cap ? ` · over by ${money(b.spent - b.cap)}` : ` · ${money(b.cap - b.spent)} left`))); }))
      : h('section', { class: 'card empty' }, h('p', null, 'No budgets set for ' + ml + '.'),
          ed ? h('div', { class: 'row', style: { justifyContent: 'center' } }, h('button', { class: 'btn', onclick: () => { toast('Copying…'); copyBudgets().then(() => { toast('Budgets copied from last month ✓'); route(); }).catch(e => toast(e.message, true)); } }, 'Copy last month’s budgets'), (book.categories || []).some(x => !x.isArchived) ? h('button', { class: 'btn primary', onclick: openBudgetTable }, '+ Set budgets') : null) : null));
}

function download(name, text) {
  const a = h('a', { href: URL.createObjectURL(text instanceof Blob ? text : new Blob([text], { type: 'application/json' })), download: name }); document.body.append(a); a.click(); a.remove();
}

// ---------- Recurring rules (Expense book): list, edit, and the "due now" popup ----------
const FREQS = [['DAILY', 'Daily'], ['WEEKLY', 'Weekly'], ['MONTHLY', 'Monthly'], ['YEARLY', 'Yearly']];
const SNOOZES = [['2h', '2 hours', 2 * 3600e3], ['8h', '8 hours', 8 * 3600e3], ['1d', '1 day', 86400e3], ['3d', '3 days', 3 * 86400e3], ['1w', '1 week', 7 * 86400e3]];
function addMonthsClamp(ts, m) { const d = new Date(ts), day = d.getDate(); d.setDate(1); d.setMonth(d.getMonth() + m); d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate())); return d.getTime(); }
function stepRule(r) { const n = Math.max(1, +r.interval || 1), t = r.nextRunAt;
  if (r.frequency === 'DAILY') return t + n * 86400000 + (new Date(t).getTimezoneOffset() - new Date(t + n * 86400000).getTimezoneOffset()) * 60000;
  if (r.frequency === 'WEEKLY') return stepRule({ ...r, frequency: 'DAILY', interval: 7 * n });
  return addMonthsClamp(t, r.frequency === 'YEARLY' ? 12 * n : n); }
const ruleLabel = r => { const n = +r.interval || 1, u = { DAILY: 'day', WEEKLY: 'week', MONTHLY: 'month', YEARLY: 'year' }[r.frequency] || 'month'; return n === 1 ? 'Every ' + u : 'Every ' + n + ' ' + u + 's'; };
const liveRules = b => (b.recurringRules || []).filter(r => !r.isDeleted);
const isDue = (r, now = Date.now()) => !r.isPaused && !r.isDeleted && r.nextRunAt <= now && (!r.endDate || r.nextRunAt <= r.endDate);
const sameRule = (a, b) => a.localId != null && b.localId != null ? a.localId === b.localId : (a.name === b.name && a.startDate === b.startDate);
const snoozeKey = (bn, r) => bn + '|' + (r.localId != null ? r.localId : r.name + '|' + r.startDate);
const snoozes = () => { try { return JSON.parse(localStorage.getItem('arthik.snooze') || '{}'); } catch { return {}; } };
const snoozeEnd = k => { const t = snoozes()[k]; return t > Date.now() ? t : 0; };
const snoozeTxt = t => 'Snoozed until ' + new Date(t).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const setSnooze = (keys, ms) => { try { const s = snoozes(), now = Date.now(); Object.keys(s).forEach(k => { if (s[k] < now) delete s[k]; }); keys.forEach(k => { s[k] = now + ms; }); localStorage.setItem('arthik.snooze', JSON.stringify(s)); } catch {} };
const dueSeen = new Set();
function dueRules(book, ignoreSnooze) { const sn = snoozes(), now = Date.now(); return liveRules(book).filter(r => isDue(r, now) && (ignoreSnooze || !(sn[snoozeKey(book.name, r)] > now))).sort((a, b) => a.nextRunAt - b.nextRunAt); }
function recordRule(rule, all) {  // posts one entry (or every missed one) and moves the rule on
  const bname = currentBook().name, expect = rule.nextRunAt; let count = 0;
  return mutateBook(b => { b.transactions = b.transactions || [];
    const r = (b.recurringRules || []).find(x => sameRule(x, rule)); if (!r || r.isDeleted) throw new Error('This rule was removed on another device.'); if (r.nextRunAt !== expect) throw new Error('This one was already recorded on another device.');
    const now = Date.now(); count = 0;
    do { b.transactions.push({ localId: nextId(b.transactions), type: r.type, amount: r.amount, accountLocalId: r.accountLocalId, toAccountLocalId: r.type === 'TRANSFER' ? r.toAccountLocalId : null, categoryLocalId: r.type === 'TRANSFER' ? null : (r.categoryLocalId == null ? null : r.categoryLocalId), note: r.note || r.name, occurredAt: r.nextRunAt });
      r.nextRunAt = stepRule(r); count++; } while (all && count < 400 && isDue(r, now));
  }).then(() => count);
}
function skipRule(rule) {  // move the rule to its next date without posting an entry
  const expect = rule.nextRunAt;
  return mutateBook(b => { const r = (b.recurringRules || []).find(x => sameRule(x, rule)); if (!r || r.isDeleted) throw new Error('This rule was removed on another device.'); if (r.nextRunAt !== expect) throw new Error('This one was already recorded or skipped on another device.'); r.nextRunAt = stepRule(r); });
}
const skipAsk = r => confirm('Skip “' + r.name + '” for ' + new Date(r.nextRunAt).toLocaleString('en-IN', { month: 'long', year: 'numeric' }) + '? No entry will be added for that month.');
function showDue(ignoreSnooze, only) {
  const book = currentBook(); if (!book || book.bookType !== 'EXPENSE' || !canEdit()) return;
  const list = dueRules(book, ignoreSnooze === true).filter(r => !only || sameRule(r, only)); if (!list.length) { closeModal(); return; }
  const acc = Object.fromEntries((book.accounts || []).map(a => [a.localId, a.name])), now = Date.now();
  const occ = r => { let n = 0, t = { ...r }; while (isDue(t, now) && n < 400) { n++; t.nextRunAt = stepRule(t); } return n; };
  const total = list.reduce((a, r) => a + occ(r), 0);
  sheetForm('Due now', api => {
    let sn = '1d'; const sel = h('select', { 'aria-label': 'Remind me again in', onchange: e => { sn = e.target.value; } }, SNOOZES.map(([v, l]) => h('option', { value: v, selected: v === sn }, l)));
    const again = () => { route(); showDue(ignoreSnooze, only); };
    const rows = list.map(r => { const btn = h('button', { type: 'button', class: 'btn primary' }, 'Record');
      btn.onclick = () => { btn.disabled = true; btn.textContent = '…'; recordRule(r, false).then(() => { toast('Recorded ✓'); again(); }).catch(e => { api.fail(e.message + ' Nothing was changed.'); btn.disabled = false; btn.textContent = 'Record'; }); };
      const skp = h('button', { type: 'button', class: 'btn ghost' }, 'Skip this month'); skp.onclick = () => { if (!skipAsk(r)) return; skp.disabled = true; skp.textContent = '…'; skipRule(r).then(() => { toast('Skipped ✓'); again(); }).catch(e => { api.fail(e.message + ' Nothing was changed.'); skp.disabled = false; skp.textContent = 'Skip this month'; }); };
      const n = occ(r);
      return h('div', { class: 'item' }, h('div', { class: 'irow' }, h('div', { class: 'iname' }, r.name), h('div', { class: 'ival ' + (TYPE[r.type] || {}).cls }, money(r.amount))),
        h('div', { class: 'isub' }, (TYPE[r.type] ? TYPE[r.type].label : r.type) + ' · due ' + fmtDate(r.nextRunAt) + (acc[r.accountLocalId] ? ' · ' + niceName(acc[r.accountLocalId]) : '') + (n > 1 ? ' · ' + n + ' missed' : '')), h('div', { class: 'actions' }, btn, skp)); });
    const all = h('button', { type: 'button', class: 'btn' }, 'Record all (' + total + ')');
    all.onclick = async () => { all.disabled = true; all.textContent = 'Recording…'; try { for (const r of list) await recordRule(r, true); toast('All recorded ✓'); closeModal(); route(); } catch (e) { api.fail(e.message + ' Some may already be recorded; check Entries.'); all.disabled = false; all.textContent = 'Record all (' + total + ')'; route(); showDue(); } };
    const later = h('button', { type: 'button', class: 'btn ghost' }, 'Later');
    later.onclick = () => { setSnooze(list.map(r => snoozeKey(book.name, r)), SNOOZES.find(x => x[0] === sn)[2]); closeModal(); toast('Okay, I will remind you again'); };
    return h('div', null, h('p', { class: 'small' }, 'These repeating entries are due. Nothing is added until you tap Record.'), h('div', { class: 'list' }, rows), h('div', { class: 'actions' }, all),
      h('div', { class: 'flbl' }, 'Not now? Remind me again in'), h('div', { class: 'row' }, sel, later));
  });
}
function pageRecurring() {
  const book = currentBook(), rules = liveRules(book).sort((a, b) => (a.isPaused ? 1 : 0) - (b.isPaused ? 1 : 0) || a.nextRunAt - b.nextRunAt), ed = canEdit();
  const acc = Object.fromEntries((book.accounts || []).map(a => [a.localId, a.name]));
  return h('div', null, bookHeader('Recurring', 'Repeating entries'),
    h('p', { class: 'small' }, 'Rules like rent, Netflix or a card bill. When one falls due, a pop-up asks you to record it. Nothing is added by itself.'),
    ed ? h('button', { class: 'btn primary', style: { margin: '0 0 12px' }, onclick: () => openRule(null) }, '+ New rule') : null,
    rules.length ? h('div', { class: 'list' }, rules.map(r => { const ty = TYPE[r.type] || TYPE.EXPENSE, due = isDue(r);
      return h('div', { class: 'item' + (ed ? ' clk' : '') + (r.isPaused ? ' paused' : ''), role: ed ? 'button' : null, tabindex: ed ? 0 : null, onclick: ed ? () => openRule(r) : null, onkeydown: ed ? e => { if (e.key === 'Enter') openRule(r); } : null },
        h('div', { class: 'irow' }, h('div', { class: 'iname' }, r.name, r.isPaused ? h('span', { class: 'ttag' }, 'Paused') : due ? h('span', { class: 'ttag down' }, 'Due') : null), h('div', { class: 'ival ' + ty.cls }, ty.sign + money(r.amount))),
        h('div', { class: 'isub' }, ty.label + ' · ' + ruleLabel(r) + (acc[r.accountLocalId] ? ' · ' + niceName(acc[r.accountLocalId]) : '')),
        h('div', { class: 'iline' }, (r.isPaused ? 'Next would be ' : 'Next: ') + fmtDate(r.nextRunAt) + (r.endDate ? ' · ends ' + fmtDate(r.endDate) : '')),
        ed && due && !r.isPaused && !snoozeEnd(snoozeKey(book.name, r)) ? h('div', { class: 'iline snz' }, h('button', { class: 'btn', type: 'button', onclick: e => { e.stopPropagation(); showDue(true, r); } }, 'Record / skip…')) : null,
        ed && due && !r.isPaused && snoozeEnd(snoozeKey(book.name, r)) ? h('div', { class: 'iline snz' }, '⏰ ' + snoozeTxt(snoozeEnd(snoozeKey(book.name, r))) + ' ', h('button', { class: 'btn primary', type: 'button', onclick: e => { e.stopPropagation(); showDue(true, r); } }, 'Record now')) : null); }))
      : h('p', { class: 'empty' }, ed ? 'No recurring rules yet. Use “+ New rule”.' : 'No recurring rules yet.'));
}
function openRule(r) {
  const book = currentBook(), isEdit = !!r, c = computed();
  const accs = (book.accounts || []).filter(a => !a.isArchived || (r && (r.accountLocalId === a.localId || r.toAccountLocalId === a.localId)));
  const cats = (book.categories || []).filter(x => !x.isArchived || (r && r.categoryLocalId === x.localId));
  const st = r ? { ...r } : { type: 'EXPENSE', name: '', amount: '', accountLocalId: (accs.find(a => a.isDefault) || accs[0] || {}).localId, toAccountLocalId: null, categoryLocalId: null, note: '', frequency: 'MONTHLY', interval: 1, isPaused: false };
  let nextD = dstr(r ? r.nextRunAt : Date.now()), endD = r && r.endDate ? dstr(r.endDate) : '';
  sheetForm(isEdit ? 'Edit rule' : 'New recurring rule', api => {
    const dyn = h('div', null);
    const paint = () => { const tr = st.type === 'TRANSFER';
      dyn.replaceChildren(
        h('div', { class: 'flbl' }, tr ? 'From account' : 'Account'), chipRow(accs.map(a => [a.localId, niceName(a.name)]), () => st.accountLocalId, v => { st.accountLocalId = v; if (st.toAccountLocalId === v) st.toAccountLocalId = null; paint(); }),
        tr ? h('div', { class: 'flbl' }, 'To account') : null, tr ? chipRow(accs.filter(a => a.localId !== st.accountLocalId).map(a => [a.localId, niceName(a.name)]), () => st.toAccountLocalId, v => { st.toAccountLocalId = v; }) : null,
        !tr ? h('div', { class: 'flbl' }, 'Category (optional)') : null, !tr ? chipRow([[null, 'None'], ...cats.map(x => [x.localId, x.name])], () => st.categoryLocalId, v => { st.categoryLocalId = v; }, v => v == null ? null : catColors(c)[v]) : null); };
    const mk = (label, key, ph, mode) => h('input', { type: 'text', inputmode: mode || null, value: st[key] == null ? '' : String(st[key]), placeholder: ph || '', 'aria-label': label, autocomplete: 'off', oninput: e => { st[key] = e.target.value; } });
    const seg = h('div', { class: 'seg' }); const paintSeg = () => seg.replaceChildren(...[['EXPENSE', 'Expense'], ['INCOME', 'Income'], ['TRANSFER', 'Transfer']].map(([k, l]) => h('button', { type: 'button', class: 'segb ' + TYPE[k].cls + (st.type === k ? ' on' : ''), onclick: () => { st.type = k; paintSeg(); paint(); } }, l)));
    paintSeg(); paint();
    const save = h('button', { type: 'button', class: 'btn primary big' }, isEdit ? 'Save changes' : 'Add rule');
    save.onclick = () => {
      const name = String(st.name || '').trim(), amt = Math.round(parseFloat(String(st.amount).replace(/,/g, '')) * 100) / 100, iv = parseInt(st.interval, 10), tr = st.type === 'TRANSFER';
      if (!name) return api.fail('Enter a name, like Netflix or Rent.'); if (!(amt > 0)) return api.fail('Enter an amount above zero.'); if (st.accountLocalId == null) return api.fail('Choose an account.');
      if (tr && (st.toAccountLocalId == null || st.toAccountLocalId === st.accountLocalId)) return api.fail('Choose a different account to transfer to.');
      if (!(iv >= 1 && iv <= 365)) return api.fail('“Repeat every” must be 1 or more.'); if (!nextD) return api.fail('Choose the ' + (isEdit ? 'next' : 'first') + ' date.');
      const next = tsOf(nextD), end = endD ? tsOf(endD) : null; if (end && end < next) return api.fail('The end date is before the next date.');
      const rec = { name, type: st.type, amount: amt, accountLocalId: st.accountLocalId, toAccountLocalId: tr ? st.toAccountLocalId : null, categoryLocalId: tr ? null : st.categoryLocalId, note: String(st.note || '').trim() || null, frequency: st.frequency, interval: iv, endDate: end, nextRunAt: next, isPaused: !!st.isPaused };
      api.run(save, 'Saving…', () => mutateBook(b => { b.recurringRules = b.recurringRules || [];
        if (isEdit) { const t = b.recurringRules.find(x => sameRule(x, r)); if (!t) throw new Error('This rule was removed on another device.'); Object.assign(t, rec); if (t.localId == null) t.localId = nextId(b.recurringRules); }
        else b.recurringRules.push({ localId: nextId(b.recurringRules), ...rec, startDate: next }); })).then(ok => ok && toast(isEdit ? 'Saved ✓' : 'Rule added ✓'));
    };
    const extra = [];
    if (isEdit) { const del = h('button', { type: 'button', class: 'btn danger' }, 'Delete');
      del.onclick = () => { if (!confirm('Delete “' + r.name + '”? Entries it already made stay. You can bring the rule back from Settings > Recently deleted.')) return;
        api.run(del, 'Deleting…', () => mutateBook(b => { const t = (b.recurringRules || []).find(x => sameRule(x, r)); if (!t) throw new Error('This rule was already removed.'); t.isDeleted = true; t.deletedAt = Date.now(); })).then(ok => ok && toast('Deleted · restore it from Settings')); }; extra.push(del); }
    return h('div', null, seg, h('div', { class: 'flbl' }, 'Name'), mk('Name', 'name', 'e.g. Netflix, Rent'), h('div', { class: 'flbl' }, 'Amount'), mk('Amount', 'amount', '0', 'decimal'), dyn,
      h('div', { class: 'flbl' }, 'Note (optional)'), mk('Note', 'note'), h('div', { class: 'flbl' }, 'Repeats'), chipRow(FREQS, () => st.frequency, v => { st.frequency = v; }),
      h('div', { class: 'flbl' }, 'Repeat every (number)'), mk('Repeat every', 'interval', '1', 'numeric'),
      h('div', { class: 'flbl' }, isEdit ? 'Next date' : 'First date'), h('input', { type: 'date', value: nextD, 'aria-label': 'Next date', oninput: e => { nextD = e.target.value; } }),
      h('div', { class: 'flbl' }, 'Ends on (optional)'), h('input', { type: 'date', value: endD, 'aria-label': 'End date', oninput: e => { endD = e.target.value; } }),
      isEdit ? toggleRow('Active (turn off to pause)', () => !st.isPaused, v => { st.isPaused = !v; }) : null, h('div', { class: 'actions' }, save, extra));
  });
}


// ---------- Wealth: repeating items (RD, EPF, APY, NPS, SIP, Kametti, Rent) ----------
const rKey = it => it.arr === 'brokerHoldings' ? 'hold' : R_KEY[it.type] === 'liability' && isCard({ src: it.ref }) ? 'card' : R_KEY[it.type];
const R_KEY = { FDMAT: 'fd', RDMAT: 'rd', PPF: 'ppf', EPF_INT: 'epf', LIAB: 'liability', INS: 'insurance', RD: 'rd', EPF_EE: 'epf', EPF_PEN: 'epf', APY: 'apy', NPS: 'nps', SIP: 'mf', KAMETTI: 'kametti', RENT: 'rent', RECV: 'receivable', FDPAY: 'fd', INSPAY: 'insurance' };
const wKey = (bn, it) => bn + '|W|' + it.type + '|' + it.id;
// Pending items grouped by where the person would look for them: per Home tile and per menu entry
function dueGroups(book) {
  const byCat = {}, byNav = {}; if (!book || book.bookType !== 'WEALTH') return { byCat, byNav };
  wDue(book, true).forEach(i => { let k = rKey(i); if (!k) return; if (['mf', 'demat', 'hold'].includes(k)) k = 'invest';
    byCat[k] = (byCat[k] || 0) + 1; if (['receivable', 'liability', 'loan', 'card'].includes(k)) byCat.dues = (byCat.dues || 0) + 1;
    const nv = k === 'rent' ? 'rent' : 'dashboard'; byNav[nv] = (byNav[nv] || 0) + 1; });
  return { byCat, byNav };
}
const wDue = (book, ignoreSnooze) => { const sn = snoozes(), now = Date.now(); return allDue(book, now, S.data.rateHistory || []).filter(i => ignoreSnooze || !(sn[wKey(book.name, i)] > now)); };
function wDueBanner(book) { const n = wDue(book, true).length; return n ? h('a', { class: 'banner', href: '#/recurring' }, h('b', null, n + ' repeating item' + (n > 1 ? 's are' : ' is') + ' due.'), ' Tap to review and record.') : null; }
function showWealthDue(ignoreSnooze, only) {
  const book = currentBook(); if (!book || book.bookType !== 'WEALTH' || !canEdit()) return;
  const list = wDue(book, ignoreSnooze === true).filter(i => !only || (i.type === only.type && i.id === only.id)); if (!list.length) { closeModal(); return; }
  sheetForm('Due now', api => {
    let sn = '1d'; const sel = h('select', { 'aria-label': 'Remind me again in', onchange: e => { sn = e.target.value; } }, SNOOZES.map(([v, l]) => h('option', { value: v, selected: v === sn }, l)));
    const run = (btn, label, fn) => { btn.disabled = true; const old = btn.textContent; btn.textContent = '…'; fn().then(() => { toast(label); route(); showWealthDue(ignoreSnooze, only); }).catch(e => { api.fail(e.message + ' Nothing was changed.'); btn.disabled = false; btn.textContent = old; }); };
    const rows = list.map(it => {
      const st = { amt: String(it.amount), nav: (it.ref.lastFetchedNav ?? it.ref.price) != null && (it.ref.lastFetchedNav ?? it.ref.price) !== 0 ? String(it.ref.lastFetchedNav ?? it.ref.price) : '', mode: 'TRANSFER', rate: String(it.rate ?? ''), months: String(it.tenure ?? ''), start: dstr(it.due) };
      const inp = (label, key, mode) => h('input', { type: 'text', inputmode: mode || 'decimal', value: st[key], 'aria-label': label + ' for ' + it.name, autocomplete: 'off', oninput: e => { st[key] = e.target.value.replace(/,/g, ''); } });
      const fl = (label, ctl) => h('div', null, h('div', { class: 'flbl' }, label), ctl);
      const head = [h('div', { class: 'irow' }, h('div', { class: 'iname' }, it.name), h('div', { class: 'ival' }, it.type === 'LIAB' || it.type === 'INS' || (it.type === 'PPF' || it.type === 'EPF_INT') || it.type === 'FDMAT' || it.type === 'RDMAT' ? money(it.amount) : money(it.amount))),
        h('div', { class: 'isub' }, RTYPES[it.type] + ' · ' + (it.type === 'FDMAT' || it.type === 'RDMAT' ? 'matured ' : (it.type === 'PPF' || it.type === 'EPF_INT') ? 'year ended ' : 'due ') + fmtDate((it.type === 'PPF' || it.type === 'EPF_INT') ? it.due - 1 : it.due) + (it.pend > 1 ? ' · ' + it.pend + ' pending' : ''))];
      const btn = h('button', { type: 'button', class: 'btn primary' }, 'Record'), body = [];
      if (it.type === 'FDMAT' || it.type === 'RDMAT') {
        btn.textContent = 'Renew'; const no = h('button', { type: 'button', class: 'btn ghost' }, 'Don’t renew');
        body.push(h('p', { class: 'small' }, 'Matured value ' + money(it.mv) + '. Check the new terms, then renew. The old one is closed.'),
          h('div', { class: 'two' }, fl(it.type === 'RDMAT' ? 'New monthly instalment' : 'New amount', inp('Amount', 'amt')), fl('Rate % per year', inp('Rate', 'rate'))),
          h('div', { class: 'two' }, fl('Tenure (months)', inp('Months', 'months', 'numeric')), fl('Starts on', h('input', { type: 'date', value: st.start, 'aria-label': 'Start date', oninput: e => { st.start = e.target.value; } }))),
          h('div', { class: 'actions' }, btn, no));
        btn.onclick = () => run(btn, 'Renewed ✓', () => mutateWealth((b, d) => confirmInBook(b, it, { amount: st.amt, rate: st.rate, months: st.months, start: tsOf(st.start) }, Date.now(), d)));
        no.onclick = () => run(no, 'Okay, not renewing', () => mutateWealth(b => declineInBook(b, it)));
      } else if ((it.type === 'LIAB' && !it.inst) || it.type === 'INS' || it.type === 'CARDEMI') {
        btn.textContent = it.type === 'LIAB' ? 'Mark paid' : it.type === 'CARDEMI' ? 'EMI paid' : 'Premium paid';
        body.push(h('div', { class: 'actions' }, btn)); btn.onclick = () => run(btn, 'Done ✓', () => mutateWealth((b, d) => confirmInBook(b, it, { amount: it.amount }, Date.now(), d)));
      } else {
        btn.textContent = it.type === 'LIAB' ? 'Paid' : it.type === 'RENT' || it.type === 'RECV' || it.type === 'FDPAY' || it.type === 'INSPAY' ? 'Received' : (it.type === 'PPF' || it.type === 'EPF_INT') ? 'Add interest' : 'Record';
        const nav = it.needsNav ? fl('NAV', inp('NAV', 'nav')) : null;
        const mode = it.type === 'RENT' ? fl('Paid by', h('select', { 'aria-label': 'How was it paid', onchange: e => { st.mode = e.target.value; } }, [['CASH', 'Cash'], ['TRANSFER', 'Bank transfer'], ['UPI', 'UPI']].map(([v, l]) => h('option', { value: v, selected: v === st.mode }, l)))) : null;
        const skip = SKIPPABLE.has(it.type) && (it.type !== 'LIAB' || it.inst) ? h('button', { type: 'button', class: 'btn ghost' }, it.type === 'RECV' ? 'Not received this month' : it.type === 'LIAB' ? 'Not paid this month' : 'Skip this month') : null; if (skip) skip.onclick = () => { if (it.type !== 'RECV' && it.type !== 'LIAB' && !confirm('Skip ' + it.name + ' for ' + new Date(it.due).toLocaleString('en-IN', { month: 'long', year: 'numeric' }) + '? Nothing will be recorded for that month.')) return; run(skip, it.type === 'RECV' || it.type === 'LIAB' ? 'Moved to next month' : 'Skipped ✓', () => mutateWealth(b => skipOccurrence(b, it))); };
        body.push(h('div', { class: 'two' }, fl(it.type === 'RENT' ? 'Rent received' : it.type === 'RECV' ? 'Instalment received' : it.type === 'LIAB' ? 'Instalment paid' : it.type === 'FDPAY' ? 'Interest received' : it.type === 'INSPAY' ? 'Payout received' : (it.type === 'PPF' || it.type === 'EPF_INT') ? 'Interest credited' : 'Amount', inp('Amount', 'amt')), nav || mode || h('div')), h('div', { class: 'actions' }, btn, skip));
        btn.onclick = () => run(btn, 'Recorded ✓', () => mutateWealth((b, d) => confirmInBook(b, it, { amount: st.amt, nav: st.nav, mode: st.mode }, Date.now(), d)));
      }
      return h('div', { class: 'item' }, ...head, ...body); });
    const later = h('button', { type: 'button', class: 'btn ghost' }, 'Later');
    later.onclick = () => { setSnooze(list.map(i => wKey(book.name, i)), SNOOZES.find(x => x[0] === sn)[2]); closeModal(); toast('Okay, I will remind you again'); route(); };
    return h('div', null, h('p', { class: 'small' }, 'These are due. Check the amount, then record. Nothing is added until you tap.'), h('div', { class: 'list' }, rows),
      h('div', { class: 'flbl' }, 'Not now? Remind me again in'), h('div', { class: 'row' }, sel, later));
  });
}
function pageWealthRecurring() {
  const book = currentBook(), ed = canEdit(), items = [...recurringItems(book), ...eventItems(book, Date.now(), S.data.rateHistory || [])].sort((a, b) => (a.due ? 0 : 1) - (b.due ? 0 : 1) || (a.due || a.next) - (b.due || b.next)), dueN = items.filter(i => i.due).length;
  return h('div', null, bookHeader('Recurring', 'Instalments, SIPs and rent'),
    h('p', { class: 'small' }, 'Deposits and receipts that repeat every month. When one falls due, you confirm it here or in the pop-up. Set the monthly amount in the item itself (EPF, APY, NPS, SIP, Kametti, RD, Rent).'),
    ed && dueN ? h('button', { class: 'btn primary', style: { margin: '0 0 12px' }, onclick: () => showWealthDue(true) }, 'Review ' + dueN + ' due now') : null,
    items.length ? h('div', { class: 'list' }, items.map(it => h('div', { class: 'item' + (ed ? ' clk' : '') + (it.held ? ' paused' : ''), 'data-deco': it.arr === 'brokerHoldings' ? 'hold' : R_KEY[it.type] === 'liability' && isCard({ src: it.ref }) ? 'card' : R_KEY[it.type], role: ed ? 'button' : null, tabindex: ed ? 0 : null, onclick: ed ? () => openWealth(rKey(it), { src: it.ref }) : null },
      h('div', { class: 'irow' }, h('div', { class: 'iname' }, it.name, it.held ? h('span', { class: 'ttag' }, 'Held') : it.due ? h('span', { class: 'ttag down' }, 'Due') : null), h('div', { class: 'ival' }, money(it.amount))),
      h('div', { class: 'isub' }, RTYPES[it.type]), h('div', { class: 'iline' }, (it.due ? 'Due since ' + fmtDate(it.due) : 'Next: ' + fmtDate(it.next)) + (it.pend > 1 ? ' · ' + it.pend + ' pending' : '')),
      ed && it.due && !it.held && SKIPPABLE.has(it.type) && !snoozeEnd(wKey(book.name, it)) ? h('div', { class: 'iline snz' }, h('button', { class: 'btn', type: 'button', onclick: e => { e.stopPropagation(); showWealthDue(true, it); } }, 'Record / skip…')) : null,
      ed && it.due && !it.held && snoozeEnd(wKey(book.name, it)) ? h('div', { class: 'iline snz' }, '⏰ ' + snoozeTxt(snoozeEnd(wKey(book.name, it))) + ' ', h('button', { class: 'btn primary', type: 'button', onclick: e => { e.stopPropagation(); showWealthDue(true, it); } }, 'Record now')) : null))) :
      h('p', { class: 'empty' }, 'Nothing repeats yet. Add a monthly amount to an EPF, APY, NPS, SIP, Kametti or RD, or add rented property.'));
}


// ---------- Calendar reminders (optional): Google Calendar links and a .ics file ----------
// Month grid of what falls due: expands each event's repeat rule (FREQ/INTERVAL/COUNT/UNTIL) into the viewed month.
function occurrencesIn(e, y, m) {
  const r = e.rrule || '', g = k => { const x = new RegExp(k + '=([^;]+)').exec(r); return x ? x[1] : null; };
  const f = g('FREQ'), n = Math.max(1, +g('INTERVAL') || 1), cnt = g('COUNT') ? +g('COUNT') : Infinity, un = g('UNTIL');
  const untilTs = un ? new Date(+un.slice(0, 4), +un.slice(4, 6) - 1, +un.slice(6, 8), 23, 59).getTime() : Infinity;
  const lo = new Date(y, m, 1).getTime(), hi = new Date(y, m + 1, 1).getTime(), out = [];
  if (!f) { if (e.date >= lo && e.date < hi) out.push(e.date); return out; }
  let t = e.date, i = 0; const base = new Date(e.date);
  while (i < cnt && t < hi && t <= untilTs && i < 5000) {
    if (t >= lo) out.push(t);
    i++;
    if (f === 'DAILY') t = e.date + i * n * 86400000;
    else if (f === 'WEEKLY') t = e.date + i * n * 7 * 86400000;
    else { const d = new Date(base.getFullYear(), base.getMonth() + i * n * (f === 'YEARLY' ? 12 : 1), 1, base.getHours(), base.getMinutes()); d.setDate(Math.min(base.getDate(), new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate())); t = d.getTime(); }
  }
  return out;
}
let calMonth = null, calDay = null;
function calGrid(ev, pref) {
  const now = new Date(); if (!calMonth) calMonth = { y: now.getFullYear(), m: now.getMonth() };
  const { y, m } = calMonth, days = new Date(y, m + 1, 0).getDate(), lead = new Date(y, m, 1).getDay();
  const byDay = {}; ev.forEach(e => occurrencesIn(e, y, m).forEach(t => { const d = new Date(t).getDate(); (byDay[d] = byDay[d] || []).push(e); }));
  const wrap = h('section', { class: 'card calgrid' });
  const paint = () => {
    const mv = k => { const d = new Date(y, m + k, 1); calMonth = { y: d.getFullYear(), m: d.getMonth() }; calDay = null; route(); };
    const cells = []; for (let i = 0; i < lead; i++) cells.push(h('div', { class: 'cg-c empty' }));
    for (let d = 1; d <= days; d++) { const n = (byDay[d] || []).length, isT = y === now.getFullYear() && m === now.getMonth() && d === now.getDate();
      cells.push(h('button', { type: 'button', class: 'cg-c' + (n ? ' has' : '') + (isT ? ' today' : '') + (calDay === d ? ' sel' : ''), 'aria-label': d + ' ' + new Date(y, m, 1).toLocaleDateString('en-IN', { month: 'long' }) + (n ? ', ' + n + ' due' : ''), onclick: () => { calDay = calDay === d ? null : d; paint(); } }, h('span', null, d), n ? h('i', { class: 'cg-dot' }, n > 1 ? n : '') : null)); }
    const sel = calDay && byDay[calDay] ? byDay[calDay] : [];
    wrap.replaceChildren(
      h('div', { class: 'monthbar' }, h('button', { class: 'mnav', 'aria-label': 'Previous month', onclick: () => mv(-1) }, '‹'), h('div', { class: 'mlabel' }, new Date(y, m, 1).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })), h('button', { class: 'mnav', 'aria-label': 'Next month', onclick: () => mv(1) }, '›')),
      h('div', { class: 'cg-grid' }, ['S', 'M', 'T', 'W', 'T', 'F', 'S'].map(x => h('div', { class: 'cg-h' }, x)), cells),
      calDay ? h('div', { class: 'cg-list' }, h('div', { class: 'flbl' }, calDay + ' ' + new Date(y, m, 1).toLocaleDateString('en-IN', { month: 'long' })),
        sel.length ? sel.map(e => h('div', { class: 'irow' }, h('div', { class: 'iname' }, eventTitle(e, true).replace(/^Arthik: /, '')))) : h('p', { class: 'small' }, 'Nothing due this day.')) : h('p', { class: 'small' }, 'Tap a day with a dot to see what is due.'));
  };
  paint(); return wrap;
}
function pageCalendar() {
  const book = currentBook(); let pref = { amounts: false, lead: 1 };
  try { pref = { ...pref, ...JSON.parse(localStorage.getItem('arthik.cal') || '{}') }; } catch {}
  const save = () => { try { localStorage.setItem('arthik.cal', JSON.stringify(pref)); } catch {} };
  const ev = calendarEvents(book, Date.now(), S.data.rateHistory || []);
  const list = h('div', { class: 'list' }), paintList = () => list.replaceChildren(...ev.map(e => h('div', { class: 'item' },
    h('div', { class: 'irow' }, h('div', { class: 'iname' }, eventTitle(e, pref.amounts).replace(/^Arthik: /, '')), h('div', { class: 'ival' }, fmtDate(e.date))),
    e.rrule ? h('div', { class: 'isub' }, 'Repeats ' + (/FREQ=MONTHLY;INTERVAL=(\d+)/.exec(e.rrule) ? 'every ' + RegExp.$1 + ' months' : /FREQ=MONTHLY/.test(e.rrule) ? 'every month' : /FREQ=WEEKLY/.test(e.rrule) ? 'every week' : /FREQ=YEARLY/.test(e.rrule) ? 'every year' : /FREQ=DAILY/.test(e.rrule) ? 'every day' : '')) : null,
    h('a', { class: 'btn', href: googleLink(e, pref.amounts), target: '_blank', rel: 'noopener noreferrer' }, 'Add to Google Calendar'))));
  paintList();
  const dl = h('button', { class: 'btn primary', type: 'button', onclick: () => { const blob = new Blob([buildIcs(ev, { amounts: pref.amounts, leadDays: pref.lead })], { type: 'text/calendar' }); const a = h('a', { href: URL.createObjectURL(blob), download: 'arthik-reminders.ics' }); document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500); toast('Calendar file downloaded'); } }, 'Download calendar file (.ics)');
  const sel = h('select', { 'aria-label': 'Remind me', onchange: e => { pref.lead = +e.target.value; save(); } }, [[0, 'On the day, 9 am'], [1, '1 day before, 9 am'], [3, '3 days before, 9 am']].map(([v, l]) => h('option', { value: v, selected: v === pref.lead }, l)));
  return h('div', null, backLink('#/more', 'More'), bookHeader('Calendar reminders', 'Optional'), calGrid(ev, pref),
    h('p', { class: 'small' }, 'Arthik cannot send phone notifications, but your calendar can. Add the due dates below to Google Calendar (or any calendar app) and it will remind you. This is a one-time copy of the dates as they are today. If you add or change instalments, download it again.'),
    h('section', { class: 'card' }, toggleRow('Show amounts in the event titles (they will be visible in your calendar)', () => pref.amounts, v => { pref.amounts = v; save(); paintList(); }),
      h('div', { class: 'flbl' }, 'Remind me'), sel, h('div', { class: 'actions' }, dl),
      h('p', { class: 'small' }, 'How to use the file: in Google Calendar on a computer, Settings › Import & export › Import, then pick the file. The reminder time is inside each event.')),
    ev.length ? list : h('p', { class: 'empty' }, 'Nothing is scheduled yet.'));
}

// ---------- Recently deleted (soft delete, like the mobile app) ----------
const TRASH_KEYS = ['fd', 'rd', 'ppf', 'epf', 'nps', 'apy', 'mf', 'demat', 'hold', 'insurance', 'metal', 'asset', 'bank', 'receivable', 'ledger', 'kametti', 'liability', 'loan', 'goal', 'rent'];
function trashItems(book) {
  if (book.bookType === 'EXPENSE') {
    const rl = (book.recurringRules || []).filter(r => r.isDeleted).map(r => ({ rule: r, title: 'Recurring · ' + r.name, sub: ruleLabel(r) + ' · ' + money(r.amount), at: r.deletedAt }));
    const cat = Object.fromEntries((book.categories || []).map(c => [c.localId, c.name])), acc = Object.fromEntries((book.accounts || []).map(a => [a.localId, a.name]));
    return (book.transactions || []).filter(t => t.isDeleted).sort((a, b) => (b.deletedAt || 0) - (a.deletedAt || 0)).map(t => ({ tx: t, title: (TYPE[t.type] ? TYPE[t.type].label : t.type) + ' · ' + money(t.amount), sub: [fmtDate(t.occurredAt), cat[t.categoryLocalId], acc[t.accountLocalId], t.note].filter(Boolean).join(' · '), at: t.deletedAt })).concat(rl).sort((a, b) => (b.at || 0) - (a.at || 0));
  }
  const out = [];
  TRASH_KEYS.forEach(k => { const sp = WSPEC[k]; const idOf = sp.idOf || (x => x[sp.nameKey]);
    (book[sp.arr] || []).forEach(rec => { if (rec.isArchived && !rec.renewed) out.push({ key: k, sp, rec, idOf, title: idOf(rec) || '(no name)', sub: sp.noun, at: rec.deletedAt }); }); });
  return out.sort((a, b) => (b.at || 0) - (a.at || 0));
}
function pageTrash() {
  const book = currentBook(), items = trashItems(book), ed = canEdit();
  const exp = book.bookType === 'EXPENSE', bname = book.name;
  const doIt = (btn, label, fn, msg) => btn.onclick = async () => { btn.disabled = true; try { await fn(); toast(msg); route(); } catch (e) { toast(e.message + ' Nothing was changed.', true); btn.disabled = false; } };
  const rows = items.map(it => {
    const restore = h('button', { class: 'btn', type: 'button' }, 'Restore'), kill = h('button', { class: 'btn danger', type: 'button' }, 'Delete forever');
    if (exp && it.rule) {
      const rr = it.rule;
      doIt(restore, 'Restore', () => mutateBook(b => { const x = (b.recurringRules || []).find(y => sameRule(y, rr)); if (!x) throw new Error('Rule not found.'); delete x.isDeleted; delete x.deletedAt; }), 'Rule restored ✓');
      kill.onclick = async () => { if (!confirm('Delete this rule forever?')) return; kill.disabled = true; try { await mutateBook(b => { b.recurringRules = (b.recurringRules || []).filter(y => !sameRule(y, rr)); }); toast('Deleted forever'); route(); } catch (e) { toast(e.message, true); kill.disabled = false; } };
    } else if (exp) {
      const id = it.tx.localId;
      doIt(restore, 'Restore', () => mutate(d => { const b = findBook(d, bname); const x = b && (b.transactions || []).find(y => y.localId === id); if (!x) throw new Error('Entry not found.'); delete x.isDeleted; delete x.deletedAt; }), 'Entry restored ✓');
      kill.onclick = async () => { if (!confirm('Delete this entry forever? This cannot be undone.')) return; kill.disabled = true; try { await mutate(d => { const b = findBook(d, bname); if (b) b.transactions = (b.transactions || []).filter(y => y.localId !== id); }); toast('Deleted forever'); route(); } catch (e) { toast(e.message, true); kill.disabled = false; } };
    } else {
      const nm = it.idOf(it.rec), arr = it.sp.arr;
      const find = b => (b[arr] || []).findIndex(x => x.isArchived && it.idOf(x) === nm);
      doIt(restore, 'Restore', () => mutateWealth(b => { const i = find(b); if (i < 0) throw new Error('Item not found.'); b[arr][i].isArchived = false; delete b[arr][i].deletedAt; }), 'Restored ✓ · back in your Net Worth');
      kill.onclick = async () => { if (!confirm('Delete “' + nm + '” forever? This cannot be undone.')) return; kill.disabled = true; try { await mutateWealth(b => { const i = find(b); if (i >= 0) b[arr].splice(i, 1); }); toast('Deleted forever'); route(); } catch (e) { toast(e.message, true); kill.disabled = false; } };
    }
    return h('div', { class: 'item', 'data-deco': it.key || 'trash' }, h('div', { class: 'irow' }, h('div', { class: 'iname' }, it.title)), it.sub ? h('div', { class: 'isub' }, it.sub) : null,
      it.at ? h('div', { class: 'iline' }, 'Deleted ' + fmtDate(it.at)) : null, ed ? h('div', { class: 'actions' }, restore, kill) : null);
  });
  // ---- select several, then restore or delete forever in one save ----
  const applyOne = (it, b, kill) => {
    if (exp && it.rule) { const rr = it.rule; if (kill) b.recurringRules = (b.recurringRules || []).filter(y => !sameRule(y, rr)); else { const x = (b.recurringRules || []).find(y => sameRule(y, rr)); if (x) { delete x.isDeleted; delete x.deletedAt; } } }
    else if (exp) { const id = it.tx.localId; if (kill) b.transactions = (b.transactions || []).filter(y => y.localId !== id); else { const x = (b.transactions || []).find(y => y.localId === id); if (x) { delete x.isDeleted; delete x.deletedAt; } } }
    else { const nm = it.idOf(it.rec), arr = it.sp.arr, i = (b[arr] || []).findIndex(x => x.isArchived && it.idOf(x) === nm); if (i >= 0) { if (kill) b[arr].splice(i, 1); else { b[arr][i].isArchived = false; delete b[arr][i].deletedAt; } } }
  };
  const sel = new Set(); let selecting = false;
  const box = h('div'), bar = h('div', { class: 'selbar' });
  const bulk = async (kill) => {
    const picked = items.filter((_, i) => sel.has(i)); if (!picked.length) return;
    if (kill && !confirm('Delete ' + picked.length + ' item(s) forever? This cannot be undone.')) return;
    try { await mutate(d => { const b = exp ? findBook(d, bname) : wealthByName(d, bname); if (!b) throw new Error('Book not found.'); picked.forEach(it => applyOne(it, b, kill)); }); toast(kill ? 'Deleted forever' : picked.length + ' restored ✓'); route(); } catch (e) { toast(e.message + ' Nothing was changed.', true); }
  };
  const paint = () => {
    rows.forEach((r, i) => {
      r.classList.toggle('picked', sel.has(i)); r.classList.toggle('pickable', selecting);
      let cb = r.querySelector('.pickbox'); if (selecting && !cb) { cb = h('span', { class: 'pickbox', 'aria-hidden': 'true' }); r.prepend(cb); } if (!selecting && cb) cb.remove();
      const act = r.querySelector('.actions'); if (act) act.style.display = selecting ? 'none' : '';
      r.onclick = selecting ? () => { sel.has(i) ? sel.delete(i) : sel.add(i); paint(); } : null;
    });
    const n = sel.size;
    bar.replaceChildren(...(!ed || !rows.length ? [] : !selecting ? [h('button', { class: 'btn', type: 'button', onclick: () => { selecting = true; paint(); } }, 'Select several')]
      : [h('button', { class: 'btn', type: 'button', onclick: () => { n === rows.length ? sel.clear() : rows.forEach((_, i) => sel.add(i)); paint(); } }, n === rows.length ? 'Clear all' : 'Select all'),
         h('button', { class: 'btn primary', type: 'button', disabled: n ? null : true, onclick: () => bulk(false) }, 'Restore (' + n + ')'),
         h('button', { class: 'btn danger', type: 'button', disabled: n ? null : true, onclick: () => bulk(true) }, 'Delete forever (' + n + ')'),
         h('button', { class: 'btn ghost', type: 'button', onclick: () => { selecting = false; sel.clear(); paint(); } }, 'Cancel')]));
  };
  box.append(rows.length ? h('div', { class: 'list' }, rows) : h('p', { class: 'empty' }, 'Nothing deleted.')); paint();
  return h('div', null, backLink('#/settings', 'Settings'), bookHeader('Recently deleted', exp ? 'Entries you deleted' : 'Items you deleted'),
    h('p', { class: 'small' }, 'Deleted items are kept here, out of your totals, until you delete them forever. Restore puts them back as they were.' + (ed ? '' : ' Sign in to restore.')),
    bar, box);
}
// ---------- Backup (choose the books) and delete / restore a book ----------
const bkey = b => b.name + '|' + b.bookType, btype = b => b.bookType === 'EXPENSE' ? 'Expense book' : b.bookType === 'JEWELLERY' ? 'Jewellery book' : b.bookType === 'TRIP' ? 'Trip book' : 'Wealth book';
// ---------- pick-list manager: rename or merge banks, brokers, client IDs, insurers, platforms, pension managers and person names ----------
const PL_KINDS = [['bank', 'Banks'], ['broker', 'Brokers'], ['clientid', 'Client IDs'], ['insurer', 'Insurers'], ['platform', 'MF platforms'], ['pfm', 'Pension managers'], ['person', 'People (owed / owing)']];
const PL_USE = { bank: ['W', ['fixedDeposits', 'bankName'], ['recurringDeposits', 'bankName'], ['ppfAccounts', 'bankOrPostOfficeName'], ['apyAccounts', 'bankName'], ['bankBalances', 'bankName'], ['loans', 'lenderName']],
  broker: ['W', ['brokerHoldings', 'broker'], ['dematHoldings', 'accountName'], ['brokerAccounts', 'broker']], clientid: ['W', ['brokerHoldings', 'accountId'], ['brokerAccounts', 'accountId']],
  insurer: ['W', ['insurancePolicies', 'insurerName']], platform: ['W', ['mutualFunds', 'platformName']], pfm: ['W', ['npsAccounts', 'pfm']], person: ['E', ['expenseReceivables', 'personName'], ['transactions', 'settle.person']] };
function plSlots(d, kind) {   // every place in the data that holds a name of this kind: [{get, set}]
  const [bt, ...fields] = PL_USE[kind], out = [];
  (d.books || []).filter(b => !b.isArchived && (bt === 'E' ? b.bookType === 'EXPENSE' : b.bookType !== 'EXPENSE')).forEach(b => fields.forEach(([arr, f]) => (b[arr] || []).forEach(x => {
    if (f === 'settle.person') { if (x.settle && x.settle.person) out.push({ get: () => x.settle.person, set: v => { x.settle.person = v; } }); }
    else if (x[f]) out.push({ get: () => x[f], set: v => { x[f] = v; } }); })));
  return out;
}
function plNames(d, kind) {
  const m = new Map(); plSlots(d, kind).forEach(sl => { const n = String(sl.get()).trim(), k = n.toLowerCase(); if (!k) return; const e = m.get(k) || { name: n, n: 0 }; e.n++; m.set(k, e); });
  (((d.customLists || {})[kind]) || []).forEach(n => { const k = String(n).trim().toLowerCase(); if (k && !m.has(k)) m.set(k, { name: String(n).trim(), n: 0 }); });
  return [...m.values()].sort((a, b) => a.name.localeCompare(b.name));
}
function openPickLists(kind) {
  kind = kind || PL_KINDS[0][0];
  sheetForm('Pick lists', api => {
    const names = plNames(S.data, kind);
    return h('div', null, h('p', { class: 'small' }, 'Fix a typo or merge two spellings (for example “Hdfc” and “HDFC Bank”). Every place that uses the name is updated together.'),
      chipRow(PL_KINDS, () => kind, v => { api.close(); openPickLists(v); }),
      names.length ? h('div', { class: 'erows' }, names.map(x => h('div', { class: 'erow clk', role: 'button', tabindex: 0, onclick: () => { api.close(); openRenameName(kind, x.name); } }, h('span', null, x.name), h('b', null, x.n ? x.n + ' use' + (x.n > 1 ? 's' : '') : 'not used')))) : h('p', { class: 'small' }, 'Nothing saved in this list yet.'));
  });
}
function openRenameName(kind, name) {
  const st = { to: name };
  sheetForm('Rename or merge', api => {
    const others = plNames(S.data, kind).map(x => x.name).filter(n => n.toLowerCase() !== name.toLowerCase()), note = h('div', { class: 'small' }), btn = h('button', { type: 'button', class: 'btn primary big' }, 'Save');
    const inp = h('input', { type: 'text', value: name, list: 'plnames', 'aria-label': 'New name', autocomplete: 'off', maxlength: 60 });
    const upd = () => { const t = inp.value.trim().replace(/\s+/g, ' '); st.to = t; const hit = others.find(n => n.toLowerCase() === t.toLowerCase()); const uses = plSlots(S.data, kind).filter(sl => String(sl.get()).trim().toLowerCase() === name.toLowerCase()).length;
      note.textContent = !t ? 'Type the new name.' : t === name ? 'Change the spelling, or pick another name from the list to merge into it.' : (hit ? `“${name}” will be merged into the existing “${hit}”. ` : `“${name}” will be renamed. `) + uses + ' place' + (uses === 1 ? '' : 's') + ' will change.'; btn.disabled = !t || t === name; };
    inp.oninput = upd; upd();
    btn.onclick = () => { const t0 = st.to; if (!t0) return; api.run(btn, 'Saving…', () => mutate(d => {
      const hit = plNames(d, kind).map(x => x.name).find(n => n.toLowerCase() === t0.toLowerCase() && n.toLowerCase() !== name.toLowerCase()), to = hit || t0;
      plSlots(d, kind).forEach(sl => { if (String(sl.get()).trim().toLowerCase() === name.toLowerCase()) sl.set(to); });
      d.customLists = d.customLists || {}; const cl = d.customLists[kind] || [], out = []; cl.forEach(n => { const v = String(n).trim().toLowerCase() === name.toLowerCase() ? to : n; if (!out.some(y => String(y).trim().toLowerCase() === String(v).trim().toLowerCase())) out.push(v); });
      if (!hit && kind !== 'person' && !out.some(y => String(y).trim().toLowerCase() === to.toLowerCase())) out.push(to); d.customLists[kind] = out;
    })).then(ok => { if (ok) { toast('Updated ✓'); } }); };
    return h('div', null, h('p', null, h('b', null, name), ' · ' + (PL_KINDS.find(k => k[0] === kind) || [0, ''])[1].toLowerCase()), h('div', { class: 'flbl' }, 'New name'), inp, h('datalist', { id: 'plnames' }, others.map(n => h('option', { value: n }))), note,
      h('p', { class: 'small' }, 'Names inside item titles (for example “HDFC Bank 4455” on an FD) are not changed. Edit those items directly.'), h('div', { class: 'actions' }, btn));
  });
}
function openMergeBackup() {
  sheetForm('Add from an old backup', api => {
    const file = h('input', { type: 'file', accept: '.json,application/json,text/plain', 'aria-label': 'Backup file' });
    const pw = h('input', { type: 'password', placeholder: 'Backup password (only if the file is protected)', autocomplete: 'off', 'aria-label': 'Backup password' });
    const box = h('div'); let plan = null;
    const go = h('button', { type: 'button', class: 'btn primary big' }, 'Check the file');
    go.onclick = async () => {
      if (plan) { return api.run(go, 'Adding…', async () => { await mutate(d => { plan.apply(d); }); toast('Added from the backup'); }); }
      const f = file.files[0]; if (!f) return api.fail('Choose a backup file first.');
      try {
        let text = await f.text();
        if (isEncrypted(text)) { if (!pw.value) return api.fail('This backup is password-protected. Enter its password.'); const r = await decrypt(text, pw.value); if (!r.ok) return api.fail(r.reason === 'wrong' ? 'That backup password is not correct.' : 'This file could not be read.'); text = r.text; }
        const j = JSON.parse(text); if (!j.books || !j.schemaVersion) return api.fail('This does not look like an Arthik backup file.');
        plan = planMerge(S.data, j);
      } catch { return api.fail('This file could not be read.'); }
      const nice = k => ({ accounts: 'accounts', categories: 'categories', entries: 'entries' }[k] || KIND_LABEL[k] || k.replace(/([A-Z])/g, ' $1').toLowerCase());
      box.replaceChildren(...plan.books.map(b => h('div', { class: 'item' }, h('div', { class: 'grow' }, h('b', null, b.name), h('div', { class: 'small' }, b.isNew ? 'New book · will be added whole (' + b.add + ' items)' : b.total ? 'Will add ' + Object.entries(b.add).map(([k, n]) => n + ' ' + nice(k)).join(', ') : 'Nothing new — already here')))));
      if (!plan.items) { box.append(h('div', { class: 'note' }, 'Everything in this backup is already in your data.')); plan = null; return; }
      box.append(h('div', { class: 'note' }, 'Nothing is deleted or changed — only missing things are added.'));
      go.textContent = 'Add these to my data';
    };
    return h('div', null, h('p', { class: 'small' }, 'Pick an older Arthik backup (.json). Books you do not have are added; for books you already have, only entries and items that are missing are added. Nothing is replaced.'), file, pw, box, go);
  });
}

function openExcel() {
  const book = currentBook();
  sheetForm('Excel · ' + book.name, api => {
    let plan = null;
    const file = h('input', { type: 'file', accept: '.xlsx', 'aria-label': 'Excel file' });
    const box = h('div');
    const dl = h('button', { type: 'button', class: 'btn primary big' }, '⬇ Download this book as Excel');
    dl.onclick = async () => { dl.disabled = true; try { const blob = await exportBook(book); download('arthik-' + book.name.replace(/[^\w]+/g, '-') + '-' + new Date().toISOString().slice(0, 10) + '.xlsx', blob); toast('Excel downloaded'); } catch (e) { api.fail(e.message); } dl.disabled = false; };
    const go = h('button', { type: 'button', class: 'btn big', hidden: !canEdit() }, 'Check the Excel file');
    go.onclick = async () => {
      if (plan) { const pl = plan; return api.run(go, 'Saving…', async () => { await (book.bookType === 'WEALTH' ? mutateWealth : mutateBook)(b => { pl.apply(b); }); toast('Excel changes saved ✓'); }); }
      const f = file.files[0]; if (!f) return api.fail('Choose the Excel file first.');
      try { plan = await planSheets(book, f); } catch (e) { plan = null; return api.fail('This file could not be read. ' + (e.message || '')); }
      const total = plan.adds + plan.changes;
      box.replaceChildren(h('div', { class: 'okbox' }, h('b', null, `${plan.adds} to add · ${plan.changes} to change · ${plan.same} unchanged`)),
        ...plan.sheets.filter(s => s.add || s.change).map(s => h('div', { class: 'item' }, h('div', { class: 'grow' }, h('b', null, s.name + ' — ' + [s.add ? s.add + ' new' : '', s.change ? s.change + ' changed' : ''].filter(Boolean).join(', ')), ...s.notes.map(n => h('div', { class: 'small' }, n))))),
        plan.errors.length ? h('div', { class: 'note' }, h('b', null, 'Skipped (fix these in Excel and upload again):'), ...plan.errors.slice(0, 8).map(e => h('div', { class: 'small' }, e)), plan.errors.length > 8 ? h('div', { class: 'small' }, '…and ' + (plan.errors.length - 8) + ' more') : null) : null,
        total ? h('div', { class: 'small' }, 'Nothing is deleted. Only the lines above are added or changed.') : h('div', { class: 'note' }, 'Nothing to change — the file matches your data.'));
      if (!total) { plan = null; return; }
      go.textContent = 'Apply these changes'; go.className = 'btn primary big';
    };
    return h('div', null, h('p', { class: 'small' }, 'Download this book as an Excel file, edit it on a computer, then upload it here. You see what will change before anything is saved.'), dl,
      canEdit() ? h('div', null, h('hr'), h('label', null, 'Upload an edited Excel file'), file, box, go) : null);
  });
}

function openBackup() {
  const books = activeBooks(S.data), sel = new Set(books.map(bkey)); let prot = !!S.pw;
  sheetForm('Download backup', api => {
    const btn = h('button', { type: 'button', class: 'btn primary big' }, 'Download backup');
    btn.onclick = async () => {
      const picked = books.filter(b => sel.has(bkey(b))); if (!picked.length) return api.fail('Choose at least one book.');
      const data = { ...S.data, books: picked }, all = picked.length === books.length, stamp = new Date().toISOString().slice(0, 10);
      const nm = 'arthik-backup-' + stamp + (all ? '' : '-' + picked.map(b => b.name.replace(/[^A-Za-z0-9]+/g, '_')).join('+').slice(0, 40)) + (prot ? '' : '-unprotected') + '.json';
      btn.disabled = true; try { download(nm, prot ? await encrypt(JSON.stringify(data), S.pw) : JSON.stringify(data, null, 2)); closeModal(); toast('Backup downloaded ✓ (' + picked.length + ' book' + (picked.length > 1 ? 's' : '') + ')'); if (all && canEdit()) mutate(d => { d.lastBackupAt = Date.now(); }).then(() => route()).catch(() => {}); } catch (e) { api.fail(e.message); btn.disabled = false; }
    };
    return h('div', null, h('p', { class: 'small' }, 'Choose which books go into this backup file.'),
      books.map(b => toggleRow(b.name + ' · ' + btype(b), () => sel.has(bkey(b)), v => { v ? sel.add(bkey(b)) : sel.delete(bkey(b)); })),
      h('div', { class: 'flbl' }, 'Protection'), chipRow([['p', 'Locked with my data password'], ['u', 'No password (anyone can read it)']], () => (prot ? 'p' : 'u'), v => { prot = v === 'p'; }),
      h('div', { class: 'actions' }, btn));
  });
}
function openDeleteBook(b) {
  const st = { typed: '' };
  sheetForm('Delete book', api => {
    const btn = h('button', { type: 'button', class: 'btn danger big', disabled: true }, 'Delete this book');
    const inp = h('input', { type: 'text', 'aria-label': 'Type the book name', placeholder: b.name, autocomplete: 'off', oninput: e => { st.typed = e.target.value; btn.disabled = st.typed.trim() !== b.name.trim(); } });
    btn.onclick = () => api.run(btn, 'Deleting…', () => mutate(d => { const x = (d.books || []).find(y => bkey(y) === bkey(b) && !y.isArchived); if (!x) throw new Error('This book was not found any more.'); x.isArchived = true; x.deletedAt = Date.now(); S.bookIdx = 0; })).then(ok => ok && toast('Book deleted. You can restore it from Settings.'));
    return h('div', null, h('p', null, h('b', null, b.name), ' (' + btype(b) + ') will be removed from every screen, including all its items and entries.'),
      h('p', { class: 'small' }, 'It is kept inside your data file under "Deleted books" in Settings, so you can restore it, until you delete it forever. A backup first is a good idea.'),
      h('button', { type: 'button', class: 'btn', onclick: () => openBackup() }, 'Download a backup first'),
      h('div', { class: 'flbl' }, 'Type the book name to confirm'), inp, h('div', { class: 'actions' }, btn));
  });
}
// ---------- new book (Wealth or Expense), like the Android app ----------
const NEW_CUR = [['INR', '₹ INR'], ['USD', '$ USD'], ['EUR', '€ EUR'], ['GBP', '£ GBP'], ['AED', 'AED'], ['SGD', 'S$ SGD'], ['AUD', 'A$ AUD'], ['CAD', 'C$ CAD']];
const NEW_CATS = ['Groceries', 'Dining', 'Fuel', 'Transport', 'Bills & utilities', 'Rent', 'Shopping', 'Health', 'Entertainment', 'Education', 'Travel', 'Gifts', 'Salary', 'Interest', 'Other'];
const CAT_COLORS = ['#3B82F6', '#F59E0B', '#14B8A6', '#EC4899', '#8B5CF6', '#10B981', '#F97316', '#0EA5E9', '#EF4444', '#6366F1', '#EAB308', '#22C55E', '#06B6D4', '#A855F7', '#64748B'];
function makeBook(name, type, cur, starter) {
  if (type === 'JEWELLERY') return makeJewelBook(name);
  if (type === 'TRIP') return makeTripBook(name, cur, S.space === 'shared' ? (sharedCfg().name || 'Me') : 'Me');
  if (type === 'EXPENSE') {
    const now = Date.now(), b = { name, bookType: 'EXPENSE', currencyCode: cur, isArchived: false, accounts: [{ localId: 1, name: 'Cash', type: 'CASH', isDefault: true, createdAt: now, isArchived: false }, { localId: 2, name: 'Bank', type: 'BANK', isDefault: false, createdAt: now, isArchived: false }],
      categories: [], transactions: [], budgets: [], recurringRules: [], expenseReceivables: [] };
    if (starter) b.categories = NEW_CATS.map((n, i) => ({ localId: i + 1, name: n, icon: 'category', colorHex: CAT_COLORS[i % CAT_COLORS.length], isArchived: false }));
    return b;
  }
  return { name, bookType: 'WEALTH', currencyCode: cur, isArchived: false, cashInHand: 0, fixedDeposits: [], recurringDeposits: [], ppfAccounts: [], epfAccounts: [], npsAccounts: [], apyAccounts: [], mutualFunds: [], dematHoldings: [], brokerHoldings: [], insurancePolicies: [], metalHoldings: [], manualAssets: [], bankBalances: [], wealthReceivables: [], wealthLedger: [], kamettiAccounts: [], liabilities: [], loans: [], rentReceivables: [], goals: [], netWorthSnapshots: [] };
}
function openNewBook() {
  if (!canEdit()) return;
  const st = { name: '', type: 'WEALTH', cur: 'INR', starter: true };
  sheetForm('New book', api => {
    const box = h('div', null), nm = h('input', { type: 'text', value: '', placeholder: 'e.g. Wife’s Wealth, Family Expenses', 'aria-label': 'Book name', autocomplete: 'off', oninput: e => { st.name = e.target.value; } });
    const paint = () => box.replaceChildren(
      h('div', { class: 'flbl' }, 'What kind of book?'), chipRow([['WEALTH', 'Wealth (assets, loans, net worth)'], ['EXPENSE', 'Expense (daily spending)'], ...(S.space === 'shared' ? [] : [['JEWELLERY', 'Jewellery (where each piece is kept)'], ['TRIP', 'Trip (share costs with friends)']])], () => st.type, v => { st.type = v; paint(); }),
      st.type === 'JEWELLERY' ? null : h('div', { class: 'flbl' }, 'Currency'), st.type === 'JEWELLERY' ? null : chipRow(NEW_CUR, () => st.cur, v => { st.cur = v; paint(); }),
      st.type === 'EXPENSE' ? toggleRow('Start with common categories (Groceries, Fuel, Rent…)', () => st.starter, v => { st.starter = v; }) : null,
      st.type === 'EXPENSE' ? h('p', { class: 'small' }, 'An Expense book starts with a Cash and a Bank account. You can rename or add more later.') : st.type === 'JEWELLERY' ? h('p', { class: 'small' }, 'A Jewellery book tracks where each piece is, with photos and every move. It has no money values and is never part of Net Worth. It starts with the places Home, For repair, Sold, Locker and Gifted. You can share one book with one person later.') : st.type === 'TRIP' ? h('p', { class: 'small' }, 'A Trip book keeps a common pool and shared costs for a group of friends, and works out who pays whom at the end. It is never part of Net Worth. Share it later with up to 5 friends.') : h('p', { class: 'small' }, 'A Wealth book starts empty. Add items with the round + button.'));
    paint();
    const go = h('button', { type: 'button', class: 'btn primary big' }, 'Create book');
    go.onclick = () => {
      const name = st.name.trim(); if (!name) return api.fail('Enter a name for the book.');
      if (name.length > 40) return api.fail('Keep the name under 40 characters.');
      if ((S.data.books || []).some(b => b.name.trim().toLowerCase() === name.toLowerCase() && b.bookType === st.type)) return api.fail('A ' + (st.type === 'EXPENSE' ? 'Expense' : st.type === 'JEWELLERY' ? 'Jewellery' : st.type === 'TRIP' ? 'Trip' : 'Wealth') + ' book with this name already exists (it may be in Deleted books).');
      api.run(go, 'Creating…', () => mutate(d => {
        d.books = d.books || [];
        if (d.books.some(b => b.name.trim().toLowerCase() === name.toLowerCase() && b.bookType === st.type)) throw new Error('A book with this name was just added on another device.');
        d.books.push(makeBook(name, st.type, st.cur, st.starter));
      })).then(ok => { if (!ok) return; const i = activeBooks(S.data).findIndex(b => b.name === name && b.bookType === st.type); if (i >= 0) S.bookIdx = i; view.cache = null; location.hash = '#/dashboard'; toast('Book created ✓'); route(); });
    };
    return h('div', null, h('div', { class: 'flbl' }, 'Book name'), nm, box, h('div', { class: 'actions' }, go));
  });
}
function booksCard() {
  const act = activeBooks(S.data), gone = (S.data.books || []).filter(b => b.isArchived && !b.movedToShared), ed = canEdit();
  const forever = b => { if (!confirm('Delete “' + b.name + '” forever? All its data is lost and this cannot be undone.')) return; mutate(d => { d.books = (d.books || []).filter(y => !(bkey(y) === bkey(b) && y.isArchived)); }).then(() => { toast('Deleted forever'); route(); }).catch(e => toast(e.message + ' Nothing was changed.', true)); };
  const restore = b => mutate(d => { const x = (d.books || []).find(y => bkey(y) === bkey(b) && y.isArchived); if (x) { x.isArchived = false; delete x.deletedAt; } }).then(() => { toast('Book restored ✓'); route(); }).catch(e => toast(e.message + ' Nothing was changed.', true));
  return h('section', { class: 'card' }, h('h2', null, 'Books'), ed ? h('button', { class: 'btn primary', type: 'button', style: { margin: '0 0 10px' }, onclick: openNewBook }, '+ New book') : null,
    h('div', { class: 'list' }, act.map(b => h('div', { class: 'brow2' }, h('span', null, h('b', null, b.name), ' · ', btype(b)), ed ? h('button', { class: 'btn danger', type: 'button', onclick: () => openDeleteBook(b) }, 'Delete') : null))),
    gone.length ? h('div', null, h('div', { class: 'flbl' }, 'Deleted books'), gone.map(b => h('div', { class: 'brow2' }, h('span', null, b.name, ' · ', btype(b), b.deletedAt ? ' · deleted ' + fmtDate(b.deletedAt) : ''),
      ed ? h('span', { class: 'row' }, h('button', { class: 'btn', type: 'button', onclick: () => restore(b) }, 'Restore'), h('button', { class: 'btn danger', type: 'button', onclick: () => forever(b) }, 'Delete forever')) : null))) : null);
}
// ---------- daily snapshots (kept in Dropbox, 30 days) and restore ----------
const SNAP_DIR = '/snapshots';
const dayKey = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const snapDir = () => S.space === 'me' ? SNAP_DIR : sharedCfg().path.replace(/\/[^/]*$/, '') + '/snapshots';
const snapClient = () => S.space === 'me' ? dbx.personal : dbx.shared;
const snapKey = () => 'arthik.snapDay' + (S.space === 'me' ? '' : '.' + S.sid);
async function maybeSnapshot() {
  if ((S.space !== 'me' && !isJewOnly()) || !S.enc || S.offline) return;
  let last = ''; try { last = localStorage.getItem(snapKey()) || ''; } catch {}
  if (last === dayKey()) return;
  const dir = snapDir(), cli = snapClient();
  try {
    try { await cli.upload(S.enc, null, dir + '/arthik-' + dayKey() + '.json'); } catch (e) { if (e.message !== 'CONFLICT') throw e; }
    try { localStorage.setItem(snapKey(), dayKey()); } catch {}
    const all = (await cli.list(dir)).filter(f => /^arthik-\d{4}-\d{2}-\d{2}\.json$/.test(f.name)).sort((x, y) => y.name.localeCompare(x.name));
    for (const f of all.slice(30)) await cli.remove(f.path);
  } catch {}   // a snapshot problem must never get in the way of using the app
}
function openSnapshots() {
  sheetForm('Daily snapshots', api => {
    const box = h('div', null, h('p', { class: 'small' }, 'Loading…'));
    (async () => {
      try {
        const all = (await snapClient().list(snapDir())).filter(f => /^arthik-.*\.json$/.test(f.name)).sort((x, y) => y.name.localeCompare(x.name));
        if (!all.length) { box.replaceChildren(h('p', { class: 'small' }, 'No snapshots yet. One is saved automatically the first time you open Arthik each day (the last 30 days are kept).')); return; }
        box.replaceChildren(h('p', { class: 'small' }, 'Pick a day to go back to. Your current data is saved as a snapshot first, so you can undo a restore.'),
          h('div', { class: 'list' }, all.map(f => { const label = f.name.replace(/^arthik-|\.json$/g, '').replace('before-restore-', 'before restore · ');
            return h('div', { class: 'brow2' }, h('span', null, h('b', null, label), h('div', { class: 'small' }, Math.round(f.size / 1024) + ' KB')),
              canEdit() ? h('button', { class: 'btn', type: 'button', onclick: ev => restoreSnapshot(f, ev.target, api) }, 'Restore') : null); })));
      } catch (e) { box.replaceChildren(h('p', { class: 'err' }, e.message)); }
    })();
    return box;
  });
}
async function restoreSnapshot(f, btn, api) {
  if (!confirm('Restore the snapshot from ' + f.name.replace(/^arthik-|\.json$/g, '') + '? Everything entered since then will be replaced. Your current data is saved as a snapshot first.')) return;
  btn.disabled = true; btn.textContent = 'Restoring…';
  try {
    const s = await snapClient().download(f.path); if (!s) throw new Error('That snapshot is not there any more.');
    let r = await decrypt(s.text, S.pw);
    if (!r.ok) { const old = prompt('This snapshot was made with an older password. Enter that password:'); if (!old) throw new Error('Cancelled. Nothing was changed.'); r = await decrypt(s.text, old); if (!r.ok) throw new Error('That password is not correct. Nothing was changed.'); }
    const snap = JSON.parse(r.text); if (!snap.books) throw new Error('This snapshot could not be read. Nothing was changed.');
    const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
    await snapClient().upload(S.enc, null, snapDir() + '/arthik-before-restore-' + stamp + '.json');
    await mutate(d => { Object.keys(d).forEach(k => delete d[k]); Object.assign(d, snap); });
    S.bookIdx = 0; view.cache = null; closeModal(); toast('Restored ✓'); route();
  } catch (e) { btn.disabled = false; btn.textContent = 'Restore'; api.fail(e.message); }
}

// ---------- first-run guide ----------
const GUIDE = [
  ['Welcome to Arthik', 'Two kinds of books: a Wealth book (what you own and owe) and an Expense book (daily spending). Switch with the book box at the top.'],
  ['Add things', 'In a Wealth book open a category (FD, PPF, Investments…) and tap + Add. In an Expense book press + (or the N key) to add an entry: amount, category, done.'],
  ['“Due now” pop-ups', 'When something falls due (EMI, rent, interest, SIP…) a pop-up asks you to record it. Nothing is added until you tap.'],
  ['See the big picture', 'Home shows Net Worth and the health score; More › Insights shows where money went. Settings has Excel download/upload and Print / Save as PDF.'],
  ['Stay safe', 'Your data is one encrypted file in your Dropbox. A daily snapshot is kept for 30 days (Settings › Daily snapshots). Download a backup now and then. The app locks after 5 minutes.'],
];
function guideOnFirstRun() {
  let seen = false; try { seen = !!localStorage.getItem('arthik.guide'); } catch {} if (seen) return;
  const tryShow = n => { if (document.querySelector('.overlay')) { if (n < 8) setTimeout(() => tryShow(n + 1), 2500); return; } try { localStorage.setItem('arthik.guide', '1'); } catch {} openGuide(true); };
  setTimeout(() => tryShow(0), 900);
}
function openGuide(first) {
  let i = 0;
  sheetForm('Quick tour', api => {
    const body = h('div'), next = h('button', { type: 'button', class: 'btn primary big' }, 'Next'), skip = h('button', { type: 'button', class: 'link' }, 'Skip');
    const paint = () => { const [t, tx] = GUIDE[i]; body.replaceChildren(h('div', { class: 'small' }, 'Step ' + (i + 1) + ' of ' + GUIDE.length), h('h3', null, t), h('p', null, tx)); next.textContent = i === GUIDE.length - 1 ? 'Got it' : 'Next'; };
    const done = () => { try { localStorage.setItem('arthik.guide', '1'); } catch {} api.close(); };
    next.onclick = () => { if (i === GUIDE.length - 1) return done(); i++; paint(); }; skip.onclick = done; paint();
    return h('div', null, body, h('div', { class: 'actions' }, next, skip));
  });
}

// ---------- Settings › Household ----------
function householdCard() {
  const cfg = sharedCfg(), list = spaces(), signed = dbx.shared.isSignedIn(), key = dbx.sharedKey();
  if (S.space === 'shared') {
    const ppl = S.data.people || [];
    return h('section', { class: 'card' }, h('h2', null, spaceLabel() + ' · shared space'),
      h('p', { class: 'small' }, 'You are in this space as ', h('b', null, cfg.name || '?'), '. Everyone here sees these books only.'),
      h('div', { class: 'list' }, ppl.map(p => h('div', { class: 'brow2' }, h('span', null, h('b', null, p.name), p.owner ? ' · owner' : ''),
        canEdit() && p.name !== cfg.name ? h('button', { class: 'btn danger', type: 'button', onclick: () => { if (!confirm('Remove ' + p.name + ' from the list? Their entries stay. They can still open the file unless you also stop sharing the Dropbox folder.')) return; mutate(d => { d.people = (d.people || []).filter(x => x.name !== p.name); }).then(() => { toast('Removed'); route(); }).catch(e => toast(e.message)); } }, 'Remove') : null))),
      h('div', { class: 'small' }, ppl.length + ' of 5 people.'),
      h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => screenSpaces() }, 'All spaces'),
        h('button', { class: 'btn danger', onclick: () => { if (!confirm('Remove “' + spaceLabel() + '” from this device? The shared file in Dropbox is not touched. You can join it again later.')) return; const id = S.sid; dropSpace(id); S.data = null; S.pw = null; goHome(); } }, 'Remove from this device')));
  }
  const box = h('section', { class: 'card' }, h('h2', null, 'Shared spaces'));
  if (list.length) box.append(h('div', { class: 'list' }, list.map(sp => h('div', { class: 'brow2' }, h('span', null, h('b', null, sp.label), h('div', { class: 'small' }, sp.path + (sp.name ? ' · you are ' + sp.name : ''))),
    h('span', { class: 'row' }, h('button', { class: 'btn primary', type: 'button', onclick: () => openSpace(sp.id) }, 'Open'),
      h('button', { class: 'btn', type: 'button', onclick: () => { if (confirm('Remove “' + sp.label + '” from this device? The shared file in Dropbox is not touched.')) { dropSpace(sp.id); route(); } } }, 'Remove'))))));
  box.append(h('p', { class: 'small' }, list.length ? 'Each shared space is its own encrypted file with its own password, shared with up to 5 people. They sign in with their own Dropbox and every entry shows who added it.' : 'Share chosen books with up to 5 people. Each shared space is its own encrypted file with its own password. They sign in with their own Dropbox, see only the shared books, and every entry shows who added it. Needs a free second Dropbox app (steps inside).'),
    h('div', { class: 'row' }, canEdit() ? h('button', { class: 'btn', onclick: () => openCreateShared() }, key && signed ? 'Create a shared space' : 'Set up sharing') : null,
      h('button', { class: 'btn', onclick: () => screenJoin() }, 'Join someone else’s shared space')));
  return box;
}
function openCreateShared(only) {
  const key = dbx.sharedKey(), signed = dbx.shared.isSignedIn();
  sheetForm(only ? 'Share this book' : 'Household sharing', api => {
    if (!key || !signed) {
      const k = h('input', { type: 'text', value: key, placeholder: 'App key of the shared Dropbox app', autocomplete: 'off', 'aria-label': 'Shared app key' });
      const go = h('button', { type: 'button', class: 'btn primary big' }, 'Sign in with Dropbox (shared app)');
      go.onclick = () => { if (!k.value.trim()) return api.fail('Paste the app key first.'); dbx.setSharedKey(k.value); dbx.shared.startSignIn().catch(e => api.fail(e.message)); };
      return h('div', null, h('p', { class: 'small' }, 'One-time set-up, about 5 minutes:'),
        h('ol', { class: 'small' }, h('li', null, 'Go to dropbox.com/developers/apps › Create app › Scoped access › ', h('b', null, 'Full Dropbox'), ' › name it (for example Arthik Shared).'),
          h('li', null, 'Permissions tab: tick files.content.write, files.content.read, files.metadata.read, files.metadata.write, then Submit.'),
          h('li', null, 'Settings tab: under Redirect URIs add ', h('b', null, REDIRECT_URI_TEXT()), ' and press Add.'),
          h('li', null, 'Copy the App key from the Settings tab and paste it below. (The key is not secret.)')),
        k, go);
    }
    const st = { label: only ? only.name : 'Household', path: '', pathEdited: false, name: '', p1: '', p2: '', rk: '', hint: '', pick: new Set() };
    const autoPath = () => '/Arthik ' + (only ? (only.bookType === 'TRIP' ? 'Trip - ' : 'Jewellery - ') : '') + (st.label.trim().replace(/[\\/:*?"<>|]/g, '') || 'Shared') + '/arthik-shared.json';
    st.path = autoPath();
    const books = activeBooks(S.data);
    const inp = (ph, key, type = 'text', al) => h('input', { type, placeholder: ph, 'aria-label': al || ph, autocomplete: type === 'password' ? 'new-password' : 'off', oninput: e => { st[key] = e.target.value; } });
    const go = h('button', { type: 'button', class: 'btn primary big' }, 'Create the shared space');
    const pathIn = inp('Path', 'path'); pathIn.value = st.path; pathIn.addEventListener('input', () => { st.pathEdited = true; });
    const rows = h('div', { class: 'stack' }, books.map(b => toggleRow(b.name + ' · ' + btype(b).replace(' book', ''), () => st.pick.has(bkey(b)), v => { v ? st.pick.add(bkey(b)) : st.pick.delete(bkey(b)); })));
    go.onclick = () => {
      if (!st.label.trim()) return api.fail('Give this space a name.'); if (!st.name.trim()) return api.fail('Enter your name.'); if (!st.path.startsWith('/')) return api.fail('The path must start with /');
      if (st.rk.trim() && (st.rk.trim().length < 8 || st.rk.trim() === st.p1)) return api.fail('The recovery key needs at least 8 characters and must differ from the password. Or leave it empty and set it later.');
      if (st.p1.length < 8) return api.fail('Choose a shared password of at least 8 characters.'); if (st.p1 !== st.p2) return api.fail('The two passwords do not match.');
      const chosen = only ? [only] : books.filter(b => st.pick.has(bkey(b))); if (!chosen.length) return api.fail('Tick at least one book to share.');
      if (chosen.some(b => b.bookType === 'JEWELLERY' || b.bookType === 'TRIP') && (chosen.length > 1)) return api.fail('A Jewellery or Trip book is shared on its own, in its own space, so that nobody sees another book. Tick only that one book.');
      api.run(go, 'Creating…', async () => {
        const me = st.name.trim(); const copy = chosen.map(b => { const c = JSON.parse(JSON.stringify(b)); for (const [k, v] of Object.entries(c)) if (Array.isArray(v) && !NO_STAMP.has(k)) v.forEach(x => { if (x && typeof x === 'object') { if (!x.addedBy) x.addedBy = me; if (x.by === 'Me') x.by = me; } }); if (c.bookType === 'TRIP') (c.members || []).forEach(m => { if (m.name === 'Me') m.name = me; }); return c; });
        const file = { format: 'arthik-shared', schemaVersion: S.data.schemaVersion || 3, platform: 'web', exportedAt: Date.now(), rateHistory: S.data.rateHistory || [], priceSettings: undefined, people: [{ name: me, owner: true, joinedAt: Date.now() }], books: copy };
        const existing = await dbx.shared.download(st.path); if (existing) throw new Error('A file already exists at that path. Choose another path or delete it in Dropbox first.');
        let out = await encrypt(JSON.stringify(file), st.p1); if (st.rk.trim()) out = await addRecovery(out, st.p1, st.rk, st.hint);
        await dbx.shared.upload(out, null, st.path);
        const jb = chosen.find(b => b.bookType === 'JEWELLERY');
        if (jb) await J.copyPhotos(jb, '/jewellery-photos/' + jb.bid, st.path.replace(/\/[^/]*$/, '') + '/photos', (n, t) => { go.textContent = 'Copying photos ' + n + '/' + t + '…'; }, dbx.personal, dbx.shared);
        addSpace({ path: st.path, name: me, label: st.label, kind: jb ? 'jew' : chosen.some(b => b.bookType === 'TRIP') ? 'trip' : undefined });
        await mutate(d => { (d.books || []).forEach(b => { if (chosen.some(c => bkey(c) === bkey(b))) { b.isArchived = true; b.movedToShared = true; b.sharedPath = st.path; } }); });
        setTimeout(() => showShareSteps(st.path.replace(/\/[^/]*$/, '') || '/'), 900);
      });
    };
    return h('div', null, h('p', { class: 'small' }, only ? 'This book (with its photos) is copied into its own encrypted file and folder, with its own password, and hidden from your own data so it exists in one place only. Share just that folder in Dropbox.' : 'The books you tick are copied into a new encrypted file with its own password, and hidden from your own data so they exist in one place only.'),
      h('label', null, 'Name of this space'), (() => { const i = inp('e.g. Household, Wife wealth', 'label'); i.value = st.label; i.addEventListener('input', () => { if (!st.pathEdited) { st.path = autoPath(); pathIn.value = st.path; } }); return i; })(),
      h('label', null, 'Your name'), inp('Your name (shown as “Added by”)', 'name'), h('label', null, 'Shared file (stays in Dropbox, in the folder you share; one folder per space)'), pathIn,
      h('label', null, 'Password for this space (give it to the others separately)'), inp('Space password', 'p1', 'password'), inp('Type it again', 'p2', 'password', 'Space password again'),
      h('label', null, 'Recovery key (optional, you can also set it later)'), inp('A key only you and the others know, at least 8 characters', 'rk', 'text', 'Recovery key'), inp('Hint (a clue, not the key)', 'hint', 'text', 'Hint'),
      only ? h('div', { class: 'note' }, 'Sharing: ', h('b', null, only.name), ' (' + btype(only) + ')') : h('div', null, h('div', { class: 'flbl' }, 'Books to share'), rows), go);
  });
}
function REDIRECT_URI_TEXT() { return location.origin + location.pathname.replace(/index\.html$/, ''); }
function showShareSteps(folder) {
  sheetForm('Almost done — invite people', api => h('div', null, h('ol', { class: 'small' },
    h('li', null, 'Open dropbox.com › Files › the folder ', h('b', null, (folder || '/Arthik Shared').replace(/^\//, '')), ' › Share › add each person’s email with “Can edit”.'),
    h('li', null, 'Each person opens Arthik (this same web address) › “Join a shared space”, pastes the app key, signs in with their own Dropbox, then enters the folder path, a name for the space, and their own name.'),
    h('li', null, 'Tell them the shared password (not by the same message as the key).'),
    h('li', null, 'Up to 5 people can join. Every entry shows who added it.')),
    h('button', { type: 'button', class: 'btn primary big', onclick: () => { api.close(); route(); } }, 'Done')));
}

// Changes only the small recovery extras of the file; the encrypted data itself is not touched.
async function envEdit(fn) {
  if (saving) throw new Error('Another save is still running. Try again in a moment.');
  saving = true;
  try {
    const f = await cl().download(); if (!f) throw new Error('The file was removed from Dropbox.');
    const d = await decrypt(f.text, S.pw); if (!d.ok) throw new Error('The password was changed on another device. Lock and unlock with the new password.');
    const text = await fn(f.text);
    let r; try { r = await cl().upload(text, f.rev); } catch (e) { throw new Error(e.message === 'CONFLICT' ? 'The file changed on another device while saving. Try again.' : e.message); }
    S.data = JSON.parse(d.text); S.enc = text; S.rev = r.rev; S.modified = r.modified; cacheSave(); view.cache = null;
  } finally { saving = false; }
}
// ---------- Change the data password (re-saves the one Dropbox file; every device then needs the new password) ----------
async function changePassword(oldPw, newPw) {
  if (saving) throw new Error('Another save is still running. Try again in a moment.');
  saving = true;
  try {
    const f = await cl().download(); if (!f) throw new Error('The file was removed from Dropbox. Nothing was changed.');
    const d = await decrypt(f.text, oldPw); if (!d.ok) throw new Error('The password was already changed on another device. Lock and unlock with the new password. Nothing was changed.');
    let text = await encrypt(d.text, newPw);
    const ri = recoveryInfo(f.text); if (ri.has) { const rk = await currentRecoveryKey(f.text, oldPw); if (rk) text = await addRecovery(text, newPw, rk, ri.hint); }
    let r; try { r = await cl().upload(text, f.rev); } catch (e) { throw new Error(e.message === 'CONFLICT' ? 'The file changed on another device while saving. Try again. Nothing was changed.' : e.message); }
    S.data = JSON.parse(d.text); S.pw = newPw; S.enc = text; S.rev = r.rev; S.modified = r.modified; cacheSave(); view.cache = null; S.viaRecovery = false;
    if (remembered(S.sid)) setRemembered(S.sid, newPw);
  } finally { saving = false; }
}
function openChangePassword() {
  const st = { backed: false, skip: false };
  sheetForm('Change data password', api => {
    const inp = (label, ph) => h('input', { type: 'password', 'aria-label': label, placeholder: ph || label, autocomplete: 'off' });
    const cur = inp('Current password'), n1 = inp('New password', 'New password (at least 8 characters)'), n2 = inp('New password again');
    const bk = h('button', { type: 'button', class: 'btn' }, 'Download a backup now (current password)'), go = h('button', { type: 'button', class: 'btn primary big', disabled: true }, 'Change password');
    const ok = () => { go.disabled = !(st.backed || st.skip); };
    bk.onclick = async () => { bk.disabled = true; try { download('arthik-backup-' + new Date().toISOString().slice(0, 10) + '-before-password-change.json', S.enc || await encrypt(JSON.stringify(S.data), S.pw)); st.backed = true; bk.textContent = 'Backup downloaded ✓'; ok(); } catch (e) { api.fail(e.message); } bk.disabled = false; };
    go.onclick = () => {
      if (!S.viaRecovery && cur.value !== S.pw) return api.fail('The current password is not correct.');
      if (n1.value.length < 8) return api.fail('Choose a new password of at least 8 characters.');
      if (n1.value !== n2.value) return api.fail('The two new passwords do not match.');
      if (n1.value === (S.viaRecovery ? S.pw : cur.value)) return api.fail('The new password is the same as the old one.');
      api.run(go, 'Changing…', () => changePassword(S.viaRecovery ? S.pw : cur.value, n1.value)).then(ok => ok && toast('Password changed ✓ Use the new one on every device.'));
    };
    return h('div', null, h('p', { class: 'small' }, 'This changes the password for your whole data file in Dropbox. Every device, including this one, will ask for the NEW password the next time it unlocks. Your Dropbox sign-in is not affected.'),
      h('p', { class: 'warnbox' }, 'If you forget the new password, nobody can recover your data (not even me). Old backup files still open only with the password they were made with.'),
      h('div', { class: 'flbl' }, 'Step 1: a backup first'), bk,
      toggleRow('I already have a recent backup, skip', () => st.skip, v => { st.skip = v; ok(); }),
      h('div', { class: 'flbl' }, 'Step 2: the passwords'), S.viaRecovery ? h('p', { class: 'small' }, 'You opened this with the recovery key, so the old password is not needed.') : cur, n1, n2, h('div', { class: 'actions' }, go));
  });
}
// ---------- Settings › Password, recovery key, remember on this device ----------
function securityCard() {
  const info = recoveryInfo(S.enc), box = h('section', { class: 'card' }, h('h2', null, 'Password & recovery · ' + spaceLabel()));
  box.append(h('p', { class: 'small' }, info.has ? 'A recovery key is set. If this password is ever forgotten, the recovery key opens the file and lets you choose a new password.' : 'No recovery key is set. If the password is forgotten, nobody can open this file again, not even me. Set a recovery key now.'));
  if (info.hint) box.append(h('p', { class: 'small' }, h('b', null, 'Hint: '), info.hint));
  if (canEdit()) box.append(h('div', { class: 'row' }, h('button', { class: info.has ? 'btn' : 'btn primary', onclick: openRecovery }, info.has ? 'Edit recovery key' : 'Set a recovery key'), h('button', { class: 'btn', onclick: openChangePassword }, 'Change password')));
  box.append(toggleRow('Remember the password on this device', () => !!remembered(S.sid), v => { if (!S.pw) return; setRemembered(S.sid, v ? S.pw : ''); toast(v ? 'Remembered on this device' : 'Forgotten on this device'); }),
    h('p', { class: 'small' }, 'When on, this space opens without typing the password on this device. Anyone who can use this device can then open it. Off is safer on a shared computer.'));
  return box;
}
function openRecovery() {
  const had = recoveryInfo(S.enc).has;
  sheetForm(had ? 'Edit recovery key' : 'Set a recovery key', api => {
    const key = h('input', { type: 'password', autocomplete: 'off', placeholder: 'Recovery key (at least 8 characters)', 'aria-label': 'Recovery key' });
    const show = h('button', { type: 'button', class: 'link', onclick: () => { key.type = key.type === 'password' ? 'text' : 'password'; show.textContent = key.type === 'password' ? 'Show' : 'Hide'; } }, 'Show');
    const hint = h('input', { type: 'text', maxlength: 80, autocomplete: 'off', placeholder: 'Hint to remind you (do not write the key itself)', 'aria-label': 'Hint', value: recoveryInfo(S.enc).hint });
    if (had) currentRecoveryKey(S.enc, S.pw).then(k => { if (k) key.value = k; });
    const go = h('button', { type: 'button', class: 'btn primary big' }, 'Save recovery key');
    go.onclick = () => {
      const k = key.value.trim(); if (k.length < 8) return api.fail('Choose a recovery key of at least 8 characters.');
      if (k === S.pw) return api.fail('The recovery key must be different from the password.');
      api.run(go, 'Saving…', () => envEdit(t => addRecovery(t, S.pw, k, hint.value))).then(ok => ok && toast('Recovery key saved ✓'));
    };
    const off = had ? h('button', { type: 'button', class: 'btn danger', onclick: () => { if (!confirm('Remove the recovery key? A forgotten password then cannot be recovered.')) return; api.run(off, 'Removing…', () => envEdit(t => dropRecovery(t))); } }, 'Remove recovery key') : null;
    return h('div', null, h('p', { class: 'small' }, 'This is a second way in, chosen by you. If you ever forget the password, type this key on the lock screen to open the file, then choose a new password.'),
      h('p', { class: 'warnbox' }, 'Anyone who knows this key can open this file, so make it long, and different from the password. Keep it somewhere safe, such as written on paper.'),
      h('label', null, 'Recovery key'), key, h('div', { class: 'row' }, show),
      h('label', null, 'Hint (shown on the lock screen, before unlocking)'), hint,
      h('div', { class: 'small' }, 'The hint is visible to anyone who can see the file, so give a clue, not the key.'),
      h('div', { class: 'actions' }, go, off));
  });
}
function recoveryNudge() {
  if (!canEdit() || !S.data || recoveryInfo(S.enc).has) return null;
  let snooze = 0; try { snooze = +localStorage.getItem('arthik.recsnooze.' + S.sid) || 0; } catch {}
  if (Date.now() < snooze) return null;
  return h('div', { class: 'fresh old' }, h('span', null, '⚠ No recovery key is set for ' + spaceLabel() + '. If you forget the password, the data is lost for good. '),
    h('button', { class: 'btn', type: 'button', onclick: openRecovery }, 'Set recovery key'),
    h('button', { class: 'link', type: 'button', onclick: e => { try { localStorage.setItem('arthik.recsnooze.' + S.sid, String(Date.now() + 14 * 86400000)); } catch {} e.target.closest('.fresh').remove(); } }, 'Later'));
}
function pageSettings() {
  const ex = expenseBooks(S.data);
  return h('div', null, bookHeader('Settings', 'Arthik web ' + APP_VERSION + (canEdit() ? ' · editing on' : ' · view only')),
    h('section', { class: 'card' }, h('h2', null, 'Your data file'),
      h('p', null, 'Dropbox › Apps › Arthik › arthik-data.json'), h('p', { class: 'small' }, 'Last saved ' + (S.modified ? new Date(S.modified).toLocaleString('en-IN') : 'unknown') + (S.offline ? ' (offline copy)' : '')),
      h('p', { class: 'small' }, 'Download backup lets you choose which books to include, and whether the file is locked with your data password.'),
      h('p', { class: 'small' }, `${wealthBooks(S.data).length} Wealth book(s) and ${ex.length} Expense book(s) in this file. Use the book picker at the top to switch.`),
      h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: openBackup }, 'Download backup…'), canEdit() ? h('button', { class: 'btn', onclick: () => openPickLists() }, 'Pick lists…') : null)),
    securityCard(),
    booksCard(),
    canEdit() ? h('section', { class: 'card' }, h('h2', null, 'Live prices'), h('p', { class: 'small' }, 'Fetch current prices for stocks, funds, gold and silver.'), h('button', { class: 'btn', onclick: openPriceSettings }, 'Price settings…')) : null,
    (currentBook() && currentBook().bookType === 'EXPENSE') ? h('section', { class: 'card' }, h('h2', null, 'Manage this book'), h('p', { class: 'small' }, canEdit() ? 'Add, rename, recolour or archive.' : 'Sign in to Dropbox to make changes.'), h('div', { class: 'row' }, h('a', { class: 'btn', href: '#/accounts' }, 'Accounts'), h('a', { class: 'btn', href: '#/categories' }, 'Categories'), h('a', { class: 'btn', href: '#/budgets' }, 'Budgets'))) : null,
    h('section', { class: 'card' }, h('h2', null, 'Excel'), h('p', { class: 'small' }, 'Download the open book as an Excel file, edit it, and upload it back. Works for Wealth and Expense books.'), h('button', { class: 'btn', onclick: openExcel }, 'Excel download / upload')),
    canEdit() ? h('section', { class: 'card' }, h('h2', null, 'Add from an old backup'), h('p', { class: 'small' }, 'Merge an older Android or web backup into this data without replacing anything.'), h('button', { class: 'btn', onclick: openMergeBackup }, 'Add from a backup file')) : null,
    (S.space === 'me' || isJewOnly()) && canEdit() ? h('section', { class: 'card' }, h('h2', null, 'Daily snapshots'), h('p', { class: 'small' }, 'A copy of your data is kept in Dropbox every day (last 30 days). Go back to any day if something goes wrong.'), h('button', { class: 'btn', onclick: openSnapshots }, 'See snapshots / restore')) : null,
    householdCard(),
    !S.enc || S.space === 'shared' ? null : h('section', { class: 'card' }, h('h2', null, 'Replace data'), h('p', { class: 'small' }, 'Load a newer Android backup over this file.'), h('button', { class: 'btn', onclick: () => screenSetup(true) }, 'Replace from a backup file')),
    h('section', { class: 'card' }, h('h2', null, 'Help'), h('button', { class: 'btn', onclick: () => openGuide(false) }, 'Show the quick tour again')),
    h('section', { class: 'card' }, h('h2', null, 'Appearance'), h('div', { class: 'row' },
      ['Light', 'Dark', 'Match device'].map(t => h('button', { class: 'btn', onclick: () => { setTheme(t === 'Match device' ? null : t.toLowerCase()); route(); } }, t)))),
    h('section', { class: 'card' }, h('h2', null, 'Session'), h('div', { class: 'row' },
      h('button', { class: 'btn', onclick: lock }, 'Lock now'),
      S.enc ? h('button', { class: 'btn', onclick: refresh }, 'Reload from Dropbox') : null,
      h('button', { class: 'btn danger', onclick: signOutAll }, 'Sign out'))));
}
async function refresh() {
  try { const f = await cl().download(); if (f) { S.enc = f.text; S.rev = f.rev; S.modified = f.modified; S.offline = false; cacheSave(); S.data = null; screenUnlock('Reloaded. Enter your password.'); } }
  catch (e) { alert(e.message); }
}

// ---------- theme ----------
function setTheme(t) { try { if (t) localStorage.setItem('arthik.theme', t); else localStorage.removeItem('arthik.theme'); } catch {} applyTheme(); }
function applyTheme() { let t = null; try { t = localStorage.getItem('arthik.theme'); } catch {} if (t) document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme; }
applyTheme();

// ---------- Trip wiring ----------
const T = makeTrip({ h, sheetForm, toast, mutate, canEdit, currentBook, chipRow, bookHeader, route, closeModal, download, money,
  who: () => S.space === 'shared' ? (sharedCfg().name || 'Someone') : 'Me',
  myId: b => { const w = S.space === 'shared' ? (sharedCfg().name || '') : 'Me', ms = tripMembers(b); return (ms.find(m => m.name.toLowerCase() === w.toLowerCase()) || ms[0]).id; },
  canAdd: () => canAddNew(), submit: op => submitOp(op) });
// ---------- Jewellery wiring ----------
const isJewOnly = () => S.space === 'shared' && !!S.data && activeBooks(S.data).length > 0 && activeBooks(S.data).every(b => b.bookType === 'JEWELLERY' || b.bookType === 'TRIP');
const soloKind = () => activeBooks(S.data || {}).some(b => b.bookType === 'TRIP') ? 'trip' : 'jew';
const photoRoot = b => S.space === 'shared' ? sharedCfg().path.replace(/\/[^/]*$/, '') + '/photos' : '/jewellery-photos/' + b.bid;
const J = makeJewel({ h, sheetForm, toast, mutate, canEdit, currentBook, chipRow, bookHeader, route, closeModal, photoRoot,
  who: () => S.space === 'shared' ? (sharedCfg().name || 'Someone') : 'Me',
  pc: () => S.space === 'shared' ? dbx.shared : dbx.personal });
function pageSettingsJ(book) {
  const jo = isJewOnly(), ps = (book.pieces || []).filter(p => !p.deletedAt).length, isT = book.bookType === 'TRIP';
  return h('div', null, bookHeader('Settings', 'Arthik web ' + APP_VERSION + (canEdit() ? ' · editing on' : ' · view only')),
    h('section', { class: 'card' }, h('h2', null, book.name), h('p', { class: 'small' }, isT ? tripMembers(book).length + ' friend(s). A trip is not part of Net Worth, Expense totals or Financial health.' : ps + ' item(s). Jewellery has no money values and is not part of Net Worth, Expense totals or Financial health.'),
      isT ? h('div', { class: 'row' }, h('a', { class: 'btn', href: '#/members' }, 'Members')) : h('div', { class: 'row' }, h('a', { class: 'btn', href: '#/locations' }, 'Places'), h('a', { class: 'btn', href: '#/trash' }, 'Trash'))),
    securityCard(),
    S.space === 'me' && canEdit() ? h('section', { class: 'card' }, h('h2', null, 'Share this book'), h('p', { class: 'small' }, 'Share only this book with one person. It gets its own Dropbox folder, its own password and its own encrypted file, so they cannot see any other book of yours. You share just that folder in Dropbox.'),
      h('button', { class: 'btn primary', onclick: () => openCreateShared(book) }, 'Share this book…')) : null,
    S.space === 'me' ? booksCard() : null,
    jo ? householdCard() : null,
    (S.space === 'me' || jo) && canEdit() ? h('section', { class: 'card' }, h('h2', null, 'Daily snapshots'), h('p', { class: 'small' }, 'A copy of this book’s data is kept every day (last 30 days). Photos are never overwritten, so they are not copied again.'), h('button', { class: 'btn', onclick: openSnapshots }, 'See snapshots / restore')) : null,
    h('section', { class: 'card' }, h('h2', null, 'Appearance'), h('div', { class: 'row' }, ['Light', 'Dark', 'Match device'].map(t => h('button', { class: 'btn', onclick: () => { setTheme(t === 'Match device' ? null : t.toLowerCase()); route(); } }, t)))),
    h('section', { class: 'card' }, h('h2', null, 'Session'), h('div', { class: 'row' }, h('button', { class: 'btn', onclick: lock }, 'Lock now'), S.enc ? h('button', { class: 'btn', onclick: refresh }, 'Reload from Dropbox') : null, h('button', { class: 'btn danger', onclick: signOutAll }, 'Sign out'))));
}

// ---------- start ----------
async function start() {
  screenBusy('Loading…');
  let ret = false;
  try { ret = await dbx.finishSignInIfReturning(); } catch (e) { S.error = e.message; return screenWelcome(); }
  migrateSpaces();
  if (ret === 'shared') return screenJoin();
  const hasMe = dbx.isSignedIn(), hasSh = dbx.shared.isSignedIn() && spaces().length > 0;
  if (!hasMe && !hasSh) return screenWelcome();
  if (hasSh) return screenSpaces();
  return loadMine();
}
initCalcBox();
start();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
