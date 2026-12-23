// Supabase REST helpers. Uses plain fetch so the bot has no SDK dependency.
const URL = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_KEY || '';
const SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY || '';

export const hasSupabase = Boolean(URL && KEY);

function headers(key) {
  return {
    apikey: key,
    Authorization: `Bearer ${key}`,
    'Content-Type': 'application/json',
  };
}

async function req(path, { method = 'GET', body, key = KEY, timeout = 20000 } = {}) {
  if (!URL || !key) throw new Error('supabase not configured');
  const res = await fetch(`${URL}${path}`, {
    method,
    headers: { ...headers(key), Prefer: 'return=representation' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeout),
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) {
    const msg = (data && (data.message || data.error || data.hint)) || `HTTP ${res.status}`;
    const err = new Error(msg);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

export function rpc(name, args = {}, opts = {}) {
  return req(`/rest/v1/rpc/${name}`, { method: 'POST', body: args, ...opts });
}

export function select(table, query = '') {
  return req(`/rest/v1/${table}${query ? `?${query}` : ''}`);
}

// Moderation writes need the service role key: the tables have no anon policy.
export function insertService(table, row) {
  if (!SERVICE_KEY) throw new Error('SUPABASE_SERVICE_KEY missing');
  return req(`/rest/v1/${table}`, { method: 'POST', body: row, key: SERVICE_KEY });
}

export function rpcService(name, args = {}) {
  if (!SERVICE_KEY) throw new Error('SUPABASE_SERVICE_KEY missing');
  return rpc(name, args, { key: SERVICE_KEY });
}

export const canModerate = Boolean(SERVICE_KEY);
