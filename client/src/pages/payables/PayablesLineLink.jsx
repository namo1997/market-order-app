import { useState } from 'react';
import { payablesAPI } from '../../api/payables';
import { PrimaryAction, Toast } from '../../design';
import { message } from './payables-logic';
import '../receiving/receiving.css';
import './payables.css';

// ผูกแชท LINE OA วางบิล (เจ้าของ 14 ธ.ค. 69): เปิดจากปุ่ม "ยืนยันตัวตน" ในแชท → PIN บัญชี → LINE Login (เดียวกับ HRMS) → กลับแชท ส่งรูปบิลได้เลย
// ทำครั้งเดียวต่อบัญชี LINE
export function PayablesLineLink() {
  const params = new URLSearchParams(window.location.search);
  const linkToken = params.get('t') || '';
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(params.get('error') || (linkToken ? '' : 'กดปุ่มยืนยันตัวตนในแชท LINE'));
  const submit = async event => {
    event.preventDefault();
    setBusy(true); setError('');
    try { window.location.assign((await payablesAPI.lineLinkStart(linkToken, pin.trim())).url); }
    catch (failure) { setError(message(failure)); setPin(''); setBusy(false); }
  };
  return <div className="solao rc-app pb-app" data-chrome="standalone" lang="th">
    <header className="rc-topbar"><div className="rc-identity"><span className="rc-brand">SOLAO</span></div></header>
    <main className="rc-main">
      <form className="rc-stack pb-pin" onSubmit={submit}>
        <div className="pb-bill-head"><h1>ส่งบิลทาง LINE</h1></div>
        {linkToken && <label>PIN บัญชี<input type="password" inputMode="numeric" autoComplete="off" autoFocus value={pin} onChange={event => { setPin(event.target.value); setError(''); }} /></label>}
        {error && <Toast status="error">{error}</Toast>}
        {linkToken && <PrimaryAction type="submit" icon="check" busy={busy} busyLabel="กำลังไป LINE" disabled={!pin.trim()}>ยืนยันด้วย LINE</PrimaryAction>}
      </form>
    </main>
  </div>;
}
