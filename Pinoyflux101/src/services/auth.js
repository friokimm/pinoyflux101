'use strict';

const crypto = require('node:crypto');

const COOKIE_NAME = 'pinoyflux_session';
const CSRF_COOKIE_NAME = 'pinoyflux_csrf';
const RATE_WINDOW_MS = 15 * 60 * 1000;
const RATE_MAX_ATTEMPTS = 10;
const REGISTER_MAX_ATTEMPTS = 8;

const PROXY_HEADERS = [
  'cf-connecting-ip',
  'cf-ray',
  'cf-visitor',
  'x-forwarded-for',
  'x-forwarded-host',
  'x-forwarded-proto',
  'x-real-ip',
  'forwarded',
  'via',
];

function sanitizeFullName(raw) {
  return String(raw || '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return { hash, salt };
}

function verifyPassword(password, expectedHash, salt) {
  const actual = Buffer.from(
    crypto.scryptSync(String(password), salt, 64).toString('hex'),
    'hex',
  );
  const expected = Buffer.from(expectedHash, 'hex');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function timingSafeStringEqual(a, b) {
  const bufA = Buffer.from(String(a || ''));
  const bufB = Buffer.from(String(b || ''));
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function parseCookies(cookieHeader) {
  const cookies = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return cookies;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        cookies[key] = decodeURIComponent(val);
      } catch {
        cookies[key] = val;
      }
    }
  }
  return cookies;
}

function formatSetupCode(rawHex) {
  const upper = rawHex.toUpperCase();
  return `${upper.slice(0, 4)}-${upper.slice(4, 8)}-${upper.slice(8, 12)}-${upper.slice(12, 16)}`;
}

function normalizeSetupCode(code) {
  return String(code || '').replace(/[\s-]+/g, '').toUpperCase();
}

function isLoopbackAddress(addr) {
  if (!addr) return false;
  const s = String(addr).trim().toLowerCase();
  return s === '127.0.0.1' || s === '::1' || s === '::ffff:127.0.0.1';
}

function extractHostWithoutPort(hostHeader) {
  const raw = String(hostHeader || '').split(',')[0].trim().toLowerCase();
  if (!raw) return '';
  if (raw.startsWith('[')) {
    const end = raw.indexOf(']');
    return end !== -1 ? raw.slice(0, end + 1) : raw;
  }
  return raw.split(':')[0];
}

function isProxiedOrNonLocalRequest(req) {
  for (const header of PROXY_HEADERS) {
    if (req.get(header)) return true;
  }
  const hostName = extractHostWithoutPort(req.get('host'));
  if (hostName && !['127.0.0.1', 'localhost', '[::1]'].includes(hostName)) {
    return true;
  }
  const remote = req.socket?.remoteAddress;
  if (remote && !isLoopbackAddress(remote)) {
    return true;
  }
  return false;
}

function getClientIp(req) {
  const remote = req?.socket?.remoteAddress || req?.ip || 'unknown';
  const cfIp = String(req?.get?.('cf-connecting-ip') || '').trim();
  const cfRay = String(req?.get?.('cf-ray') || '').trim();
  if (cfIp && cfRay && isLoopbackAddress(remote)) {
    return `cf:${cfIp.slice(0, 64)}`;
  }
  return String(req?.ip || remote || 'unknown');
}

