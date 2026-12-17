import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { RECEIVING_LINK_TEXT, receivingSupplierPath, initialSupplierQuery } from '../receiving/receiving-supplier-links';
import { Layout } from '../../../components/layout/Layout';
import { BackToSettings } from '../../../components/common/BackToSettings';
import { masterAPI } from '../../../api/master';
import { Icon, SearchBox, SupplierDialog } from './SupplierUI';
import { SupplierProducts } from './SupplierProducts';

const THAI_BANK_OPTIONS = [
  { code: 'KBANK', name: 'กสิกรไทย (KBank)', accountLength: '10', usersMillions: 23.9 },
  { code: 'SCB', name: 'ไทยพาณิชย์ (SCB)', accountLength: '10', usersMillions: 18.1 },
  { code: 'KTB', name: 'กรุงไทย (Krungthai)', accountLength: '10', usersMillions: 17.8 },
  { code: 'BBL', name: 'กรุงเทพ (Bangkok Bank)', accountLength: '10', usersMillions: 14.0 },
  { code: 'BAY', name: 'กรุงศรีอยุธยา (Krungsri)', accountLength: '10', usersMillions: null },
  { code: 'TTB', name: 'ทหารไทยธนชาต (ttb)', accountLength: '10', usersMillions: null },
  { code: 'GSB', name: 'ออมสิน (GSB)', accountLength: '10-12', usersMillions: null },
  { code: 'BAAC', name: 'ธ.ก.ส. (BAAC)', accountLength: '10-12', usersMillions: null },
  { code: 'UOB', name: 'ยูโอบี (UOB)', accountLength: '10', usersMillions: null },
  { code: 'CIMBT', name: 'ซีไอเอ็มบี ไทย (CIMB Thai)', accountLength: '10', usersMillions: null },
  { code: 'KKP', name: 'เกียรตินาคินภัทร (KKP)', accountLength: '10', usersMillions: null },
  { code: 'LH', name: 'แลนด์ แอนด์ เฮ้าส์ (LH Bank)', accountLength: '10', usersMillions: null },
  { code: 'ICBC', name: 'ไอซีบีซี ไทย (ICBC)', accountLength: '10', usersMillions: null }
].sort((a, b) => {
  const aScore = Number.isFinite(a.usersMillions) ? a.usersMillions : -1;
  const bScore = Number.isFinite(b.usersMillions) ? b.usersMillions : -1;
  if (aScore !== bScore) return bScore - aScore;
  return String(a.name || '').localeCompare(String(b.name || ''), 'th');
});

const hasBank = (row) => Boolean(Number(row.has_bank_account));

