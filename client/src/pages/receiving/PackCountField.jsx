import { useEffect, useRef, useState } from 'react';
import { ReceivingNumberField } from './ReceivingNumberField';
import { packCountTotal, splitPackCount } from './pack-count';

// นับเป็นลัง + เศษ สำหรับสินค้าที่ตั้งขนาดบรรจุตอนซื้อไว้ (2026-12-09)
// ค่าที่ส่งออก (value/onValueChange) เป็นยอดรวมหน่วยฐานเสมอ เช่น 2 ลัง + 3 ขวด = "51"
export function PackCountField({ id, name, pack, unit, value, disabled, error, hint, className, onValueChange }) {
  const [parts, setParts] = useState(() => splitPackCount(value, pack.pack_size));
  const emitted = useRef(value ?? '');
  useEffect(() => {
    // A value set from outside (ไม่มา, reload, clear) replaces the typed parts.
    if ((value ?? '') !== emitted.current) { emitted.current = value ?? ''; setParts(splitPackCount(value, pack.pack_size)); }
  }, [value, pack.pack_size]);
  const change = next => {
    setParts(next);
    const total = packCountTotal(next, pack.pack_size);
    emitted.current = total;
    onValueChange(total);
  };
  const total = packCountTotal(parts, pack.pack_size);
  return <div className={`ra-pack-count ${className || ''}`}>
    <ReceivingNumberField id={id} disabled={disabled} label={`นับได้ ${name} เป็น${pack.pack_unit_label}`} unit={pack.pack_unit_label}
      value={parts.packs} error={error} onValueChange={packs => change({ ...parts, packs })} />
    <ReceivingNumberField id={`${id}-loose`} disabled={disabled} label={`เศษ ${name}`} unit={unit}
      value={parts.loose} onValueChange={loose => change({ ...parts, loose })} />
    <small className="ra-pack-total" aria-live="polite">{hint || (total !== '' ? `รวม ${total} ${unit} (${pack.pack_unit_label}ละ ${pack.pack_size})` : `${pack.pack_unit_label}ละ ${pack.pack_size} ${unit}`)}</small>
  </div>;
}
