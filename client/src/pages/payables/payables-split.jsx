import { useId, useState } from 'react';
import { SPLIT_MAX, addSplitRow, applyLines, baht, fillRemainder, helperLines, linesRemainder, moneyError, pairKey, pairLabel, pairsFor, removeSplitRow, setSplitRow, splitStatus,
  toSingle } from './payables-logic';

// ตัวแก้ "แบ่งหลายที่" (เจ้าของ 16 ธ.ค. 2569 "ใน 1 บิลสินค้าเก็บหลายที่" → แบ่งยอดในบิลเดียว) ใช้ทั้งฟอร์มมือถือและแผงขวาหน้าคอม
// แถวละ ที่–ส่วน + ยอด · "เติมยอดที่เหลือ" · บรรทัดสด รวม/ยอดบิล/ขาด-เกิน-ครบ · ตัวช่วยจากรายการในบิล (เป็นเครื่องคิดเลข เก็บแค่แถว)
// ไฟล์นี้ใช้แต่ payables-logic (กติกาที่ใช้ร่วม) — หน้ามือถือไม่ดึงโค้ดของหน้าคอม
export function SplitEditor({ form, onChange, lines = [], disabled = false }) {
  const id = useId();
  const [assign, setAssign] = useState({});
  const rows = form.drop_split || [];
  const status = splitStatus(form);
  const helper = helperLines(lines);
  const left = linesRemainder(lines, form.total);
  const change = next => onChange(next);
  const pick = (line, key) => {
    const nextAssign = { ...assign, [line.line_no]: key };
    if (!key) delete nextAssign[line.line_no];
    setAssign(nextAssign);
    change(applyLines(form, lines, nextAssign, [assign[line.line_no], key].filter(Boolean)));
  };
  return <div className="pb-split" role="group" aria-labelledby={`${id}-title`}>
    <div className="pb-split-head">
      <strong id={`${id}-title`}>แบ่งหลายที่</strong>
      <button type="button" className="pb-chip pb-split-single" disabled={disabled} onClick={() => change(toSingle(form))}>กลับเป็นที่เดียว</button>
    </div>
    <ol className="pb-split-rows">
      {rows.map((row, index) => <li key={`${index}-${pairKey(row)}`} className="pb-split-row">
        <select aria-label={`ที่ลงของแถวที่ ${index + 1}`} value={pairKey(row)} disabled={disabled}
          onChange={event => { const [place, section] = event.target.value.split(':'); change(setSplitRow(form, index, { place, section })); }}>
          {pairsFor(rows, index).map(pair => <option key={pairKey(pair)} value={pairKey(pair)}>{pair.label}</option>)}
        </select>
        <input className="pb-split-amount" inputMode="decimal" aria-label={`ยอดของ ${pairLabel(row)} (บาท)`} placeholder="ยอด (บาท)" value={row.amount} disabled={disabled}
          aria-invalid={moneyError(row.amount) ? true : undefined} aria-describedby={`${id}-status`}
          onChange={event => change(setSplitRow(form, index, { amount: event.target.value }))} />
        <button type="button" className="pb-chip pb-split-fill" disabled={disabled} onClick={() => change(fillRemainder(form, index))}>เติมยอดที่เหลือ</button>
        <button type="button" className="pb-split-remove" aria-label={`เอา ${pairLabel(row)} ออก`} disabled={disabled} onClick={() => change(removeSplitRow(form, index))}>×</button>
      </li>)}
    </ol>
    <button type="button" className="pb-chip pb-split-add" disabled={disabled || rows.length >= SPLIT_MAX} onClick={() => change(addSplitRow(form))}>+ เพิ่มที่</button>
    <p className="pb-split-status" id={`${id}-status`} data-state={status.state} aria-live="polite">{status.line}</p>
    {helper.length > 0 && <details className="pb-split-lines">
      <summary>แบ่งจากรายการในบิล ({helper.length})</summary>
      <p className="pb-split-hint">เลือกว่าแต่ละรายการเป็นของที่ไหน ยอดของที่นั้นจะเป็นผลรวมรายการที่เลือก</p>
      <ul>{helper.map(line => <li key={line.line_no}>
        <span>{line.bill_text || '—'}</span><strong>{baht(line.amount)}</strong>
        <select aria-label={`รายการ ${line.bill_text || line.line_no} เป็นของ`} value={assign[line.line_no] || ''} disabled={disabled} onChange={event => pick(line, event.target.value)}>
          <option value="">ไม่เลือก</option>
          {rows.map(row => <option key={pairKey(row)} value={pairKey(row)}>{pairLabel(row)}</option>)}
        </select>
      </li>)}</ul>
      {left !== null && left !== 0 && <p className="pb-split-hint">ส่วนต่างจากรายการ (VAT/ส่วนลด/ค่าส่ง) {baht(left)} · แตะ "เติมยอดที่เหลือ" ที่แถวที่ต้องการให้รับส่วนนี้</p>}
    </details>}
  </div>;
}
