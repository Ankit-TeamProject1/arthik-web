// Straight ports of the Android calculators (FdCalculator, RdCalculator, PpfEpfCalculator).
const YEAR_MS = 365.25 * 24 * 60 * 60 * 1000;

export function addMonths(ts, m) { const d = new Date(ts); d.setMonth(d.getMonth() + m); return d.getTime(); }
const addDays = (ts, n) => { const d = new Date(ts); d.setDate(d.getDate() + n); return d.getTime(); };

const periods = (f) => ({ MONTHLY: 12, QUARTERLY: 4, ANNUALLY: 1, CUMULATIVE: 4 }[f] || 4);

export const fd = {
  maturityDate: (x) => addDays(addMonths(x.startDate, x.tenureMonths), x.tenureExtraDays || 0),
  payoutAmount: (x) => x.principalAmount * (x.interestRate / 100) / periods(x.payoutFrequency),
  nextPayoutDue(x) {
    const base = x.lastInterestPayoutAt ?? x.startDate;
    const f = x.payoutFrequency;
    if (f === 'QUARTERLY') return addMonths(base, 3);
    if (f === 'ANNUALLY') return addMonths(base, 12);
    return addMonths(base, 1);
  },
  maturityValue(x) {
    if (x.payoutMode === 'PAYOUT') return x.principalAmount;
    const years = (x.tenureMonths + (x.tenureExtraDays || 0) / 30.44) / 12;
    const rate = x.interestRate / 100;
    if (x.interestType === 'SIMPLE') return x.principalAmount * (1 + rate * years);
    const n = periods(x.compoundingFrequency);
    return x.principalAmount * Math.pow(1 + rate / n, n * years);
  },
  currentValue(x, now = Date.now()) {
    const maturity = fd.maturityDate(x);
    if (x.payoutMode === 'PAYOUT') {
      if (now >= maturity) return x.principalAmount;
      const per = periods(x.payoutFrequency);
      const periodMs = YEAR_MS / per;
      const last = x.lastInterestPayoutAt ?? x.startDate;
      const frac = Math.min(1, Math.max(0, (now - last) / periodMs));
      return x.principalAmount + fd.payoutAmount(x) * frac;
    }
    if (now >= maturity) return fd.maturityValue(x);
    if (now <= x.startDate) return x.principalAmount;
    const yrs = (now - x.startDate) / YEAR_MS;
    const rate = x.interestRate / 100;
    if (x.interestType === 'SIMPLE') return x.principalAmount * (1 + rate * yrs);
    const n = periods(x.compoundingFrequency);
    return x.principalAmount * Math.pow(1 + rate / n, n * yrs);
  },
};

export const rd = {
  maturityDate: (x) => addMonths(x.startDate, x.tenureMonths),
  maturityValue(x) {
    const n = periods(x.compoundingFrequency), rate = x.interestRate / 100;
    let total = 0;
    for (let i = 1; i <= x.tenureMonths; i++) total += x.monthlyInstallment * Math.pow(1 + rate / n, n * ((x.tenureMonths - i + 1) / 12));
    return total;
  },
  currentValueSchedule(x, now = Date.now()) {
    const elapsed = Math.min(x.tenureMonths, Math.max(0, Math.floor((now - x.startDate) / (30.44 * 86400000))));
    if (elapsed <= 0) return 0;
    if (elapsed >= x.tenureMonths) return rd.maturityValue(x);
    const n = periods(x.compoundingFrequency), rate = x.interestRate / 100;
    let total = 0;
    for (let i = 1; i <= elapsed; i++) total += x.monthlyInstallment * Math.pow(1 + rate / n, n * ((elapsed - i + 1) / 12));
    return total;
  },
  currentValueFromEntries(x, installments, now = Date.now()) {
    if (!installments.length) return 0;
    const n = periods(x.compoundingFrequency), rate = x.interestRate / 100;
    return installments.reduce((s, i) => s + i.amount * Math.pow(1 + rate / n, n * Math.max(0, (now - i.installmentDate) / YEAR_MS)), 0);
  },
};

