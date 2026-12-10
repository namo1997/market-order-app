import crypto from 'node:crypto';

// PIN login for shop devices. Staff tokens are bound to one branch; the admin token
// opens every branch and the settings page. Tokens are HMAC-signed, not stored.

export const hashPin = (pin) => {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(pin), salt, 32).toString('hex');
  return `scrypt:${salt}:${hash}`;
};

export const verifyPin = (pin, stored) => {
  const [kind, salt, hash] = String(stored || '').split(':');
  if (kind !== 'scrypt' || !salt || !hash) return false;
  const got = crypto.scryptSync(String(pin ?? ''), salt, 32);
  const want = Buffer.from(hash, 'hex');
  return want.length === got.length && crypto.timingSafeEqual(got, want);
};

export const isValidPinFormat = (pin) => /^\d{4,8}$/.test(String(pin ?? ''));

const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');

export const createTokens = (secret, hours) => {
  if (!secret || secret.length < 16) throw new Error('BOOKING_TOKEN_SECRET must be at least 16 characters');
  const sign = (body) => crypto.createHmac('sha256', secret).update(body).digest('base64url');
  return {
    issue(claims, now = Date.now()) {
      const body = b64({ ...claims, exp: now + hours * 3600000 });
      return `${body}.${sign(body)}`;
    },
    read(token, now = Date.now()) {
      const [body, sig] = String(token || '').split('.');
      if (!body || !sig) return null;
      const want = sign(body);
      if (want.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(want), Buffer.from(sig))) return null;
      try {
        const claims = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
        return claims.exp > now ? claims : null;
      } catch {
        return null;
      }
    }
  };
};

// Simple in-memory limiter: N failures per key within the window locks the key.
export const createAttemptLimiter = ({ max = 5, windowMs = 10 * 60000 } = {}) => {
  const fails = new Map();
  const live = (key, now) => (fails.get(key) || []).filter((t) => now - t < windowMs);
  return {
    blocked(key, now = Date.now()) { return live(key, now).length >= max; },
    fail(key, now = Date.now()) { fails.set(key, [...live(key, now), now]); },
    reset(key) { fails.delete(key); }
  };
};

// Fixed-window request limiter for the public booking endpoint.
export const createRateLimiter = ({ max, windowMs }) => {
  const hits = new Map();
  return (key, now = Date.now()) => {
    const list = (hits.get(key) || []).filter((t) => now - t < windowMs);
    list.push(now);
    hits.set(key, list);
    if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < windowMs)) hits.delete(k);
    return list.length <= max;
  };
};
