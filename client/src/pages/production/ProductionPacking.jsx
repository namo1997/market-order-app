import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { productionPackingAPI } from '../../api/productionPacking';
import { bangkokDate } from '../../utils/salesReportDates';
import { CameraScanner } from '../../components/scan/CameraScanner';
import { playScanFeedback, unlockScanAudio } from '../../components/scan/scanFeedback';
import { useWedgeScanner } from '../../components/scan/useWedgeScanner';
import { normalizeScanCode } from '../../components/scan/scanCode';
import '../../components/scan/scan.css';
import {
  KEYPAD_KEYS,
  adjustOutcome,
  applyKey,
  branchColor,
  branchProgress,
  closedBranchOutcome,
  dateLabel,
  doneOutcome,
  fmtQty,
  formatCode,
  isBranchComplete,
  isLineDone,
  isLineOver,
  lineManual,
  countManualLines,
  loadFailedOutcome,
  misreadOutcome,
  missingAmount,
  nextOpenBranch,
  parseTyped,
  pickStartBranch,
  requestFailedOutcome,
  scanOutcome,
  shortBranchName,
  splitLines,
  undoFailedOutcome
} from './packingFlow';

// จัดของส่งสาขา (มือถือ): เปิดหน้าแล้วอยู่ในสาขาแรกที่ยังไม่ครบ ยิงได้ทันที
// - หัวจอสีประจำสาขา ชื่อตัวใหญ่ แท็บเปลี่ยนสาขา
// - แถบผลล่าสุด + ยกเลิกแตะเดียว, กล้องเป็นแถบในหน้า (จำว่าเปิด/ปิดไว้)
// - ผิดอะไรเป็นจอค้างเต็มจอ ยิงระหว่างนั้นไม่นับ (บอกจำนวน) ต้องกดปิดเอง; นับแล้วเฉพาะเมื่อ server ตอบ ok
// - แตะแถว → ชีต "ครบ N" / ปุ่มตัวเลข (ทศนิยมได้); ครบทุกแถว = ปิดสาขาเอง แล้วแตะเดียวไปสาขาถัดไป
// การตัดสินใจทั้งหมดอยู่ใน packingFlow.js (มีเทสต์)

const CAMERA_PREF_KEY = 'solao.packing.camera';
const readCameraPref = () => {
  try {
    return window.localStorage.getItem(CAMERA_PREF_KEY) === '1';
  } catch {
    return false;
  }
};
const writeCameraPref = (on) => {
  try {
    window.localStorage.setItem(CAMERA_PREF_KEY, on ? '1' : '0');
  } catch {
    // ไม่มีที่เก็บก็ใช้ได้
  }
};