/** deposits: [[date, amount]] (INTEREST entries already removed). rates: [{ratePercent, effectiveFrom}] */
export function ppfEpfValue(deposits, rates, asOf = Date.now(), lowest = false) {
  if (!deposits.length) return 0;
  const sortedRates = [...rates].sort((a, b) => a.effectiveFrom - b.effectiveFrom);
  if (!sortedRates.length) return deposits.reduce((s, d) => s + d[1], 0);
  const sorted = [...deposits].sort((a, b) => a[0] - b[0]);
  const e = new Date(sorted[0][0]);
  let fyYear = e.getMonth() >= 3 ? e.getFullYear() : e.getFullYear() - 1;
  let opening = 0;
  for (;;) {
    const fyStart = new Date(fyYear, 3, 1, 0, 0, 0, 0).getTime();
    if (fyStart > asOf) break;
    const fyEnd = new Date(fyYear + 1, 3, 1, 0, 0, 0, 0).getTime();
    let rateForYear = sortedRates.filter(r => r.effectiveFrom <= fyStart).pop()?.ratePercent ?? sortedRates[0].ratePercent;
    const monthlyRate = rateForYear / 100 / 12;
    let yearInterest = 0;
    for (let m = 0; m < 12; m++) {
      const fifth = new Date(fyYear, 3 + m, 5, 23, 59, 0, 0).getTime();
      if (fifth > asOf) break;
      const cum = sorted.filter(d => d[0] >= fyStart && d[0] <= fifth).reduce((s, d) => s + d[1], 0);
      let bal = opening + cum;
      if (lowest) {   // PPF rule: interest on the lowest balance between the 5th and the end of the month (deposits after the 5th do not count)
        const mEnd = new Date(fyYear, 3 + m + 1, 1, 0, 0, 0, 0).getTime(); let run = bal;
        sorted.filter(d => d[0] > fifth && d[0] < mEnd && d[1] < 0).forEach(d => { run += d[1]; if (run < bal) bal = run; });
      }
      yearInterest += bal * monthlyRate;
    }
    const periodEnd = Math.min(fyEnd, asOf + 1);
    const depositsThisYear = sorted.filter(d => d[0] >= fyStart && d[0] < periodEnd).reduce((s, d) => s + d[1], 0);
    opening += depositsThisYear + yearInterest;
    fyYear += 1;
  }
  return opening;
}

// ---- Loans (same reducing-balance method as the Android app) ----
export function loanEmi(principal, ratePct, months) {
  if (!(months > 0) || !(principal > 0)) return 0;
  const r = ratePct / 12 / 100; if (r === 0) return principal / months;
  const f = Math.pow(1 + r, months); return principal * r * f / (f - 1);
}
function nextMonth(ts) { // calendar step that keeps month-ends (31 Jan -> 28 Feb), like Android's Calendar.add(MONTH)
  const d = new Date(ts), day = d.getDate(); d.setDate(1); d.setMonth(d.getMonth() + 1);
  d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate())); return d.getTime();
}
export function loanSchedule(principal, ratePct, months, startDate) {
  const out = []; if (!(months > 0) || !(principal > 0)) return out;
  const emi = loanEmi(principal, ratePct, months), r = ratePct / 12 / 100; let bal = principal, when = startDate;
  for (let n = 1; n <= months; n++) {
    when = nextMonth(when); const open = bal, interest = open * r; let prin = emi - interest, close = open - prin;
    if (n === months || close < 0) { prin = open; close = 0; }
    out.push({ installmentNumber: n, dueDate: when, emiAmount: n === months ? prin + interest : emi, principalComponent: prin, interestComponent: interest, openingBalance: open, closingBalance: close, isPaid: false, paidDate: null, isPrepayment: false });
    bal = close;
  }
  return out;
}

// ---- Loan prepayment (same method as the Android app) ----
const r2 = n => Math.round(n * 100) / 100;
function tenureForEmi(balance, ratePct, emi) {
  const r = ratePct / 12 / 100; if (r === 0) return Math.max(1, Math.ceil(balance / emi));
  if (emi <= balance * r) return 1;
  return Math.max(1, Math.ceil(Math.log(emi / (emi - balance * r)) / Math.log(1 + r)));
}
/** Returns { payments, firstEmi, months, interestLeftBefore, interestLeftAfter, saved, closes } or null.
 *  payments = the whole new schedule: paid rows kept, the prepayment inserted, the unpaid rows rebuilt. */
