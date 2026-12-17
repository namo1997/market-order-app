import { multiplierDirectionWarning, multiplierSentence } from '../../../utils/unit-multiplier';
import { useState, useEffect } from 'react';
import { masterAPI } from '../../../api/master';
import { productsAPI } from '../../../api/products';
import { Icon, SearchBox, SupplierDialog } from './SupplierUI';

const getProductGroupIds = (product) => {
  const list = Array.isArray(product?.product_group_ids) && product.product_group_ids.length > 0
    ? product.product_group_ids
    : Array.isArray(product?.supplier_ids) && product.supplier_ids.length > 0
      ? product.supplier_ids
      : [product?.product_group_id ?? product?.supplier_id];

  return Array.from(
    new Set(
      (list || [])
        .map((id) => Number(id))
        .filter((id) => Number.isFinite(id) && id > 0)
    )
  );
};

const extractProducts = (response) => {
  if (Array.isArray(response?.data)) return response.data;
  if (Array.isArray(response)) return response;
  return [];
};

const matchesProduct = (product, search) =>
  [product.name, product.code, product.barcode, product.qr_code, product.unit_name, product.unit_abbr]
    .join(' ').toLowerCase().includes(search.trim().toLowerCase());

const supplierIds = (product) => [
  ...(Array.isArray(product.supplier_master_ids) ? product.supplier_master_ids : []),
  product.supplier_master_id
].map(Number).filter((id) => id > 0);