// ส่วนที่มองเห็นจริง (คีย์บอร์ดมือถือเปิด = เตี้ยลง): หน้าสูงเท่านี้ ชีต/ปุ่มล่างจึงอยู่เหนือคีย์บอร์ดเสมอ
const readViewport = () => {
  if (typeof window === 'undefined') return { height: 800, top: 0 };
  const vv = window.visualViewport;
  return vv ? { height: Math.round(vv.height), top: Math.round(vv.offsetTop) } : { height: window.innerHeight, top: 0 };
};
const useVisualViewport = () => {
  const [viewport, setViewport] = useState(readViewport);
  useEffect(() => {
    const update = () => setViewport(readViewport());
    const vv = window.visualViewport;
    vv?.addEventListener('resize', update);
    vv?.addEventListener('scroll', update);
    window.addEventListener('resize', update);
    return () => {
      vv?.removeEventListener('resize', update);
      vv?.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, []);
  return viewport;
};

const ICON_PATHS = {
  back: <path d="M15 5l-7 7 7 7" />,
  camera: (
    <>
      <path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2" />
      <path d="M7 12h10" />
    </>
  ),
  keyboard: (
    <>
      <rect x="3" y="6" width="18" height="12" rx="2" />
      <path d="M7 10h.01M11 10h.01M15 10h.01M7 14h10" />
    </>
  ),
  barcode: <path d="M4 6v12M8 6v12M11 6v12M15 6v12M18 6v12M20.5 6v12" />,
  calendar: (
    <>
      <rect x="4" y="5" width="16" height="15" rx="2" />
      <path d="M8 3v4M16 3v4M4 10h16" />
    </>
  )
};

const Icon = ({ name, className = 'h-6 w-6' }) => (
  <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {ICON_PATHS[name]}
  </svg>
);

// ---------- หัวจอ: สีประจำสาขา ----------
const PackingHeader = ({ color, title, progress, dateInfo, date, onDate, onBack, onTypeCode, tabs, activeId, onTab }) => {
  const percent = progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0;
  return (
    <header className="shrink-0 px-3 pb-3 pt-[max(0.25rem,env(safe-area-inset-top))] text-white transition-colors" style={{ backgroundColor: color }}>
      <div className="flex items-center gap-1">
        <button type="button" onClick={onBack} className="-ml-1 flex h-11 w-11 shrink-0 items-center justify-center rounded-xl active:bg-white/20" aria-label="กลับ">
          <Icon name="back" />
        </button>
        <label
          className={`relative flex min-h-[44px] min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-xl text-sm font-semibold ${
            dateInfo.isToday ? 'px-1 text-white/90' : 'bg-amber-300 px-3 text-amber-950'
          }`}
        >
          <Icon name="calendar" className="h-4 w-4 shrink-0" />
          <span className="truncate">{dateInfo.isToday ? dateInfo.text : `ไม่ใช่วันนี้ · ${dateInfo.text}`}</span>
          <input
            type="date"
            value={date}
            onChange={(event) => {
              const value = event.target.value;
              event.target.blur();
              if (value) onDate(value);
            }}
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
            aria-label="วันที่ใบสั่ง"
          />
        </label>
        <button type="button" onClick={onTypeCode} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl active:bg-white/20" aria-label="พิมพ์รหัส">
          <Icon name="keyboard" />
        </button>
      </div>
      <div className="mt-0.5 flex items-baseline justify-between gap-3">
        <h1 className="min-w-0 truncate py-0.5 text-[30px] font-bold leading-tight [@media(max-height:600px)]:text-2xl">{title}</h1>
        {progress.total > 0 && (
          <span className="shrink-0 text-[22px] font-bold tabular-nums">{progress.done}/{progress.total}</span>
        )}
      </div>
      <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-white/30 [@media(max-height:600px)]:hidden">
        <div className="h-full rounded-full bg-white transition-all duration-300" style={{ width: `${percent}%` }} />
      </div>
      {tabs.length > 1 && (
        <div className="-mx-3 mt-2.5 flex gap-1.5 overflow-x-auto px-3 [scrollbar-width:none] [@media(max-height:600px)]:mt-1.5">
          {tabs.map((tab) => {
            const on = tab.id === activeId;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onTab(tab.id)}
                aria-current={on ? 'true' : undefined}
                className={`min-h-[44px] min-w-[6.5rem] flex-1 shrink-0 whitespace-nowrap rounded-xl px-3 text-sm font-semibold tabular-nums ${
                  on ? 'bg-white' : 'bg-white/20 text-white'
                }`}
                style={on ? { color } : undefined}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      )}
    </header>
  );
};

// ---------- แถบผลล่าสุด ----------
const PANEL_BOX = {
  idle: 'border-slate-200 bg-white',
  pending: 'border-slate-300 bg-white',
  ok: 'border-emerald-600 bg-emerald-50',
  warn: 'border-amber-500 bg-amber-50',
  soft: 'border-slate-300 bg-white'
};
const PANEL_RING = {
  idle: 'bg-slate-200 text-slate-500',
  pending: 'bg-slate-100',
  ok: 'bg-emerald-600 text-white',
  warn: 'bg-amber-500 text-white',
  soft: 'bg-slate-200 text-slate-600'
};

const LastPanel = ({ last, pending, camera, closed, onCamera, onUndo }) => {
  let tone = 'idle';
  let icon = <Icon name="barcode" />;
  let title = closed ? 'สาขานี้ปิดแล้ว' : 'ยิงสติกเกอร์ได้เลย';
  let text = closed ? 'เปิดแก้ก่อนยิง' : camera ? 'กล้องเปิดอยู่' : 'เครื่องยิงพร้อม';
  if (pending) {
    tone = 'pending';
    icon = <span className="h-5 w-5 animate-spin rounded-full border-[3px] border-slate-300 border-t-slate-700" />;
    title = 'กำลังบันทึก…';
    text = formatCode(pending);
  } else if (last?.tone === 'ok' || last?.tone === 'warn') {
    tone = last.tone;
    icon = '✓';
    title = last.name;
    text = [last.toOther ? `ใส่ ${shortBranchName(last.branchName)}` : '', last.text, last.note].filter(Boolean).join(' · ');
  } else if (last?.tone === 'soft') {
    tone = 'soft';
    icon = '↺';
    title = last.name || 'ดวงเดิม';
    text = last.text;
  }
  const canUndo = (tone === 'ok' || tone === 'warn') && Boolean(last?.entryId);
  return (
    <div className={`mx-3 mt-3 flex min-h-[76px] shrink-0 items-center gap-3 rounded-2xl border-2 px-3.5 py-2.5 [@media(max-height:600px)]:mt-2 [@media(max-height:600px)]:min-h-[64px] ${PANEL_BOX[tone]}`} aria-live="polite">
      <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[22px] font-bold ${PANEL_RING[tone]}`} aria-hidden="true">{icon}</span>
      <span className="min-w-0 flex-1">
        <b className="block truncate py-0.5 text-lg font-bold leading-tight text-slate-900">{title}</b>
        <span className="line-clamp-2 block text-[15px] font-semibold leading-snug tabular-nums text-slate-500">{text}</span>
      </span>
      {canUndo && (
        <button type="button" onClick={onUndo} className="min-h-[44px] shrink-0 rounded-xl border-[1.5px] border-slate-300 bg-white px-3 text-sm font-semibold text-slate-900">
          ยกเลิก
        </button>
      )}
      <button
        type="button"
        onClick={onCamera}
        className={`flex min-h-[44px] shrink-0 items-center gap-1 rounded-xl border-[1.5px] px-2.5 text-sm font-semibold ${camera ? 'border-slate-800 bg-slate-800 text-white' : 'border-slate-200 bg-white text-slate-900'}`}
        aria-label={camera ? 'ปิดกล้อง' : 'เปิดกล้อง'}
        aria-pressed={camera}
      >
        <Icon name="camera" className="h-5 w-5" />
        กล้อง
      </button>
    </div>
  );
};

// ---------- แถว: ไม่มีปุ่ม −/+ แตะแถวเปิดชีต ----------
const LineRow = ({ line, flash, onTap }) => {
  const done = isLineDone(line);
  const over = isLineOver(line);
  const packs = line.pack_size > 0
    ? `${fmtQty(Math.floor(line.packed / line.pack_size + 1e-9))}/${fmtQty(Math.ceil(line.ordered / line.pack_size - 1e-9))} ${line.pack_unit_label || 'ถุง'}`
    : '';
  const sub = line.removed ? 'ไม่อยู่ในใบสั่งแล้ว' : packs;
  const manual = lineManual(line);
  const Tag = line.removed ? 'div' : 'button';
  return (
    <Tag
      {...(line.removed ? {} : { type: 'button', onClick: () => onTap(line) })}
      className={`flex min-h-[62px] w-full shrink-0 items-center gap-3 rounded-2xl border px-3.5 py-3 text-left ${
        over ? 'border-amber-300 bg-amber-50' : done ? 'border-transparent bg-emerald-50' : 'border-slate-200 bg-white'
      } ${flash ? 'packing-row-new' : ''}`}
    >
      <span className="min-w-0 flex-1">
        <b className="block text-base font-semibold leading-snug text-slate-900">{line.product_name}</b>
        {(sub || manual > 0) && (
          <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[13px] text-slate-500">
            {sub && <span>{sub}</span>}
            {manual > 0 && (
              <span className="rounded-md bg-slate-200 px-1.5 py-0.5 text-xs font-bold text-slate-700">กดเอง {fmtQty(manual)}</span>
            )}
          </span>
        )}
      </span>
      <span className="shrink-0 text-right">
        <b className={`block text-[22px] font-bold leading-none tabular-nums ${over ? 'text-amber-700' : done ? 'text-emerald-700' : 'text-slate-900'}`}>
          {fmtQty(line.packed)}/{fmtQty(line.ordered)}
        </b>
        <span className={`mt-1 block text-xs ${over ? 'font-bold text-amber-700' : 'text-slate-500'}`}>{over ? `เกิน · ${line.unit}` : line.unit}</span>
      </span>
    </Tag>
  );
};

// ---------- จอค้างเต็มจอ ----------
const TONE_BG = { ok: 'bg-emerald-600', warn: 'bg-amber-600', bad: 'bg-red-600' };

const Blocker = ({ outcome, dropped, shake, onAction }) => (
  <div
    role="alertdialog"
    aria-modal="true"
    aria-labelledby="packing-blocker-title"
    className={`packing-pop absolute inset-0 z-50 flex flex-col overflow-y-auto px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-[max(1.5rem,env(safe-area-inset-top))] text-white ${TONE_BG[outcome.tone] || TONE_BG.bad}`}
  >
    <div key={shake} className={`flex flex-1 flex-col items-center justify-center gap-3 py-4 text-center ${shake ? 'packing-shake' : ''}`}>
      <div className="flex h-[104px] w-[104px] shrink-0 items-center justify-center rounded-full bg-white/20 text-[56px] font-bold leading-none [@media(max-height:600px)]:h-16 [@media(max-height:600px)]:w-16 [@media(max-height:600px)]:text-4xl" aria-hidden="true">
        {outcome.sym}
      </div>
      <h2 id="packing-blocker-title" className="text-[30px] font-bold leading-snug">{outcome.title}</h2>
      {outcome.detail && <p className="text-xl font-semibold leading-snug opacity-95">{outcome.detail}</p>}
      {dropped > 0 && (
        <p className="rounded-full bg-black/25 px-4 py-1.5 text-base font-bold">ยิงระหว่างนี้ {dropped} ดวง ไม่นับ</p>
      )}
    </div>
    <div className="flex shrink-0 flex-col gap-2.5">
      {outcome.actions.map((action, index) => (
        <button
          key={`${action.id}-${action.branchId ?? index}`}
          type="button"
          onClick={() => onAction(action)}
          className={`min-h-[54px] w-full rounded-2xl px-4 text-[17px] font-bold ${
            index === 0 ? 'bg-white text-slate-900' : 'border-2 border-white/60 bg-white/15 text-white'
          }`}
        >
          {action.label}
        </button>
      ))}
    </div>
  </div>
);

// ---------- ชีตล่าง ----------
const Sheet = ({ label, onClose, shake, children }) => (
  <div className="absolute inset-0 z-40 flex flex-col justify-end bg-slate-900/50" onClick={onClose}>
    <div
      role="dialog"
      aria-modal="true"
      aria-label={label}
      onClick={(event) => event.stopPropagation()}
      className="packing-sheet-up max-h-full overflow-y-auto rounded-t-[22px] bg-white px-3.5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-4 [@media(max-height:600px)]:pb-3 [@media(max-height:600px)]:pt-3"
    >
      <div key={shake} className={`flex flex-col gap-3 [@media(max-height:600px)]:gap-2 ${shake ? 'packing-shake' : ''}`}>{children}</div>
    </div>
  </div>
);

const QtySheet = ({ line, typed, onKey, onFull, onSave, onClose, shake }) => {
  const done = isLineDone(line);
  const value = parseTyped(typed);
  return (
    <Sheet label="ใส่จำนวน" onClose={onClose} shake={shake}>
      <div>
        <h3 className="text-[19px] font-bold leading-snug text-slate-900">{line.product_name}</h3>
        <span className="text-sm font-semibold tabular-nums text-slate-500">
          สั่ง {fmtQty(line.ordered)} {line.unit} · จัดแล้ว {fmtQty(line.packed)}
        </span>
      </div>
      <button
        type="button"
        onClick={onFull}
        disabled={done}
        className="min-h-[54px] rounded-2xl bg-emerald-600 text-[17px] font-bold text-white disabled:bg-slate-200 disabled:text-slate-500 [@media(max-height:600px)]:min-h-[48px]"
      >
        {done ? 'ครบแล้ว' : `ครบ ${fmtQty(line.ordered)} ${line.unit}`}
      </button>
      <div className="min-h-[50px] border-b-2 border-slate-200 pb-1.5 text-center text-[34px] font-bold leading-tight tabular-nums [@media(max-height:600px)]:min-h-[40px] [@media(max-height:600px)]:pb-0.5 [@media(max-height:600px)]:text-[28px]">
        {typed || <span className="text-slate-300">ใส่เอง</span>}
      </div>
      <div className="grid grid-cols-3 gap-1.5 [@media(max-height:600px)]:gap-1">
        {KEYPAD_KEYS.map((key) => (
          <button
            key={key}
            type="button"
            onClick={() => onKey(key)}
            className="min-h-[46px] rounded-xl bg-slate-100 text-xl font-semibold text-slate-900 active:bg-slate-200 [@media(max-height:600px)]:min-h-[44px]"
            aria-label={key === 'del' ? 'ลบ' : key === '.' ? 'จุด' : key}
          >
            {key === 'del' ? '⌫' : key}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <button type="button" onClick={onClose} className="min-h-[54px] rounded-2xl border-2 border-slate-200 bg-white text-[17px] font-bold text-slate-900 [@media(max-height:600px)]:min-h-[48px]">
          ปิด
        </button>
        <button
          type="button"
          onClick={onSave}
          disabled={value === null}
          className="min-h-[54px] rounded-2xl bg-slate-900 text-[17px] font-bold text-white disabled:opacity-40 [@media(max-height:600px)]:min-h-[48px]"
        >
          บันทึก
        </button>
      </div>
    </Sheet>
  );
};

const ShortSheet = ({ missing, onBack, onConfirm, shake }) => (
  <Sheet label="ส่งแบบขาด" onClose={onBack} shake={shake}>
    <h3 className="text-[19px] font-bold text-slate-900">ยังขาด {missing.length} รายการ</h3>
    <div className="flex max-h-[230px] flex-col gap-1.5 overflow-y-auto">
      {missing.map((line) => (
        <div key={line.product_id} className="flex justify-between gap-3 rounded-xl bg-slate-100 px-3 py-2.5 font-semibold text-slate-900">
          <span className="min-w-0">{line.product_name}</span>
          <span className="shrink-0 whitespace-nowrap tabular-nums text-red-600">ขาด {fmtQty(missingAmount(line))} {line.unit}</span>
        </div>
      ))}
    </div>
    <div className="grid grid-cols-2 gap-2">
      <button type="button" onClick={onBack} className="min-h-[54px] rounded-2xl border-2 border-slate-200 bg-white text-[17px] font-bold text-slate-900">
        กลับไปจัด
      </button>
      <button type="button" onClick={onConfirm} className="min-h-[54px] rounded-2xl bg-slate-900 text-[17px] font-bold text-white">
        ส่งแบบขาด
      </button>
    </div>
  </Sheet>
);

const CodeSheet = ({ inputRef, value, onChange, onSubmit, onClose }) => (
  <Sheet label="พิมพ์รหัส" onClose={onClose}>
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <h3 className="text-[19px] font-bold text-slate-900">พิมพ์รหัส</h3>
      <input
        ref={inputRef}
        autoFocus
        value={value}
        onChange={(event) => onChange(event.target.value)}
        inputMode="numeric"
        autoComplete="off"
        placeholder="12 หลัก"
        className="min-h-[54px] rounded-2xl border-2 border-slate-300 px-4 text-center text-2xl font-bold tracking-wider focus:border-slate-900 focus:outline-none"
        aria-label="รหัสสติกเกอร์"
      />
      <div className="grid grid-cols-2 gap-2">
        <button type="button" onClick={onClose} className="min-h-[54px] rounded-2xl border-2 border-slate-200 bg-white text-[17px] font-bold text-slate-900">
          ปิด
        </button>
        <button type="submit" disabled={!normalizeScanCode(value)} className="min-h-[54px] rounded-2xl bg-slate-900 text-[17px] font-bold text-white disabled:opacity-40">
          ยิง
        </button>
      </div>
    </form>
  </Sheet>
);

export const ProductionPacking = () => {
  const navigate = useNavigate();
  const viewport = useVisualViewport();
  const today = useMemo(() => bangkokDate(), []);
  const [date, setDate] = useState(today);
  const [reloadKey, setReloadKey] = useState(0);
  const [overview, setOverview] = useState(null); // { date, branches }
  const [activeId, setActiveId] = useState(null);
  const [branch, setBranchState] = useState(null);
  const [branchReload, setBranchReload] = useState(0);
  const [last, setLast] = useState(null);
  const [pending, setPending] = useState(null);
  const [blocker, setBlockerState] = useState(null);
  const [sheet, setSheetState] = useState(null);
  const [dropped, setDropped] = useState(0);
  const [shake, setShake] = useState(0);
  const [camera, setCamera] = useState(readCameraPref);
  const [showDone, setShowDone] = useState(false);
  const [flash, setFlash] = useState(null); // { productId, seq }
  const codeInputRef = useRef(null);

  // ค่าปัจจุบันสำหรับงานในคิว (ไม่ต้องรอ render)
  const ctxRef = useRef({ date, activeId: null, branches: [] });
  const branchRef = useRef(null);
  const modalRef = useRef({ blocker: false, sheet: false });
  const queueRef = useRef([]);
  const runningRef = useRef(false);
  const pendingCodeRef = useRef(null);
  const refreshTimerRef = useRef(null);
  const flashSeqRef = useRef(0);

  useEffect(() => {
    ctxRef.current.date = date;
    ctxRef.current.activeId = activeId;
  });

  const dateInfo = dateLabel(date, today);
  const branches = useMemo(() => overview?.branches || [], [overview]);
  const activeIndex = branches.findIndex((row) => row.branch_id === activeId);
  const activeRow = activeIndex >= 0 ? branches[activeIndex] : null;
  const color = activeIndex >= 0 ? branchColor(activeIndex) : '#334155';

  const putBranch = (next) => {
    branchRef.current = next;
    setBranchState(next);
  };

  const isModalOpen = () => modalRef.current.blocker || modalRef.current.sheet;

  const setBlocker = useCallback((outcome) => {
    modalRef.current.blocker = Boolean(outcome);
    setBlockerState(outcome);
    if (outcome) {
      // ไม่ให้ Enter จากเครื่องยิงไปกดปุ่มที่โฟกัสค้าง
      document.activeElement?.blur?.();
      if (outcome.sound) playScanFeedback(outcome.sound);
    } else {
      setDropped(0);
      setShake(0);
    }
  }, []);

  const setSheet = (next) => {
    modalRef.current.sheet = Boolean(next);
    setSheetState(next);
    if (!next) {
      setDropped(0);
      setShake(0);
    }
  };
  const updateSheet = (patch) => setSheetState((prev) => (prev ? { ...prev, ...patch(prev) } : prev));

  // ---------- โหลด ----------
  const loadOverview = useCallback(async (targetDate) => {
    const response = await productionPackingAPI.getOverview(targetDate);
    const list = Array.isArray(response?.data) ? response.data : [];
    if (ctxRef.current.date === targetDate) {
      ctxRef.current.branches = list;
      setOverview({ date: targetDate, branches: list });
    }
    return list;
  }, []);

  const safeLoadOverview = async () => {
    try {
      return await loadOverview(ctxRef.current.date);
    } catch {
      return ctxRef.current.branches;
    }
  };

  useEffect(() => {
    let cancelled = false;
    ctxRef.current.date = date;
    loadOverview(date)
      .then((list) => {
        if (!cancelled) setActiveId(pickStartBranch(list));
      })
      .catch(() => {
        if (!cancelled) setBlocker(loadFailedOutcome());
      });
    return () => {
      cancelled = true;
    };
  }, [date, reloadKey, loadOverview, setBlocker]);

  useEffect(() => {
    if (!activeId) return undefined;
    let cancelled = false;
    productionPackingAPI.getBranch(date, activeId)
      .then((response) => {
        if (cancelled) return;
        branchRef.current = response?.data || null;
        setBranchState(branchRef.current);
      })
      .catch(() => {
        if (!cancelled) setBlocker(loadFailedOutcome());
      });
    return () => {
      cancelled = true;
    };
  }, [date, activeId, branchReload, setBlocker]);

  // หลังบันทึก: โหลดสาขา/หน้ารวมตามหลังเมื่อว่าง ไม่ทับตัวเลขระหว่างที่ยังมีงานค้าง
  const refreshSoon = () => {
    clearTimeout(refreshTimerRef.current);
    refreshTimerRef.current = setTimeout(async () => {
      if (runningRef.current || queueRef.current.length) {
        refreshSoon();
        return;
      }
      const { date: d, activeId: b } = ctxRef.current;
      try {
        const [response] = await Promise.all([b ? productionPackingAPI.getBranch(d, b) : null, loadOverview(d)]);
        if (b && !runningRef.current && ctxRef.current.activeId === b && ctxRef.current.date === d && response?.data) {
          putBranch(response.data);
        }
      } catch {
        // ลองรอบหน้า
      }
    }, 1200);
  };
  useEffect(() => () => clearTimeout(refreshTimerRef.current), []);

  const updateLine = (line) => {
    const current = branchRef.current;
    if (!current || !line) return current?.lines || [];
    const lines = current.lines.map((row) => (row.product_id === line.product_id
      ? { ...row, packed: Number(line.packed), ...(line.manual === undefined ? {} : { manual: Number(line.manual) }) }
      : row));
    putBranch({ ...current, lines });
    flashSeqRef.current += 1;
    setFlash({ productId: line.product_id, seq: flashSeqRef.current });
    return lines;
  };

  // ---------- ปิดสาขา ----------
  const closeBranch = async (job, { silent = false } = {}) => {
    try {
      await productionPackingAPI.setPacked(job.date, job.branchId, true);
    } catch {
      setBlocker({ ...requestFailedOutcome(), job: { ...job, type: 'close' } });
      return;
    }
    if (branchRef.current?.branch_id === job.branchId) {
      putBranch({ ...branchRef.current, packed_at: new Date().toISOString(), needs_more: false });
    }
    const list = await safeLoadOverview();
    if (silent) return;
    const next = nextOpenBranch(list, job.branchId);
    const manual = Number(list.find((row) => row.branch_id === job.branchId)?.manual_lines) || 0;
    setBlocker(doneOutcome({ branchName: job.branchName, short: job.short || 0, next, date: dateLabel(job.date, today).text, manual }));
  };

  // ---------- ผล ----------
  const applyOutcome = async (outcome, job) => {
    if (outcome.kind === 'ok') {
      const toOther = job.branchId !== ctxRef.current.activeId;
      setLast({ ...outcome, branchId: job.branchId, branchName: job.branchName, toOther });
      playScanFeedback(outcome.sound);
      if (!toOther && branchRef.current?.branch_id === job.branchId) {
        const lines = updateLine(outcome.line);
        if (isBranchComplete(lines) && !branchRef.current.packed_at) {
          await closeBranch({ date: job.date, branchId: job.branchId, branchName: job.branchName, short: 0 });
        }
      } else {
        // ใส่สาขาอื่น: ครบแล้วปิดให้เงียบ ๆ ไม่พาออกจากสาขาที่ทำอยู่
        const list = await safeLoadOverview();
        const row = list.find((item) => item.branch_id === job.branchId);
        if (row && !row.packed_at && row.line_count > 0 && row.complete_lines >= row.line_count) {
          await closeBranch({ date: job.date, branchId: row.branch_id, branchName: row.branch_name, short: 0 }, { silent: true });
        }
      }
      refreshSoon();
      return;
    }
    if (outcome.kind === 'soft') {
      setLast({ tone: 'soft', name: outcome.name, text: outcome.text });
      playScanFeedback(outcome.sound);
      return;
    }
    setBlocker({ ...outcome, job });
  };

  // ---------- คิวงาน: ทำทีละงานตามลำดับที่ยิง ----------
  const runJob = async (job) => {
    if (job.type === 'scan' || job.type === 'move') {
      pendingCodeRef.current = job.code;
      setPending(job.code);
      try {
        const call = job.type === 'move' ? productionPackingAPI.moveSticker : productionPackingAPI.scan;
        const response = await call(job.date, job.branchId, job.code, job.options || {});
        await applyOutcome(scanOutcome(response?.data || {}, { code: job.code, targetName: job.branchName }), job);
      } catch {
        setBlocker({ ...requestFailedOutcome(), job });
      } finally {
        pendingCodeRef.current = null;
        setPending(null);
      }
      return;
    }
    if (job.type === 'adjust') {
      try {
        const response = await productionPackingAPI.adjust(job.date, job.branchId, job.productId, { quantity: job.quantity }, job.options || {});
        await applyOutcome(adjustOutcome(response?.data || {}, { targetName: job.branchName }), job);
      } catch {
        setBlocker({ ...requestFailedOutcome(), job });
      }
      return;
    }
    if (job.type === 'undo') {
      try {
        await productionPackingAPI.removeEntry(job.date, job.branchId, job.entryId);
        setLast(null);
        playScanFeedback('warn');
        setBranchReload((value) => value + 1);
        await safeLoadOverview();
      } catch (error) {
        const outcome = undoFailedOutcome(error, { branchId: job.branchId, branchName: job.branchName });
        if (outcome.kind === 'gone') {
          setLast(null);
          setBranchReload((value) => value + 1);
        } else {
          setBlocker({ ...outcome, job });
        }
      }
      return;
    }
    if (job.type === 'close') {
      await closeBranch(job);
      return;
    }
    if (job.type === 'reopen') {
      try {
        await productionPackingAPI.setPacked(job.date, job.branchId, false);
      } catch {
        setBlocker({ ...requestFailedOutcome(), job });
        return;
      }
      if (branchRef.current?.branch_id === job.branchId) {
        putBranch({ ...branchRef.current, packed_at: null, needs_more: false });
      }
      await safeLoadOverview();
      if (job.then) await runJob(job.then);
    }
  };

  const pump = async () => {
    if (runningRef.current) return;
    runningRef.current = true;
    try {
      while (queueRef.current.length) {
        if (isModalOpen()) {
          // จอค้าง: ดวงที่ยิงรอคิวไว้ไม่นับ และบอกจำนวน
          const skipped = queueRef.current.filter((job) => job.fromScanner).length;
          queueRef.current = [];
          if (skipped) setDropped((value) => value + skipped);
          break;
        }
        await runJob(queueRef.current.shift());
      }
    } finally {
      runningRef.current = false;
    }
  };

  const enqueue = (job, { front = false } = {}) => {
    const full = { date: ctxRef.current.date, ...job };
    if (front) queueRef.current.unshift(full);
    else queueRef.current.push(full);
    pump();
  };

  const handleCode = (raw) => {
    unlockScanAudio();
    const code = normalizeScanCode(raw);
    if (!code) return;
    if (isModalOpen()) {
      // จอค้าง/ชีตเปิด: ไม่นับ เสียงผิด + สั่นจอ
      setDropped((value) => value + 1);
      setShake((value) => value + 1);
      playScanFeedback('error');
      return;
    }
    if (code.length !== 12) {
      setBlocker(misreadOutcome());
      return;
    }
    const { activeId: target, branches: list } = ctxRef.current;
    if (!target) return;
    if (pendingCodeRef.current === code || queueRef.current.some((job) => job.code === code)) return;
    const row = list.find((item) => item.branch_id === target);
    enqueue({ type: 'scan', code, branchId: target, branchName: row?.branch_name || '', fromScanner: true });
  };

  const handleCodeRef = useRef(handleCode);
  useEffect(() => {
    handleCodeRef.current = handleCode;
  });

  useWedgeScanner({
    enabled: true,
    onCode: (code) => handleCodeRef.current(code),
    onMisread: (code) => handleCodeRef.current(code),
    ownInputRef: codeInputRef
  });

  // ---------- ปุ่มบนจอค้าง ----------
  const onBlockerAction = (action) => {
    const job = blocker?.job;
    setBlocker(null);
    switch (action.id) {
      case 'put':
        enqueue({ type: 'scan', code: job.code, branchId: action.branchId, branchName: action.branchName, date: job.date }, { front: true });
        break;
      case 'move':
        enqueue({ type: 'move', code: job.code, branchId: job.branchId, branchName: job.branchName, date: job.date }, { front: true });
        break;
      case 'allow_over':
        enqueue({ ...job, fromScanner: false, options: { ...job.options, allow_over: true } }, { front: true });
        break;
      case 'allow_old':
        enqueue({ ...job, fromScanner: false, options: { ...job.options, allow_old: true } }, { front: true });
        break;
      case 'retry':
        enqueue({ ...job, fromScanner: false }, { front: true });
        break;
      case 'reopen': {
        const branchId = action.branchId ?? job?.branchId ?? ctxRef.current.activeId;
        const then = job && ['scan', 'move', 'adjust', 'undo'].includes(job.type) ? { ...job, fromScanner: false } : null;
        enqueue({ type: 'reopen', branchId, date: job?.date || ctxRef.current.date, then }, { front: true });
        break;
      }
      case 'next':
        setLast(null);
        setFlash(null);
        setShowDone(false);
        putBranch(null);
        setActiveId(action.branchId);
        break;
      case 'reload':
        setReloadKey((value) => value + 1);
        if (ctxRef.current.activeId) setBranchReload((value) => value + 1);
        break;
      default:
        break;
    }
  };

  // ---------- การกดบนหน้า ----------
  const switchBranch = (id) => {
    if (id === activeId) return;
    setLast(null);
    setFlash(null);
    setShowDone(false);
    putBranch(null);
    setActiveId(id);
  };

  const changeDate = (value) => {
    if (value === date) return;
    setShowDone(false);
    setLast(null);
    setFlash(null);
    setOverview(null);
    setActiveId(null);
    putBranch(null);
    setDate(value);
  };

  const toggleCamera = () => {
    unlockScanAudio();
    setCamera((on) => {
      writeCameraPref(!on);
      return !on;
    });
  };

  const openRow = (line) => {
    unlockScanAudio();
    if (branch?.packed_at) {
      setBlocker(closedBranchOutcome(branch));
      return;
    }
    setSheet({ type: 'qty', productId: line.product_id, typed: '' });
  };

  const sheetLine = sheet?.type === 'qty' ? branch?.lines.find((line) => line.product_id === sheet.productId) : null;

  const saveQty = (quantity) => {
    if (!sheetLine || quantity === null) return;
    setSheet(null);
    enqueue({ type: 'adjust', branchId: branch.branch_id, branchName: branch.branch_name, productId: sheetLine.product_id, quantity });
  };

  const undoLast = () => {
    if (!last?.entryId) return;
    enqueue({ type: 'undo', branchId: last.branchId, branchName: last.branchName, entryId: last.entryId });
  };

  const lines = useMemo(() => branch?.lines || [], [branch]);
  const { rest, done } = splitLines(lines);
  const manualCount = countManualLines(lines);
  const progress = branchProgress(lines);
  const loading = !overview || Boolean(activeId && !branch);
  const closed = Boolean(branch?.packed_at);

  const tabs = branches.map((row) => {
    const name = shortBranchName(row.branch_name);
    const isActive = row.branch_id === activeId && branch?.branch_id === row.branch_id;
    const p = isActive ? progress : { done: row.complete_lines, total: row.line_count };
    const packedAt = isActive ? branch.packed_at : row.packed_at;
    const needsMore = isActive ? closed && rest.length > 0 : row.needs_more;
    const mark = needsMore ? '!' : packedAt ? '✓' : `${p.done}/${p.total}`;
    return { id: row.branch_id, label: `${name} ${mark}` };
  });

  const title = activeRow ? shortBranchName(activeRow.branch_name) : 'จัดของส่งสาขา';
  const rowKey = (line) => (flash?.productId === line.product_id ? `${line.product_id}-${flash.seq}` : String(line.product_id));

  let foot = null;
  if (branch && !loading) {
    if (closed) {
      foot = (
        <button type="button" onClick={() => setBlocker(closedBranchOutcome(branch))} className="min-h-[54px] w-full rounded-2xl border-2 border-slate-200 bg-white text-[17px] font-bold text-slate-900">
          {rest.length > 0 ? `มีของเพิ่ม ${rest.length} · เปิดแก้` : 'ปิดแล้ว · เปิดแก้'}
        </button>
      );
    } else if (rest.length > 0) {
      foot = (
        <button type="button" onClick={() => setSheet({ type: 'short' })} className="min-h-[54px] w-full rounded-2xl border-2 border-slate-200 bg-white text-[17px] font-bold text-slate-900">
          ส่งแบบขาด {rest.length}
        </button>
      );
    } else if (isBranchComplete(lines)) {
      foot = (
        <button
          type="button"
          onClick={() => enqueue({ type: 'close', branchId: branch.branch_id, branchName: branch.branch_name, short: 0 })}
          className="min-h-[54px] w-full rounded-2xl text-[17px] font-bold text-white"
          style={{ backgroundColor: color }}
        >
          ปิด {shortBranchName(branch.branch_name)} ✓
        </button>
      );
    }
  }

  return (
    <div
      className="fixed inset-x-0 z-10 flex justify-center bg-slate-100"
      style={{ top: viewport.top, height: viewport.height }}
      onPointerDown={unlockScanAudio}
    >
      <div className="relative flex h-full w-full max-w-lg flex-col overflow-hidden bg-slate-100">
        <PackingHeader
          color={color}
          title={title}
          progress={progress}
          dateInfo={dateInfo}
          date={date}
          onDate={changeDate}
          onBack={() => navigate('/')}
          onTypeCode={() => setSheet({ type: 'code', value: '' })}
          tabs={tabs}
          activeId={activeId}
          onTab={switchBranch}
        />

        {activeRow && <LastPanel last={last} pending={pending} camera={camera} closed={closed} onCamera={toggleCamera} onUndo={undoLast} />}
        {activeRow && camera && (
          <CameraScanner
            variant="inline"
            className="mx-3 mt-2.5 h-24 shrink-0"
            paused={Boolean(blocker || sheet)}
            onDetected={(code) => handleCodeRef.current(code)}
          />
        )}

        <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-3 pb-3 pt-3">
          {loading && <p className="py-10 text-center text-slate-500">กำลังโหลด…</p>}
          {!loading && !activeRow && <p className="py-10 text-center text-lg font-semibold text-slate-500">ไม่มีใบสั่ง</p>}
          {!loading && branch && (
            <>
              {rest.length > 0 && (
                <span className="flex items-center justify-between px-1 text-[13px] font-semibold text-slate-500">
                  <span>เหลือ {rest.length}</span>
                  {manualCount > 0 && <span>กดเอง {manualCount}</span>}
                </span>
              )}
              {rest.map((line) => (
                <LineRow key={rowKey(line)} line={line} flash={flash?.productId === line.product_id} onTap={openRow} />
              ))}
              {done.length > 0 && rest.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowDone((value) => !value)}
                  className="min-h-[44px] shrink-0 px-1 text-left text-[13px] font-semibold text-slate-500"
                  aria-expanded={showDone}
                >
                  {showDone ? '▾' : '▸'} ครบแล้ว {done.length}
                </button>
              )}
              {done.length > 0 && rest.length === 0 && (
                <span className="flex items-center justify-between px-1 text-[13px] font-semibold text-slate-500">
                  <span>ครบแล้ว {done.length}</span>
                  {manualCount > 0 && <span>กดเอง {manualCount}</span>}
                </span>
              )}
              {(showDone || rest.length === 0) && done.map((line) => (
                <LineRow key={rowKey(line)} line={line} flash={flash?.productId === line.product_id} onTap={openRow} />
              ))}
            </>
          )}
        </div>

        {foot && <div className="shrink-0 border-t border-slate-200 bg-white px-3 pb-[max(0.875rem,env(safe-area-inset-bottom))] pt-2.5">{foot}</div>}

        {sheet?.type === 'qty' && sheetLine && (
          <QtySheet
            line={sheetLine}
            typed={sheet.typed}
            shake={shake}
            onKey={(key) => updateSheet((prev) => ({ typed: applyKey(prev.typed, key) }))}
            onFull={() => saveQty(Number(sheetLine.ordered))}
            onSave={() => saveQty(parseTyped(sheet.typed))}
            onClose={() => setSheet(null)}
          />
        )}
        {sheet?.type === 'short' && (
          <ShortSheet
            missing={rest}
            shake={shake}
            onBack={() => setSheet(null)}
            onConfirm={() => {
              setSheet(null);
              enqueue({ type: 'close', branchId: branch.branch_id, branchName: branch.branch_name, short: rest.length });
            }}
          />
        )}
        {sheet?.type === 'code' && (
          <CodeSheet
            inputRef={codeInputRef}
            value={sheet.value}
            onChange={(value) => updateSheet(() => ({ value }))}
            onClose={() => setSheet(null)}
            onSubmit={() => {
              const value = sheet.value;
              setSheet(null);
              handleCode(value);
            }}
          />
        )}
        {blocker && <Blocker outcome={blocker} dropped={dropped} shake={shake} onAction={onBlockerAction} />}
      </div>
    </div>
  );
};