export function loanPrepay(payments, amount, date, reduceTenure, ratePct) {
  const all = payments || [], unpaid = all.filter(p => !p.isPaid && !p.isPrepayment).sort((a, b) => a.installmentNumber - b.installmentNumber);
  if (!unpaid.length || !(amount > 0)) return null;
  const first = unpaid[0], r = ratePct / 12 / 100, newBal = Math.max(0, first.openingBalance - amount);
  const before = unpaid.reduce((s, p) => s + p.interestComponent, 0);
  const row = { installmentNumber: first.installmentNumber, dueDate: date, emiAmount: r2(amount), principalComponent: r2(amount), interestComponent: 0, openingBalance: first.openingBalance, closingBalance: r2(newBal), isPaid: true, paidDate: date, isPrepayment: true, prepaymentReduceTenure: !!reduceTenure };
  const rest = []; let months = 0, emi = 0;
  if (newBal > 0) {
    months = reduceTenure ? tenureForEmi(newBal, ratePct, first.emiAmount) : unpaid.length;
    emi = reduceTenure ? first.emiAmount : loanEmi(newBal, ratePct, months);
    let bal = newBal, when = new Date(first.dueDate); when.setDate(1); when.setMonth(when.getMonth() - 1); const day = new Date(first.dueDate).getDate();
    for (let i = 0; i < months; i++) {
      when.setMonth(when.getMonth() + 1); const d = new Date(when.getFullYear(), when.getMonth(), Math.min(day, new Date(when.getFullYear(), when.getMonth() + 1, 0).getDate()));
      const open = bal, interest = open * r; let prin = emi - interest, close = open - prin; const last = i === months - 1 || close < 0; if (last) { prin = open; close = 0; }
      rest.push({ installmentNumber: first.installmentNumber + i, dueDate: d.getTime(), emiAmount: last ? prin + interest : emi, principalComponent: prin, interestComponent: interest, openingBalance: open, closingBalance: close, isPaid: false, paidDate: null, isPrepayment: false });
      bal = close; }
  }
  const after = rest.reduce((s, p) => s + p.interestComponent, 0);
  return { payments: [...all.filter(p => p.isPaid || p.isPrepayment), row, ...rest].sort((a, b) => a.installmentNumber - b.installmentNumber || (b.isPrepayment ? 1 : 0) - (a.isPrepayment ? 1 : 0)), firstEmi: rest[0] ? rest[0].emiAmount : 0, months, monthsBefore: unpaid.length, interestLeftBefore: before, interestLeftAfter: after, saved: before - after, closes: newBal <= 0 };
}

/** Rebuild the unpaid part of a loan schedule from the first unpaid EMI.
 *  opts: { balance (default: that EMI's opening balance), rate (% a year, default the old one is passed in), keep: 'emi' | 'tenure', emi (optional fixed EMI) }.
 *  keep 'emi': EMI stays (or is the given one) and the number of months changes. keep 'tenure': months stay and the EMI changes.
 *  Returns { payments, months, monthsBefore, emi, interestLeftBefore, interestLeftAfter } or { error }. Paid rows and prepayments are kept as they are. */
