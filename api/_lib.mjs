/**
 * Bocado — utilidades compartidas por las funciones de /api.
 * Vercel no publica como función los archivos de /api que empiezan con "_".
 */
import { createHash } from 'node:crypto';

export const env = (k, d = '') => (process.env[k] ?? d).toString().trim();
export const intEnv = (k, d) => { const n = parseInt(env(k), 10); return Number.isFinite(n) && n > 0 ? n : d; };

const SECURITY_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
};
export const json = (status, body, extra = {}) =>
  new Response(JSON.stringify(body), { status, headers: { ...SECURITY_HEADERS, ...extra } });
export const fail = (status, error, extra) => json(status, { error }, extra);
export const methodNotAllowed = (allow) => () => fail(405, 'Método no permitido.', { Allow: allow });

/* ---------------- Origen ---------------- */
export function originAllowed(request) {
  const origin = request.headers.get('origin');
  const allowed = env('ALLOWED_ORIGINS').split(',').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean);
  if (origin) {
    const o = origin.replace(/\/$/, '');
    if (allowed.length) return allowed.includes(o);
    // Sin lista: solo el mismo host desde el que se sirve la app (sirve también para las URLs *.vercel.app).
    const host = request.headers.get('x-forwarded-host') || request.headers.get('host');
    try { return !!host && new URL(o).host === host; } catch { return false; }
  }
  // Sin cabecera Origin (p. ej. GET del mismo origen): aceptar solo si el navegador declara que es del mismo sitio.
  return request.headers.get('sec-fetch-site') === 'same-origin';
}

/** IP del cliente. En Vercel, x-real-ip la pone la plataforma y el cliente no la puede falsificar. */
export const clientIp = (request) =>
  request.headers.get('x-real-ip') || (request.headers.get('x-forwarded-for') || '').split(',')[0].trim() || '0.0.0.0';

/** Lee el cuerpo como JSON con tope de tamaño. Devuelve { input } o { error: Response }. */
export async function readJson(request, maxBytes) {
  if (!(request.headers.get('content-type') || '').toLowerCase().startsWith('application/json')) return { error: fail(415, 'Se esperaba JSON.') };
  const declared = parseInt(request.headers.get('content-length') || '0', 10);
  if (declared > maxBytes) return { error: fail(413, 'La solicitud es demasiado grande.') };
  let raw;
  try { raw = await request.text(); } catch { return { error: fail(400, 'No se pudo leer la solicitud.') }; }
  if (!raw || Buffer.byteLength(raw) > maxBytes) return { error: fail(413, 'La solicitud es demasiado grande.') };
  let input;
  try { input = JSON.parse(raw); } catch { return { error: fail(400, 'JSON inválido.') }; }
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { error: fail(400, 'JSON inválido.') };
  return { input };
}

/* ---------------- Validación de imagen por contenido ---------------- */
export function sniffImage(buf) {
  if (buf.length < 16) return null;
  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) { i++; continue; }
      const marker = buf[i + 1];
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
      const len = buf.readUInt16BE(i + 2);
      // SOF0..SOF15 salvo DHT(C4), JPG(C8), DAC(CC)
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { type: 'image/jpeg', h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
      }
      if (len < 2) return null;
      i += 2 + len;
    }
    return null;
  }
  // PNG
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) && buf.toString('ascii', 12, 16) === 'IHDR') {
    return { type: 'image/png', w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
  }
  // WEBP
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP' && buf.length >= 30) {
    const chunk = buf.toString('ascii', 12, 16);
    if (chunk === 'VP8X') return { type: 'image/webp', w: 1 + buf.readUIntLE(24, 3), h: 1 + buf.readUIntLE(27, 3) };
    if (chunk === 'VP8 ') return { type: 'image/webp', w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff };
    if (chunk === 'VP8L') {
      const b = buf.readUInt32LE(21);
      return { type: 'image/webp', w: 1 + (b & 0x3fff), h: 1 + ((b >> 14) & 0x3fff) };
    }
  }
  return null;
}

