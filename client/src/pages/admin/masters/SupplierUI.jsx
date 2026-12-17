import { useEffect, useRef } from 'react';

const icons = {
  store: 'M3 10l2-6h14l2 6a3 3 0 01-6 0 3 3 0 01-6 0 3 3 0 01-6 0M5 13v7h14v-7M10 20v-5h4v5',
  search: 'M18 10.5a7.5 7.5 0 11-15 0 7.5 7.5 0 0115 0zm-2 5.5 5 5',
  close: 'M6 6l12 12M6 18 18 6',
  plus: 'M5 12h14M12 5v14',
  edit: 'M4 16 16 4a2.8 2.8 0 014 4L8 20l-5 1 1-5zM14 6l4 4',
  box: 'M3 7l9-5 9 5v10l-9 5-9-5zM3 7l9 5 9-5M12 12v10M7.5 4.5l9 5',
  check: 'M4 12l5 5L20 6',
  phone: 'M5 3h4l2 5-3 2c1 3 3 5 6 6l2-3 5 2v4a2 2 0 01-2 2C10 21 3 14 3 5a2 2 0 012-2Z',
  trash: 'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7',
};

export function Icon({ name, className = 'h-4 w-4' }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d={icons[name]} />
    </svg>
  );
}

export function SearchBox({ label, placeholder, value, onChange }) {
  const input = useRef(null);
  return (
    <div className="relative flex min-w-0 flex-1 items-center">
      <Icon name="search" className="pointer-events-none absolute left-3 h-5 w-5 text-slate-400" />
      <input
        ref={input} aria-label={label} placeholder={placeholder} value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-11 w-full rounded-xl border border-slate-300 pl-10 pr-10 placeholder:text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100"
      />
      {value && (
        <button type="button" aria-label="ล้างคำค้น" className="absolute right-0 grid h-11 w-11 place-items-center text-slate-500"
          onClick={() => { onChange(''); input.current.focus(); }}>
          <Icon name="close" />
        </button>
      )}
    </div>
  );
}

export function SupplierDialog({ title, subtitle, onClose, children, wide = false }) {
  const ref = useRef(null);
  useEffect(() => {
    const dialog = ref.current;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    dialog.showModal();
    return () => {
      dialog.close();
      document.body.style.overflow = previous;
    };
  }, []);

  return (
    <dialog ref={ref} aria-label={title} onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
      className={`m-auto max-h-none w-full max-w-none bg-transparent p-0 text-slate-900 backdrop:bg-slate-950/45 sm:w-[94vw] sm:rounded-2xl sm:shadow-xl ${wide ? 'sm:max-w-3xl' : 'sm:max-w-2xl'}`}>
      <div className="flex h-dvh flex-col bg-white pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] sm:h-auto sm:max-h-[90dvh]">
        <div className="flex items-center justify-between gap-3 border-b px-4 py-3 sm:px-6">
          <div className="min-w-0">
            <h2 className="text-lg font-bold">{title}</h2>
            {subtitle && <p className="truncate text-sm text-slate-600">{subtitle}</p>}
          </div>
          <button type="button" aria-label="ปิด" onClick={onClose}
            className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-slate-100 text-slate-600 hover:bg-slate-200">
            <Icon name="close" className="h-5 w-5" />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