export function loanReset(payments, opts) {
  const all = payments || [], unpaid = all.filter(p => !p.isPaid && !p.isPrepayment).sort((a, b) => a.installmentNumber - b.installmentNumber);
  if (!unpaid.length) return { error: 'This loan has no unpaid EMI left.' };
  const first = unpaid[0], rate = +opts.rate || 0, r = rate / 12 / 100, bal = opts.balance > 0 ? r2(opts.balance) : first.openingBalance;
  const before = unpaid.reduce((s, p) => s + p.interestComponent, 0);
  let months, emi;
  if (opts.keep === 'tenure') { months = unpaid.length; emi = opts.emi > 0 ? opts.emi : loanEmi(bal, rate, months); }
  else { emi = opts.emi > 0 ? opts.emi : first.emiAmount; if (r > 0 && emi <= bal * r + 0.5) return { error: 'This EMI is too small for the new rate: it would not even cover the interest. Choose “keep the tenure” or enter a bigger EMI.' }; months = tenureForEmi(bal, rate, emi); }
  const rest = []; let b = bal; const day = new Date(first.dueDate).getDate(), when = new Date(first.dueDate); when.setDate(1); when.setMonth(when.getMonth() - 1);
  for (let i = 0; i < months; i++) {
    when.setMonth(when.getMonth() + 1); const d = new Date(when.getFullYear(), when.getMonth(), Math.min(day, new Date(when.getFullYear(), when.getMonth() + 1, 0).getDate()));
    const open = b, interest = open * r; let prin = emi - interest, close = open - prin; const last = i === months - 1 || close < 0; if (last) { prin = open; close = 0; }
    rest.push({ installmentNumber: first.installmentNumber + i, dueDate: d.getTime(), emiAmount: last ? prin + interest : emi, principalComponent: prin, interestComponent: interest, openingBalance: open, closingBalance: close, isPaid: false, paidDate: null, isPrepayment: false });
    b = close; }
  const after = rest.reduce((s, p) => s + p.interestComponent, 0);
  return { payments: [...all.filter(p => p.isPaid || p.isPrepayment), ...rest].sort((a, b2) => a.installmentNumber - b2.installmentNumber || (b2.isPrepayment ? 1 : 0) - (a.isPrepayment ? 1 : 0)), months, monthsBefore: unpaid.length, emi, interestLeftBefore: before, interestLeftAfter: after };
}

/** PPF entry amount with its sign: a withdrawal (DEDUCTION) always reduces the balance, whichever way it was typed or saved. */
export const ppfAmt = d => d.type === 'DEDUCTION' ? -Math.abs(d.amount) : d.amount;

/** EPF contributions split into: pairs (date, signed amount) that earn interest [employee+employer deposits and withdrawals],
 *  eeP (balance incl. credited interest) and pension (plain total, no interest). */
export function epfParts(all) {
  const pairs = all.filter(c => c.tileType === 'EMPLOYEE_EMPLOYER' || c.tileType === 'WITHDRAWAL').map(c => [c.contributionDate, c.tileType === 'WITHDRAWAL' ? -Math.abs(c.amount) : c.amount]);
  const eeP = pairs.reduce((s, p) => s + p[1], 0) + all.filter(c => c.tileType === 'INTEREST').reduce((s, c) => s + c.amount, 0);
  const pension = all.filter(c => c.tileType === 'PENSION').reduce((s, c) => s + c.amount, 0);
  return { pairs, eeP, pension };
}

// ---- Atal Pension Yojana (APY) ----
// Government chart: monthly contribution by age of joining (rows) and pension slab (1000..5000). Indicative figures from the PFRDA chart.
const APY_ROWS = { 18: [42, 84, 126, 168, 210], 19: [46, 92, 138, 183, 228], 20: [50, 100, 150, 198, 248], 21: [54, 108, 162, 215, 269], 22: [59, 117, 177, 234, 292], 23: [64, 127, 192, 254, 318], 24: [70, 139, 208, 277, 346], 25: [76, 151, 226, 301, 376],
  26: [82, 164, 246, 327, 409], 27: [90, 178, 268, 356, 446], 28: [97, 194, 292, 388, 485], 29: [106, 212, 318, 423, 529], 30: [116, 231, 347, 462, 577], 31: [126, 252, 379, 504, 630], 32: [138, 276, 414, 551, 689], 33: [151, 302, 453, 602, 752],
  34: [165, 330, 495, 659, 824], 35: [181, 362, 543, 722, 902], 36: [198, 396, 594, 792, 990], 37: [218, 436, 654, 870, 1087], 38: [240, 480, 720, 957, 1196], 39: [264, 528, 792, 1054, 1318], 40: [291, 582, 873, 1164, 1454] };