function SupplierEditor({ supplier, onClose, onSaved }) {
  const [initial] = useState(() => ({
    name: supplier.name || '',
    code: supplier.code || '',
    contact_person: supplier.contact_person || '',
    phone: supplier.phone || '',
    address: supplier.address || '',
    line_id: supplier.line_id || '',
    has_bank_account: hasBank(supplier),
    bank_name: supplier.bank_name || '',
    account_number: supplier.account_number || '',
    account_name: supplier.account_name || ''
  }));
  const [formData, setFormData] = useState(initial);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const bank = THAI_BANK_OPTIONS.find((option) => option.name === formData.bank_name);
  const dirty = Object.keys(initial).some((key) => formData[key] !== initial[key]);

  const close = () => {
    if (!busy && (!dirty || confirm('ปิดโดยไม่บันทึกการเปลี่ยนแปลงใช่ไหม?'))) onClose();
  };

  const change = (key, value) => {
    setFormData((prev) => ({ ...prev, [key]: value }));
    setError('');
  };

  const field = (key, label, props = {}) => (
    <label className="block min-w-0 text-sm font-medium text-slate-700">
      {label}{props.required && <span className="text-red-600"> *</span>}
      <input {...props} value={formData[key]} onChange={(event) => change(key, event.target.value)}
        className="mt-1 h-11 w-full rounded-lg border border-slate-300 px-3 font-normal placeholder:text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100" />
    </label>
  );

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (busy) return;
    if (!formData.name.trim()) return setError('กรุณากรอกชื่อซัพพลายเออร์');
    if (formData.has_bank_account) {
      if (!bank) return setError('กรุณาเลือกธนาคาร');
      const digits = formData.account_number.replace(/\D/g, '');
      if (digits.length < 10 || digits.length > (bank.accountLength === '10' ? 10 : 12)) {
        return setError(`เลขบัญชีต้องมี ${bank.accountLength} หลัก`);
      }
      if (!formData.account_name.trim()) return setError('กรุณากรอกชื่อบัญชี');
    }
    setBusy('save');
    try {
      const payload = formData.has_bank_account
        ? formData
        : { ...formData, bank_name: '', account_number: '', account_name: '' };
      if (supplier.id) await masterAPI.updateSupplierMaster(supplier.id, payload);
      else await masterAPI.createSupplierMaster(payload);
      onSaved(`บันทึก “${formData.name}” แล้ว`);
    } catch {
      setError('บันทึกไม่สำเร็จ กรุณาตรวจสอบข้อมูลแล้วลองอีกครั้ง');
      setBusy('');
    }
  };

  const handleDelete = async () => {
    if (!confirm(`ต้องการลบซัพพลายเออร์ “${supplier.name}” ใช่ไหม?`)) return;
    setBusy('delete');
    try {
      await masterAPI.deleteSupplierMaster(supplier.id);
      onSaved(`ลบ “${supplier.name}” แล้ว`);
    } catch {
      setError('ลบซัพพลายเออร์ไม่สำเร็จ กรุณาลองอีกครั้ง');
      setBusy('');
    }
  };

  return (
    <SupplierDialog title={supplier.id ? 'แก้ไขซัพพลายเออร์' : 'เพิ่มซัพพลายเออร์'} onClose={close}>
      <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col sm:flex-auto">
        <div className="flex-1 overflow-y-auto p-4 sm:p-6">
          <fieldset disabled={!!busy} className="min-w-0 space-y-5">
            <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
              {field('name', 'ชื่อซัพพลายเออร์', { required: true, maxLength: 255 })}
              {field('code', 'รหัส', { placeholder: supplier.id ? 'ใช้รหัสเดิม' : 'สร้างให้อัตโนมัติ', maxLength: 50 })}
            </div>
            <div className="grid gap-3 border-t pt-4 sm:grid-cols-3">
              <h3 className="font-semibold sm:col-span-3">ข้อมูลติดต่อ</h3>
              {field('contact_person', 'ผู้ติดต่อ')}
              {field('phone', 'เบอร์โทร', { type: 'tel' })}
              {field('line_id', 'LINE ID')}
              <label className="text-sm font-medium text-slate-700 sm:col-span-3">
                ที่อยู่
                <textarea rows={2} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 font-normal focus:outline-blue-500"
                  value={formData.address} onChange={(event) => change('address', event.target.value)} />
              </label>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
              <label className="flex cursor-pointer items-center gap-3 font-medium">
                <input type="checkbox" checked={formData.has_bank_account} className="h-5 w-5 accent-blue-600"
                  onChange={(event) => change('has_bank_account', event.target.checked)} />
                ระบุบัญชีธนาคารสำหรับโอนเงิน
              </label>
              {formData.has_bank_account ? (
                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  <label className="min-w-0 text-sm font-medium sm:col-span-2">
                    ธนาคาร <span className="text-red-600">*</span>
                    <select required className="mt-1 block h-11 w-full rounded-lg border border-slate-300 bg-white px-3"
                      value={formData.bank_name} onChange={(event) => change('bank_name', event.target.value)}>
                      <option value="">เลือกธนาคาร</option>
                      {THAI_BANK_OPTIONS.map((option) => (
                        <option key={option.code} value={option.name}>{option.name}</option>
                      ))}
                    </select>
                  </label>
                  {field('account_number', 'เลขบัญชี', { required: true, inputMode: 'numeric', placeholder: `ตัวเลข ${bank?.accountLength || '10-12'} หลัก` })}
                  {field('account_name', 'ชื่อบัญชี', { required: true })}
                </div>
              ) : initial.has_bank_account && (
                <p className="mt-2 text-sm text-amber-800">เมื่อบันทึก ระบบจะลบข้อมูลบัญชีเดิม</p>
              )}
            </div>
          </fieldset>
        </div>
        {error && <p role="alert" className="bg-red-50 px-4 py-2 text-sm text-red-700">{error}</p>}
        <div className="flex items-center justify-end gap-2 border-t p-3 text-sm font-medium sm:px-6">
          {supplier.id && (
            <button type="button" disabled={!!busy} onClick={handleDelete} aria-label="ลบซัพพลายเออร์"
              className="mr-auto flex h-11 items-center gap-1.5 rounded-lg px-2 text-red-600 hover:bg-red-50">
              <Icon name="trash" /> {busy === 'delete' ? 'กำลังลบ…' : 'ลบ'}<span className="hidden sm:inline">ซัพพลายเออร์</span>
            </button>
          )}
          <button type="button" onClick={close} disabled={!!busy} className="h-11 rounded-lg border px-4 hover:bg-slate-50">ยกเลิก</button>
          <button disabled={!!busy} className="h-11 rounded-lg bg-blue-600 px-5 text-white hover:bg-blue-700 disabled:opacity-60">
            {busy === 'save' ? 'กำลังบันทึก…' : 'บันทึก'}
          </button>
        </div>
      </form>
    </SupplierDialog>
  );
}

const columns = 'md:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)_124px_184px] lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)_minmax(0,1fr)_132px_190px]';

