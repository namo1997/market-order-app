// จัดของส่งสาขา: ตัดสินใจล้วน (ไม่มี React / ไม่มี API) ให้เทสต์ได้
// - ผลสแกน/กดเองจาก server → แสดงอะไร (ผลล่าสุด / แจ้งเบา / จอค้างเต็มจอ + ปุ่มที่แก้ได้)
// - เลือกสาขาที่จะเปิด, สาขาถัดไป, แยกของที่เหลือ/ครบ, ปุ่มตัวเลข
// กติกา: ไม่แสดงว่านับแล้วจนกว่า server ตอบ ok; ผิดอะไรก็ตามเป็นจอค้างที่ต้องกดปิดเอง

export const EPS = 0.0005;

export const fmtQty = (value) => {
  const number = Number(value || 0);
  return Number.isInteger(number) ? String(number) : String(Number(number.toFixed(3)));
};

export const formatCode = (code) => String(code || '').replace(/(\d{4})(?=\d)/g, '$1 ');

// "สาขาคันคลอง" → "คันคลอง" (หัวจอ/แท็บสั้นลง)
export const shortBranchName = (name) => String(name || '').replace(/^สาขา\s*/, '').trim() || String(name || '');

// สีประจำสาขา: ตามลำดับแท็บของวันนั้น ไม่ใช้เขียว/เหลือง/แดง (สีของผลสแกน) ให้แยกจากจอเตือนได้ชัด
export const BRANCH_COLORS = ['#1d4ed8', '#7c3aed', '#0f766e', '#a21caf', '#334155', '#9d174d', '#0e7490', '#4338ca'];
export const branchColor = (index) => BRANCH_COLORS[((Number(index) || 0) % BRANCH_COLORS.length + BRANCH_COLORS.length) % BRANCH_COLORS.length];

// ---------- บรรทัด / สาขา ----------
export const isLineDone = (line) => Number(line.ordered) > 0 && Number(line.packed || 0) >= Number(line.ordered) - EPS;
export const isLineMissing = (line) => Number(line.ordered) > 0 && Number(line.packed || 0) < Number(line.ordered) - EPS;
// ยอดที่กดเอง (ไม่ได้ยิงสติกเกอร์) ของบรรทัด; 0 = ยิงล้วน
export const lineManual = (line) => (Number(line?.manual || 0) > EPS ? Number(line.manual) : 0);
export const countManualLines = (lines = []) => lines.filter((line) => lineManual(line) > 0).length;
export const isLineOver = (line) => Number(line.packed || 0) > Number(line.ordered || 0) + EPS;
export const missingAmount = (line) => Math.round(Math.max(0, Number(line.ordered) - Number(line.packed || 0)) * 1000) / 1000;

// ของที่ยังขาดอยู่บน (ลำดับตาม server), ที่ครบ/เกิน/ถูกตัดจากใบสั่งพับไว้ล่าง
export const splitLines = (lines = []) => ({
  rest: lines.filter(isLineMissing),
  done: lines.filter((line) => !isLineMissing(line))
});

export const branchProgress = (lines = []) => {
  const counted = lines.filter((line) => Number(line.ordered) > 0);
  return { done: counted.filter(isLineDone).length, total: counted.length };
};

export const isBranchComplete = (lines = []) => {
  const { done, total } = branchProgress(lines);
  return total > 0 && done === total;
};

// สาขาที่ยังไม่จบ = ยังไม่ปิด หรือปิดแล้วแต่ใบสั่งเพิ่ม (needs_more)
export const isBranchOpen = (branch) => !branch?.packed_at || Boolean(branch?.needs_more);

// เปิดหน้า → สาขาแรกที่ยังไม่จบ; จบหมด → สาขาแรก
export const pickStartBranch = (branches = []) => {
  if (!branches.length) return null;
  return (branches.find(isBranchOpen) || branches[0]).branch_id;
};

