import { Link, useLocation } from 'react-router-dom';

export const BackToSettings = ({ className = '' }) => {
  const { state } = useLocation();

  return (
    <Link
      to="/admin/settings"
      state={{ settings: state?.settings }}
      className={`inline-flex min-h-11 items-center gap-2 px-3 py-2 border border-gray-200 rounded-lg text-sm text-gray-700 hover:bg-gray-50 ${className}`}
    >
      ← ตั้งค่าระบบ
    </Link>
  );
};
