import { useEffect, useMemo, useState } from 'react';
import { Layout } from '../../../components/layout/Layout';
import { BackToSettings } from '../../../components/common/BackToSettings';
import { purchasePacksAPI } from '../../../api/purchase-packs';

// ขนาดบรรจุตอนซื้อ (ลัง/แพ็ค) ของสินค้าที่เก็บในสโตร์ (2026-12-09)
// ใช้ตอนนับรับของ: กรอก "2 ลัง + 3" แล้วระบบคิดเป็นหน่วยฐาน สต็อกยังเก็บเป็นหน่วยฐานเสมอ
// มือถือ: ชื่อเต็มบรรทัด แล้วช่องลังอยู่บรรทัดล่าง · จอกว้าง: บรรทัดเดียว; ชื่อกลุ่มแสดงเฉพาะตอนดูทุกกลุ่ม
const PackRow = ({ product, showGroup, onSaved }) => {
  const [size, setSize] = useState(product.pack ? String(product.pack.pack_size) : '');
  const [label, setLabel] = useState(product.pack?.pack_unit_label || 'ลัง');
  const [state, setState] = useState('');
  const dirty = size !== (product.pack ? String(product.pack.pack_size) : '') || (size !== '' && label !== (product.pack?.pack_unit_label || 'ลัง'));
  const save = async () => {
    setState('saving');
    try {
      const response = await purchasePacksAPI.save(product.product_id, size === '' ? null : size, label.trim() || 'ลัง');
      onSaved(product.product_id, response?.data || null);
      setState('saved');
    } catch (error) {
      setState(error?.response?.data?.message || 'บันทึกไม่สำเร็จ');
    }
  };
  return (
    <li className="border-b border-gray-100 py-3 sm:flex sm:items-center sm:gap-3">
      <div className="min-w-0 sm:flex-1">
        <p className="font-medium text-gray-900">{product.name}</p>
        {showGroup && <p className="text-xs text-gray-500">{product.group_names}</p>}
      </div>
      <div className="mt-2 flex items-center gap-2 sm:mt-0">
        <label className="flex flex-1 items-center gap-1 text-sm text-gray-700 sm:flex-none">
          1
          <input aria-label={`ชื่อหน่วยบรรจุ ${product.name}`} value={label} maxLength={30}
            onChange={(event) => { setLabel(event.target.value); setState(''); }}
            className="w-16 rounded-lg border border-gray-300 px-2 py-2 text-center" />
          =
          <input aria-label={`จำนวนต่อ${label || 'ลัง'} ${product.name}`} inputMode="decimal" value={size} placeholder="ไม่ใช้"
            onChange={(event) => { setSize(event.target.value.trim()); setState(''); }}
            className="w-20 min-w-0 flex-1 rounded-lg border border-gray-300 px-2 py-2 text-right sm:flex-none" />
          <span className="whitespace-nowrap">{product.unit_name || 'หน่วย'}</span>
        </label>
        <button type="button" disabled={!dirty || state === 'saving'} onClick={save}
          className="shrink-0 rounded-lg bg-blue-600 px-4 py-2 text-sm text-white disabled:bg-gray-200 disabled:text-gray-500">
          {state === 'saving' ? 'กำลังบันทึก' : 'บันทึก'}
        </button>
      </div>
      {state && state !== 'saving' && (
        <p role="status" className={`mt-1 text-xs sm:mt-0 ${state === 'saved' ? 'text-emerald-700' : 'text-red-600'}`}>
          {state === 'saved' ? 'บันทึกแล้ว' : state}
        </p>
      )}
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
