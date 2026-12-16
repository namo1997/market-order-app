import { Icon } from '../../design';
import { THEME_LABEL, readTheme, themeButtonLabel } from './payables-logic';

// ปุ่มธีมของหน้าวางบิล (เจ้าของ 16 ธ.ค. 2569 "ขอปุ่มโหมดมืดสว่างด้วย") · ค่าและการจำอยู่ที่ use-payables-theme.js
// ปุ่มเล็กบนหัวหน้า: ไอคอน + ค่าปัจจุบัน (สว่าง/มืด/ตามเครื่อง) · แตะ = ค่าถัดไป · ชื่อปุ่มบอกทั้งค่าปัจจุบันและค่าถัดไป
export function ThemeButton({ theme, onChange, className = '' }) {
  return <button type="button" className={`pb-theme ${className}`} data-theme-choice={theme} aria-label={themeButtonLabel(theme)} title={themeButtonLabel(theme)} onClick={onChange}>
    <Icon name="theme" size={20} /><span>{THEME_LABEL[readTheme(theme)]}</span>
  </button>;
}