function SupplierRow({ row, onEdit, onProducts }) {
  const phone = row.phone?.trim();
  return (
    <li className={`grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-2 px-4 py-4 text-sm hover:bg-blue-50/40 md:py-3 lg:px-6 ${columns}`}>
      <button onClick={onEdit} className="flex min-w-0 items-center gap-3 text-left hover:text-blue-700">
        <span className="hidden h-10 w-10 shrink-0 place-items-center rounded-xl bg-indigo-50 text-indigo-600 sm:grid">
          <Icon name="store" className="h-5 w-5" />
        </span>
        <span className="min-w-0 [overflow-wrap:anywhere]">
          <span className="block text-base font-semibold">{row.name}</span>
          <span className="text-xs text-slate-500">{row.code}</span>
        </span>
      </button>
      <div className="col-span-2 flex min-w-0 flex-wrap gap-x-4 gap-y-1 text-slate-700 [overflow-wrap:anywhere] md:col-span-1 md:block">
        <p>{row.contact_person || <span className="hidden text-slate-400 lg:block">—</span>}</p>
        <div className="lg:hidden">{phone && <PhoneLink phone={phone} label={row.phone} />}</div>
        {row.line_id && <p className="text-slate-500 md:text-xs">LINE · {row.line_id}</p>}
      </div>
      <div className="hidden min-w-0 lg:block">
        {phone ? <PhoneLink phone={phone} label={row.phone} /> : <span className="text-slate-400">—</span>}
      </div>
      <div className="col-start-2 row-start-1 justify-self-end md:col-auto md:row-auto md:justify-self-start">
        {hasBank(row) ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-800">
            <Icon name="check" className="h-3.5 w-3.5" /> มีบัญชี
          </span>
        ) : (
          <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs text-slate-600">ยังไม่ระบุบัญชี</span>
        )}
      </div>
      <div className="col-span-2 flex flex-wrap items-center justify-end gap-2 md:col-span-1">
        <Link to={receivingSupplierPath('master', row.id)}
          aria-label={`${RECEIVING_LINK_TEXT} ${row.name}`}
          className="inline-flex min-h-[44px] min-w-[44px] items-center text-xs font-medium text-blue-700 hover:underline md:order-last md:-my-2 md:w-full md:justify-center">
          {RECEIVING_LINK_TEXT}
        </Link>
        <button aria-label={`จัดการสินค้า ${row.name}`} onClick={onProducts}
          className="flex h-10 flex-1 items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-3 font-medium text-slate-700 hover:border-blue-300 hover:text-blue-700 md:flex-none">
          <Icon name="box" /> สินค้า
        </button>
        <button aria-label={`แก้ไข ${row.name}`} onClick={onEdit}
          className="flex h-10 flex-1 items-center justify-center gap-2 rounded-lg bg-blue-50 px-3 font-medium text-blue-700 hover:bg-blue-100 md:flex-none">
          <Icon name="edit" /> แก้ไข
        </button>
      </div>
    </li>
  );
}

function PhoneLink({ phone, label }) {
  if (!/^\+?[\d ()-]+$/.test(phone)) return <span className="[overflow-wrap:anywhere]">{label}</span>;
  return (
    <a href={`tel:${phone.replace(/[^\d+]/g, '')}`} className="inline-flex max-w-full items-center gap-1.5 text-blue-700 hover:underline [overflow-wrap:anywhere]">
      <Icon name="phone" className="h-4 w-4 shrink-0" />{label}
    </a>
  );
}

