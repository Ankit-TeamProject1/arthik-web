// Calculator for every amount box (Wealth and Expense): type math such as 250+300*2 (becomes 850 when you leave the box),
// or tap the 🧮 button that appears at the box and use the keypad. Nothing here changes saved data by itself.
const OPS = /[+\-*/x×÷()%]/;
const SKIP = /rate|%|interest|tenure|month|year|\bdays?\b|units|quantity|qty|\bnav\b|percent|pran|folio|phone|number|code|\bid\b|search|\bpin\b|otp|pay-by|slab/i;

/** Evaluates + - * / x × ÷ ( ) and %. "500+10%" means 500 plus 10 percent of 500. Returns null when it is not a clean sum. */
export function calc(src) {
  const s = String(src).replace(/,/g, '').replace(/[×x]/gi, '*').replace(/÷/g, '/').replace(/\s+/g, '');
  if (!s || !/^[0-9.+\-*/()%]+$/.test(s)) return null;
  let i = 0;
  const peek = () => s[i];
  const expr = () => { let v = term(); while (peek() === '+' || peek() === '-') { const op = s[i++], start = i; const t = term(); if (t === null) return null; const pc = s[i - 1] === '%' && start < i;
      v = op === '+' ? (pc ? v + v * t : v + t) : (pc ? v - v * t : v - t); } return v; };
  const term = () => { let v = unary(); while (peek() === '*' || peek() === '/') { const op = s[i++]; const t = unary(); if (t === null) return null; if (op === '/' && t === 0) return null; v = op === '*' ? v * t : v / t; } return v; };
  const unary = () => { if (peek() === '-') { i++; const v = unary(); return v === null ? null : -v; } if (peek() === '+') { i++; return unary(); } return prim(); };
  const prim = () => { let v;
    if (peek() === '(') { i++; v = expr(); if (v === null || peek() !== ')') return null; i++; }
    else { const m = /^[0-9]*\.?[0-9]+|^[0-9]+\.?/.exec(s.slice(i)); if (!m) return null; v = parseFloat(m[0]); i += m[0].length; }
    while (peek() === '%') { i++; v = v / 100; }
    return v; };
  let r; try { r = expr(); } catch { return null; }
  if (r === null || i !== s.length || !isFinite(r)) return null;
  return Math.round(r * 100) / 100;
}

const labelOf = el => (el.getAttribute('aria-label') || el.placeholder || '');
const eligible = el => el && el.tagName === 'INPUT' && el.type === 'text' && el.inputMode === 'decimal' && !el.readOnly && !el.disabled && !el.dataset.nocalc && !SKIP.test(labelOf(el));
const fire = el => el.dispatchEvent(new Event('input', { bubbles: true }));

function settle(el) {   // turn typed math into its result
  const v = el.value; if (!v || !OPS.test(v.slice(1))) return false;
  const r = calc(v); if (r === null) return false;
  el.value = String(r); fire(el); return true;
}

export function initCalcBox() {
  if (window.__calcbox) return; window.__calcbox = true;
  const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'calcfloat'; btn.textContent = '🧮'; btn.hidden = true; btn.setAttribute('aria-label', 'Open calculator keypad');
  const pad = document.createElement('div'); pad.className = 'calcpad'; pad.hidden = true; pad.setAttribute('role', 'dialog'); pad.setAttribute('aria-label', 'Calculator');
  document.body.append(btn, pad);
  let cur = null, open = false, expr = '';
  const place = () => { if (!cur || !document.contains(cur)) { btn.hidden = true; return; } const r = cur.getBoundingClientRect(); if (!r.width) { btn.hidden = true; return; } btn.hidden = open; btn.style.top = Math.round(r.top + r.height / 2 - 15) + 'px'; btn.style.left = Math.round(Math.min(r.right - 34, innerWidth - 40)) + 'px'; };
  const closePad = () => { open = false; pad.hidden = true; pad.replaceChildren(); place(); };
  const showPad = () => {
    open = true; btn.hidden = true; pad.hidden = false; expr = cur.value && !OPS.test(cur.value.slice(1)) ? cur.value.replace(/,/g, '') : (cur.value || '');
    const disp = document.createElement('div'); disp.className = 'cp-disp'; const res = document.createElement('div'); res.className = 'cp-res';
    const upd = () => { disp.textContent = expr || '0'; const r = calc(expr); res.textContent = expr && r !== null ? '= ' + r.toLocaleString('en-IN') : ' '; };
    const grid = document.createElement('div'); grid.className = 'cp-grid';
    const keys = ['C', '(', ')', '⌫', '7', '8', '9', '÷', '4', '5', '6', '×', '1', '2', '3', '−', '0', '.', '%', '+'];
    keys.forEach(k => { const b = document.createElement('button'); b.type = 'button'; b.textContent = k; b.className = /[÷×−+]/.test(k) ? 'op' : k === 'C' || k === '⌫' ? 'clr' : '';
      b.onclick = () => { if (k === 'C') expr = ''; else if (k === '⌫') expr = expr.slice(0, -1); else expr += k === '−' ? '-' : k === '×' ? '*' : k === '÷' ? '/' : k; upd(); }; grid.append(b); });
    const use = document.createElement('button'); use.type = 'button'; use.className = 'cp-use'; use.textContent = 'Use this';
    use.onclick = () => { const r = calc(expr); if (r === null) { res.textContent = 'Check the sum'; return; } cur.value = String(r); fire(cur); closePad(); cur.focus(); };
    const x = document.createElement('button'); x.type = 'button'; x.className = 'cp-x'; x.textContent = 'Close'; x.onclick = closePad;
    const act = document.createElement('div'); act.className = 'cp-act'; act.append(x, use);
    pad.replaceChildren(disp, res, grid, act); upd();
  };
  btn.addEventListener('pointerdown', e => e.preventDefault());   // keep the box focused
  btn.onclick = () => showPad();
  document.addEventListener('focusin', e => { const el = e.target; if (open) return; if (eligible(el) && !el.closest('.numrow')) { cur = el; place(); } else if (!btn.contains(el) && !pad.contains(el)) { cur = null; btn.hidden = true; } });
  document.addEventListener('focusout', e => { const el = e.target; if (el && el.tagName === 'INPUT' && eligible(el)) settle(el); if (!open) setTimeout(() => { if (!open && document.activeElement !== cur) btn.hidden = true; }, 120); });
  document.addEventListener('keydown', e => { if (e.key === 'Enter' && eligible(e.target)) settle(e.target); if (e.key === 'Escape' && open) { e.stopPropagation(); closePad(); } }, true);
  addEventListener('scroll', place, true); addEventListener('resize', place);
}
