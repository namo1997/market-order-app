import { useCallback, useEffect, useRef, useState } from 'react';
import { Receiving } from './Receiving';
import { ReceivingDialog } from './ReceivingDialog';
import { PrimaryAction } from '../../design';
import { createLeaveGuard } from '../../receiving-app/leave-guard.mjs';
import { createWebBack } from './web-back-guard';

// Web route /receiving: browser Back uses the same leave guard and page Back destinations as the APK shell.
export function ReceivingWeb() {
  const [pending, setPending] = useState(null);
  const pageBack = useRef(null);
  const web = useRef(null);
  const guardRef = useRef(null);
  if (!guardRef.current) guardRef.current = createLeaveGuard({ onPrompt: setPending, onLeave: action => action.back() });
  const guard = guardRef.current;
  const onDirtyChange = useCallback(value => guard.setDirty(value), [guard]);
  const onBackActionChange = useCallback((value, previous) => {
    if (value || !previous || pageBack.current === previous) pageBack.current = value;
    web.current?.want(pageBack.current);
  }, []);
  useEffect(() => {
    web.current = createWebBack(window, () => {
      const dialog = [...(document.querySelectorAll?.('dialog[open]') || [])].at(-1);
      // A dialog marked rc-back-dismiss owns Back even over unsaved input (e.g. count warning, this prompt).
      if (dialog && (!guard.isDirty() || dialog.classList?.contains('rc-back-dismiss'))) { dialog.dispatchEvent(new Event('cancel', { cancelable: true })); return; }
      const page = pageBack.current;
      if (page && !page.blocked) void guard.request({ type: 'back', back: page.back });
    });
    web.current.want(pageBack.current);
    return () => { web.current.dispose(); web.current = null; };
  }, [guard]);
  return <>
    <Receiving onDirtyChange={onDirtyChange} onBackActionChange={onBackActionChange} />
    {pending && <div className="solao" lang="th"><ReceivingDialog title="ยังมีข้อมูลค้าง" className="rc-back-dismiss" onClose={() => guard.stay()}
      actions={<><PrimaryAction onClick={() => guard.stay()}>อยู่ต่อ</PrimaryAction><button type="button" className="rc-text-action" onClick={() => guard.discard()}>ทิ้งและออก</button></>}>
      <p>ข้อมูลที่ยังไม่ส่งจะหาย</p>
    </ReceivingDialog></div>}
  </>;
}
