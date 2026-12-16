import { Toast } from '../../design';
import { ThemeButton } from './payables-theme';
import { usePayablesTheme } from './use-payables-theme';
import '../receiving/receiving.css';
import './payables.css';

// ผูกแชท LINE OA วางบิล (เจ้าของ 14 ธ.ค. 69 "ไม่ต้องใส่ pin"): ปุ่มในแชทไป LINE Login เลย หน้านี้ขึ้นเฉพาะตอนยืนยันไม่สำเร็จ
export function PayablesLineLink() {
  const error = new URLSearchParams(window.location.search).get('error') || 'กดปุ่มยืนยันตัวตนในแชท LINE';
  const [theme, changeTheme, themeValue] = usePayablesTheme();
  return <div className="solao rc-app pb-app" data-chrome="standalone" data-theme={themeValue} lang="th">
    <header className="rc-topbar"><div className="rc-identity"><span className="rc-brand">SOLAO</span></div><ThemeButton theme={theme} onChange={changeTheme} /></header>
    <main className="rc-main">
      <section className="rc-stack pb-pin">
        <div className="pb-bill-head"><h1>ส่งบิลทาง LINE</h1></div>
        <Toast status="error">{error}</Toast>
      </section>
    </main>
  </div>;
}
