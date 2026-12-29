const MAX_PAYLOAD_BYTES = 2_000_000;
const MIN_SYNC_KEY_LEN = 8;

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, PUT, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-Sync-Key',
  'Access-Control-Max-Age': '86400'
};

function jsonResponse(payload, status = 200) {
  return Response.json(payload, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      ...CORS_HEADERS
    }
  });
}

async function deriveWorkspaceId(syncKey, pepper) {
  const material = `${pepper || 'cg-sync-v1'}:${syncKey}`;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(material));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function validateStateShape(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
  if (!Array.isArray(data.incomes) || !Array.isArray(data.fixedExpenses) || !Array.isArray(data.variableExpenses)) {
    return false;
  }
  return true;
}

async function readBoundedJson(request) {
  const lenHeader = request.headers.get('content-length');
  if (lenHeader !== null) {
    const parsedLen = Number(lenHeader);
    if (Number.isFinite(parsedLen) && parsedLen > MAX_PAYLOAD_BYTES) {
      return { error: 'Payload too large', status: 413 };
    }
  }
  if (!request.body) {
    return { error: 'Missing request body', status: 400 };
  }

  const reader = request.body.getReader();
  const chunks = [];
  let totalBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    totalBytes += value.byteLength;
    if (totalBytes > MAX_PAYLOAD_BYTES) {
      await reader.cancel();
      return { error: 'Payload too large', status: 413 };
    }
    chunks.push(value);
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    const text = new TextDecoder().decode(combined);
    return { body: JSON.parse(text) };
  } catch {
    return { error: 'Invalid JSON body', status: 400 };
  }
}

async function ensureSchema(db) {
  await db
    .prepare(
      'CREATE TABLE IF NOT EXISTS workspaces (id TEXT PRIMARY KEY, data TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL)'
    )
    .run();
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (!url.pathname.startsWith('/api/')) {
      if (env.ASSETS) {
        return env.ASSETS.fetch(request);
      }
      return jsonResponse({ error: 'Not found' }, 404);
    }

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    if (url.pathname === '/api/health' && request.method === 'GET') {
      return jsonResponse({ ok: true, service: 'control-gastos-sync' });
    }

    if (url.pathname === '/api/sync') {
      try {
        if (!env.DB) {
          console.error(JSON.stringify({ message: 'D1 binding missing', path: url.pathname }));
          return jsonResponse({ error: 'Database binding not configured' }, 500);
        }

        const rawKey = (request.headers.get('X-Sync-Key') || '').trim();
        if (rawKey.length < MIN_SYNC_KEY_LEN || rawKey.length > 256) {
          return jsonResponse({ error: 'Sync key must be at least 8 characters' }, 401);
        }

        const workspaceId = await deriveWorkspaceId(rawKey, env.SYNC_PEPPER);

        if (request.method === 'GET') {
          await ensureSchema(env.DB);
          const row = await env.DB.prepare('SELECT data, version, updated_at FROM workspaces WHERE id = ?')
            .bind(workspaceId)
            .first();

          if (!row) {
            return jsonResponse({ exists: false, version: 0, updatedAt: null, data: null });
          }

          let parsedData = null;
          try {
            parsedData = JSON.parse(row.data);
          } catch {
            return jsonResponse({ error: 'Stored data corrupted' }, 500);
          }

          console.log(JSON.stringify({ message: 'sync_get_ok', version: row.version }));
          return jsonResponse({
            exists: true,
            version: Number(row.version),
            updatedAt: row.updated_at,
            data: parsedData
          });
        }

        if (request.method === 'PUT') {
          const parsedReq = await readBoundedJson(request);
          if (parsedReq.error) {
            return jsonResponse({ error: parsedReq.error }, parsedReq.status);
          }

          const { data, baseVersion, force } = parsedReq.body || {};
          if (!validateStateShape(data)) {
            return jsonResponse({ error: 'Invalid state payload' }, 400);
          }

          await ensureSchema(env.DB);
          const nowIso = new Date().toISOString();
          const serialized = JSON.stringify(data);
          const expectedVersion = Number.isInteger(baseVersion) && baseVersion >= 0 ? baseVersion : 0;

          if (force === true) {
            await env.DB.prepare(
              `INSERT INTO workspaces (id, data, version, updated_at)
               VALUES (?, ?, 1, ?)
               ON CONFLICT(id) DO UPDATE SET
                 data = excluded.data,
                 version = workspaces.version + 1,
                 updated_at = excluded.updated_at`
            )
              .bind(workspaceId, serialized, nowIso)
              .run();

            const updated = await env.DB.prepare('SELECT version, updated_at FROM workspaces WHERE id = ?')
              .bind(workspaceId)
              .first();
            console.log(JSON.stringify({ message: 'sync_put_force_ok', version: updated?.version }));
            return jsonResponse({ ok: true, version: Number(updated?.version || 1), updatedAt: updated?.updated_at || nowIso });
          }

          if (expectedVersion === 0) {
            const insertRes = await env.DB.prepare(
              'INSERT INTO workspaces (id, data, version, updated_at) VALUES (?, ?, 1, ?) ON CONFLICT(id) DO NOTHING'
            )
              .bind(workspaceId, serialized, nowIso)
              .run();

            if (insertRes.meta && insertRes.meta.changes === 1) {
              console.log(JSON.stringify({ message: 'sync_put_created', version: 1 }));
              return jsonResponse({ ok: true, version: 1, updatedAt: nowIso });
            }
          } else {
            const updateRes = await env.DB.prepare(
              'UPDATE workspaces SET data = ?, version = version + 1, updated_at = ? WHERE id = ? AND version = ?'
            )
              .bind(serialized, nowIso, workspaceId, expectedVersion)
              .run();

            if (updateRes.meta && updateRes.meta.changes === 1) {
              const nextVersion = expectedVersion + 1;
              console.log(JSON.stringify({ message: 'sync_put_ok', version: nextVersion }));
              return jsonResponse({ ok: true, version: nextVersion, updatedAt: nowIso });
            }
          }

          const current = await env.DB.prepare('SELECT data, version, updated_at FROM workspaces WHERE id = ?')
            .bind(workspaceId)
            .first();

          if (!current) {
            await env.DB.prepare('INSERT INTO workspaces (id, data, version, updated_at) VALUES (?, ?, 1, ?)')
              .bind(workspaceId, serialized, nowIso)
              .run();
            return jsonResponse({ ok: true, version: 1, updatedAt: nowIso });
          }

          let serverData = null;
          try {
            serverData = JSON.parse(current.data);
          } catch {
            serverData = null;
          }

          return jsonResponse(
            {
              error: 'conflict',
              serverVersion: Number(current.version),
              serverUpdatedAt: current.updated_at,
              serverData
            },
            409
          );
        }

        return jsonResponse({ error: 'Method not allowed' }, 405);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.error(JSON.stringify({ message: 'sync_unhandled_error', error: message, path: url.pathname }));
        return jsonResponse({ error: 'Internal server error' }, 500);
      }
    }

    return jsonResponse({ error: 'Not found' }, 404);
  }
};