// สาขาถัดไปที่ยังไม่จบ (ถัดจากสาขานี้ วนกลับต้นได้) ไม่รวมสาขานี้; ไม่มี → null
export const nextOpenBranch = (branches = [], currentId) => {
  const index = branches.findIndex((branch) => branch.branch_id === currentId);
  const ordered = index < 0 ? branches : [...branches.slice(index + 1), ...branches.slice(0, index)];
  return ordered.find((branch) => branch.branch_id !== currentId && isBranchOpen(branch)) || null;
};

// ---------- ปุ่มตัวเลข (ของชั่ง ทศนิยมได้ 3 ตำแหน่ง) ----------
export const KEYPAD_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'del'];

export const applyKey = (typed, key) => {
  const text = String(typed || '');
  if (key === 'del') return text.slice(0, -1);
  if (key === '.') {
    if (text.includes('.')) return text;
    return text === '' ? '0.' : `${text}.`;
  }
  if (!/^\d$/.test(key)) return text;
  if (text.length >= 8) return text;
  const decimals = text.includes('.') ? text.split('.')[1].length : -1;
  if (decimals >= 3) return text;
  if (text === '0') return key;
  return text + key;
};

export const parseTyped = (typed) => {
  const text = String(typed || '');
  if (!/^\d+(\.\d*)?$/.test(text)) return null;
  const value = Number(text);
  return Number.isFinite(value) && value >= 0 ? Math.round(value * 1000) / 1000 : null;
};

// ---------- วันที่ ----------
const THAI_DAYS = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];
const THAI_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];

// "2026-12-01" → { isToday, text: "วันนี้ · อ. 1 ธ.ค." } / ไม่ใช่วันนี้ → "จ. 30 พ.ย."
export const dateLabel = (date, today) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || ''));
  if (!match) return { isToday: false, text: String(date || '') };
  const [, y, m, d] = match.map(Number);
  const day = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const short = `${THAI_DAYS[day]} ${d} ${THAI_MONTHS[m - 1]}`;
  const isToday = date === today;
  return { isToday, text: isToday ? `วันนี้ · ${short}` : short };
};

// ---------- ผลจาก server → สิ่งที่จอแสดง ----------
// kind: ok (นับแล้ว แสดงในแถบผลล่าสุด + ยกเลิกได้) | soft (แจ้งเบา ไม่ค้าง) | block (จอค้างเต็มจอ)
// block.actions[0] = ปุ่มหลัก (ขาว), ตัวที่สอง = ปุ่มรอง
// action.id: put (ใส่สาขาอื่น) | move (ย้ายดวงมา) | allow_over | allow_old | reopen | retry | dismiss
const block = (tone, title, detail, actions, extra = {}) => ({
  kind: 'block', tone, sym: tone === 'bad' ? '✕' : '!', sound: tone === 'bad' ? 'error' : 'alert', title, detail, actions, ...extra
});
const dismiss = (label = 'เอาออก') => ({ id: 'dismiss', label });

const itemName = (result) => result?.line?.product_name || result?.sticker?.product_name || '';
const itemUnit = (result) => result?.line?.unit || result?.sticker?.unit_abbr || result?.sticker?.unit_name || '';

export const requestFailedOutcome = () => block('bad', 'ยังไม่ได้บันทึก', 'เน็ตหลุด ลองอีกครั้ง', [
  { id: 'retry', label: 'ลองอีกครั้ง' },
  dismiss('ปิด')
], { failed: true });

const branchPackedOutcome = (result, fallbackName) => {
  const name = shortBranchName(result?.branch_name || fallbackName);
  return block('warn', `${name} ปิดแล้ว`, itemName(result), [
    { id: 'reopen', label: `เปิดแก้ ${name}`, branchId: result?.branch_id ?? null },
    // มีดวงที่เพิ่งยิง = ให้เอาของออก; กดเปิดแก้เองจากแถบล่าง/กดเอง = แค่ยกเลิก
    dismiss(result?.sticker ? 'เอาออก' : 'ยกเลิก')
  ]);
};

/**
 * ผลสแกน/ย้ายดวง
 * ctx: { code, targetName } — targetName = สาขาที่ยิงเข้า
 */
