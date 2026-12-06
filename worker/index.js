// Kedi Tuvaleti - Cloudflare Worker
// Tuya Cloud API ile Haustier CB001 arasında güvenli köprü.
// Gizli değerler Cloudflare'de "Variables and Secrets" altında tutulur:
//   TUYA_CLIENT_ID, TUYA_SECRET, DEVICE_ID, APP_KEY

const TUYA_BASE = 'https://openapi.tuyaeu.com';

// Uygulamadan gönderilmesine izin verilen komutlar (factory_reset bilerek yok)
const ALLOWED = {
  manual_clean: 'boolean',
  pour_sand: 'boolean',
  smooth_sand: 'boolean',
  switch: 'boolean',
  auto_clean: 'boolean',
  delay_clean_time: 'number',
  light: 'boolean',
  child_lock: 'boolean',
  filter_reset: 'boolean',
  clean_onoff_time: 'raw',
  uv_onoff_time: 'raw',
  sleep_onoff_time: 'raw',
};

// Zamanlama değerleri base64 (en fazla 32 bayt)
function validRaw(v) {
  if (typeof v !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(v)) return false;
  try { const b = atob(v); return b.length >= 1 && b.length <= 32; } catch { return false; }
}

let tokenCache = { token: null, expires: 0 };

const enc = new TextEncoder();

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', enc.encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function hmacHexUpper(text, secret) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(text));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
}

function buildPath(path, query) {
  if (!query) return path;
  const keys = Object.keys(query).sort();
  if (!keys.length) return path;
  return path + '?' + keys.map((k) => `${k}=${query[k]}`).join('&');
}

async function tuyaRequest(env, method, path, { query, body, useToken = true } = {}) {
  const url = buildPath(path, query);
  const bodyText = body ? JSON.stringify(body) : '';
  const t = Date.now().toString();
  const nonce = crypto.randomUUID();
  const stringToSign = [method, await sha256Hex(bodyText), '', url].join('\n');

  let accessToken = '';
  if (useToken) accessToken = await getToken(env);

  const sign = await hmacHexUpper(env.TUYA_CLIENT_ID + accessToken + t + nonce + stringToSign, env.TUYA_SECRET);
  const headers = {
    client_id: env.TUYA_CLIENT_ID,
    sign,
    t,
    nonce,
    sign_method: 'HMAC-SHA256',
    'Content-Type': 'application/json',
  };
  if (accessToken) headers.access_token = accessToken;

  const res = await fetch(TUYA_BASE + url, { method, headers, body: bodyText || undefined });
  const data = await res.json();
  if (!data.success) {
    // Token süresi dolduysa bir kez yenile
    if (useToken && (data.code === 1010 || data.code === 1011)) {
      tokenCache = { token: null, expires: 0 };
      return tuyaRequest(env, method, path, { query, body, useToken });
    }
    throw new Error(`Tuya hata ${data.code}: ${data.msg}`);
  }
  return data.result;
}

async function getToken(env) {
  if (tokenCache.token && Date.now() < tokenCache.expires) return tokenCache.token;
  const result = await tuyaRequest(env, 'GET', '/v1.0/token', { query: { grant_type: 1 }, useToken: false });
  tokenCache = { token: result.access_token, expires: Date.now() + (result.expire_time - 120) * 1000 };
  return tokenCache.token;
}

function cors(origin) {
  return {
    'Access-Control-Allow-Origin': origin || '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-App-Key',
    'Access-Control-Max-Age': '86400',
  };
}

function json(data, status, origin) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors(origin) },
  });
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin');
    if (request.method === 'OPTIONS') return new Response(null, { headers: cors(origin) });

    if (!env.APP_KEY || request.headers.get('X-App-Key') !== env.APP_KEY) {
      return json({ ok: false, error: 'Yetkisiz' }, 401, origin);
    }

    const { pathname, searchParams } = new URL(request.url);
    const dev = env.DEVICE_ID;

    try {
      // Cihaz durumu
      if (pathname === '/status' && request.method === 'GET') {
        const info = await tuyaRequest(env, 'GET', `/v1.0/devices/${dev}`);
        const status = {};
        for (const s of info.status || []) status[s.code] = s.value;
        return json({ ok: true, online: info.online, name: info.name, status }, 200, origin);
      }

      // Komut gönder
      if (pathname === '/command' && request.method === 'POST') {
        const { code, value } = await request.json();
        const type = ALLOWED[code];
        const okType = type === 'raw' ? validRaw(value) : typeof value === type;
        if (!type || !okType) return json({ ok: false, error: 'İzin verilmeyen komut' }, 400, origin);
        if (code === 'delay_clean_time' && (value < 0 || value > 600)) return json({ ok: false, error: 'Geçersiz süre' }, 400, origin);
        await tuyaRequest(env, 'POST', `/v1.0/devices/${dev}/commands`, { body: { commands: [{ code, value }] } });
        return json({ ok: true }, 200, origin);
      }

      // Son girişler (kilo ve süre kayıtları)
      if (pathname === '/history' && request.method === 'GET') {
        const days = Math.min(Number(searchParams.get('days')) || 2, 7);
        const end = Date.now();
        const result = await tuyaRequest(env, 'GET', `/v2.0/cloud/thing/${dev}/report-logs`, {
          query: { codes: 'cat_weight,excretion_time_day,work_record', start_time: end - days * 86400000, end_time: end, size: 100 },
        });
        return json({ ok: true, logs: result.logs || [] }, 200, origin);
      }

      // Ham cihaz günlüğü (v1.0, tip 7 = veri bildirimi)
      if (pathname === '/logs' && request.method === 'GET') {
        const days = Math.min(Number(searchParams.get('days')) || 2, 7);
        const end = Date.now();
        const query = { type: 7, start_time: end - days * 86400000, end_time: end, size: 100 };
        const codes = searchParams.get('codes');
        if (codes && /^[a-z_,]+$/.test(codes)) query.codes = codes;
        const result = await tuyaRequest(env, 'GET', `/v1.0/devices/${dev}/logs`, { query });
        return json({ ok: true, logs: result.logs || [], has_next: result.has_next }, 200, origin);
      }

      return json({ ok: false, error: 'Bulunamadı' }, 404, origin);
    } catch (e) {
      return json({ ok: false, error: e.message }, 502, origin);
    }
  },
};
