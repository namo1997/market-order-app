import { useEffect, useState } from 'react';
import { THEME_KEY, nextTheme, readTheme, themeAttr } from './payables-logic';

// ธีมของหน้าวางบิล (เจ้าของ 16 ธ.ค. 2569 "ขอปุ่มโหมดมืดสว่างด้วย") ใช้ร่วมกัน: หน้ามือถือ หน้าคอม หน้า PIN และหน้าผูก LINE
// อ่านค่าตอนสร้าง state (ครั้งแรกที่วาด) จึงไม่กระพริบเป็นธีมผิดก่อน · เก็บไม่ได้/อ่านไม่ได้ = ตามเครื่อง เงียบๆ
const loadTheme = () => { try { return readTheme(window.localStorage.getItem(THEME_KEY)); } catch { return 'auto'; } };
const saveTheme = theme => { try { window.localStorage.setItem(THEME_KEY, theme); } catch { /* เปลี่ยนได้ในหน้านี้ แค่ไม่จำ */ } };

// คืน [theme, เปลี่ยนเป็นค่าถัดไป, ค่าที่ใส่ใน data-theme ของกล่อง .solao] · เปิดหลายแท็บ: เปลี่ยนแท็บหนึ่ง อีกแท็บตามด้วย (event storage)
export function usePayablesTheme() {
  const [theme, setTheme] = useState(loadTheme);
  useEffect(() => {
    const sync = event => { if (event.key === THEME_KEY || event.key === null) setTheme(loadTheme()); };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);
  const cycle = () => setTheme(current => { const next = nextTheme(current); saveTheme(next); return next; });
  return [theme, cycle, themeAttr(theme)];
}
