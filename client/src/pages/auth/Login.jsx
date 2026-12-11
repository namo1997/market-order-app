import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { useGeneralPurchase } from '../../contexts/GeneralPurchaseContext';
import { authAPI } from '../../api/auth';
import { API_BASE_URL } from '../../api/client';
import { Card } from '../../components/common/Card';
import { Button } from '../../components/common/Button';
import { Input } from '../../components/common/Input';
import { Loading } from '../../components/common/Loading';
import { Modal } from '../../components/common/Modal';
import { groupLoginBranches } from '../../utils/loginBranches.js';
import { clearLastLogin, readLastLogin, saveLastLogin } from '../../utils/lastLogin.js';
import { ACCOUNTING_SYSTEMS } from '../../utils/accountingSystems.js';
import { GoogleLoginButton } from './GoogleLoginButton';

const getBranchCode = (branch) => String(branch?.code || '').toUpperCase();
const STORE_PIN = '1997';

const isStoreBranch = (branch) => {
  const code = getBranchCode(branch);
  const name = String(branch?.name || '');
  return code === 'BR001' || name.includes('สโตร์');
};

const isLocalRuntime = () => {
  if (typeof window === 'undefined') return false;
  const host = String(window.location.hostname || '').toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0';
};

const getBranchMeta = (branch) => {
  const code = getBranchCode(branch);
  if (code === 'KK') return { icon: '🛒', type: 'หน้าร้าน', codeLabel: 'KK' };
  if (code === 'SK') return { icon: '🧺', type: 'หน้าร้าน', codeLabel: 'SK' };
  if (code === 'PRODUCT1') return { icon: '🍳', type: 'ครัวกลาง', codeLabel: 'PRD-KK' };
  if (code === 'PRODUCT2') return { icon: '🥘', type: 'ครัวกลาง', codeLabel: 'PRD-SK' };
  if (code === 'BR001') return { icon: '📦', type: 'สโตร์', codeLabel: 'STORE' };
  if (code === 'CENTRAL') return { icon: '🏢', type: 'ส่วนกลาง', codeLabel: 'ADMIN' };
  return { icon: '📍', type: 'สาขา', codeLabel: code || '-' };
};

