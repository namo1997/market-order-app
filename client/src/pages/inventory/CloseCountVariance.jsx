import { useEffect, useMemo, useState } from 'react';
import { Layout } from '../../components/layout/Layout';
import { BackToSettings } from '../../components/common/BackToSettings';
import { inventoryAPI } from '../../api/inventory';
import { groupVarianceByDepartment } from './close-variance';

// ส่วนต่างนับปิดร้าน (ระบบสต็อกเครื่องดื่ม 9 ธ.ค. 2569)
// ยอดนับจริง − ยอดระบบ ณ เวลานับ (หลังตัดขาย POS แล้ว) ติดลบ = ของหาย ใช้ดูตอนเช้าหลังรอบตัดขายกลางคืน
const bangkokDate = (offsetDays = 0) => {
  const now = new Date(Date.now() + 7 * 3600 * 1000 + offsetDays * 86400 * 1000);
  return now.toISOString().slice(0, 10);
};
const qty = (value) => {
  const n = Number(value || 0);
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
};
const baht = (value) => Number(value || 0).toLocaleString('th-TH', { minimumFractionDigits: 0, maximumFractionDigits: 2 });

export const CloseCountVariance = () => {
  const [date, setDate] = useState(bangkokDate(-1));
  const [report, setReport] = useState({ items: [] });
  const [showAll, setShowAll] = useState(false);
  const [state, setState] = useState('loading');

  useEffect(() => {
    let alive = true;
    setState('loading');
    inventoryAPI.getVarianceReport(date)
      .then((data) => { if (alive) { setReport(data || { items: [] }); setState(''); } })
      .catch(() => { if (alive) setState('error'); });
    return () => { alive = false; };
  }, [date]);

  const groups = useMemo(() => groupVarianceByDepartment(report.items || []), [report.items]);

  return (
    <Layout>
      <div className="max-w-lg mx-auto">
        <div className="mb-3"><BackToSettings /></div>
        <h1 className="text-2xl font-bold text-gray-900">ส่วนต่างนับปิดร้าน</h1>
        <div className="mt-3 flex items-center gap-2">
          <input type="date" aria-label="วันที่นับ" value={date} max={bangkokDate(0)}
            onChange={(event) => event.target.value && setDate(event.target.value)}
            className="rounded-lg border border-gray-300 px-3 py-2" />
          <label className="flex items-center gap-2 text-sm text-gray-700">
            <input type="checkbox" checked={showAll} onChange={(event) => setShowAll(event.target.checked)} />
            แสดงรายการที่ตรง
          </label>
        </div>
        {state === 'loading' && <p className="mt-6 text-sm text-gray-500">กำลังโหลด</p>}
        {state === 'error' && <p role="alert" className="mt-6 text-sm text-red-600">โหลดรายงานไม่สำเร็จ</p>}
        {!state && !groups.length && <p className="mt-6 text-sm text-gray-500">วันนี้ยังไม่มีการนับ</p>}
        {!state && groups.map((group) => (
          <section key={group.key} className="mt-5 rounded-xl border border-gray-200 bg-white">
            <header className="flex items-baseline justify-between gap-2 border-b border-gray-100 px-4 py-3">
              <h2 className="font-semibold text-gray-900">{group.key}</h2>
              <p className="text-sm">
                {group.diffCount ? <span className="font-semibold text-red-600">ต่าง {group.diffCount} รายการ · {baht(group.lossValue)} บาท</span>
                  : <span className="text-emerald-700">ตรงทุกรายการ</span>}
              </p>
            </header>
            <ul>
              {group.items.filter((item) => showAll || Math.abs(item.variance) > 0.0001).map((item) => (
                <li key={item.stock_check_id} className="flex items-center justify-between gap-3 border-b border-gray-50 px-4 py-2 last:border-0">
                  <div className="min-w-0">
                    <p className="truncate text-gray-900">{item.product_name}</p>
                    <p className="text-xs text-gray-500">นับ {qty(item.counted_quantity)} · ระบบ {qty(item.system_quantity)} {item.unit_abbr || ''}{item.is_applied ? '' : ' · ยังไม่ลงยอด'}</p>
                  </div>
                  <p className={`shrink-0 text-right font-semibold tabular-nums ${item.variance < 0 ? 'text-red-600' : item.variance > 0 ? 'text-amber-700' : 'text-gray-500'}`}>
                    {item.variance > 0 ? '+' : ''}{qty(item.variance)}
                    {Math.abs(item.value) > 0.0001 && <span className="block text-xs font-normal">{baht(item.value)} บาท</span>}
                  </p>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </Layout>
  );
};
