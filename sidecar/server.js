// Same-origin sidecar for the Public Transport module.
// Proxies read-only requests to transport.rest so the browser never calls an
// external origin. Mount it behind the reverse proxy at
// /api/extensions/public-transport/ (the prefix is NOT stripped).
//
// Env: PORT (default 8787), YUVOMI_URL (internal Yuvomi base URL, required),
//      TRANSPORT_API (default https://v6.db.transport.rest)
// Requires Node 18+. No dependencies.

import http from 'node:http';

const PORT = Number(process.env.PORT) || 8787;
const YUVOMI_URL = (process.env.YUVOMI_URL || '').replace(/\/+$/, '');
const TRANSPORT_API = (process.env.TRANSPORT_API || 'https://v6.db.transport.rest').replace(/\/+$/, '');
const PREFIX = '/api/extensions/public-transport';
const PERMISSION_KEY = 'ext:public-transport';
const AUTH_TTL_MS = 5000;
const UPSTREAM_TIMEOUT_MS = 8000;

if (!YUVOMI_URL) {
  console.error('YUVOMI_URL is required');
  process.exit(1);
}

const authCache = new Map(); // session cookie -> { expires, allowed }

// Identity and permissions come only from Yuvomi, never from the request.
async function isAllowed(req) {
  const cookie = req.headers.cookie;
  if (!cookie) return false;
  const cached = authCache.get(cookie);
  if (cached && cached.expires > Date.now()) return cached.allowed;

  let allowed = false;
  try {
    const headers = { cookie, accept: 'application/json' };
    const forwarded = req.headers['x-forwarded-for'] || req.socket.remoteAddress;
    if (forwarded) headers['x-forwarded-for'] = forwarded;
    const res = await fetch(`${YUVOMI_URL}/api/v1/auth/me`, {
      headers,
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
    if (res.ok) {
      const me = await res.json();
      allowed = Boolean(me?.user) && me?.permissions?.modules?.[PERMISSION_KEY] !== 'none';
    }
  } catch {
    allowed = false;
  }
  authCache.set(cookie, { expires: Date.now() + AUTH_TTL_MS, allowed });
  if (authCache.size > 500) {
    const now = Date.now();
    for (const [key, entry] of authCache) if (entry.expires <= now) authCache.delete(key);
  }
  return allowed;
}

function clampInt(value, fallback, min, max) {
  const n = parseInt(value, 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

// Maps a validated public route to the fixed upstream URL, or null.
function buildUpstream(pathname, params) {
  if (pathname === `${PREFIX}/locations`) {
    const query = (params.get('query') || '').trim().slice(0, 100);
    if (query.length < 3) return null;
    return `${TRANSPORT_API}/locations?query=${encodeURIComponent(query)}`
      + '&results=8&stops=true&addresses=false&poi=false&linesOfStops=false';
  }
  const match = pathname.match(new RegExp(`^${PREFIX}/stops/([^/]+)/departures$`));
  if (match) {
    const stopId = decodeURIComponent(match[1]);
    if (!/^[A-Za-z0-9:_-]{1,64}$/.test(stopId)) return null;
    const duration = clampInt(params.get('duration'), 60, 1, 240);
    const results = clampInt(params.get('results'), 20, 1, 50);
    return `${TRANSPORT_API}/stops/${encodeURIComponent(stopId)}/departures`
      + `?duration=${duration}&results=${results}&remarks=false&linesOfStops=false`;
  }
  return null;
}

function sendJson(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

const server = http.createServer(async (req, res) => {
  try {
    if (req.method !== 'GET') return sendJson(res, 405, { error: 'method_not_allowed' });
    const url = new URL(req.url, 'http://sidecar');
    const upstream = buildUpstream(url.pathname, url.searchParams);
    if (!upstream) return sendJson(res, 404, { error: 'not_found' });
    if (!(await isAllowed(req))) return sendJson(res, 403, { error: 'forbidden' });

    const up = await fetch(upstream, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
    if (!up.ok) return sendJson(res, 502, { error: 'upstream_failed' });
    return sendJson(res, 200, await up.json());
  } catch {
    return sendJson(res, 502, { error: 'upstream_failed' });
  }
});

server.listen(PORT, () => console.log(`public-transport sidecar listening on :${PORT}`));