function AssignProducts({ targetSupplier, onClose, onAssigned }) {
  const [productGroups, setProductGroups] = useState([]);
  const [products, setProducts] = useState([]);
  const [productsLoading, setProductsLoading] = useState(true);
  const [productSaving, setProductSaving] = useState(false);
  const [productSearch, setProductSearch] = useState('');
  const [selectedGroupId, setSelectedGroupId] = useState('');
  const [selectedProductIds, setSelectedProductIds] = useState(new Set());
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.all([productsAPI.getProducts(), masterAPI.getProductGroups()])
      .then(([response, groups]) => {
        if (!active) return;
        setProducts(extractProducts(response));
        setProductGroups(groups);
      })
      .catch(() => { if (active) setFailed(true); })
      .finally(() => { if (active) setProductsLoading(false); });
    return () => { active = false; };
  }, []);

  const toggleProductSelection = (productId) => {
    setSelectedProductIds((prev) => {
      const next = new Set(prev);
      if (next.has(productId)) {
        next.delete(productId);
      } else {
        next.add(productId);
      }
      return next;
    });
  };

  const alreadyAssigned = (product) => supplierIds(product).includes(Number(targetSupplier.id));
  const filteredProducts = products.filter((product) =>
    (!selectedGroupId || getProductGroupIds(product).includes(Number(selectedGroupId))) &&
    matchesProduct(product, productSearch)
  );
  const selectedProducts = products.filter((product) => selectedProductIds.has(product.id));
  const moving = selectedProducts.filter((product) => supplierIds(product).length).length;
  const close = () => {
    if (!productSaving && (!selectedProducts.length || confirm('ยกเลิกการเลือกสินค้าทั้งหมดใช่ไหม?'))) onClose();
  };

  const handleSelectAll = () => {
    const next = new Set();
    filteredProducts.forEach((product) => {
      if (alreadyAssigned(product)) return;
      next.add(product.id);
    });
    setSelectedProductIds(next);
  };

  const handleSelectUnassigned = () => {
    const next = new Set();
    filteredProducts.forEach((product) => {
      if (!supplierIds(product).length) {
        next.add(product.id);
      }
    });
    setSelectedProductIds(next);
  };

  const handleAssignProducts = async () => {
    if (productSaving || !selectedProducts.length) return;
    if (moving && !confirm(`ยืนยันย้ายสินค้า ${moving} รายการจากซัพพลายเออร์เดิมมายัง “${targetSupplier.name}” ใช่ไหม?\nระบบจะยกเลิกการผูกกับผู้ขายเดิมทุกรายและล้างหน่วยซื้อที่ตั้งไว้กับผู้ขายเดิม`)) return;
    setProductSaving(true);
    try {
      const results = await Promise.allSettled(
        selectedProducts.map((product) => {
          const productGroupIds = getProductGroupIds(product);
          return productsAPI.updateProduct(product.id, {
            name: product.name,
            code: product.code,
            default_price: product.default_price,
            unit_id: product.unit_id,
            supplier_id: productGroupIds[0] || null,
            product_group_id: productGroupIds[0] || null,
            supplier_ids: productGroupIds,
            product_group_ids: productGroupIds,
            supplier_master_id: targetSupplier.id,
            is_countable: product.is_countable
          });
        })
      );

      const successCount = results.filter((row) => row.status === 'fulfilled').length;
      const failedCount = results.length - successCount;

      onAssigned(`เพิ่มสินค้าแล้ว ${successCount} รายการ` + (failedCount ? ` • ไม่สำเร็จ ${failedCount} รายการ` : ''));
    } catch (error) {
      console.error('Error assigning products to supplier master:', error);
      alert('เพิ่มสินค้าเข้า ซัพพลายเออร์ไม่สำเร็จ');
    } finally {
      setProductSaving(false);
    }
  };

  return (
    <SupplierDialog title="เพิ่มสินค้า" subtitle={targetSupplier.name} onClose={close} wide>
      <div className="flex min-h-0 flex-1 flex-col sm:h-[68dvh] sm:flex-auto">
        <div className="grid gap-2 p-4 sm:grid-cols-[1fr_14rem]">
          <SearchBox label="ค้นหาสินค้า" placeholder="ชื่อ รหัส หรือบาร์โค้ด" value={productSearch} onChange={setProductSearch} />
          <select aria-label="กลุ่มสินค้า" value={selectedGroupId} onChange={(e) => setSelectedGroupId(e.target.value)}
            className="h-11 min-w-0 rounded-xl border border-slate-300 bg-white px-3">
            <option value="">ทุกกลุ่มสินค้า</option>
            {productGroups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}
          </select>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 border-b px-4 pb-2 text-sm text-blue-700">
          <button type="button" disabled={productSaving} className="py-2" onClick={handleSelectUnassigned}>เลือกเฉพาะที่ยังไม่มีผู้ขาย</button>
          <button type="button" disabled={productSaving} className="py-2" onClick={handleSelectAll}>เลือกทั้งหมดที่แสดง</button>
          <button type="button" disabled={productSaving} className="py-2 text-slate-600" onClick={() => setSelectedProductIds(new Set())}>ล้างที่เลือก</button>
        </div>
        <div className="min-h-24 flex-1 divide-y overflow-y-auto">
          {productsLoading || failed || !filteredProducts.length ? (
            <p className="p-8 text-center text-sm text-slate-500">
              {productsLoading ? 'กำลังโหลดสินค้า…' : failed ? 'โหลดข้อมูลไม่สำเร็จ กรุณาปิดแล้วลองอีกครั้ง' : 'ไม่พบสินค้า'}
            </p>
          ) : filteredProducts.map((product) => {
            const assigned = alreadyAssigned(product);
            const checked = selectedProductIds.has(product.id);
            return (
              <label key={product.id} className={`flex items-center gap-3 px-4 py-3 text-sm ${assigned ? 'text-slate-500' : checked ? 'bg-blue-50' : 'cursor-pointer hover:bg-slate-50'}`}>
                <input className="h-5 w-5 shrink-0" type="checkbox" disabled={assigned || productSaving}
                  checked={checked} onChange={() => toggleProductSelection(product.id)} />
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  <span className="block font-semibold">{product.name}</span>
                  <span className="text-xs text-slate-600">
                    {[product.code, product.unit_abbr || product.unit_name, product.barcode, product.qr_code,
                      assigned ? 'อยู่ในรายชื่อนี้แล้ว' : product.supplier_master_names || product.supplier_master_name || (supplierIds(product).length ? 'มีผู้ขายแล้ว' : 'ยังไม่มีผู้ขาย')
                    ].filter(Boolean).join(' • ')}
                  </span>
                </span>
              </label>
            );
          })}
        </div>
        <div className="border-t p-4 text-sm">
          {moving > 0 && <p className="mb-2 text-amber-800">จะย้ายจากซัพพลายเออร์เดิม {moving} รายการ</p>}
          <div className="flex items-center gap-3">
            <span className="mr-auto">เลือก {selectedProducts.length} รายการ</span>
            <button type="button" onClick={close} disabled={productSaving} className="py-2">ยกเลิก</button>
            <button onClick={handleAssignProducts} disabled={productSaving || !selectedProducts.length} className="rounded-lg bg-blue-600 px-4 py-3 text-white disabled:opacity-50">
              {productSaving ? 'กำลังบันทึก…' : 'เพิ่มสินค้า'}
            </button>
          </div>
        </div>
      </div>
    </SupplierDialog>
  );
}