export const Login = () => {
  const navigate = useNavigate();
  const { user, login, loginSuperAdminWithLineCode, isAdmin } = useAuth();
  const { loginReadonlyPin } = useGeneralPurchase();

  const [step, setStep] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // Step 1: สาขา
  const [branches, setBranches] = useState([]);

  // Step 2: แผนก
  const [departments, setDepartments] = useState([]);
  const [selectedBranch, setSelectedBranch] = useState(null);

  const [selectedDepartment, setSelectedDepartment] = useState(null);
  const [syncModalOpen, setSyncModalOpen] = useState(false);
  const [syncError, setSyncError] = useState('');
  const [syncStatus, setSyncStatus] = useState('');
  const [syncLoading, setSyncLoading] = useState(false);
  const [syncProgress, setSyncProgress] = useState(0);
  const [storePinModalOpen, setStorePinModalOpen] = useState(false);
  const [storePinValue, setStorePinValue] = useState('');
  const [storePinError, setStorePinError] = useState('');
  const [pendingStoreBranch, setPendingStoreBranch] = useState(null);
  const [generalPurchasePinModalOpen, setGeneralPurchasePinModalOpen] = useState(false);
  const [generalPurchasePinValue, setGeneralPurchasePinValue] = useState('');
  const [generalPurchasePinError, setGeneralPurchasePinError] = useState('');
  const [accountingModalOpen, setAccountingModalOpen] = useState(false);
  const bypassStorePin = !import.meta.env.PROD || isLocalRuntime();
  const showSyncButton = !import.meta.env.PROD;
  const { storefrontBranches, kitchenBranches, storeBranch, centralBranch } = groupLoginBranches(branches);
  const lastLogin = readLastLogin(branches);
  // หลังใส่ PIN สาขาสโตร์จากปุ่มแผนกล่าสุด ให้เข้าแผนกนั้นเลย ไม่ต้องเลือกแผนกซ้ำ
  const [pendingLastDepartment, setPendingLastDepartment] = useState(null);
  // เจ้าของสั่ง 10 ธ.ค. 69: ทางลัดต้องยืนยันก่อนเข้า (แตะยืนยันชื่อแผนก); สโตร์ใช้หน้า PIN ที่โชว์ชื่อแผนกเป็นการยืนยันแทน
  const [confirmLastOpen, setConfirmLastOpen] = useState(false);
  const lastLoginNeedsPin = Boolean(lastLogin) && isStoreBranch(lastLogin.branch) && !bypassStorePin;
  const handleLastLoginTap = () => {
    if (!lastLogin) return;
    if (lastLoginNeedsPin) handleBranchCardClick(lastLogin.branch, lastLogin.department);
    else setConfirmLastOpen(true);
  };
  const handleLastLoginConfirm = async () => {
    setConfirmLastOpen(false);
    if (lastLogin) await handleBranchCardClick(lastLogin.branch, lastLogin.department);
  };

  // ถ้า login แล้ว redirect ไปหน้าที่เหมาะสม
  useEffect(() => {
    if (user) {
      navigate(isAdmin ? '/admin/orders' : '/');
    }
  }, [user, navigate, isAdmin]);

  // โหลดรายการสาขา
  useEffect(() => {
    const fetchBranches = async () => {
      try {
        setLoading(true);
        const response = await authAPI.getBranches();
        setBranches(response.data);
      } catch (err) {
        setError('ไม่สามารถโหลดรายการสาขาได้');
      } finally {
        setLoading(false);
      }
    };

    fetchBranches();
  }, []);

  // เมื่อเลือกสาขา
  const handleBranchSelect = async (branch) => {
    try {
      setLoading(true);
      setError('');
      setSelectedBranch(branch);
      setSelectedDepartment(null);
      const response = await authAPI.getDepartments(branch.id);
      setDepartments(response.data);
      setStep(2);
    } catch (err) {
      setError('ไม่สามารถโหลดรายการแผนกได้');
    } finally {
      setLoading(false);
    }
  };

  // เมื่อเลือกแผนก
  const handleDepartmentSelect = async (dept, branch = selectedBranch) => {
    try {
      setLoading(true);
      setError('');
      setSelectedDepartment(dept);
      const result = await login(dept.id);

      if (result.success) {
        saveLastLogin(branch, dept);
      } else {
        setError(result.message || 'เข้าสู่ระบบไม่สำเร็จ');
        // แผนกที่จำไว้ถูกปิด/ลบแล้ว: ลืมไป ให้เลือกใหม่
        if (lastLogin && String(dept.id) === String(lastLogin.department.id)) clearLastLogin();
      }
    } catch (err) {
      setError('เข้าสู่ระบบไม่สำเร็จ');
    } finally {
      setLoading(false);
    }
  };

  // ย้อนกลับ
  const handleBack = () => {
    if (step === 2) {
      setStep(1);
      setDepartments([]);
      setSelectedBranch(null);
      setSelectedDepartment(null);
    }
  };

  const closeStorePinModal = () => {
    if (loading) return;
    setStorePinModalOpen(false);
    setStorePinValue('');
    setStorePinError('');
    setPendingStoreBranch(null);
    setPendingLastDepartment(null);
  };

  const handleBranchCardClick = async (branch, lastDepartment = null) => {
    if (!isStoreBranch(branch) || bypassStorePin) {
      if (lastDepartment) await handleDepartmentSelect(lastDepartment, branch);
      else await handleBranchSelect(branch);
      return;
    }
    setPendingStoreBranch(branch);
    setPendingLastDepartment(lastDepartment);
    setStorePinValue('');
    setStorePinError('');
    setStorePinModalOpen(true);
  };

  const handleStorePinSubmit = async () => {
    if (String(storePinValue || '').trim() !== STORE_PIN) {
      setStorePinError('PIN ไม่ถูกต้อง');
      return;
    }
    const targetBranch = pendingStoreBranch;
    const targetDepartment = pendingLastDepartment;
    setStorePinModalOpen(false);
    setStorePinValue('');
    setStorePinError('');
    setPendingStoreBranch(null);
    setPendingLastDepartment(null);
    if (targetBranch && targetDepartment) {
      await handleDepartmentSelect(targetDepartment, targetBranch);
    } else if (targetBranch) {
      await handleBranchSelect(targetBranch);
    }
  };

  const closeGeneralPurchasePinModal = () => {
    if (loading) return;
    setGeneralPurchasePinModalOpen(false);
    setGeneralPurchasePinValue('');
    setGeneralPurchasePinError('');
  };

  const handleGeneralPurchasePinSubmit = async () => {
    try {
      setLoading(true);
      setGeneralPurchasePinError('');
      await loginReadonlyPin(generalPurchasePinValue);
      setGeneralPurchasePinModalOpen(false);
      setGeneralPurchasePinValue('');
      navigate('/general-purchase/hub');
    } catch (err) {
      setGeneralPurchasePinError(err.response?.data?.message || 'PIN ไม่ถูกต้อง');
    } finally {
      setLoading(false);
    }
  };

  const [superAdminLineEnabled, setSuperAdminLineEnabled] = useState(false);

  // Super Admin เข้าได้ผ่าน LINE Login เท่านั้น (LINE channel เดียวกับ HRMS)
  useEffect(() => {
    let cancelled = false;
    authAPI.getSuperAdminLineStatus().then((enabled) => {
      if (!cancelled) setSuperAdminLineEnabled(enabled);
    });
    return () => { cancelled = true; };
  }, []);

  // กลับมาจาก LINE: แลกโค้ดใช้ครั้งเดียวเป็น session แล้วล้างพารามิเตอร์ออกจาก URL
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const lineCode = params.get('line_code');
    const lineError = params.get('line_error');
    if (!lineCode && !lineError) return;
    window.history.replaceState(null, '', window.location.pathname);
    if (lineError) {
      setError(lineError);
      return;
    }
    (async () => {
      setLoading(true);
      setError('');
      const result = await loginSuperAdminWithLineCode(lineCode);
      if (!result.success) setError(result.message || 'เข้าสู่ระบบไม่สำเร็จ');
      setLoading(false);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSuperAdminLineLogin = () => {
    window.location.href = `${API_BASE_URL}/auth/line/super-admin/start`;
  };

  const handleSyncRailway = async () => {
    let pollTimer = null;
    let stopped = false;
    const pollProgress = async () => {
      if (stopped) return;
      try {
        const res = await authAPI.getSyncRailwayProgress();
        const data = res?.data;
        if (data && typeof data.percent === 'number') {
          setSyncProgress((prev) => {
            // กันไม่ให้ % ถอยหลัง (status update ระหว่างเฟส)
            if (data.percent < prev && data.active) return prev;
            return data.percent;
          });
          if (data.status) setSyncStatus(data.status);
        }
      } catch {
        // ignore polling error — sync ยังทำงานต่อในฝั่ง server
      }
    };
    try {
      setSyncLoading(true);
      setSyncError('');
      setSyncProgress(0);
      setSyncStatus('กำลังเริ่มซิงค์ข้อมูล...');
      pollTimer = setInterval(pollProgress, 500);
      pollProgress();
      const result = await authAPI.syncRailwayDatabase();
      stopped = true;
      if (pollTimer) clearInterval(pollTimer);
      if (!result.success) {
        setSyncStatus('');
        setSyncError(result.message || 'ซิงค์ข้อมูลไม่สำเร็จ');
        setSyncProgress(0);
        return;
      }
      setSyncProgress(100);
      setSyncStatus('ซิงค์ข้อมูลเรียบร้อยแล้ว');
      await new Promise((resolve) => setTimeout(resolve, 500));
      alert('ซิงค์ข้อมูลเสร็จแล้ว');
      await new Promise((resolve) => setTimeout(resolve, 250));
      setSyncModalOpen(false);
      setSyncStatus('');
      setSyncProgress(0);
    } catch (error) {
      setSyncStatus('');
      setSyncProgress(0);
      setSyncError('ซิงค์ข้อมูลไม่สำเร็จ');
    } finally {
      stopped = true;
      if (pollTimer) clearInterval(pollTimer);
      setSyncLoading(false);
    }
  };

  if (loading && branches.length === 0) {
    return <Loading fullScreen />;
  }

  const renderBranchCard = (branch, tone = 'primary') => {
    const meta = getBranchMeta(branch);

    // Tone-based styling with clearer visual hierarchy
    const toneStyles = {
      primary: 'bg-white border-slate-200 text-slate-600 hover:border-blue-400 hover:shadow-md hover:text-blue-600',
      kitchen: 'bg-white border-slate-200 text-slate-600 hover:border-emerald-400 hover:shadow-md hover:text-emerald-600',
      store: 'bg-white border-slate-200 text-slate-600 hover:border-cyan-400 hover:shadow-md hover:text-cyan-600',
      central: 'bg-white border-slate-200 text-slate-600 hover:border-orange-400 hover:shadow-md hover:text-orange-600',
      danger: 'bg-white border-slate-200 text-slate-600 hover:border-rose-400 hover:shadow-md hover:text-rose-600',
    };

    const activeClass = toneStyles[tone] || toneStyles.primary;

    return (
      <button
        key={branch.id}
        onClick={() => handleBranchCardClick(branch)}
        className={`group relative flex items-center gap-3 p-3 w-full rounded-xl border-2 transition-all duration-200 ease-in-out ${activeClass}`}
      >
        <span className="text-2xl shrink-0 transition-transform group-hover:scale-110 duration-200">
          {meta.icon}
        </span>
        <div className="text-left min-w-0">
          <span className="text-sm font-bold leading-tight line-clamp-1 block">
            {branch.name}
          </span>
          <span className="text-[10px] font-semibold text-slate-400">
            {meta.codeLabel}
          </span>
        </div>
      </button>
    );
  };

  return (
    <div className="min-h-[100dvh] bg-slate-50 flex flex-col items-center justify-center p-3 sm:p-6 font-sarabun">

      {/* Main Container */}
      <div className="w-full max-w-md mx-auto">

        {/* Header Logo/Title */}
        <div className="text-center mb-4 animate-fade-in">
          <h1 className="text-2xl font-bold text-slate-800 tracking-tight">
            โซลาว
          </h1>
        </div>

        {/* Card Content */}
        <div className="bg-white rounded-3xl shadow-xl shadow-slate-200/50 border border-slate-100 overflow-hidden animate-fade-slide-up">

          <GoogleLoginButton />
          {/* Progress / Navigation Header */}
          <div className="px-4 py-2.5 border-b border-slate-100 flex items-center justify-between bg-white">
            {step === 1 ? (
              <span className="text-xs font-semibold text-slate-400">เลือกสาขา</span>
            ) : (
              <button
                onClick={handleBack}
                className="flex items-center gap-1 text-xs font-bold text-blue-600 hover:text-blue-700 transition-colors -ml-1 px-1.5 py-0.5 rounded-lg hover:bg-blue-50"
              >
                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="w-4 h-4">
                  <path fillRule="evenodd" d="M17 10a.75.75 0 01-.75.75H5.612l4.158 3.96a.75.75 0 11-1.04 1.08l-5.5-5.25a.75.75 0 010-1.08l5.5-5.25a.75.75 0 111.04 1.08L5.612 9.25H16.25A.75.75 0 0117 10z" clipRule="evenodd" />
                </svg>
                ย้อนกลับ
              </button>
            )}

            <div className="flex gap-1.5">
              <div className={`w-1.5 h-1.5 rounded-full transition-colors duration-300 ${step >= 1 ? 'bg-blue-600' : 'bg-slate-200'}`} />
              <div className={`w-1.5 h-1.5 rounded-full transition-colors duration-300 ${step >= 2 ? 'bg-blue-600' : 'bg-slate-200'}`} />
            </div>
          </div>

          <div className="p-4">
            {error && (
              <div className="mb-3 p-3 rounded-lg bg-red-50 border border-red-100 flex items-start gap-2">
                <span className="text-red-500 text-xs">⚠️</span>
                <p className="text-xs text-red-600 font-medium">{error}</p>
              </div>
            )}

            {loading ? (
              <div className="py-8 flex flex-col items-center justify-center text-slate-400 gap-2">
                <Loading />
                <span className="text-xs animate-pulse">กำลังโหลดข้อมูล...</span>
              </div>
            ) : (
              <>
                {/* Step 1: Branch Selection */}
                {step === 1 && (
                  <div className="space-y-4 animate-fade-in">
                    {/* แผนกล่าสุดของเครื่องนี้: แตะครั้งเดียวเข้า */}
                    {lastLogin && (
                      <button
                        onClick={handleLastLoginTap}
                        aria-label={`เข้า ${lastLogin.department.name} ${lastLogin.branch.name}`}
                        className="group flex items-center gap-3 p-3.5 w-full rounded-xl border-2 border-blue-500 bg-blue-50 hover:bg-blue-100 hover:shadow-md transition-all duration-200"
                      >
                        <span className="text-2xl shrink-0">{getBranchMeta(lastLogin.branch).icon}</span>
                        <span className="text-left leading-tight min-w-0 flex-1">
                          <span className="block text-base font-bold text-blue-700 truncate">{lastLogin.department.name}</span>
                          <span className="block text-xs font-semibold text-slate-500 truncate">{lastLogin.branch.name}</span>
                        </span>
                        <span className="text-xs font-bold text-blue-600 shrink-0">เข้า ›</span>
                      </button>
                    )}

                    {/* Storefront Section */}
                    <div className="space-y-1.5">
                      <h2 className="text-[10px] font-bold text-slate-400 uppercase tracking-wider ml-1">
                        สาขาหน้าร้าน
                      </h2>
                      <div className="grid grid-cols-2 gap-2">
                        {storefrontBranches.map((branch) => renderBranchCard(branch, 'primary'))}
                      </div>
                    </div>

                    {/* Kitchen Section */}
                    {kitchenBranches.length > 0 && (
                      <div className="space-y-1.5">
                        <h2 className="text-[10px] font-bold text-slate-400 uppercase tracking-wider ml-1">
                          ครัวกลาง
                        </h2>
                        <div className="grid grid-cols-2 gap-2">
                          {kitchenBranches.map((branch) => renderBranchCard(branch, 'kitchen'))}
                        </div>
                      </div>
                    )}

                    {/* Other Systems */}
                    <div className="pt-3 border-t border-slate-100 space-y-1.5">
                      <h2 className="text-[10px] font-bold text-slate-400 uppercase tracking-wider ml-1">
                        ระบบอื่นๆ
                      </h2>
                      <div className="grid grid-cols-2 gap-2">
                        {storeBranch && renderBranchCard(storeBranch, 'store')}
                        {centralBranch && renderBranchCard(centralBranch, 'central')}

                        <button
                          onClick={() => setGeneralPurchasePinModalOpen(true)}
                          className="group relative flex items-center gap-3 p-3 w-full rounded-xl border-2 border-slate-200 bg-white hover:border-amber-400 hover:shadow-md transition-all duration-200"
                        >
                          <span className="text-2xl shrink-0 group-hover:scale-110 transition-transform duration-200">🧾</span>
                          <span className="text-left leading-tight">
                            <span className="block text-sm font-bold text-slate-600 group-hover:text-amber-700">
                              สั่งซื้อทั่วไป
                            </span>
                            <span className="block text-[10px] font-semibold text-slate-400">
                              PIN ดูข้อมูลเท่านั้น
                            </span>
                          </span>
                        </button>

                        {/* ระบบบัญชี: แตะแล้วเลือกระบบ (เปิดแท็บใหม่) */}
                        <button
                          onClick={() => setAccountingModalOpen(true)}
                          className="group relative flex items-center gap-3 p-3 w-full rounded-xl border-2 border-slate-200 bg-white hover:border-teal-500 hover:shadow-md transition-all duration-200"
                        >
                          <span className="text-2xl shrink-0 group-hover:scale-110 transition-transform duration-200">📒</span>
                          <span className="text-sm font-bold text-slate-600 group-hover:text-teal-700">ระบบบัญชี</span>
                        </button>

                        {/* Super Admin: LINE Login เท่านั้น */}
                        {superAdminLineEnabled && (
                          <button
                            onClick={handleSuperAdminLineLogin}
                            className="group relative flex items-center gap-3 p-3 w-full rounded-xl border-2 border-slate-200 bg-white hover:border-emerald-500 hover:shadow-md transition-all duration-200"
                          >
                            <span className="text-2xl shrink-0 group-hover:scale-110 transition-transform duration-200">🔐</span>
                            <span className="text-left">
                              <span className="block text-sm font-bold text-slate-600 group-hover:text-emerald-700">Super Admin</span>
                              <span className="block text-[10px] font-semibold text-slate-400">เข้าสู่ระบบด้วย LINE</span>
                            </span>
                          </button>
                        )}

                        {/* Sync Button */}
                        {showSyncButton && (
                          <button
                            onClick={() => setSyncModalOpen(true)}
                            className="group relative flex items-center gap-3 p-3 w-full rounded-xl border-2 border-slate-200 bg-white hover:border-indigo-400 hover:shadow-md transition-all duration-200"
                          >
                            <span className="text-2xl shrink-0 group-hover:scale-110 transition-transform duration-200">🔄</span>
                            <span className="text-sm font-bold text-slate-600 group-hover:text-indigo-600">Sync Data</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {/* Step 2: Department Selection */}
                {step === 2 && (
                  <div className="space-y-3 animate-fade-in">
                    <div className="text-center mb-2">
                      <h2 className="text-base font-bold text-slate-800">
                        {selectedBranch?.name}
                      </h2>
                      <p className="text-xs text-slate-500">เลือกแผนกเพื่อเข้าสู่ระบบ</p>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      {departments.map((dept) => (
                        <button
                          key={dept.id}
                          onClick={() => handleDepartmentSelect(dept)}
                          className="group flex items-center gap-2.5 p-3 w-full rounded-xl border-2 border-slate-200 bg-white hover:border-blue-500 hover:shadow-md hover:bg-blue-50/30 transition-all duration-200"
                        >
                          <span className="text-xl shrink-0 group-hover:scale-110 transition-transform duration-200">
                            👤
                          </span>
                          <span className="text-sm font-bold text-slate-600 group-hover:text-blue-700 leading-tight text-left">
                            {dept.name}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="mt-3 text-center">
          <p className="text-[10px] text-slate-300">
            © 2026 SOLAO
          </p>
        </div>
      </div>

      <Modal
        isOpen={syncModalOpen}
        onClose={() => {
          if (syncLoading) return;
          setSyncModalOpen(false);
          setSyncError('');
          setSyncStatus('');
          setSyncProgress(0);
        }}
        title="ซิงค์ข้อมูลจาก Railway"
        size="small"
      >
        <div className="space-y-4">
          <div className="text-sm text-gray-700">
            ต้องการซิงค์ข้อมูลจาก Railway และทับข้อมูลในเครื่องใช่ไหม?
          </div>
          {syncError && (
            <div className="text-sm text-red-600">{syncError}</div>
          )}
          {syncStatus && (
            <div
              className={`text-sm rounded-md px-3 py-2 border ${syncLoading
                ? 'bg-blue-50 text-blue-700 border-blue-200'
                : 'bg-green-50 text-green-700 border-green-200'
                }`}
            >
              <span className="inline-flex items-center gap-2 mb-2">
                {syncLoading && (
                  <span className="h-3 w-3 rounded-full border-2 border-blue-300 border-t-blue-600 animate-spin" />
                )}
                {syncStatus} ({syncProgress}%)
              </span>
              <div className="h-2 w-full rounded-full bg-white/70 overflow-hidden">
                <div
                  className={`h-full transition-all duration-300 ${syncLoading ? 'bg-blue-500' : 'bg-green-500'
                    }`}
                  style={{ width: `${syncProgress}%` }}
                />
              </div>
            </div>
          )}
          <div className="flex justify-end gap-2">
            <Button
              variant="secondary"
              disabled={syncLoading}
              onClick={() => {
                setSyncModalOpen(false);
                setSyncError('');
                setSyncStatus('');
                setSyncProgress(0);
              }}
            >
              ยกเลิก
            </Button>
            <Button onClick={handleSyncRailway} disabled={syncLoading}>
              {syncLoading ? 'กำลังซิงค์...' : 'ทำต่อ'}
            </Button>
          </div>
        </div>
      </Modal>

      <Modal
        isOpen={confirmLastOpen && Boolean(lastLogin)}
        onClose={() => setConfirmLastOpen(false)}
        title="เข้าใช้งานเป็น"
        size="small"
      >
        {lastLogin && (
          <div className="space-y-4">
            <div className="flex items-center gap-3 rounded-xl bg-blue-50 px-4 py-3">
              <span className="text-3xl shrink-0">{getBranchMeta(lastLogin.branch).icon}</span>
              <span className="min-w-0 leading-tight">
                <span className="block text-xl font-bold text-blue-700 truncate">{lastLogin.department.name}</span>
                <span className="block text-sm font-semibold text-slate-500 truncate">{lastLogin.branch.name}</span>
              </span>
            </div>
            <Button fullWidth size="lg" onClick={handleLastLoginConfirm} disabled={loading}>
              ยืนยันเข้า
            </Button>
            <button
              type="button"
              className="block w-full text-center text-sm font-semibold text-slate-500 py-1"
              onClick={() => setConfirmLastOpen(false)}
            >
              ไม่ใช่ เลือกใหม่
            </button>
          </div>
        )}
      </Modal>

      <Modal
        isOpen={storePinModalOpen}
        onClose={closeStorePinModal}
        title="กรอก PIN เข้าสโตร์"
        size="small"
      >
        {pendingLastDepartment && (
          <div className="mb-3 rounded-xl bg-blue-50 px-3 py-2 text-center">
            <div className="text-lg font-bold text-blue-700">{pendingLastDepartment.name}</div>
            <div className="text-xs font-semibold text-slate-500">{pendingStoreBranch?.name}</div>
          </div>
        )}
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            handleStorePinSubmit();
          }}
        >
          <Input
            type="password"
            value={storePinValue}
            onChange={(e) => {
              setStorePinValue(e.target.value);
              if (storePinError) setStorePinError('');
            }}
            placeholder="กรอก PIN"
          />
          {storePinError && (
            <div className="text-sm text-red-600">{storePinError}</div>
          )}
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={closeStorePinModal}
              disabled={loading}
            >
              ยกเลิก
            </Button>
            <Button type="submit" disabled={loading}>
              ยืนยัน
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        isOpen={accountingModalOpen}
        onClose={() => setAccountingModalOpen(false)}
        title="ระบบบัญชี"
        size="small"
      >
        <div className="space-y-2">
          {ACCOUNTING_SYSTEMS.map((system) => (system.href ? (
            <a
              key={system.key}
              href={system.href}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => setAccountingModalOpen(false)}
              className="group flex items-center gap-3 p-3 w-full rounded-xl border-2 border-slate-200 bg-white hover:border-teal-500 hover:bg-teal-50/40 transition-colors duration-200"
            >
              <span className="text-2xl shrink-0">{system.icon}</span>
              <span className="min-w-0 flex-1 leading-tight">
                <span className="block text-base font-bold text-slate-700 group-hover:text-teal-700">{system.title}</span>
                <span className="block text-xs text-slate-400 truncate">{system.description}</span>
              </span>
              <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="w-4 h-4 shrink-0 text-slate-300 group-hover:text-teal-600" aria-hidden="true">
                <path fillRule="evenodd" d="M5.22 14.78a.75.75 0 001.06 0l7.22-7.22v5.69a.75.75 0 001.5 0v-7.5a.75.75 0 00-.75-.75h-7.5a.75.75 0 000 1.5h5.69l-7.22 7.22a.75.75 0 000 1.06z" clipRule="evenodd" />
              </svg>
            </a>
          ) : system.to ? (
            <button
              key={system.key}
              type="button"
              onClick={() => { setAccountingModalOpen(false); navigate(system.to); }}
              className="group flex items-center gap-3 p-3 w-full rounded-xl border-2 border-slate-200 bg-white text-left hover:border-teal-500 hover:bg-teal-50/40 transition-colors duration-200"
            >
              <span className="text-2xl shrink-0">{system.icon}</span>
              <span className="min-w-0 flex-1 leading-tight">
                <span className="block text-base font-bold text-slate-700 group-hover:text-teal-700">{system.title}</span>
                <span className="block text-xs text-slate-400 truncate">{system.description}</span>
              </span>
              <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="w-4 h-4 shrink-0 text-slate-300 group-hover:text-teal-600" aria-hidden="true">
                <path fillRule="evenodd" d="M7.21 14.77a.75.75 0 01.02-1.06L11.168 10 7.23 6.29a.75.75 0 111.04-1.08l4.5 4.25a.75.75 0 010 1.08l-4.5 4.25a.75.75 0 01-1.06-.02z" clipRule="evenodd" />
              </svg>
            </button>
          ) : (
            <button
              key={system.key}
              type="button"
              disabled
              className="flex items-center gap-3 p-3 w-full rounded-xl border-2 border-dashed border-slate-200 bg-slate-50 text-left cursor-not-allowed"
            >
              <span className="text-2xl shrink-0 grayscale opacity-60">{system.icon}</span>
              <span className="min-w-0 flex-1 text-base font-bold text-slate-400">{system.title}</span>
              <span className="shrink-0 rounded-full bg-slate-200 px-2 py-0.5 text-[11px] font-bold text-slate-500">เร็วๆ นี้</span>
            </button>
          )))}
        </div>
      </Modal>

      <Modal
        isOpen={generalPurchasePinModalOpen}
        onClose={closeGeneralPurchasePinModal}
        title="ดูระบบสั่งซื้อทั่วไป"
        size="small"
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            handleGeneralPurchasePinSubmit();
          }}
        >
          <div className="rounded-2xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            PIN สำหรับดูข้อมูลเท่านั้น การสร้าง PR ต้องเข้าจากแอพหัวหน้างาน
          </div>
          <Input
            type="password"
            value={generalPurchasePinValue}
            onChange={(e) => {
              setGeneralPurchasePinValue(e.target.value);
              if (generalPurchasePinError) setGeneralPurchasePinError('');
            }}
            placeholder="กรอก PIN"
          />
          {generalPurchasePinError && (
            <div className="text-sm text-red-600">{generalPurchasePinError}</div>
          )}
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={closeGeneralPurchasePinModal}
              disabled={loading}
            >
              ยกเลิก
            </Button>
            <Button type="submit" disabled={loading}>
              ยืนยันเพื่อดูข้อมูล
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
