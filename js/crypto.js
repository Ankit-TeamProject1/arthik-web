// Same envelope as the Android app's BackupCrypto:
// PBKDF2WithHmacSHA256 -> AES-256-GCM, data = ciphertext || 16-byte tag.
const ENC = 'arthik-backup-encrypted';
const ITER = 210000;
const b64 = {
  enc: (u8) => { let s = ''; u8.forEach(b => s += String.fromCharCode(b)); return btoa(s); },
  dec: (s) => Uint8Array.from(atob(s), c => c.charCodeAt(0)),
};

export function isEncrypted(text) {
  try { return JSON.parse(text).format === ENC; } catch { return false; }
}

async function deriveKey(password, salt, iterations) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function encrypt(plainText, password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, salt, ITER);
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, tagLength: 128 }, key, new TextEncoder().encode(plainText)));
  return JSON.stringify({
    format: ENC, version: 1, kdf: 'PBKDF2WithHmacSHA256', iterations: ITER, cipher: 'AES-256-GCM',
    salt: b64.enc(salt), iv: b64.enc(iv), data: b64.enc(sealed),
  }, null, 2);
}

/** Returns {ok:true,text} | {ok:false, reason:'wrong'|'malformed'} */
export async function decrypt(envelopeText, password) {
  let env;
  try { env = JSON.parse(envelopeText); } catch { return { ok: false, reason: 'malformed' }; }
  if (env.format !== ENC) return { ok: false, reason: 'malformed' };
  try {
    const key = await deriveKey(password, b64.dec(env.salt), env.iterations || ITER);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64.dec(env.iv), tagLength: 128 }, key, b64.dec(env.data));
    return { ok: true, text: new TextDecoder().decode(plain) };
  } catch (e) {
    return { ok: false, reason: e && e.name === 'OperationError' ? 'wrong' : 'malformed' };
  }
}

// ---------- recovery key (chosen by the user) ----------
// The data stays encrypted with the password exactly as before. Next to it the file keeps two small extras:
//   rk = the password, locked with the recovery key      (lets the recovery key open the file)
//   rp = the recovery key, locked with the password      (lets an unlocked app show / re-wrap it when the password changes)
// plus a plain "hint" that is shown on the lock screen. A key that is not set simply has no rk / rp.
export const normKey = s => String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();

async function wrap(secret, phrase) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(phrase, salt, ITER);
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, tagLength: 128 }, key, new TextEncoder().encode(secret)));
  return { salt: b64.enc(salt), iv: b64.enc(iv), data: b64.enc(sealed) };
}
async function unwrap(w, phrase) {
  try {
    const key = await deriveKey(phrase, b64.dec(w.salt), ITER);
    return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64.dec(w.iv), tagLength: 128 }, key, b64.dec(w.data)));
  } catch { return null; }
}
export function recoveryInfo(envText) {
  try { const e = JSON.parse(envText); return { has: !!(e.rk && e.rp), hint: typeof e.hint === 'string' ? e.hint : '' }; } catch { return { has: false, hint: '' }; }
}
/** Returns the envelope text with the recovery key (and hint) set or replaced. */
export async function addRecovery(envText, password, recKey, hint) {
  const e = JSON.parse(envText);
  e.rk = await wrap(password, normKey(recKey)); e.rp = await wrap(recKey.trim(), password); e.hint = (hint || '').trim();
  return JSON.stringify(e, null, 2);
}
export function dropRecovery(envText) { const e = JSON.parse(envText); delete e.rk; delete e.rp; delete e.hint; return JSON.stringify(e, null, 2); }
/** The recovery key as the user typed it (needs the password). null if none / wrong password. */
export async function currentRecoveryKey(envText, password) { try { const e = JSON.parse(envText); return e.rp ? await unwrap(e.rp, password) : null; } catch { return null; } }
/** The password, found with the recovery key. null if the key is wrong or none is set. */
export async function recoverPassword(envText, recKey) { try { const e = JSON.parse(envText); return e.rk ? await unwrap(e.rk, normKey(recKey)) : null; } catch { return null; } }
/** Copies the recovery extras of the file we last read into a freshly encrypted one (the password did not change). */
export function carryRecovery(newText, oldText) {
  try { const o = JSON.parse(oldText || 'null'); if (!o || !o.rk) return newText; const e = JSON.parse(newText); e.rk = o.rk; e.rp = o.rp; e.hint = o.hint || ''; return JSON.stringify(e, null, 2); } catch { return newText; }
}

// ---------- photo files (Jewellery) ----------
// Each Jewellery book has its own random 256-bit photo key, kept inside the book's encrypted data.
// A photo file is plain text: base64(iv) + "." + base64(AES-256-GCM ciphertext).
export const newPhotoKey = () => b64.enc(crypto.getRandomValues(new Uint8Array(32)));
const pkeys = new Map();
const pkey = k => { if (!pkeys.has(k)) pkeys.set(k, crypto.subtle.importKey('raw', b64.dec(k), 'AES-GCM', false, ['encrypt', 'decrypt'])); return pkeys.get(k); };
export async function sealBytes(u8, keyB64) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, tagLength: 128 }, await pkey(keyB64), u8));
  return b64.enc(iv) + '.' + b64.enc(ct);
}
export async function openBytes(text, keyB64) {
  const [i, c] = String(text).split('.');
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64.dec(i), tagLength: 128 }, await pkey(keyB64), b64.dec(c)));
}