export const scanOutcome = (result, ctx = {}) => {
  const name = itemName(result);
  const unit = itemUnit(result);
  const target = shortBranchName(ctx.targetName);
  switch (result?.status) {
    case 'ok': {
      const line = result.line || {};
      const over = Number(result.over_quantity) > EPS || isLineOver(line);
      return {
        kind: 'ok',
        tone: over ? 'warn' : 'ok',
        sound: over ? 'warn' : 'ok',
        entryId: result.entry_id ?? null,
        productId: line.product_id ?? null,
        name,
        text: `${fmtQty(line.packed)}/${fmtQty(line.ordered)} ${unit}`.trim(),
        note: result.moved_from ? 'ย้ายมา' : over ? 'เกิน' : '',
        line
      };
    }
    case 'duplicate':
      if (result.same_branch) {
        return { kind: 'soft', sound: 'warn', name, text: 'ยิงดวงนี้แล้ว ไม่นับเพิ่ม' };
      }
      if (result.packed_to_branch_id) {
        return block('warn', `ดวงนี้อยู่ ${shortBranchName(result.packed_to)}`, name, [
          { id: 'move', label: `ย้ายมา ${target}` },
          dismiss()
        ]);
      }
      return block('warn', 'ดวงนี้ยิงไปแล้ว', name, [dismiss('รับทราบ')]);
    case 'not_in_order': {
      const owners = (result.ordered_by || []).filter((row) => row.branch_id);
      if (!owners.length) return block('bad', 'ไม่มีสาขาไหนสั่ง', name, [dismiss('เอาออกแล้ว')]);
      // หลายสาขาสั่ง: เรียงสาขาที่ยังขาดก่อน ปุ่มละสาขา (ไม่เกิน 3)
      const sorted = [...owners].sort((a, b) => Number(b.packed < b.ordered) - Number(a.packed < a.ordered));
      const puts = sorted.slice(0, 3).map((row) => ({ id: 'put', label: `ใส่ ${shortBranchName(row.branch_name)}`, branchId: row.branch_id, branchName: row.branch_name }));
      const title = owners.length === 1 ? `ของ ${shortBranchName(owners[0].branch_name)}` : `ไม่ใช่ของ ${target}`;
      return block('warn', title, name, [...puts, dismiss()]);
    }
    case 'over': {
      const line = result.line || {};
      return block('warn', 'ครบแล้ว', `${name} ${fmtQty(line.packed)}/${fmtQty(line.ordered)} ${unit}`.trim(), [
        dismiss(),
        { id: 'allow_over', label: `ส่งเกิน ${fmtQty(result.over_by)} ${unit}`.trim() }
      ]);
    }
    case 'old_lot':
      return block('warn', `ล็อตเก่า ${fmtQty(result.age_days)} วัน`, name, [
        dismiss(),
        { id: 'allow_old', label: 'ส่งต่อ' }
      ]);
    case 'branch_packed':
      return branchPackedOutcome(result, ctx.targetName);
    case 'beyond_batch':
      return block('bad', 'ดวงนี้ใช้ไม่ได้', 'ล็อตถูกแก้ ให้พิมพ์ใหม่', [dismiss('รับทราบ')]);
    case 'before_start':
      return block('bad', 'ล็อตเก่า ยิงไม่ได้', `${name} · แตะแถวใส่จำนวนเอง`.replace(/^ · /, ''), [dismiss('รับทราบ')]);
    case 'withdrawn':
      return block('bad', 'ดวงนี้เบิกไปแล้ว', result.withdrawal?.withdrawal_number || name, [dismiss()]);
    case 'not_found':
      return block('bad', 'ไม่พบสติกเกอร์', formatCode(ctx.code), [dismiss('รับทราบ')]);
    case 'invalid':
      return block('bad', 'ยิงใหม่', 'อ่านรหัสไม่ครบ', [dismiss('ตกลง')]);
    default:
      return block('bad', 'ยังไม่ได้บันทึก', 'ยิงดวงนี้ใหม่', [dismiss('ตกลง')], { failed: true });
  }
};

// เครื่องยิงอ่านไม่ครบ 12 หลัก (หรือพิมพ์รหัสผิดรูป)
export const misreadOutcome = () => block('bad', 'ยิงใหม่', 'อ่านรหัสไม่ครบ', [dismiss('ตกลง')]);

