import { SUPABASE_URL, SUPABASE_KEY } from './config.js';

export const onlineReady = Boolean(SUPABASE_URL && SUPABASE_KEY);

export async function call(action, { code = null, token = null, data = {} } = {}) {
  let res;
  try {
    res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${['start', 'skip'].includes(action) ? 'imposter_round' : 'imposter_call'}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', apikey: SUPABASE_KEY },
      body: JSON.stringify({ p_action: action, p_code: code, p_token: token, p_data: data }),
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    return { error: 'Keine Verbindung. Prüf dein Internet.', offline: true };
  }
  if (!res.ok) return { error: 'Der Server antwortet nicht richtig. Versuch es nochmals.', offline: true };
  return res.json();
}
