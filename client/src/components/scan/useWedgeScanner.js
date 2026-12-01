import { useEffect, useRef } from 'react';
import { keyEventToDigit } from './scanCode';

// เครื่องยิงบาร์โค้ด (USB/Bluetooth) พิมพ์ตัวเลขรัว ๆ แล้วกด Enter: รับได้แม้ไม่ได้แตะช่องสแกน
// รับได้ทั้งแป้นอังกฤษและแป้นไทย (ดู scanCode.js)
// ข้ามเมื่อผู้ใช้กำลังพิมพ์ในช่องอื่น (input/textarea/select) หรือในช่องสแกนเอง (ฟอร์มจัดการแล้ว)
// onMisread (ถ้าส่งมา): เครื่องยิงส่งตัวเลขรัวแล้ว Enter แต่ไม่ครบ length (อ่านไม่ครบ) → ให้หน้าเตือนยิงใหม่
// Enter ที่ตามหลังตัวเลขรัวถูก preventDefault เสมอ ไม่ให้ไปกดปุ่มที่โฟกัสอยู่ (เช่น ยกเลิก / ส่งเกิน)
export const useWedgeScanner = ({ enabled = true, onCode, onMisread, ownInputRef, length = 12, maxGapMs = 100, minMisreadLength = 4 }) => {
  const onCodeRef = useRef(onCode);
  const onMisreadRef = useRef(onMisread);
  useEffect(() => {
    onCodeRef.current = onCode;
    onMisreadRef.current = onMisread;
  });

  useEffect(() => {
    if (!enabled) return undefined;
    let buffer = '';
    let lastAt = 0;
    const onKeyDown = (event) => {
      const target = event.target;
      if (ownInputRef?.current && target === ownInputRef.current) return;
      const tag = String(target?.tagName || '').toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return;
      const now = Date.now();
      if (now - lastAt > maxGapMs) buffer = '';
      lastAt = now;
      if (event.key === 'Enter') {
        const code = buffer;
        buffer = '';
        if (code) event.preventDefault();
        if (code.length === length) {
          onCodeRef.current?.(code);
        } else if (code.length >= minMisreadLength) {
          onMisreadRef.current?.(code);
        }
        return;
      }
      const digit = keyEventToDigit(event);
      if (digit) buffer += digit;
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enabled, ownInputRef, length, maxGapMs, minMisreadLength]);
};
