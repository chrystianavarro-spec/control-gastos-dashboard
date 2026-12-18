// Worker: API de sincronización (D1) + archivos estáticos.
// Secretos requeridos: APP_PASSWORD, SESSION_SECRET. Binding D1: DB.

const SESSION_DAYS = 90;
const MAX_BODY_BYTES = 1500000;
const MAX_FAILS = 5;
const FAIL_WINDOW_MS = 15 * 60 * 1000;
const WORKSPACE_ID = 'main';
const enc = new TextEncoder();

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    }
  });
}

function toB64Url(bytes) {
  let s = '';
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function sign(secret, message) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return toB64Url(await crypto.subtle.sign('HMAC', key, enc.encode(message)));
}

function safeEqual(a, b) {
  const x = enc.encode(String(a));
  const y = enc.encode(String(b));
  let diff = x.length ^ y.length;
  const len = Math.max(x.length, y.length);
  for (let i = 0; i < len; i++) diff |= (x[i] || 0) ^ (y[i] || 0);
  return diff === 0;
}

async function createToken(env) {
  const payload = toB64Url(enc.encode(JSON.stringify({ exp: Date.now() + SESSION_DAYS * 86400000 })));
  return `${payload}.${await sign(env.SESSION_SECRET, payload)}`;
}

async function isAuthorized(request, env) {
  const header = request.headers.get('Authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  const [payload, sig] = token.split('.');
  if (!payload || !sig || !env.SESSION_SECRET) return false;
  if (!safeEqual(sig, await sign(env.SESSION_SECRET, payload))) return false;
  try {
    const b64 = payload.replace(/-/g, '+').replace(/_/g, '/');
    const data = JSON.parse(atob(b64));
    return typeof data.exp === 'number' && data.exp > Date.now();
  } catch (e) {
    return false;
  }
}

async function handleLogin(request, env) {
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const now = Date.now();
  const row = await env.DB.prepare('SELECT fails, first_at FROM login_attempts WHERE ip = ?1').bind(ip).first();
  if (row && now - row.first_at < FAIL_WINDOW_MS && row.fails >= MAX_FAILS) {
    return json({ error: 'Demasiados intentos. Probá de nuevo en 15 minutos.' }, 429);
  }
  let body;
  try { body = await request.json(); } catch (e) { return json({ error: 'Solicitud inválida' }, 400); }
  const password = typeof body.password === 'string' ? body.password : '';
  if (!env.APP_PASSWORD || !safeEqual(password, env.APP_PASSWORD)) {
    await env.DB.prepare(
      'INSERT INTO login_attempts (ip, fails, first_at) VALUES (?1, 1, ?2) ' +
      'ON CONFLICT(ip) DO UPDATE SET ' +
      'fails = CASE WHEN ?2 - first_at > ?3 THEN 1 ELSE fails + 1 END, ' +
      'first_at = CASE WHEN ?2 - first_at > ?3 THEN ?2 ELSE first_at END'
    ).bind(ip, now, FAIL_WINDOW_MS).run();
    return json({ error: 'Clave incorrecta' }, 401);
  }
  await env.DB.prepare('DELETE FROM login_attempts WHERE ip = ?1').bind(ip).run();
  return json({ token: await createToken(env) });
}

async function readRow(env) {
  return env.DB.prepare('SELECT version, updated_at, data FROM workspaces WHERE id = ?1').bind(WORKSPACE_ID).first();
}

async function handleGetState(url, env) {
  const row = await readRow(env);
  if (!row) return json({ version: 0, data: null });
  if (url.searchParams.get('since') === String(row.version)) {
    return json({ version: row.version, unchanged: true });
  }
  return json({ version: row.version, updated_at: row.updated_at, data: JSON.parse(row.data) });
}

function looksLikeState(d) {
  return d && typeof d === 'object' && !Array.isArray(d) &&
    ['incomes', 'fixedExpenses', 'variableExpenses', 'cardStatements'].every((k) => Array.isArray(d[k]));
}

async function handlePutState(request, env) {
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) return json({ error: 'Datos demasiado grandes' }, 413);
  let body;
  try { body = JSON.parse(text); } catch (e) { return json({ error: 'JSON inválido' }, 400); }
  const baseVersion = body.baseVersion;
  if (!Number.isInteger(baseVersion) || baseVersion < 0 || !looksLikeState(body.data)) {
    return json({ error: 'Datos inválidos' }, 400);
  }
  const payload = JSON.stringify(body.data);
  const stamp = new Date().toISOString();
  let result;
  if (baseVersion === 0) {
    result = await env.DB.prepare(
      'INSERT OR IGNORE INTO workspaces (id, data, version, updated_at) VALUES (?1, ?2, 1, ?3)'
    ).bind(WORKSPACE_ID, payload, stamp).run();
  } else {
    result = await env.DB.prepare(
      'UPDATE workspaces SET data = ?2, version = version + 1, updated_at = ?3 WHERE id = ?1 AND version = ?4'
    ).bind(WORKSPACE_ID, payload, stamp, baseVersion).run();
  }
  if (result.meta && result.meta.changes === 1) {
    return json({ version: baseVersion + 1 });
  }
  const row = await readRow(env);
  return json({ error: 'conflict', version: row ? row.version : 0, data: row ? JSON.parse(row.data) : null }, 409);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    try {
      if (url.pathname === '/api/login' && request.method === 'POST') return await handleLogin(request, env);
      if (url.pathname === '/api/state') {
        if (!(await isAuthorized(request, env))) return json({ error: 'No autorizado' }, 401);
        if (request.method === 'GET') return await handleGetState(url, env);
        if (request.method === 'PUT') return await handlePutState(request, env);
        return json({ error: 'Método no permitido' }, 405);
      }
      return json({ error: 'No encontrado' }, 404);
    } catch (e) {
      return json({ error: 'Error del servidor' }, 500);
    }
  }
};
