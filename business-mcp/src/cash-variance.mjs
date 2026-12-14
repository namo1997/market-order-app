// เงินขาด/เกินรายวัน = เงินเข้าจริง เทียบ POS (ไม่ใช่ยอดที่แคชเชียร์เขียน)
// อ่านจาก Cash Flow ทีละวัน (หน้าแรกของแต่ละวันมีใบส่งเงินของวันนั้นเสมอ) แล้วคำนวณเป็นสตางค์
// สูตรเดียวกับ actual_reconciled_variance ของ Cash Flow:
//   (เงินเข้าจริง + ค่าธรรมเนียม + ปรับยอด + misc + ปรับหลังปิด) - (POS + เงินทอนเช้า + มัดจำรับ - มัดจำใช้)
// ต่างจากต้นทางเฉพาะ: ช่องทางที่ไม่มีรายการเลยนับเป็น 0 และ "จ่ายหน้าร้าน" ใช้ยอดที่บันทึก (เงินไม่ผ่านธนาคาร)
// ช่องทางไหนยังไม่มีหลักฐานเงินเข้า วันนั้นยังไม่ยืนยัน (variance = null) ไม่เดาเป็น 0

export function cents(value) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
  const text = String(value);
  if (!/^-?\d+(?:\.\d{1,2})?$/.test(text)) return null;
  const [whole, fraction = ''] = text.replace('-', '').split('.');
  const n = (Number(whole) * 100 + Number(fraction.padEnd(2, '0'))) * (text.startsWith('-') ? -1 : 1);
  return Number.isSafeInteger(n) ? n : null;
}
const money = n => n === null || !Number.isSafeInteger(n) ? null : (n / 100).toFixed(2);
const sum = ns => ns.some(n => n === null) ? null : ns.reduce((a, b) => a + b, 0);
const STORE_PAYOUT = 'OTHER_UNKNOWN'; // Cash Flow label: จ่ายหน้าร้าน
const THRESHOLD = 10000; // 100 บาท

function lineResult(line) {
  const pos = cents(line.pos_amount);
  const cashier = cents(line.cashier_amount);
  const actual = cents(line.actual_amount);
  const fee = cents(line.fee_amount);
  const adjustment = cents(line.adjustment_amount) ?? 0;
  const base = {channel_code: line.channel_code, group: line.group, pos_amount: money(pos), cashier_amount: money(cashier)};
  if (line.channel_code === STORE_PAYOUT) {
    if (cashier === null) return {...base, accounted_amount: null, basis: 'STORE_PAYOUT_UNKNOWN', pending_amount: null};
    return {...base, accounted_amount: money(cashier + adjustment), basis: 'STORE_PAYOUT_AS_RECORDED', pending_amount: null, accounted: cashier + adjustment};
  }
  if (actual !== null) {
    if (line.group === 'cash') return {...base, actual_amount: money(actual), fee_amount: '0.00', accounted_amount: money(actual + adjustment), basis: 'VERIFIED_CASH_COUNT_INCLUDING_FLOAT', pending_amount: null, accounted: actual + adjustment};
    if (fee === null) return {...base, actual_amount: money(actual), fee_amount: null, accounted_amount: null, basis: 'FEE_UNKNOWN', pending_amount: money(cashier), pending: cashier};
    return {...base, actual_amount: money(actual), fee_amount: money(fee), accounted_amount: money(actual + fee + adjustment), basis: 'BANK_EVIDENCE_PLUS_FEE', received_dates: line.bank_received_dates || [], pending_amount: null, accounted: actual + fee + adjustment};
  }
  if ((pos ?? 0) === 0 && (cashier ?? 0) === 0) return {...base, accounted_amount: '0.00', basis: 'NO_ACTIVITY', pending_amount: null, accounted: 0};
  return {...base, actual_amount: null, accounted_amount: null, basis: line.group === 'cash' ? 'CASH_NOT_VERIFIED' : 'MONEY_NOT_RECEIVED_OR_NOT_MATCHED', settlement_status: line.settlement_status ?? null, pending_amount: money(cashier ?? pos), pending: cashier ?? pos};
}

export function dailyCashVariance(row, day) {
  if (!row || row.receipt_id === null || row.status === 'MISSING') return {date: day, receipt_id: null, status: 'NO_RECEIPT', actual_vs_pos_variance: null, cashier_variance: null, pending_amount: null, channels: []};
  const pos = cents(row.pos_amount);
  const float = cents(row.morning_change_amount);
  const depositsReceived = cents(row.deposits_received);
  const depositsApplied = cents(row.deposits_applied);
  const misc = cents(row.misc_amount);
  const postClose = cents(row.post_close_adjustment_total) ?? 0;
  const channels = (row.lines || []).map(lineResult);
  const expected = sum([pos, float, depositsReceived, depositsApplied === null ? null : -depositsApplied]);
  const pending = channels.filter(c => c.accounted === undefined);
  const accounted = pending.length ? null : sum(channels.map(c => c.accounted));
  const variance = accounted === null || expected === null || misc === null ? null : accounted + misc + postClose - expected;
  const pendingAmount = pending.length ? sum(pending.map(c => c.pending ?? null)) : 0;
  const status = pos === null ? 'POS_NOT_SYNCED' : variance === null ? 'WAITING_MONEY_EVIDENCE' : 'CONFIRMED_BY_MONEY';
  return {
    date: day, receipt_id: row.receipt_id, receipt_status: row.status, status,
    pos_amount: money(pos), morning_change_amount: money(float), expected_total: money(expected),
    accounted_total: money(accounted), misc_amount: money(misc), post_close_adjustment_total: money(postClose),
    actual_vs_pos_variance: money(variance), exceeds_100_thb: variance === null ? null : Math.abs(variance) > THRESHOLD,
    cashier_variance: row.cashier_variance ?? null,
    pending_amount: money(pendingAmount), pending_channels: pending.map(c => ({channel_code: c.channel_code, basis: c.basis, amount: c.pending_amount})),
    channels: channels.map(({accounted: _a, pending: _p, ...rest}) => rest)
  };
}

