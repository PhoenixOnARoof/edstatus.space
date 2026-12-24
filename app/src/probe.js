export const PROBES = {
  frontier_status: { url: 'https://ed-server-status.orerve.net/', every: 30_000 },
  capi_live: { url: 'https://companion.orerve.net/', every: 60_000 },
  capi_legacy: { url: 'https://legacy-companion.orerve.net/', every: 60_000 },
  edsm: { url: 'https://www.edsm.net/api-status-v1/elite-server', every: 300_000 },
};

const str = (v) => (v == null ? null : String(v).slice(0, 2048));
const int = (v) => (Number.isInteger(v) ? v : null);

// Maps a response onto status_samples columns, matching how seed.sql fills them.
export function toRow(source, httpStatus, text, latency) {
  let body = null;
  try { body = JSON.parse(text); } catch {}
  if (typeof body !== 'object' || Array.isArray(body)) body = null;
  const row = {
    source, http_status: httpStatus, reachable: true, api_status: null, api_code: null,
    message: str(body?.message), latency_ms: latency, error_code: null,
    raw: body && text.length <= 8192 ? body : { text: text.slice(0, 2048) },
  };
  if (source === 'frontier_status' && httpStatus === 200) {
    row.api_status = str(body?.status);
    row.api_code = int(body?.code);
  } else if (source === 'edsm' && httpStatus === 200) {
    row.api_status = str(body?.message);
    row.api_code = int(body?.status);
  }
  return row;
}

export async function probe(source, { cacheBust = false } = {}) {
  const url = PROBES[source].url + (cacheBust ? `?cb=${Date.now()}` : '');
  const sampled_at = new Date();
  const started = performance.now();
  const latency = () => Math.round(performance.now() - started);
  try {
    const res = await fetch(url, {
      headers: { accept: 'application/json', 'user-agent': 'ed-status-page/1.0' },
      signal: AbortSignal.timeout(8000),
    });
    const text = await res.text();
    const retry = res.status === 429 ? retryAfterMs(res.headers.get('retry-after')) : 0;
    return { ...toRow(source, res.status, text, latency()), sampled_at, retry };
  } catch (err) {
    return {
      source, sampled_at, http_status: null, reachable: false, api_status: null, api_code: null,
      message: null, latency_ms: latency(), error_code: err.cause?.code ?? err.name, raw: null, retry: 0,
    };
  }
}

export function retryAfterMs(value, now = Date.now()) {
  if (!value) return 60_000;
  const ms = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - now;
  return Number.isFinite(ms) ? Math.min(Math.max(ms, 0), 3_600_000) : 60_000;
}
