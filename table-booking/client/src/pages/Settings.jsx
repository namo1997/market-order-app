import React, { useCallback, useEffect, useState } from 'react';
import { api, openSession, session } from '../api.js';
import { useToast } from '../hooks.js';
import { navigate } from '../router.js';
import { PinLogin } from './Staff.jsx';
import { PictureSettings, ShopInfoSettings } from './ShopSettings.jsx';
import { DayTab, RoundsTab, RulesTab, TablesTab } from './SettingsTabs.jsx';
import { Back } from '../components/Icons.jsx';

const TABS = [
  { id: 'day', t: 'รายวัน' },
  { id: 'rounds', t: 'รอบเวลา' },
  { id: 'rules', t: 'กติกา' },
  { id: 'tables', t: 'โต๊ะ' },
  { id: 'shop', t: 'ร้าน' }
];

// Staff open their own branch; the owner (admin PIN) can switch branches and set staff PINs.
export default function Settings() {
  const [auth, setAuth] = useState(session.get());
  const [list, setList] = useState(null);
  const [pick, setPick] = useState(localStorage.getItem('tb_branch') || 'KK');
  const [tab, setTab] = useState(() => sessionStorage.getItem('tb_settings_tab') || 'day');
  const [pin, setPin] = useState('');
  const [toast, showToast] = useToast();

  const load = useCallback(async () => {
    try { setList(await api('GET', '/api/admin/branches')); } catch (e) {
      if (e.status === 401 || e.status === 403) { session.clear(); setAuth(null); } else showToast(e.message, true);
    }
  }, [showToast]);
  useEffect(() => { if (auth) load(); }, [auth, load]);
  const [checked, setChecked] = useState(Boolean(session.get()));
  useEffect(() => { if (!auth) openSession().then((s) => { if (s) setAuth(s); setChecked(true); }); }, [auth]);
  useEffect(() => { sessionStorage.setItem('tb_settings_tab', tab); }, [tab]);

  if (!auth && !checked) return <main className="screen" />;
  if (!auth) return <PinLogin title="ตั้งค่าจอง" onDone={() => setAuth(session.get())} />;
  const isAdmin = auth.role === 'admin';
  const code = isAdmin ? pick : auth.branch;
  const b = list?.find((x) => x.code === code);

  const save = async (fn, ok = 'บันทึกแล้ว') => {
    try { await fn(); showToast(ok); } catch (e) { showToast(e.message, true); }
    await load();
  };

  return (
    <main className="screen settings">
      {toast && <div className={`toast${toast.bad ? ' bad' : ''}`} role="status">{toast.text}</div>}
      <div className="bar appbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
          <button type="button" className="icon-btn" aria-label="กลับคิวจอง" style={{ marginLeft: -10 }} onClick={() => navigate('/staff')}><Back /></button>
          <h1>ตั้งค่า</h1>
        </div>
        {isAdmin ? (
          <div className="seg">
            {(list || []).map((x) => <button key={x.code} type="button" aria-pressed={x.code === code} onClick={() => { setPick(x.code); localStorage.setItem('tb_branch', x.code); }}>{x.name}</button>)}
          </div>
        ) : <b className="branch-tag">{b?.name || ''}</b>}
      </div>
      <nav className="tabs" aria-label="หมวดตั้งค่า">
        {TABS.map((t) => <button key={t.id} type="button" aria-pressed={tab === t.id} onClick={() => setTab(t.id)}>{t.t}</button>)}
      </nav>
      {!b ? <div className="empty">…</div> : (
        <div style={{ paddingBottom: 48 }}>
          {tab === 'day' && <DayTab key={code} b={b} code={code} showToast={showToast} reload={load} />}
          {tab === 'rounds' && <RoundsTab b={b} code={code} save={save} />}
          {tab === 'rules' && <RulesTab key={code} b={b} code={code} save={save} showToast={showToast} />}
          {tab === 'tables' && <TablesTab key={code} b={b} code={code} save={save} />}
          {tab === 'shop' && (
            <>
              <PictureSettings b={b} code={code} reload={load} showToast={showToast} />
              <ShopInfoSettings key={code} b={b} code={code} save={save} />
              {isAdmin && !auth.open && (
                <>
                  <div className="sec-h">PIN พนักงาน {b.name} <small>{b.hasStaffPin ? 'ตั้งแล้ว' : 'ยังไม่ตั้ง'}</small></div>
                  <div className="add-row">
                    <input type="password" inputMode="numeric" autoComplete="new-password" maxLength={8} placeholder="4–8 หลัก" value={pin}
                      onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} aria-label="PIN ใหม่" />
                    <button type="button" className="chip" disabled={pin.length < 4} onClick={() => { save(() => api('PUT', `/api/admin/branches/${code}/pin`, { pin }), 'เปลี่ยน PIN แล้ว'); setPin(''); }}>ตั้ง PIN</button>
                  </div>
                </>
              )}
              {!auth.open && (
                <div style={{ padding: '28px 20px 0' }}>
                  <button type="button" className="text-btn" style={{ color: 'var(--muted)' }} onClick={() => { session.clear(); setAuth(null); }}>ออกจากระบบ</button>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </main>
  );
}