export function summarize(days) {
  const confirmed = days.filter(d => d.status === 'CONFIRMED_BY_MONEY');
  const values = confirmed.map(d => cents(d.actual_vs_pos_variance));
  const over = values.filter(v => v > 0).reduce((a, b) => a + b, 0);
  const short = values.filter(v => v < 0).reduce((a, b) => a + b, 0);
  return {
    days_requested: days.length,
    days_confirmed_by_money: confirmed.length,
    days_waiting_money_evidence: days.filter(d => d.status === 'WAITING_MONEY_EVIDENCE').length,
    days_without_receipt: days.filter(d => d.status === 'NO_RECEIPT').length,
    days_pos_not_synced: days.filter(d => d.status === 'POS_NOT_SYNCED').length,
    days_unavailable: days.filter(d => d.status === 'UNAVAILABLE').length,
    confirmed_over_total: money(over), confirmed_short_total: money(short), confirmed_net_variance: money(over + short),
    confirmed_days_over_100: confirmed.filter(d => d.exceeds_100_thb).map(d => ({date: d.date, variance: d.actual_vs_pos_variance})),
    pending_amount_total: money(days.filter(d => d.status === 'WAITING_MONEY_EVIDENCE').reduce((a, d) => a + (cents(d.pending_amount) ?? 0), 0))
  };
}

const eachDay = (from, to) => {
  const out = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86400000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
};

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// Cash Flow serves one read at a time (429 while another read is in flight, 60 reads/minute),
// so days are read one after another with a short retry on 429.
async function readDay(readers, config, day, sleep) {
  for (let attempt = 0; ; attempt++) {
    try { return await readers.readCashflow(config, day, '0'); }
    catch (error) {
      if (!/HTTP 429/.test(error.message) || attempt >= 5) throw error;
      await sleep(500 * (attempt + 1));
    }
  }
}

export function createCashVariance(config, client, readers, scopedRange, scoped, previousDay, sleep = wait) {
  async function read(input = {}) {
    const branches = scoped(input.branches || []);
    for (const branch of branches) if (!branch.cashflow_code) throw new Error('Cash Flow branch binding missing');
    const period = scopedRange(input.from, input.to);
    const last = period.to > previousDay() ? previousDay() : period.to;
    if (last < period.from) throw new Error('No completed Cash Flow day in range');
    const perBranch = new Map(branches.map(branch => [branch.code, []]));
    for (const day of eachDay(period.from, last)) {
      let raw = null, reason = null;
      try { raw = await readDay(readers, config, day, sleep); }
      catch (error) { reason = error.message.replace(/https?:\/\/\S+/g, '[upstream]'); }
      for (const branch of branches) {
        perBranch.get(branch.code).push(raw
          ? dailyCashVariance(raw.rows.find(r => r.branch_code === branch.cashflow_code && r.business_date === day), day)
          : {date: day, status: 'UNAVAILABLE', reason, actual_vs_pos_variance: null, pending_amount: null, channels: []});
      }
    }
    const results = branches.map(branch => {
      const days = perBranch.get(branch.code);
      const summary = summarize(days);
      // Keep the answer small: channel detail only where a person has to look (not confirmed, or over 100 THB).
      const compact = days.map(d => input.include_channels === true || d.status !== 'CONFIRMED_BY_MONEY' || d.exceeds_100_thb ? d : {...d, channels: undefined});
      return {branch: branch.code, status: summary.days_confirmed_by_money === days.length ? 'OK' : 'PARTIAL', summary, days: compact};
    });
    return {
      schema_version: '1.0', read_only: true, source: 'GENERAL_CASHFLOW', period: {from: period.from, to: last},
      basis: 'ACTUAL_MONEY_VS_POS', status: results.every(r => r.status === 'OK') ? 'OK' : 'PARTIAL', branches: results,
      definition: 'actual_vs_pos_variance = (bank receipts + card/Grab fees + verified cash count incl. morning float + store payouts as recorded + adjustments + misc + post-close adjustments) - (POS + morning float + deposits received - deposits applied). Positive = over, negative = short. Null = money evidence still missing; never zero.',
      limitations: ['cashier_variance is what the cashier wrote, not money received; shown for reference only', 'store payouts (จ่ายหน้าร้าน) are cash paid from the drawer as recorded; bills are not verified here', 'days waiting for money evidence (e.g. cash not yet verified in Cash Flow) are excluded from confirmed totals', 'POS is the stored snapshot in Cash Flow', 'refunds unavailable']
    };
  }
  return {read};
}