export const APY_NOMINEE = { 1000: 170000, 2000: 340000, 3000: 510000, 4000: 680000, 5000: 850000 };   // indicative corpus returned to the nominee
export function apyChart(age, slab) { const r = APY_ROWS[Math.round(age)], i = [1000, 2000, 3000, 4000, 5000].indexOf(+slab); return r && i >= 0 ? r[i] : null; }

/** Everything the APY card and form show, worked out from what you entered. a = { startDate (ms), joinAge, pensionSlab, monthlyContribution, totalContributedSoFar, recurringDayOfMonth, govtCo } */
export function apyInfo(a, now = Date.now()) {
  const slab = +a.pensionSlab || 0, monthly = +a.monthlyContribution || 0, total = +a.totalContributedSoFar || 0, age = a.joinAge ? Math.round(+a.joinAge) : null, st = a.startDate ? new Date(a.startDate) : null;
  const out = { age, slab, nominee: APY_NOMINEE[slab] || null, chart: age ? apyChart(age, slab) : null, ageOk: age ? age >= 18 && age <= 40 : null };
  if (age && st && out.ageOk) { const d = new Date(st); d.setFullYear(d.getFullYear() + (60 - age)); out.sixty = d.getTime(); out.yearsLeft = Math.max(0, Math.round((d.getTime() - now) / (365.25 * 864e5) * 10) / 10); out.yearsPay = 60 - age; }
  out.matches = out.chart != null && monthly > 0 ? Math.abs(out.chart - monthly) <= Math.max(2, out.chart * 0.02) : null;
  if (st && monthly > 0) { const n = new Date(now), day = +a.recurringDayOfMonth || st.getDate();
    out.expected = Math.max(0, (n.getFullYear() * 12 + n.getMonth()) - (st.getFullYear() * 12 + st.getMonth()) + (n.getDate() >= day ? 1 : 0));
    out.paid = Math.floor(total / monthly + 0.02); out.missed = Math.max(0, out.expected - out.paid); out.ahead = Math.max(0, out.paid - out.expected); }
  if (a.govtCo === true || a.govtCo === 'true') { let g = 0; if (st && monthly > 0) for (let fy = 2015; fy <= 2019; fy++) { const fyStart = new Date(fy, 3, 1), idx = (st.getFullYear() * 12 + st.getMonth()) - (fyStart.getFullYear() * 12 + fyStart.getMonth()); const months = Math.max(0, Math.min(12, 12 - Math.max(0, idx))); if (idx < 12) g += Math.min(monthly * months * 0.5, 1000); }
    out.govt = Math.round(g); }
  return out;
}

// ---- FD / NSC extras: interest in a financial year, TDS limits, early closure ----
export const fyOf = (ts) => { const d = new Date(ts), y = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1; return { y, start: new Date(y, 3, 1).getTime(), end: new Date(y + 1, 3, 1).getTime() - 1, label: y + '-' + String((y + 1) % 100).padStart(2, '0') }; };
/** Interest this deposit earns between t0 and t1 (clipped to its own life). Cumulative: growth of the value; paid-out FD: simple interest. */
export function fdInterestBetween(x, t0, t1) {
  const a = Math.max(t0, x.startDate), b = Math.min(t1, fd.maturityDate(x)); if (!(b > a)) return 0;
  if (x.payoutMode === 'PAYOUT') return x.principalAmount * (x.interestRate / 100) * (b - a) / YEAR_MS;
  const at = t => t <= x.startDate ? x.principalAmount : fd.currentValue(x, t);
  return Math.max(0, at(b) - at(a));
}
/** Bank TDS limit per financial year for interest from one bank (Budget 2025: 50,000, or 1,00,000 if the holder is 60 or older, from 1 Apr 2025). */
export const tdsLimit = (senior, fyStartYear = 2025) => fyStartYear >= 2025 ? (senior ? 100000 : 50000) : (senior ? 50000 : 40000);
/** What you would get today if you closed an FD early, with the bank paying `penalty` percentage points less interest. */
export function fdEarlyClose(x, now, penalty) {
  if (x.payoutMode === 'PAYOUT') return x.principalAmount;
  return fd.currentValue({ ...x, interestRate: Math.max(0, x.interestRate - penalty) }, now);
}
