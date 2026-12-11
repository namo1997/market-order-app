const TOKEN_KEY = 'tb_session';

export const session = {
  get() { try { return JSON.parse(localStorage.getItem(TOKEN_KEY) || 'null'); } catch { return null; } },
  set(value) { localStorage.setItem(TOKEN_KEY, JSON.stringify(value)); },
  clear() { localStorage.removeItem(TOKEN_KEY); }
};

// No-PIN mode (server BOOKING_OPEN_ACCESS): store an owner session without a token so the
// staff and settings pages open straight away. If PINs come back, the 401 clears it.
export const openSession = async () => {
  if (session.get()) return session.get();
  try {
    const res = await fetch('/api/auth/mode');
    const mode = await res.json();
    if (mode.pin === false) {
      const s = { token: '', role: 'admin', branch: null, open: true };
      session.set(s);
      return s;
    }
  } catch { /* offline: fall back to the PIN screen */ }
  return null;
};

export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error || 'ระบบขัดข้อง');
    this.status = status;
    this.code = body?.code;
    this.fields = body?.fields || {};
  }
}

export const api = async (method, url, body) => {
  const s = session.get();
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json', ...(s?.token ? { Authorization: `Bearer ${s.token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
  } catch {
    throw new ApiError(0, { error: 'ต่ออินเทอร์เน็ตไม่ได้', code: 'offline' });
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401 && url.startsWith('/api/staff')) session.clear();
    throw new ApiError(res.status, data);
  }
  return data;
};

// Upload one image (already resized) as the raw request body.
export const uploadImage = async (url, blob) => {
  const s = session.get();
  let res;
  try {
    res = await fetch(url, { method: 'POST', headers: { 'Content-Type': blob.type || 'image/webp', ...(s?.token ? { Authorization: `Bearer ${s.token}` } : {}) }, body: blob });
  } catch {
    throw new ApiError(0, { error: 'ต่ออินเทอร์เน็ตไม่ได้', code: 'offline' });
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data || { error: res.status === 413 ? 'ไฟล์ใหญ่เกินไป' : 'อัปโหลดไม่สำเร็จ' });
  return data;
};