/** ผลกดเอง (ตั้งยอดบรรทัด) */
export const adjustOutcome = (result, ctx = {}) => {
  const line = result?.line || {};
  const name = line.product_name || '';
  const unit = line.unit || '';
  switch (result?.status) {
    case 'ok': {
      const over = isLineOver(line);
      return {
        kind: 'ok',
        tone: over ? 'warn' : 'ok',
        sound: over ? 'warn' : 'ok',
        // ไม่เปลี่ยนยอด = ไม่มีรายการให้ยกเลิก
        entryId: result.unchanged ? null : result.entry_id ?? null,
        productId: line.product_id ?? null,
        name,
        text: `${fmtQty(line.packed)}/${fmtQty(line.ordered)} ${unit}`.trim(),
        note: over ? 'เกิน' : '',
        line
      };
    }
    case 'over':
      return block('warn', 'เกินที่สั่ง', `${name} สั่ง ${fmtQty(line.ordered)} ${unit}`.trim(), [
        dismiss('ไม่ส่งเกิน'),
        { id: 'allow_over', label: `ส่งเกิน ${fmtQty(result.over_by)} ${unit}`.trim() }
      ]);
    case 'below_stickers':
      return block('bad', `ยิงสติกเกอร์ไว้ ${fmtQty(result.sticker_quantity)} ${unit}`.trim(), name, [dismiss('รับทราบ')]);
    case 'branch_packed':
      return branchPackedOutcome(result, ctx.targetName);
    case 'not_in_order':
      return block('bad', 'ไม่มีในใบสั่ง', name, [dismiss('รับทราบ')]);
    default:
      return block('bad', 'แก้จำนวนไม่ได้', name, [dismiss('ตกลง')]);
  }
};

// ลบรายการ (ยกเลิกดวงล่าสุด) ไม่สำเร็จ: 409 = สาขาปิดแล้ว, 404 = ไม่มีรายการแล้ว
export const undoFailedOutcome = (error, ctx = {}) => {
  const status = error?.response?.status;
  if (status === 409) return branchPackedOutcome({ branch_id: ctx.branchId, branch_name: ctx.branchName }, ctx.branchName);
  if (status === 404) return { kind: 'gone' };
  if (status === 403) return block('bad', 'ยกเลิกไม่ได้', 'ไม่มีสิทธิ์', [dismiss('รับทราบ')]);
  return requestFailedOutcome();
};

// ปิดสาขาแล้ว: จอเขียว "ครบ" / "ส่งขาด N" + ปุ่มไปสาขาถัดไป
// manual = จำนวนรายการของสาขานี้ที่กดเอง (ไม่ได้ยิง) ให้เห็นตอนปิดสาขา
export const doneOutcome = ({ branchName, short = 0, next = null, date = '', manual = 0 }) => {
  const name = shortBranchName(branchName);
  const withManual = (text) => (manual > 0 ? `${text} · กดเอง ${manual}` : text);
  if (!next) {
    return { kind: 'block', tone: 'ok', sym: '✓', sound: 'ok', title: short ? `${name} ส่งขาด ${short}` : 'ครบทุกสาขา', detail: withManual(short ? 'ครบทุกสาขา' : date), actions: [{ id: 'dismiss', label: 'ปิด' }] };
  }
  return {
    kind: 'block', tone: 'ok', sym: '✓', sound: 'ok',
    title: short ? `${name} ส่งขาด ${short}` : `${name} ครบ`,
    detail: withManual('เปลี่ยนลัง'),
    actions: [{ id: 'next', label: `ต่อไป ${shortBranchName(next.branch_name)}`, branchId: next.branch_id }]
  };
};

// แตะแถว / ยิงเข้าสาขาที่ปิดแล้ว → เสนอเปิดแก้
export const closedBranchOutcome = (branch) => branchPackedOutcome({ branch_id: branch?.branch_id, branch_name: branch?.branch_name }, branch?.branch_name);

export const loadFailedOutcome = () => block('bad', 'โหลดไม่สำเร็จ', 'เน็ตหลุด', [{ id: 'reload', label: 'ลองอีกครั้ง' }], { failed: true });