export const SupplierMasterManagement = () => {
  const [suppliers, setSuppliers] = useState([]);
  const location = useLocation();
  const [search, setSearch] = useState(() => initialSupplierQuery(location.search));
  const [filter, setFilter] = useState('all');
  const [editing, setEditing] = useState(null);
  const [productSupplier, setProductSupplier] = useState(null);
  const [notice, setNotice] = useState('');
  const [status, setStatus] = useState('loading');
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let active = true;
    masterAPI.getSupplierMasters().then((rows) => {
      if (!active) return;
      setSuppliers([...rows].sort((a, b) => a.name.localeCompare(b.name, 'th')));
      setStatus('ready');
    }).catch(() => {
      if (active) setStatus('error');
    });
    return () => { active = false; };
  }, [revision]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 3500);
    return () => clearTimeout(timer);
  }, [notice]);

  const reload = () => {
    setStatus('loading');
    setRevision((prev) => prev + 1);
  };

  const matches = useMemo(() => {
    const term = search.trim().toLowerCase();
    const digits = /^[+\d ()-]+$/.test(term) ? term.replace(/\D/g, '') : '';
    return suppliers.filter((row) => !term ||
      [row.name, row.code, row.contact_person, row.phone, row.line_id, row.address].join(' ').toLowerCase().includes(term) ||
      (digits && row.phone?.replace(/\D/g, '').includes(digits)));
  }, [suppliers, search]);
  const withBank = matches.filter(hasBank).length;
  const rows = filter === 'all' ? matches : matches.filter((row) => hasBank(row) === (filter === 'bank'));
  const filters = [
    ['all', 'ทั้งหมด', matches.length],
    ['bank', 'มีบัญชี', withBank],
    ['missing', 'ยังไม่ระบุบัญชี', matches.length - withBank],
  ];

  return (
    <Layout mainClassName="!max-w-7xl !px-3 sm:!px-6 !pt-4 text-slate-900">
      <BackToSettings className="!border-0 !px-0 !text-slate-500" />
      <div className="mb-5 mt-2 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold sm:text-2xl">จัดการซัพพลายเออร์</h1>
          {status === 'ready' && <p className="mt-1 text-sm text-slate-500">ซัพพลายเออร์ทั้งหมด {suppliers.length} ราย</p>}
        </div>
        <button onClick={() => setEditing({})} aria-label="เพิ่มซัพพลายเออร์"
          className="flex h-11 items-center gap-2 rounded-xl bg-blue-600 px-4 text-sm font-semibold text-white shadow-sm hover:bg-blue-700">
          <Icon name="plus" className="h-5 w-5" />เพิ่ม<span className="-ml-2 hidden sm:inline">ซัพพลายเออร์</span>
        </button>
      </div>
      <section aria-label="รายชื่อซัพพลายเออร์" className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="sticky top-0 z-10 rounded-t-2xl border-b bg-white">
          <div className="flex flex-col gap-3 p-3 sm:p-4 lg:flex-row lg:items-center lg:gap-6 lg:px-6">
            <SearchBox label="ค้นหาซัพพลายเออร์" placeholder="ค้นหาชื่อ รหัส ผู้ติดต่อ เบอร์โทร หรือ LINE" value={search} onChange={setSearch} />
            <div role="group" aria-label="กรองตามบัญชีธนาคาร" className="flex rounded-xl bg-slate-100 p-1">
              {filters.map(([key, label, count]) => (
                <button key={key} aria-pressed={key === filter} onClick={() => setFilter(key)}
                  className={`flex min-h-9 flex-auto items-center justify-center gap-1 rounded-lg px-1 text-xs font-medium sm:gap-2 sm:px-4 sm:text-sm ${key === filter ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600 hover:text-blue-700'}`}>
                  {label} <span className="tabular-nums">{status === 'ready' ? count : '–'}</span>
                </button>
              ))}
            </div>
          </div>
          <div className={`hidden items-center gap-3 bg-slate-50 px-4 py-3 text-sm font-medium text-slate-600 md:grid lg:px-6 ${columns}`}>
            <span>ซัพพลายเออร์ / รหัส</span><span>ผู้ติดต่อ / LINE</span><span className="hidden lg:block">เบอร์โทร</span>
            <span>บัญชีธนาคาร</span><span className="text-center">จัดการ</span>
          </div>
        </div>
        {status === 'ready' && rows.length ? (
          <ul className="divide-y divide-slate-100">
            {rows.map((row) => <SupplierRow key={row.id} row={row} onEdit={() => setEditing(row)} onProducts={() => setProductSupplier(row)} />)}
          </ul>
        ) : (
          <div role="status" className="space-y-3 px-4 py-16 text-center text-sm text-slate-600">
            <Icon name="store" className="mx-auto h-9 w-9 text-slate-400" />
            {status === 'loading' ? 'กำลังโหลดซัพพลายเออร์…' : status === 'error' ? (
              <><p>โหลดรายชื่อไม่สำเร็จ</p><button className="text-blue-700" onClick={reload}>ลองอีกครั้ง</button></>
            ) : suppliers.length ? (
              <><p>ไม่พบซัพพลายเออร์ที่ตรงกับเงื่อนไข</p>
                <button className="text-blue-700" onClick={() => { setFilter('all'); setSearch(''); }}>ล้างการค้นหาและตัวกรอง</button></>
            ) : <p>ยังไม่มีซัพพลายเออร์ กด “เพิ่ม” เพื่อเริ่มต้น</p>}
          </div>
        )}
      </section>
      {notice && <div role="status" className="fixed inset-x-4 bottom-6 z-20 mx-auto w-fit max-w-[90vw] rounded-xl bg-slate-900 px-5 py-3 text-sm text-white shadow-lg [overflow-wrap:anywhere]">{notice}</div>}
      {editing && <SupplierEditor supplier={editing} onClose={() => setEditing(null)}
        onSaved={(message) => { setEditing(null); setNotice(message); reload(); }} />}
      {productSupplier && <SupplierProducts supplier={productSupplier} onClose={() => setProductSupplier(null)} />}
    </Layout>
  );
};