/** Valida una imagen en base64 por su contenido (no por el tipo declarado). Devuelve { image: {media_type, data} } o { error: Response }. */
export function decodeImage(value, maxBytes, maxSide) {
  if (typeof value !== 'string') return { error: fail(400, 'Imagen inválida.') };
  let b64 = value;
  if (b64.startsWith('data:')) b64 = b64.slice(b64.indexOf(',') + 1);
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return { error: fail(400, 'Imagen inválida.') };
  const bin = Buffer.from(b64, 'base64');
  if (!bin.length) return { error: fail(400, 'Imagen inválida.') };
  if (bin.length > maxBytes) return { error: fail(413, 'La imagen es demasiado grande.') };
  const info = sniffImage(bin);
  if (!info) return { error: fail(415, 'Formato de imagen no soportado. Usá JPG, PNG o WEBP.') };
  if (info.w < 32 || info.h < 32) return { error: fail(400, 'Imagen inválida.') };
  if (info.w > maxSide || info.h > maxSide) return { error: fail(413, 'La imagen tiene una resolución demasiado alta.') };
  return { image: { media_type: info.type, data: bin.toString('base64') } }; // re-codificado limpio
}

/* ---------------- Límites de uso ---------------- */
const memCounters = new Map(); // respaldo por instancia (no compartido entre instancias)
function memIncr(key, ttlSec) {
  const now = Date.now();
  const e = memCounters.get(key);
  if (!e || e.exp < now) { memCounters.set(key, { n: 1, exp: now + ttlSec * 1000 }); return 1; }
  e.n += 1;
  if (memCounters.size > 5000) for (const [k, v] of memCounters) if (v.exp < now) memCounters.delete(k);
  return e.n;
}
function redisConfig() {
  const url = env('UPSTASH_REDIS_REST_URL') || env('KV_REST_API_URL');
  const token = env('UPSTASH_REDIS_REST_TOKEN') || env('KV_REST_API_TOKEN');
  return url && token ? { url: url.replace(/\/$/, ''), token } : null;
}
/** Incrementa varios contadores de ventana fija en una sola ida a Redis. Devuelve los valores o null si falla. */
async function redisIncr(cfg, entries) {
  const cmds = entries.flatMap(([key, ttl]) => [['INCR', key], ['EXPIRE', key, String(ttl)]]);
  try {
    const res = await fetch(`${cfg.url}/pipeline`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${cfg.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(cmds),
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return null;
    const out = await res.json();
    if (!Array.isArray(out)) return null;
    return entries.map((_, i) => Number(out[i * 2]?.result));
  } catch {
    return null;
  }
}
/**
 * Límites por IP (10 min y día) y global por día. `scope` separa los contadores de cada función
 * ('' = análisis de comidas, con las claves históricas bocado:ip10/ipday/global).
 */
export async function checkLimits(ip, { scope = '', ip10, ipDay, globalDay, label = 'análisis' }) {
  const salt = env('IP_HASH_SALT') || createHash('sha256').update('bocado|' + env('ANTHROPIC_API_KEY')).digest('hex');
  const ipHash = createHash('sha256').update(salt + '|' + ip).digest('hex').slice(0, 32); // nunca se guarda el IP en claro
  const now = Math.floor(Date.now() / 1000);
  const day = new Date().toISOString().slice(0, 10);
  const p = `bocado:${scope}`;
  const entries = [
    [`${p}ip10:${ipHash}:${Math.floor(now / 600)}`, 660, ip10, 'ip10'],
    [`${p}ipday:${ipHash}:${day}`, 90000, ipDay, 'ipday'],
    [`${p}global:${day}`, 90000, globalDay, 'global'],
  ];
  const cfg = redisConfig();
  let counts = cfg ? await redisIncr(cfg, entries.map(([k, t]) => [k, t])) : null;
  if (!counts || counts.some((n) => !Number.isFinite(n))) {
    if (env('RATE_LIMIT_REQUIRED') === 'true') return { ok: false, status: 503, error: 'El servicio no está disponible en este momento.' };
    if (cfg) console.warn('[bocado] Redis no respondió; usando límites en memoria');
    counts = entries.map(([k, t]) => memIncr(k, t));
  }
  for (let i = 0; i < entries.length; i++) {
    if (counts[i] > entries[i][2]) {
      if (entries[i][3] === 'global') return { ok: false, status: 503, error: `Se alcanzó el límite diario de ${label}. Probá mañana.` };
      return { ok: false, status: 429, error: `Hiciste muchos pedidos de ${label} seguidos. Esperá unos minutos y probá de nuevo.`, retry: entries[i][3] === 'ip10' ? 600 : 3600 };
    }
  }
  return { ok: true };
}
export async function limitOrFail(request, opts) {
  const lim = await checkLimits(clientIp(request), opts);
  return lim.ok ? null : fail(lim.status, lim.error, lim.retry ? { 'Retry-After': String(lim.retry) } : {});
}

/* ---------------- Saneamiento ---------------- */
export const cleanStr = (v, max) => (typeof v === 'string' ? v : '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
export const cleanNum = (v, max) => {
  const n = typeof v === 'number' ? v : parseFloat(v);
  return Number.isFinite(n) && n > 0 ? Math.round(Math.min(n, max) * 10) / 10 : 0;
};
export const escapeTags = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export const stripControl = (s) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');

/* ---------------- API de Claude ---------------- */
/** Llama a Claude forzando una herramienta. Devuelve { input } (lo que la IA pasó a la herramienta) o { error: Response }. */
async function callAnthropic({ system, tool, content, maxTokens, timeoutMs = 45000, label = 'análisis' }) {
  const apiKey = env('ANTHROPIC_API_KEY');
  let res;
  try {
    res = await fetch(env('ANTHROPIC_API_URL', 'https://api.anthropic.com/v1/messages'), {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model: env('ANTHROPIC_MODEL', 'claude-sonnet-5-5'),
        max_tokens: maxTokens,
        system,
        tools: [tool],
        tool_choice: { type: 'tool', name: tool.name },
        messages: [{ role: 'user', content }],
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    console.error('[bocado] Error de conexión con la API:', e?.name || 'desconocido');
    return { error: fail(502, `No se pudo contactar al servicio de ${label}. Probá de nuevo.`) };
  }
  let data = null;
  try { data = await res.json(); } catch { /* respuesta no JSON */ }
  if (res.status !== 200) {
    // Se registra solo el tipo de error, nunca la clave ni el contenido del usuario.
    const type = String(data?.error?.type || 'desconocido').replace(/[^a-z_]/g, '');
    console.error(`[bocado] La API respondió ${res.status} (${type})`);
    if (res.status === 429 || res.status === 529) return { error: fail(503, `El servicio de ${label} está saturado. Probá en un minuto.`) };
    if (res.status === 400) return { error: fail(422, `No se pudo completar el ${label}. Probá de nuevo.`) };
    return { error: fail(502, `El servicio de ${label} falló. Probá de nuevo.`) };
  }
  const block = Array.isArray(data?.content) ? data.content.find((b) => b?.type === 'tool_use' && b?.name === tool.name) : null;
  if (!block?.input || typeof block.input !== 'object') {
    console.error('[bocado] Respuesta de la API sin tool_use');
    return { error: fail(502, 'La respuesta no fue válida. Probá de nuevo.') };
  }
  return { input: block.input };
}

/** Proveedor de IA: AI_PROVIDER ('claude' | 'gemini'); si no está, Claude cuando hay clave de Anthropic, si no Gemini. */
export function aiProvider() {
  const p = env('AI_PROVIDER').toLowerCase();
  if (p === 'gemini' || p === 'claude') return p;
  return env('ANTHROPIC_API_KEY').length >= 20 ? 'claude' : 'gemini';
}

/** Llama al proveedor configurado forzando la herramienta `tool`. Devuelve { input } o { error: Response }. */
export function callAI(opts) {
  return aiProvider() === 'gemini' ? callGemini(opts) : callAnthropic(opts);
}

/** JSON Schema de las herramientas → Schema de Gemini: tipos en mayúscula, `nullable` en lugar de ["x","null"], solo campos documentados. */
export function toGeminiSchema(s) {
  if (!s || typeof s !== 'object') return s;
  const types = Array.isArray(s.type) ? s.type : [s.type];
  const main = types.find((t) => t && t !== 'null') || 'string';
  const out = { type: String(main).toUpperCase() };
  if (types.includes('null')) out.nullable = true;
  if (typeof s.description === 'string') out.description = s.description;
  if (Array.isArray(s.enum)) out.enum = s.enum.map(String);
  if (s.items) out.items = toGeminiSchema(s.items);
  if (s.properties) out.properties = Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, toGeminiSchema(v)]));
  if (Array.isArray(s.required)) out.required = s.required;
  return out;
}

async function callGemini({ system, tool, content, maxTokens, timeoutMs = 45000, label = 'análisis' }) {
  const model = env('GEMINI_MODEL', 'gemini-3.8-flash');
  if (!/^[a-z0-9.-]{3,64}$/.test(model)) return { error: fail(500, 'El servicio no está configurado.') };
  const parts = content.map((c) => (c.type === 'image'
    ? { inlineData: { mimeType: c.source.media_type, data: c.source.data } }
    : { text: c.text }));
  let res;
  try {
    // La clave va en cabecera (no en la URL) para que no quede en registros de URLs.
    res = await fetch(`${env('GEMINI_API_URL', 'https://generativelanguage.googleapis.com/v1beta')}/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': env('GEMINI_API_KEY') },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts }],
        tools: [{ functionDeclarations: [{ name: tool.name, description: tool.description, parameters: toGeminiSchema(tool.input_schema) }] }],
        toolConfig: { functionCallingConfig: { mode: 'ANY', allowedFunctionNames: [tool.name] } },
        // El razonamiento cuenta dentro de maxOutputTokens: nivel bajo y margen extra.
        generationConfig: { maxOutputTokens: maxTokens + 4096, thinkingConfig: { thinkingLevel: 'LOW' } },
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    console.error('[bocado] Error de conexión con Gemini:', e?.name || 'desconocido');
    return { error: fail(502, `No se pudo contactar al servicio de ${label}. Probá de nuevo.`) };
  }
  let data = null;
  try { data = await res.json(); } catch { /* respuesta no JSON */ }
  if (res.status !== 200) {
    // Se registra solo el estado, nunca la clave ni el contenido del usuario.
    const type = String(data?.error?.status || 'desconocido').replace(/[^A-Z_]/g, '');
    console.error(`[bocado] Gemini respondió ${res.status} (${type})`);
    if (res.status === 429) return { error: fail(503, 'Se alcanzó el límite gratuito de la IA por ahora. Probá más tarde.') };
    if (res.status === 503) return { error: fail(503, `El servicio de ${label} está saturado. Probá en un minuto.`) };
    if (res.status === 400) return { error: fail(422, `No se pudo completar el ${label}. Probá de nuevo.`) };
    return { error: fail(502, `El servicio de ${label} falló. Probá de nuevo.`) };
  }
  if (data?.promptFeedback?.blockReason) {
    console.error(`[bocado] Gemini bloqueó el pedido (${String(data.promptFeedback.blockReason).replace(/[^A-Z_]/g, '')})`);
    return { error: fail(422, `No se pudo completar el ${label} con ese contenido.`) };
  }
  const cand = Array.isArray(data?.candidates) ? data.candidates[0] : null;
  const call = Array.isArray(cand?.content?.parts) ? cand.content.parts.find((p) => p?.functionCall?.name === tool.name) : null;
  if (!call?.functionCall?.args || typeof call.functionCall.args !== 'object') {
    console.error(`[bocado] Gemini sin functionCall (${String(cand?.finishReason || 'desconocido').replace(/[^A-Z_]/g, '')})`);
    return { error: fail(502, 'La respuesta no fue válida. Probá de nuevo.') };
  }
  return { input: call.functionCall.args };
}

/** Clave de API presente; si falta, Response 500. Va después del control de origen para no revelar la configuración a otros sitios. */
export function requireApiKey() {
  const name = aiProvider() === 'gemini' ? 'GEMINI_API_KEY' : 'ANTHROPIC_API_KEY';
  if (env(name).length >= 20) return null;
  console.error(`[bocado] Falta ${name}`);
  return fail(500, 'El servicio no está configurado.');
}