function createAuthService({ db, now = Date.now, options = {} }) {
  const sessionTtlHours = Number(
    options.sessionTtlHours ?? process.env.SESSION_TTL_HOURS ?? 24,
  );
  const attemptsByIp = new Map();
  const registerAttemptsByIp = new Map();

  let csrfSecret = db.getMeta('csrf_secret', null);
  if (!csrfSecret) {
    csrfSecret = crypto.randomBytes(32).toString('hex');
    db.setMeta('csrf_secret', csrfSecret);
  }

  const configuredSetupToken = String(
    options.setupToken ?? process.env.SETUP_TOKEN ?? '',
  ).trim();
  const allowRemoteSetup =
    Boolean(options.allowRemoteSetup) ||
    String(process.env.ALLOW_REMOTE_SETUP || 'false').toLowerCase() === 'true';

  let ephemeralSetupCode = null;
  bootstrapInitialUsers();

  if (!hasAnyUsers() && configuredSetupToken.length < 16) {
    ephemeralSetupCode = formatSetupCode(crypto.randomBytes(8).toString('hex'));
  }

  function bootstrapInitialUsers() {
    const count = db.prepare('SELECT COUNT(*) AS c FROM users').get().c;
    if (count > 0) return;

    const adminUser = (
      options.adminUsername ??
      process.env.ADMIN_USERNAME ??
      'admin'
    ).trim();
    const adminPass =
      options.adminPassword ?? process.env.ADMIN_PASSWORD ?? '';
    const viewerUser = (
      options.viewerUsername ??
      process.env.VIEWER_USERNAME ??
      'viewer'
    ).trim();
    const viewerPass =
      options.viewerPassword ?? process.env.VIEWER_PASSWORD ?? '';

    if (adminUser && adminPass.length >= 8) {
      createUser({ username: adminUser, password: adminPass, role: 'admin' });
    }
    if (viewerUser && viewerPass.length >= 8) {
      createUser({ username: viewerUser, password: viewerPass, role: 'viewer' });
    }
  }

  function hasAnyUsers() {
    return db.prepare('SELECT COUNT(*) AS c FROM users').get().c > 0;
  }

  function getSetupBootstrapInfo() {
    if (hasAnyUsers()) {
      ephemeralSetupCode = null;
      return { required: false, code: null, fromEnv: false };
    }
    if (configuredSetupToken.length >= 16) {
      return { required: true, code: null, fromEnv: true };
    }
    if (!ephemeralSetupCode) {
      ephemeralSetupCode = formatSetupCode(crypto.randomBytes(8).toString('hex'));
    }
    return { required: true, code: ephemeralSetupCode, fromEnv: false };
  }

  function verifySetupRequest(req, suppliedCode) {
    if (hasAnyUsers()) {
      ephemeralSetupCode = null;
      return {
        ok: false,
        status: 409,
        error: 'Initial administrator account is already configured.',
      };
    }

    const clientIp = getClientIp(req);
    const rate = checkRateLimit(clientIp);
    if (rate.blocked) {
      return {
        ok: false,
        status: 429,
        retryAfterSec: rate.retryAfterSec,
        error: 'Too many failed setup attempts. Please try again later.',
      };
    }

    const proxied = isProxiedOrNonLocalRequest(req);
    if (proxied && !(allowRemoteSetup && configuredSetupToken.length >= 16)) {
      auditLog({
        actor: 'anonymous',
        role: null,
        action: 'auth.setup_blocked_proxy',
        targetType: 'system',
        targetId: 'initial_setup',
        details: { host: req.get('host') || null },
        ip: clientIp,
      });
      return {
        ok: false,
        status: 403,
        error:
          'First-time administrator setup is restricted to direct local host access and is blocked over reverse proxies or remote tunnels.',
      };
    }

    const rawSupplied = String(
      suppliedCode ?? req.get('x-setup-token') ?? '',
    ).trim();

    let authorized = false;
    if (configuredSetupToken.length >= 16) {
      authorized = timingSafeStringEqual(rawSupplied, configuredSetupToken);
    } else if (ephemeralSetupCode) {
      authorized = timingSafeStringEqual(
        normalizeSetupCode(rawSupplied),
        normalizeSetupCode(ephemeralSetupCode),
      );
    }

    if (!authorized) {
      recordFailedAttempt(clientIp);
      auditLog({
        actor: 'anonymous',
        role: null,
        action: 'auth.setup_failed',
        targetType: 'system',
        targetId: 'initial_setup',
        details: { reason: 'invalid_setup_code' },
        ip: clientIp,
      });
      return {
        ok: false,
        status: 403,
        error:
          'A valid setup authorization code is required. Check the local server startup console or configure SETUP_TOKEN.',
      };
    }

    clearFailedAttempts(clientIp);
    return { ok: true };
  }

  function completeInitialSetup({ fullName = 'Administrator', username, password, ip, userAgent }) {
    if (hasAnyUsers()) {
      ephemeralSetupCode = null;
      const err = new Error('Initial administrator account is already configured.');
      err.status = 409;
      throw err;
    }
    const cleanName = sanitizeFullName(fullName) || 'Administrator';
    const user = createUser({
      fullName: cleanName,
      username,
      password,
      role: 'admin',
      approvalStatus: 'approved',
      active: 1,
    });
    ephemeralSetupCode = null;
    auditLog({
      actor: user.username,
      role: 'admin',
      action: 'auth.initial_setup',
      targetType: 'user',
      targetId: user.id,
      details: { username: user.username },
      ip,
    });
    return login({
      username: user.username,
      password,
      ip,
      userAgent,
    });
  }

  function createUser({
    fullName = '',
    username,
    password,
    role = 'viewer',
    approvalStatus = 'approved',
    active = 1,
    approvedBy = null,
  }) {
    const cleanName = sanitizeFullName(fullName);
    if (cleanName.length > 80) {
      throw new Error('Full name must be 80 characters or fewer.');
    }
    const clean = String(username || '').trim().toLowerCase();
    if (!/^[a-z0-9._-]{3,32}$/.test(clean)) {
      throw new Error(
        'Username must be 3–32 characters (letters, numbers, dot, dash, underscore).',
      );
    }
    if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
      throw new Error('Password must be 8–128 characters long.');
    }
    if (!['admin', 'viewer'].includes(role)) {
      throw new Error('Role must be admin or viewer.');
    }
    if (!['pending', 'approved', 'rejected'].includes(approvalStatus)) {
      throw new Error('Invalid approval status.');
    }
    const existing = db
      .prepare('SELECT id FROM users WHERE username = ?')
      .get(clean);
    if (existing) {
      const err = new Error('Username already exists.');
      err.status = 409;
      throw err;
    }
    const { hash, salt } = hashPassword(password);
    const ts = new Date(now()).toISOString();
    const id = crypto.randomUUID();
    const isActive = approvalStatus === 'approved' && active ? 1 : 0;
    const approvedAt = approvalStatus === 'approved' ? ts : null;
    db.prepare(
      `INSERT INTO users (
         id, full_name, username, password_hash, password_salt, role,
         active, approval_status, approved_by, approved_at, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      cleanName,
      clean,
      hash,
      salt,
      role,
      isActive,
      approvalStatus,
      approvedBy,
      approvedAt,
      ts,
      ts,
    );
    ephemeralSetupCode = null;
    return {
      id,
      fullName: cleanName,
      username: clean,
      role,
      active: isActive,
      approvalStatus,
      createdAt: ts,
    };
  }

  function registerAccount({ fullName, username, password, confirmPassword, ip = null }) {
    if (!hasAnyUsers()) {
      const err = new Error(
        'Initial local administrator setup must be completed before registering new accounts.',
      );
      err.status = 409;
      throw err;
    }
    const rate = checkMapRateLimit(registerAttemptsByIp, ip, REGISTER_MAX_ATTEMPTS);
    if (rate.blocked) {
      const err = new Error('Too many registration attempts. Please try again later.');
      err.status = 429;
      err.retryAfterSec = rate.retryAfterSec;
      throw err;
    }
    recordMapAttempt(registerAttemptsByIp, ip);

    const cleanName = sanitizeFullName(fullName);
    if (cleanName.length < 2 || cleanName.length > 80) {
      const err = new Error('Full name must be 2–80 characters long.');
      err.status = 400;
      throw err;
    }
    if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
      const err = new Error('Password must be 8–128 characters long.');
      err.status = 400;
      throw err;
    }
    if (confirmPassword !== undefined && password !== confirmPassword) {
      const err = new Error('Passwords do not match.');
      err.status = 400;
      throw err;
    }

    // Public self-registration ALWAYS creates a pending, inactive Viewer account.
    const created = createUser({
      fullName: cleanName,
      username,
      password,
      role: 'viewer',
      approvalStatus: 'pending',
      active: 0,
      approvedBy: null,
    });
    auditLog({
      actor: created.username,
      role: 'viewer',
      action: 'auth.register_pending',
      targetType: 'user',
      targetId: created.id,
      details: { username: created.username, fullName: created.fullName, approvalStatus: 'pending' },
      ip,
    });
    return created;
  }

  function listUsers() {
    return db
      .prepare(
        `SELECT id, full_name, username, role, active, approval_status,
                approved_by, approved_at, created_at, updated_at
         FROM users
         ORDER BY CASE approval_status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END,
                  created_at ASC`,
      )
      .all();
  }

  function reviewUserRegistration({ targetUserId, decision, role = 'viewer', actorUser, ip = null }) {
    const cleanDecision = String(decision || '').trim().toLowerCase();
    if (!['approve', 'reject'].includes(cleanDecision)) {
      const err = new Error('Decision must be approve or reject.');
      err.status = 400;
      throw err;
    }
    const assignedRole = ['admin', 'viewer'].includes(role) ? role : 'viewer';
    const target = db
      .prepare('SELECT id, full_name, username, role, active, approval_status FROM users WHERE id = ?')
      .get(targetUserId);
    if (!target) {
      const err = new Error('User account not found.');
      err.status = 404;
      throw err;
    }
    if (actorUser && target.id === actorUser.id && cleanDecision === 'reject') {
      const err = new Error('You cannot reject your own active account.');
      err.status = 409;
      throw err;
    }
    if (cleanDecision === 'reject' && target.role === 'admin' && target.active) {
      const activeAdmins = db
        .prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'admin' AND active = 1 AND approval_status = 'approved'")
        .get().c;
      if (activeAdmins <= 1) {
        const err = new Error('Cannot reject the last active administrator account.');
        err.status = 409;
        throw err;
      }
    }

    const ts = new Date(now()).toISOString();
    const nextStatus = cleanDecision === 'approve' ? 'approved' : 'rejected';
    const nextActive = cleanDecision === 'approve' ? 1 : 0;
    const nextRole = cleanDecision === 'approve' ? assignedRole : 'viewer';

    db.transaction(() => {
      db.prepare(
        `UPDATE users
         SET approval_status = ?, active = ?, role = ?, approved_by = ?, approved_at = ?, updated_at = ?
         WHERE id = ?`,
      ).run(nextStatus, nextActive, nextRole, actorUser?.username || 'admin', ts, ts, target.id);
      if (!nextActive) {
        db.prepare('DELETE FROM sessions WHERE user_id = ?').run(target.id);
      }
    });

    auditLog({
      actor: actorUser?.username || 'admin',
      role: actorUser?.role || 'admin',
      action: cleanDecision === 'approve' ? 'user.approve' : 'user.reject',
      targetType: 'user',
      targetId: target.id,
      details: { username: target.username, decision: cleanDecision, role: nextRole },
      ip,
    });
    return {
      id: target.id,
      fullName: target.full_name || '',
      username: target.username,
      role: nextRole,
      active: nextActive,
      approvalStatus: nextStatus,
      updatedAt: ts,
    };
  }

  function setUserRole({ targetUserId, role, actorUser, ip = null }) {
    if (!['admin', 'viewer'].includes(role)) {
      const err = new Error('Role must be admin or viewer.');
      err.status = 400;
      throw err;
    }
    const target = db
      .prepare('SELECT id, username, role, active, approval_status FROM users WHERE id = ?')
      .get(targetUserId);
    if (!target) {
      const err = new Error('User account not found.');
      err.status = 404;
      throw err;
    }
    if (target.approval_status !== 'approved') {
      const err = new Error('Approve the account before changing its role.');
      err.status = 409;
      throw err;
    }
    if (actorUser && target.id === actorUser.id && role !== 'admin') {
      const err = new Error('You cannot demote your own administrator account.');
      err.status = 409;
      throw err;
    }
    if (target.role === 'admin' && role !== 'admin' && target.active) {
      const activeAdmins = db
        .prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'admin' AND active = 1 AND approval_status = 'approved'")
        .get().c;
      if (activeAdmins <= 1) {
        const err = new Error('Cannot demote the last active administrator account.');
        err.status = 409;
        throw err;
      }
    }
    const ts = new Date(now()).toISOString();
    db.transaction(() => {
      db.prepare('UPDATE users SET role = ?, updated_at = ? WHERE id = ?').run(role, ts, target.id);
      if (role !== 'admin') {
        db.prepare('DELETE FROM sessions WHERE user_id = ?').run(target.id);
      } else {
        db.prepare('UPDATE sessions SET role = ? WHERE user_id = ?').run(role, target.id);
      }
    });
    auditLog({
      actor: actorUser?.username || 'admin',
      role: actorUser?.role || 'admin',
      action: 'user.change_role',
      targetType: 'user',
      targetId: target.id,
      details: { username: target.username, previousRole: target.role, role },
      ip,
    });
    return { id: target.id, username: target.username, role, active: target.active, updatedAt: ts };
  }

  function adminResetPassword({ targetUserId, newPassword, actorUser, ip = null }) {
    const target = db
      .prepare('SELECT id, username, role FROM users WHERE id = ?')
      .get(targetUserId);
    if (!target) {
      const err = new Error('User account not found.');
      err.status = 404;
      throw err;
    }
    if (typeof newPassword !== 'string' || newPassword.length < 8 || newPassword.length > 128) {
      const err = new Error('New password must be 8–128 characters long.');
      err.status = 400;
      throw err;
    }
    const { hash, salt } = hashPassword(newPassword);
    const ts = new Date(now()).toISOString();
    db.transaction(() => {
      db.prepare(
        'UPDATE users SET password_hash = ?, password_salt = ?, updated_at = ? WHERE id = ?',
      ).run(hash, salt, ts, target.id);
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(target.id);
    });
    auditLog({
      actor: actorUser?.username || 'admin',
      role: actorUser?.role || 'admin',
      action: 'user.admin_reset_password',
      targetType: 'user',
      targetId: target.id,
      details: { username: target.username },
      ip,
    });
    return { ok: true, id: target.id, username: target.username, updatedAt: ts };
  }

  function changePassword({ userId, currentPassword, newPassword, keepSessionToken = null, ip = null }) {
    const user = db
      .prepare('SELECT * FROM users WHERE id = ? AND active = 1')
      .get(userId);
    if (!user) {
      const err = new Error('User account not found.');
      err.status = 404;
      throw err;
    }
    if (!verifyPassword(currentPassword || '', user.password_hash, user.password_salt)) {
      const err = new Error('Current password is incorrect.');
      err.status = 400;
      throw err;
    }
    if (typeof newPassword !== 'string' || newPassword.length < 8) {
      const err = new Error('New password must be at least 8 characters long.');
      err.status = 400;
      throw err;
    }
    if (newPassword === currentPassword) {
      const err = new Error('New password must differ from your current password.');
      err.status = 400;
      throw err;
    }
    const { hash, salt } = hashPassword(newPassword);
    const ts = new Date(now()).toISOString();
    db.transaction(() => {
      db.prepare(
        'UPDATE users SET password_hash = ?, password_salt = ?, updated_at = ? WHERE id = ?',
      ).run(hash, salt, ts, user.id);
      if (keepSessionToken) {
        db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(
          user.id,
          hashToken(keepSessionToken),
        );
      } else {
        db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
      }
    });
    auditLog({
      actor: user.username,
      role: user.role,
      action: 'user.change_password',
      targetType: 'user',
      targetId: user.id,
      details: {},
      ip,
    });
    return { ok: true, updatedAt: ts };
  }

  function setUserActive({ targetUserId, active, actorUser, ip = null }) {
    const target = db
      .prepare('SELECT id, username, role, active, approval_status FROM users WHERE id = ?')
      .get(targetUserId);
    if (!target) {
      const err = new Error('User account not found.');
      err.status = 404;
      throw err;
    }
    const nextActive = active ? 1 : 0;
    if (nextActive === 1 && target.approval_status !== 'approved') {
      const err = new Error('Approve pending or rejected registrations explicitly before enabling access.');
      err.status = 409;
      throw err;
    }
    if (actorUser && target.id === actorUser.id && nextActive === 0) {
      const err = new Error('You cannot deactivate your own active account.');
      err.status = 409;
      throw err;
    }
    if (target.role === 'admin' && nextActive === 0) {
      const activeAdmins = db
        .prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'admin' AND active = 1 AND approval_status = 'approved'")
        .get().c;
      if (activeAdmins <= 1) {
        const err = new Error('Cannot deactivate the last active administrator account.');
        err.status = 409;
        throw err;
      }
    }
    const ts = new Date(now()).toISOString();
    db.transaction(() => {
      db.prepare('UPDATE users SET active = ?, updated_at = ? WHERE id = ?').run(
        nextActive,
        ts,
        target.id,
      );
      if (nextActive === 0) {
        db.prepare('DELETE FROM sessions WHERE user_id = ?').run(target.id);
      }
    });
    auditLog({
      actor: actorUser?.username || 'admin',
      role: actorUser?.role || 'admin',
      action: nextActive ? 'user.activate' : 'user.deactivate',
      targetType: 'user',
      targetId: target.id,
      details: { username: target.username, active: Boolean(nextActive) },
      ip,
    });
    return { id: target.id, username: target.username, role: target.role, active: nextActive, updatedAt: ts };
  }

  function pruneRateLimitMap(map, current) {
    if (map.size <= 100) return;
    for (const [k, v] of map.entries()) {
      if (current - v.windowStart > RATE_WINDOW_MS) {
        map.delete(k);
      }
    }
  }

  function checkMapRateLimit(map, ip, maxAttempts) {
    const key = ip || 'unknown';
    const current = now();
    pruneRateLimitMap(map, current);
    const entry = map.get(key);
    if (!entry || current - entry.windowStart > RATE_WINDOW_MS) {
      return { blocked: false, remaining: maxAttempts };
    }
    if (entry.count >= maxAttempts) {
      const retryAfterSec = Math.ceil(
        (RATE_WINDOW_MS - (current - entry.windowStart)) / 1000,
      );
      return { blocked: true, retryAfterSec };
    }
    return { blocked: false, remaining: maxAttempts - entry.count };
  }

  function recordMapAttempt(map, ip) {
    const key = ip || 'unknown';
    const current = now();
    pruneRateLimitMap(map, current);
    const entry = map.get(key);
    if (!entry || current - entry.windowStart > RATE_WINDOW_MS) {
      map.set(key, { count: 1, windowStart: current });
    } else {
      entry.count += 1;
    }
  }

  function checkRateLimit(ip) {
    return checkMapRateLimit(attemptsByIp, ip, RATE_MAX_ATTEMPTS);
  }

  function recordFailedAttempt(ip) {
    recordMapAttempt(attemptsByIp, ip);
  }

  function clearFailedAttempts(ip) {
    attemptsByIp.delete(ip || 'unknown');
  }

  function getCsrfTokenForSession(rawToken) {
    if (!rawToken) return null;
    return crypto
      .createHmac('sha256', csrfSecret)
      .update(hashToken(rawToken))
      .digest('hex');
  }

  function login({ username, password, ip, userAgent }) {
    const rate = checkRateLimit(ip);
    if (rate.blocked) {
      const err = new Error('Too many failed login attempts. Please try again later.');
      err.status = 429;
      err.retryAfterSec = rate.retryAfterSec;
      throw err;
    }

    const clean = String(username || '').trim().toLowerCase();
    const user = db
      .prepare('SELECT * FROM users WHERE username = ?')
      .get(clean);

    if (!user || !verifyPassword(password || '', user.password_hash, user.password_salt)) {
      recordFailedAttempt(ip);
      auditLog({
        actor: clean || 'anonymous',
        role: null,
        action: 'auth.login_failed',
        targetType: 'user',
        targetId: clean || null,
        details: { reason: 'invalid_credentials' },
        ip,
      });
      const err = new Error('Invalid username or password.');
      err.status = 401;
      throw err;
    }

    if (user.approval_status === 'pending') {
      auditLog({
        actor: user.username,
        role: user.role,
        action: 'auth.login_blocked_pending',
        targetType: 'user',
        targetId: user.id,
        details: {},
        ip,
      });
      const err = new Error(
        'Your account is pending administrator approval. An administrator must approve Viewer access before you can sign in.',
      );
      err.status = 403;
      err.code = 'ACCOUNT_PENDING';
      throw err;
    }

    if (user.approval_status === 'rejected') {
      const err = new Error('This account registration was not approved by an administrator.');
      err.status = 403;
      err.code = 'ACCOUNT_REJECTED';
      throw err;
    }

    if (!user.active) {
      recordFailedAttempt(ip);
      const err = new Error('Invalid username or password.');
      err.status = 401;
      throw err;
    }

    clearFailedAttempts(ip);
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashToken(rawToken);
    const csrfToken = getCsrfTokenForSession(rawToken);
    const createdMs = now();
    const createdIso = new Date(createdMs).toISOString();
    const expiresIso = new Date(
      createdMs + sessionTtlHours * 3600 * 1000,
    ).toISOString();

    db.prepare(
      `INSERT INTO sessions (token_hash, user_id, username, role, ip_address, user_agent, created_at, expires_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      tokenHash,
      user.id,
      user.username,
      user.role,
      ip || null,
      String(userAgent || '').slice(0, 200),
      createdIso,
      expiresIso,
      createdIso,
    );

    auditLog({
      actor: user.username,
      role: user.role,
      action: 'auth.login',
      targetType: 'session',
      targetId: user.id,
      details: {},
      ip,
    });

    return {
      token: rawToken,
      csrfToken,
      expiresAt: expiresIso,
      user: {
        id: user.id,
        fullName: user.full_name || '',
        username: user.username,
        role: user.role,
      },
    };
  }

  function logout(rawToken, ip) {
    if (!rawToken) return;
    const tokenHash = hashToken(rawToken);
    const session = db
      .prepare('SELECT username, role, user_id FROM sessions WHERE token_hash = ?')
      .get(tokenHash);
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    if (session) {
      auditLog({
        actor: session.username,
        role: session.role,
        action: 'auth.logout',
        targetType: 'session',
        targetId: session.user_id,
        details: {},
        ip,
      });
    }
  }

  function validateSession(rawToken) {
    if (!rawToken) return null;
    const tokenHash = hashToken(rawToken);
    const session = db
      .prepare(
        `SELECT s.*, u.full_name AS user_full_name, u.role AS current_role
         FROM sessions s
         INNER JOIN users u ON u.id = s.user_id AND u.active = 1 AND u.approval_status = 'approved'
         WHERE s.token_hash = ?`,
      )
      .get(tokenHash);
    if (!session) return null;
    const currentIso = new Date(now()).toISOString();
    if (session.expires_at <= currentIso) {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
      return null;
    }
    db.prepare('UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?').run(
      currentIso,
      tokenHash,
    );
    return {
      id: session.user_id,
      fullName: session.user_full_name || '',
      username: session.username,
      role: session.current_role || session.role,
      expiresAt: session.expires_at,
    };
  }

  function purgeExpiredSessions() {
    db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(
      new Date(now()).toISOString(),
    );
  }

  function isSecureRequest(req) {
    if (!req) return false;
    if (req.secure) return true;
    const forwardedProto = String(req.get?.('x-forwarded-proto') || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    if (forwardedProto === 'https') return true;
    const cfVisitor = String(req.get?.('cf-visitor') || '').toLowerCase();
    if (cfVisitor.includes('"https"')) return true;
    return false;
  }

  function setSessionCookie(req, res, token) {
    const isSecure = isSecureRequest(req);
    const maxAgeSec = Math.max(60, Math.round(sessionTtlHours * 3600));
    const csrfToken = getCsrfTokenForSession(token);

    const sessionParts = [
      `${COOKIE_NAME}=${encodeURIComponent(token)}`,
      'Path=/',
      'HttpOnly',
      'SameSite=Lax',
      `Max-Age=${maxAgeSec}`,
    ];
    const csrfParts = [
      `${CSRF_COOKIE_NAME}=${encodeURIComponent(csrfToken)}`,
      'Path=/',
      'SameSite=Lax',
      `Max-Age=${maxAgeSec}`,
    ];
    if (isSecure) {
      sessionParts.push('Secure');
      csrfParts.push('Secure');
    }
    res.setHeader('Set-Cookie', [sessionParts.join('; '), csrfParts.join('; ')]);
  }

  function clearSessionCookie(reqOrRes, maybeRes) {
    const req = maybeRes ? reqOrRes : null;
    const res = maybeRes || reqOrRes;
    const secureSuffix = isSecureRequest(req) ? '; Secure' : '';
    res.setHeader('Set-Cookie', [
      `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureSuffix}`,
      `${CSRF_COOKIE_NAME}=; Path=/; SameSite=Lax; Max-Age=0${secureSuffix}`,
    ]);
  }

  function extractToken(req) {
    const cookies = parseCookies(req.get('cookie'));
    if (cookies[COOKIE_NAME]) return cookies[COOKIE_NAME];
    const header = req.get('x-session-token');
    if (header) return header.trim();
    return null;
  }

  function attachUser(req, res, next) {
    const token = extractToken(req);
    req.sessionToken = token;
    req.user = validateSession(token);
    req.csrfToken = req.user ? getCsrfTokenForSession(token) : null;
    next();
  }

  function checkSameOrigin(req, res, next) {
    const secFetchSite = String(req.get('sec-fetch-site') || '').toLowerCase();
    if (secFetchSite === 'cross-site') {
      return res.status(403).json({ error: 'Cross-site request blocked.' });
    }
    const origin = req.get('origin');
    if (origin) {
      try {
        const originHost = new URL(origin).host.toLowerCase();
        const requestHost = String(
          req.get('x-forwarded-host') || req.get('host') || '',
        )
          .split(',')[0]
          .trim()
          .toLowerCase();
        if (requestHost && originHost !== requestHost) {
          return res.status(403).json({ error: 'Origin mismatch.' });
        }
      } catch {
        return res.status(403).json({ error: 'Invalid Origin header.' });
      }
    }
    next();
  }

  function requireCsrf(req, res, next) {
    checkSameOrigin(req, res, () => {
      if (!req.user || !req.sessionToken) {
        return res.status(401).json({ error: 'Authentication required.' });
      }
      const expected = getCsrfTokenForSession(req.sessionToken);
      const supplied = String(req.get('x-csrf-token') || '').trim();
      if (!timingSafeStringEqual(supplied, expected)) {
        return res.status(403).json({ error: 'Invalid or missing CSRF token.' });
      }
      next();
    });
  }

  function requireAuth(req, res, next) {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    next();
  }

  function requireAdmin(req, res, next) {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    if (req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Administrator privileges required.' });
    }
    next();
  }

  function auditLog({ actor, role, action, targetType, targetId, details, ip }) {
    const id = crypto.randomUUID();
    const createdAt = new Date(now()).toISOString();
    const row = {
      id,
      actor: actor || 'system',
      role: role || null,
      action,
      target_type: targetType || null,
      target_id: targetId ? String(targetId) : null,
      details_json: JSON.stringify(details || {}),
      ip_address: ip || null,
      created_at: createdAt,
    };
    db.prepare(
      `INSERT INTO audit_logs (id, actor, role, action, target_type, target_id, details_json, ip_address, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      row.id,
      row.actor,
      row.role,
      row.action,
      row.target_type,
      row.target_id,
      row.details_json,
      row.ip_address,
      row.created_at,
    );
    db.enqueueSync('audit_logs', row.id, row);
    return row;
  }

  function listAuditLogs(limit = 100) {
    return db
      .prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT ?')
      .all(Math.min(Math.max(1, Number(limit) || 100), 500));
  }

  return {
    COOKIE_NAME,
    CSRF_COOKIE_NAME,
    getClientIp,
    hasAnyUsers,
    getSetupBootstrapInfo,
    isProxiedOrNonLocalRequest,
    verifySetupRequest,
    completeInitialSetup,
    createUser,
    registerAccount,
    listUsers,
    reviewUserRegistration,
    setUserRole,
    adminResetPassword,
    changePassword,
    setUserActive,
    login,
    logout,
    validateSession,
    purgeExpiredSessions,
    getCsrfTokenForSession,
    setSessionCookie,
    clearSessionCookie,
    attachUser,
    checkSameOrigin,
    requireCsrf,
    requireAuth,
    requireAdmin,
    auditLog,
    listAuditLogs,
  };
}

module.exports = {
  createAuthService,
  hashPassword,
  verifyPassword,
  isProxiedOrNonLocalRequest,
  getClientIp,
};
