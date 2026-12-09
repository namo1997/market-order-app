import { useEffect, useMemo, useState } from 'react';
import { Layout } from '../../../components/layout/Layout';
import { BackToSettings } from '../../../components/common/BackToSettings';
import { purchasePacksAPI } from '../../../api/purchase-packs';

// ขนาดบรรจุตอนซื้อ (ลัง/แพ็ค) ของสินค้าที่เก็บในสโตร์ (2026-12-09)
// ใช้ตอนนับรับของ: กรอก "2 ลัง + 3" แล้วระบบคิดเป็นหน่วยฐาน สต็อกยังเก็บเป็นหน่วยฐานเสมอ
// กดน้อย อ่านน้อย (เจ้าของ 9 ธ.ค. 69): เลือกหน่วยบรรจุจากรายการ, พิมพ์จำนวนแล้วบันทึกเองเมื่อออกจากช่อง, ✓ เมื่อบันทึกแล้ว
// มือถือ: ชื่อเต็มบรรทัด แล้วช่องอยู่บรรทัดล่าง · จอกว้าง: บรรทัดเดียว; ชื่อกลุ่มแสดงเฉพาะตอนดูทุกกลุ่ม
const PACK_LABELS = ['ลัง', 'แพ็ค', 'กล่อง', 'โหล'];
const PackRow = ({ product, showGroup, onSaved }) => {
  const savedSize = product.pack ? String(product.pack.pack_size) : '';
  const savedLabel = product.pack?.pack_unit_label || 'ลัง';
  const [size, setSize] = useState(savedSize);
  const [label, setLabel] = useState(savedLabel);
  const [state, setState] = useState('');
  const save = async (nextSize, nextLabel) => {
    if (nextSize === savedSize && (nextSize === '' || nextLabel === savedLabel)) return;
    setState('saving');
    try {
      const response = await purchasePacksAPI.save(product.product_id, nextSize === '' ? null : nextSize, nextLabel);
      onSaved(product.product_id, response?.data || null);
      setState('saved');
    } catch (error) {
      setState(error?.response?.data?.message || 'บันทึกไม่สำเร็จ');
    }
  };
  const labels = PACK_LABELS.includes(label) ? PACK_LABELS : [...PACK_LABELS, label];
  return (
    <li className="border-b border-gray-100 py-3 sm:flex sm:items-center sm:gap-3">
      <div className="min-w-0 sm:flex-1">
        <p className="font-medium text-gray-900">{product.name}</p>
        {showGroup && <p className="text-xs text-gray-500">{product.group_names}</p>}
      </div>
      <div className="mt-2 flex items-center gap-2 text-sm text-gray-700 sm:mt-0">
        <select aria-label={`หน่วยบรรจุ ${product.name}`} value={label}
          onChange={(event) => { setLabel(event.target.value); if (size !== '') save(size, event.target.value); }}
          className="rounded-lg border border-gray-300 bg-white px-2 py-2">
          {labels.map((item) => <option key={item} value={item}>{item}</option>)}
        </select>
        ละ
        <input aria-label={`จำนวนต่อ${label} ${product.name}`} inputMode="decimal" enterKeyHint="done" value={size} placeholder="-"
          onChange={(event) => { setSize(event.target.value.trim()); setState(''); }}
          onBlur={() => save(size, label)}
          onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
          className="w-20 min-w-0 flex-1 rounded-lg border border-gray-300 px-2 py-2 text-right sm:flex-none" />
        <span className="whitespace-nowrap">{product.unit_name || 'หน่วย'}</span>
        <span role="status" aria-label={state === 'saved' ? 'บันทึกแล้ว' : undefined}
          className={`w-5 shrink-0 text-center ${state === 'saved' ? 'text-emerald-600' : 'text-gray-400'}`}>
          {state === 'saving' ? '…' : state === 'saved' ? '✓' : ''}
        </span>
      </div>
      {state && !['saving', 'saved'].includes(state) && <p role="alert" className="mt-1 text-xs text-red-600">{state}</p>}
    </li>
  );
};

export const PurchasePackSettings = () => {
  const [data, setData] = useState({ groups: [], products: [] });
  const [groupId, setGroupId] = useState('');
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    purchasePacksAPI.list(groupId)
      .then((response) => { if (alive) { setData(response?.data || { groups: [], products: [] }); setError(''); } })
      .catch(() => { if (alive) setError('โหลดรายการไม่สำเร็จ'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [groupId]);

  const products = useMemo(() => {
    const text = query.trim().toLowerCase();
    return text ? data.products.filter((product) => product.name.toLowerCase().includes(text)) : data.products;
  }, [data.products, query]);

  const onSaved = (productId, pack) => setData((current) => ({
    ...current,
    products: current.products.map((product) => product.product_id === productId
      ? { ...product, pack: pack ? { pack_size: pack.pack_size, pack_unit_label: pack.pack_unit_label } : null }
      : product)
  }));

  return (
    <Layout>
      <div className="max-w-3xl mx-auto">
        <div className="mb-3"><BackToSettings /></div>
        <h1 className="text-2xl font-bold text-gray-900">ขนาดลังตอนรับของ</h1>
        <p className="mt-1 text-sm text-gray-500">สโตร์นับรับของเป็นลังได้ สต็อกยังเป็นหน่วยเดิม</p>
        <div className="mt-4 flex flex-col gap-2 sm:flex-row">
          <select aria-label="กลุ่มสินค้า" value={groupId} onChange={(event) => setGroupId(event.target.value)}
            className="rounded-lg border border-gray-300 px-3 py-2">
            <option value="">ทุกกลุ่มสโตร์</option>
            {data.groups.map((group) => <option key={group.id} value={group.id}>{group.name} · {group.source_department_name}</option>)}
          </select>
          <input type="search" aria-label="ค้นหาสินค้า" placeholder="ค้นหาสินค้า" value={query}
            onChange={(event) => setQuery(event.target.value)} className="flex-1 rounded-lg border border-gray-300 px-3 py-2" />
        </div>
        {error && <p role="alert" className="mt-4 text-sm text-red-600">{error}</p>}
        {loading ? <p className="mt-6 text-sm text-gray-500">กำลังโหลด</p> : (
          <ul className="mt-4">
            {products.map((product) => <PackRow key={product.product_id} product={product} showGroup={!groupId} onSaved={onSaved} />)}
            {!products.length && <li className="py-6 text-center text-sm text-gray-500">ไม่พบสินค้า</li>}
          </ul>
        )}
      </div>
    </Layout>
  );
};