export function SupplierProducts({ supplier, onClose }) {
  const [assigning, setAssigning] = useState(false);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('loading');
  const [revision, setRevision] = useState(0);
  const [message, setMessage] = useState('');
  const [units, setUnits] = useState([]);
  const [supplierProducts, setSupplierProducts] = useState([]);
  const [savingUnitProductId, setSavingUnitProductId] = useState(null);
  const [supplierUnitDrafts, setSupplierUnitDrafts] = useState({});

  useEffect(() => {
    let active = true;
    Promise.all([
      productsAPI.getProducts({ supplierMasterId: supplier.id, bypassScope: true }),
      masterAPI.getUnits()
    ]).then(([response, data]) => {
      if (!active) return;
      setSupplierProducts([...extractProducts(response)].sort((a, b) => a.name.localeCompare(b.name, 'th')));
      const list = Array.isArray(data) ? data : [];
      setUnits(
        list
          .map((unit) => ({
            id: Number(unit.id),
            name: unit.name || unit.label || '',
            abbr: unit.abbreviation || unit.abbr || ''
          }))
          .filter((unit) => Number.isFinite(unit.id) && unit.id > 0)
          .sort((a, b) => String(a.name).localeCompare(String(b.name), 'th'))
      );
      setStatus('ready');
    }).catch(() => { if (active) setStatus('error'); });
    return () => { active = false; };
  }, [supplier.id, revision]);

  const reload = () => {
    setStatus('loading');
    setRevision((prev) => prev + 1);
  };

  const close = () => {
    if (savingUnitProductId) return;
    if (Object.keys(supplierUnitDrafts).length && !confirm('ปิดโดยไม่บันทึกหน่วยซื้อที่แก้ไขใช่ไหม?')) return;
    onClose();
  };

  const getBaseUnitLabel = (product) => {
    const name = product?.unit_name || '';
    const abbr = product?.unit_abbr || '';
    if (name && abbr) return `${name} (${abbr})`;
    return name || abbr || '-';
  };

  const getDraft = (product) => supplierUnitDrafts[product.id] ?? {
    purchase_unit_id: String(product.supplier_purchase_unit_id ?? ''),
    purchase_to_base_multiplier: String(product.supplier_purchase_to_base_multiplier ?? '')
  };

  const changeDraft = (product, draft) => {
    setMessage('');
    setSupplierUnitDrafts((prev) => ({ ...prev, [product.id]: draft }));
  };

  const handleSaveSupplierUnitConfig = async (product) => {
    if (savingUnitProductId) return;
    const draft = getDraft(product);
    const purchaseUnitRaw = draft.purchase_unit_id;
    const multiplierRaw = draft.purchase_to_base_multiplier;
    const purchaseUnitId =
      purchaseUnitRaw === undefined || purchaseUnitRaw === null || purchaseUnitRaw === ''
        ? null
        : Number(purchaseUnitRaw);
    const baseUnitId = Number(product.unit_id);
    const multiplier =
      multiplierRaw === undefined || multiplierRaw === null || String(multiplierRaw).trim() === ''
        ? null
        : Number(multiplierRaw);

    if (purchaseUnitId !== null && (!Number.isFinite(purchaseUnitId) || purchaseUnitId <= 0)) {
      alert('กรุณาเลือกหน่วยซื้อที่ถูกต้อง');
      return;
    }

    if (
      purchaseUnitId !== null &&
      Number.isFinite(baseUnitId) &&
      purchaseUnitId !== baseUnitId &&
      (multiplier === null || !Number.isFinite(multiplier) || multiplier <= 0)
    ) {
      alert('กรุณากรอกตัวคูณแปลงหน่วย (> 0)');
      return;
    }

    const payload = {
      purchase_unit_id: purchaseUnitId,
      purchase_to_base_multiplier:
        purchaseUnitId === null
          ? null
          : (purchaseUnitId === baseUnitId ? 1 : multiplier)
    };

    try {
      setSavingUnitProductId(product.id);
      const response = await productsAPI.updateSupplierUnitConfig(
        product.id,
        supplier.id,
        payload
      );
      const result = response?.data || response || {};
      const savedPurchaseUnitId =
        result.purchase_unit_id === undefined || result.purchase_unit_id === null
          ? null
          : Number(result.purchase_unit_id);
      const savedMultiplier =
        result.purchase_to_base_multiplier === undefined || result.purchase_to_base_multiplier === null
          ? null
          : Number(result.purchase_to_base_multiplier);
      const savedUnit = units.find((unit) => Number(unit.id) === savedPurchaseUnitId);

      setSupplierProducts((prev) =>
        prev.map((row) => {
          if (Number(row.id) !== Number(product.id)) return row;
          return {
            ...row,
            supplier_purchase_unit_id: savedPurchaseUnitId,
            supplier_purchase_unit_name: savedUnit?.name || null,
            supplier_purchase_unit_abbr: savedUnit?.abbr || null,
            supplier_purchase_to_base_multiplier: savedMultiplier
          };
        })
      );
      setSupplierUnitDrafts((prev) => {
        const next = { ...prev };
        delete next[product.id];
        return next;
      });
      setMessage(`บันทึกหน่วยซื้อของ ${product.name} แล้ว`);
    } catch (error) {
      console.error('Error saving supplier unit conversion:', error);
      alert('บันทึกการแปลงหน่วยไม่สำเร็จ');
    } finally {
      setSavingUnitProductId(null);
    }
  };

  const filtered = supplierProducts.filter((product) => matchesProduct(product, search));
  return (
    <SupplierDialog title="สินค้าและหน่วยซื้อ" subtitle={supplier.name} onClose={close} wide>
      <div className="flex gap-2 border-b p-4">
        <SearchBox label="ค้นหาสินค้าในร้าน" placeholder="ชื่อ รหัส หรือบาร์โค้ด" value={search} onChange={setSearch} />
        <button disabled={!!savingUnitProductId || status === 'loading'} onClick={() => setAssigning(true)}
          className="flex h-11 items-center gap-1 rounded-xl bg-blue-600 px-3 text-sm text-white hover:bg-blue-700 disabled:opacity-50">
          <Icon name="plus" /> เพิ่มสินค้า
        </button>
      </div>
      {message && <p role="status" className="bg-blue-50 px-4 py-2 text-sm text-blue-800">{message}</p>}
      <div className="flex-1 divide-y overflow-y-auto sm:h-[58dvh] sm:flex-auto">
        {status === 'loading' ? <p className="p-8 text-center">กำลังโหลดสินค้า…</p> :
          status === 'error' ? <div className="p-8 text-center">โหลดสินค้าและหน่วยซื้อไม่สำเร็จ <button onClick={reload} className="text-blue-700">ลองอีกครั้ง</button></div> :
          filtered.length === 0 ? <p className="p-8 text-center text-sm text-slate-500">{search ? 'ไม่พบสินค้าที่ค้นหา' : 'ยังไม่มีสินค้า กด “เพิ่มสินค้า” เพื่อเลือกรายการ'}</p> :
          filtered.map((product) => {
            const draft = getDraft(product);
            const purchaseUnit = units.find((unit) => String(unit.id) === draft.purchase_unit_id);
            const conversion = [purchaseUnit?.name, draft.purchase_to_base_multiplier, product.unit_name || product.unit_abbr];
            const sentence = multiplierSentence(...conversion);
            const warning = multiplierDirectionWarning(...conversion);
            const needsMultiplier = draft.purchase_unit_id && Number(draft.purchase_unit_id) !== Number(product.unit_id);
            return (
              <div key={product.id} className="space-y-2 px-3 py-4 sm:px-4">
                <h3 className="font-semibold [overflow-wrap:anywhere]">{product.name}</h3>
                <p className="text-xs text-slate-600 [overflow-wrap:anywhere]">
                  {[product.code, product.barcode, 'หน่วยฐาน ' + getBaseUnitLabel(product)].filter(Boolean).join(' • ')}
                </p>
                <fieldset disabled={!!savingUnitProductId} className="grid min-w-0 grid-cols-[1fr_5rem_auto] items-end gap-2 text-sm sm:grid-cols-[1fr_9rem_auto]">
                  <label className="min-w-0">หน่วยซื้อ
                    <select className="mt-1 block h-11 w-full rounded-lg border bg-white px-2" value={draft.purchase_unit_id}
                      onChange={(event) => changeDraft(product, {
                        purchase_unit_id: event.target.value,
                        purchase_to_base_multiplier: Number(event.target.value) === Number(product.unit_id) ? '1' : ''
                      })}>
                      <option value="">ไม่ระบุ</option>
                      {units.map((unit) => <option key={unit.id} value={unit.id}>{unit.name}{unit.abbr ? ` (${unit.abbr})` : ''}</option>)}
                    </select>
                  </label>
                  <label className="min-w-0">ตัวคูณ<span className="sr-only"> 1 หน่วยซื้อ = กี่หน่วยฐาน</span>
                    <input type="number" inputMode="decimal" min="0" step="0.0001" disabled={!needsMultiplier}
                      className="mt-1 block h-11 w-full rounded-lg border px-2 disabled:bg-slate-100"
                      value={draft.purchase_to_base_multiplier}
                      onChange={(event) => changeDraft(product, { ...draft, purchase_to_base_multiplier: event.target.value })} />
                  </label>
                  <button disabled={!supplierUnitDrafts[product.id]} onClick={() => handleSaveSupplierUnitConfig(product)}
                    className="h-11 rounded-lg bg-blue-600 px-3 font-medium text-white disabled:bg-slate-100 disabled:text-slate-500">
                    {savingUnitProductId === product.id ? 'บันทึก…' : 'บันทึก'}
                  </button>
                </fieldset>
                {needsMultiplier && <p className="text-xs text-emerald-800">{sentence || 'กรอกจำนวนหน่วยฐานต่อ 1 หน่วยซื้อ'}</p>}
                {warning && <p className="text-sm text-amber-800">{warning}</p>}
              </div>
            );
          })}
      </div>
      <div className="flex items-center justify-between border-t px-4 py-3 text-sm">
        <span className="text-slate-500">{status === 'ready' && `แสดง ${filtered.length} จาก ${supplierProducts.length} รายการ`}</span>
        <button onClick={close} className="rounded-lg border px-5 py-2 hover:bg-slate-50">ปิดหน้าต่าง</button>
      </div>
      {assigning && <AssignProducts targetSupplier={supplier} onClose={() => setAssigning(false)}
        onAssigned={(result) => { setAssigning(false); setMessage(result); setSearch(''); reload(); }} />}
    </SupplierDialog>
  );
}
