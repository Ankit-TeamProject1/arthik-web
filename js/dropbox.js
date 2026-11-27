// Dropbox sign-in (OAuth2 code + PKCE, no server) and one-file storage.
import { DROPBOX_APP_KEY, REDIRECT_URI, DATA_PATH } from './config.js';

const rand = (n) => { const a = new Uint8Array(n); crypto.getRandomValues(a); return a; };
const b64url = (u8) => btoa(String.fromCharCode(...u8)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** One Dropbox connection: its own app key, its own saved sign-in, its own file path. */
function makeClient({ ls, tag, key, path }) {
  const load = () => { try { return JSON.parse(localStorage.getItem(ls) || 'null'); } catch { return null; } };
  const save = t => { try { localStorage.setItem(ls, JSON.stringify(t)); } catch {} };
  const isSignedIn = () => !!(load() && load().refresh_token);
  const signOut = () => { try { localStorage.removeItem(ls); } catch {} };
  async function startSignIn() {
    if (!key()) throw new Error('The Dropbox app key is missing.');
    const verifier = b64url(rand(48)), state = b64url(rand(12));
    sessionStorage.setItem('arthik.pkce', JSON.stringify({ verifier, state, tag }));
    const challenge = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
    const q = new URLSearchParams({ client_id: key(), response_type: 'code', redirect_uri: REDIRECT_URI, code_challenge: challenge, code_challenge_method: 'S256', token_access_type: 'offline', state });
    location.href = 'https://www.dropbox.com/oauth2/authorize?' + q;
  }
  async function complete(code, verifier) {
    const body = new URLSearchParams({ code, grant_type: 'authorization_code', client_id: key(), redirect_uri: REDIRECT_URI, code_verifier: verifier });
    const r = await fetch('https://api.dropboxapi.com/oauth2/token', { method: 'POST', body });
    if (!r.ok) throw new Error('Dropbox did not accept the sign-in (' + r.status + ').');
    const j = await r.json();
    save({ access_token: j.access_token, refresh_token: j.refresh_token, expires_at: Date.now() + (j.expires_in - 60) * 1000 });
  }
  async function token() {
    const t = load();
    if (!t) throw new Error('NOT_SIGNED_IN');
    if (t.access_token && Date.now() < t.expires_at) return t.access_token;
    const body = new URLSearchParams({ grant_type: 'refresh_token', refresh_token: t.refresh_token, client_id: key() });
    const r = await fetch('https://api.dropboxapi.com/oauth2/token', { method: 'POST', body });
    if (!r.ok) { signOut(); throw new Error('NOT_SIGNED_IN'); }
    const j = await r.json();
    const n = { ...t, access_token: j.access_token, expires_at: Date.now() + (j.expires_in - 60) * 1000 };
    save(n); return n.access_token;
  }
  /** -> {text, rev, modified} or null when the file does not exist yet. */
  async function download(p = path()) {
    const r = await fetch('https://content.dropboxapi.com/2/files/download', { method: 'POST', headers: { Authorization: 'Bearer ' + await token(), 'Dropbox-API-Arg': JSON.stringify({ path: p }) } });
    if (r.status === 409) return null;
    if (!r.ok) throw new Error('Could not read your file from Dropbox (' + r.status + ').');
    let meta = {};
    try { meta = JSON.parse(r.headers.get('Dropbox-API-Result') || '{}'); } catch {}
    if (!meta.rev) {
      const m = await fetch('https://api.dropboxapi.com/2/files/get_metadata', { method: 'POST', headers: { Authorization: 'Bearer ' + await token(), 'Content-Type': 'application/json' }, body: JSON.stringify({ path: p }) });
      if (m.ok) meta = await m.json();
    }
    return { text: await r.text(), rev: meta.rev, modified: meta.server_modified };
  }
  /** rev=null creates the file; otherwise it only overwrites that exact version. Throws Error('CONFLICT') if it changed meanwhile. */
  async function upload(text, rev, p = path()) {
    const arg = { path: p, mode: rev ? { '.tag': 'update', update: rev } : 'add', autorename: false, mute: true };
    const r = await fetch('https://content.dropboxapi.com/2/files/upload', { method: 'POST', headers: { Authorization: 'Bearer ' + await token(), 'Dropbox-API-Arg': JSON.stringify(arg), 'Content-Type': 'application/octet-stream' }, body: new TextEncoder().encode(text) });
    if (r.status === 409) throw new Error('CONFLICT');
    if (!r.ok) throw new Error('Could not save to Dropbox (' + r.status + ').');
    const j = await r.json(); return { rev: j.rev, modified: j.server_modified };
  }
  /** Names + dates of the files inside a folder (empty list if the folder does not exist). */
  async function list(folder) {
    const r = await fetch('https://api.dropboxapi.com/2/files/list_folder', { method: 'POST', headers: { Authorization: 'Bearer ' + await token(), 'Content-Type': 'application/json' }, body: JSON.stringify({ path: folder }) });
    if (r.status === 409) return [];
    if (!r.ok) throw new Error('Could not list Dropbox files (' + r.status + ').');
    const j = await r.json(); return (j.entries || []).filter(e => e['.tag'] === 'file').map(e => ({ name: e.name, path: e.path_display, size: e.size, modified: e.server_modified }));
  }
  /** Names of the folders directly inside a folder ('' = the top of this Dropbox). */
  async function listFolders(folder) {
    const r = await fetch('https://api.dropboxapi.com/2/files/list_folder', { method: 'POST', headers: { Authorization: 'Bearer ' + await token(), 'Content-Type': 'application/json' }, body: JSON.stringify({ path: folder }) });
    if (r.status === 409) return [];
    if (!r.ok) throw new Error('Could not list Dropbox folders (' + r.status + ').');
    const j = await r.json(); return (j.entries || []).filter(e => e['.tag'] === 'folder').map(e => ({ name: e.name, path: e.path_display }));
  }
  /** Folders at the top of this Dropbox that hold an Arthik shared file: [{ folder, path }]. */
  async function findShared() {
    const out = [];
    for (const f of (await listFolders('')).slice(0, 40)) {
      try { const fl = await list(f.path); const hit = fl.find(x => x.name === 'arthik-shared.json'); if (hit) out.push({ folder: f.name, path: hit.path }); } catch {}
    }
    return out;
  }
  async function remove(p) {
    const r = await fetch('https://api.dropboxapi.com/2/files/delete_v2', { method: 'POST', headers: { Authorization: 'Bearer ' + await token(), 'Content-Type': 'application/json' }, body: JSON.stringify({ path: p }) });
    if (!r.ok && r.status !== 409) throw new Error('Could not delete (' + r.status + ').');
  }
  return { isSignedIn, signOut, startSignIn, complete, download, upload, list, listFolders, findShared, remove, tag };
}

export const personal = makeClient({ ls: 'arthik.dropbox', tag: 'me', key: () => DROPBOX_APP_KEY, path: () => DATA_PATH });
export const sharedKey = () => { try { return localStorage.getItem('arthik.sharedKey') || ''; } catch { return ''; } };
export const setSharedKey = k => { try { k ? localStorage.setItem('arthik.sharedKey', k.trim()) : localStorage.removeItem('arthik.sharedKey'); } catch {} };
export const sharedPath = () => { try { return JSON.parse(localStorage.getItem('arthik.shared') || 'null'); } catch { return null; } };
export const shared = makeClient({ ls: 'arthik.dropbox.shared', tag: 'shared', key: sharedKey, path: () => (sharedPath() || {}).path || '/Arthik Shared/arthik-shared.json' });

// the personal connection keeps the old names
export const { isSignedIn, signOut, startSignIn, download, upload } = personal;

/** Call on page load. Returns 'me' / 'shared' when it just completed a sign-in, else false. */
export async function finishSignInIfReturning() {
  const p = new URLSearchParams(location.search);
  if (!p.has('code') && !p.has('error')) return false;
  const stored = JSON.parse(sessionStorage.getItem('arthik.pkce') || 'null');
  history.replaceState(null, '', location.pathname + location.hash);
  if (p.has('error')) throw new Error('Dropbox sign-in was cancelled or refused: ' + (p.get('error_description') || p.get('error')));
  if (!stored || stored.state !== p.get('state')) throw new Error('Sign-in could not be verified. Please try again.');
  sessionStorage.removeItem('arthik.pkce');
  const c = stored.tag === 'shared' ? shared : personal;
  await c.complete(p.get('code'), stored.verifier);
  return stored.tag || 'me';
}
