// Servidor de desarrollo local que emula Vercel: sirve los estáticos y ejecuta api/analyze.mjs.
// Uso:
//   node scripts/dev.mjs                 → modo mock (sin clave): Claude y Redis simulados
//   ANTHROPIC_API_KEY=sk-ant-... REAL=1 node scripts/dev.mjs   → llama a la API real de Claude
// Abrir http://localhost:3000
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT || 3000);
const MOCK = process.env.REAL !== '1';

if (MOCK) {
  process.env.ANTHROPIC_API_KEY ||= 'sk-ant-mock-0000000000000000';
  process.env.ANTHROPIC_API_URL = `http://localhost:${PORT}/__mock/anthropic`;
  process.env.UPSTASH_REDIS_REST_URL = `http://localhost:${PORT}/__mock/redis`;
  process.env.UPSTASH_REDIS_REST_TOKEN = 'mock-token';
}
const api = await import(pathToFileURL(path.join(ROOT, 'api/analyze.mjs')).href); // file:// URL needed on Windows

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };
const redis = new Map();

async function readBody(req) { const c = []; for await (const ch of req) c.push(ch); return Buffer.concat(c); }

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    // ---- Mocks (solo en modo mock) ----
    if (MOCK && url.pathname === '/__mock/redis/pipeline') {
      if (req.headers.authorization !== 'Bearer mock-token') { res.writeHead(401); return res.end('{}'); }
      const cmds = JSON.parse((await readBody(req)).toString());
      const out = cmds.map(([op, k]) => (op === 'INCR' ? { result: (redis.set(k, (redis.get(k) || 0) + 1), redis.get(k)) } : { result: 1 }));
      res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(out));
    }
    if (MOCK && url.pathname === '/__mock/anthropic') {
      const body = JSON.parse((await readBody(req)).toString());
      const hasImage = body.messages?.[0]?.content?.some((c) => c.type === 'image');
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ content: [{ type: 'tool_use', name: 'registrar_comida', input: {
        items: hasImage
          ? [{ nombre: 'Milanesa de carne', porcion: '1 unidad (180 g)', kcal: 430, proteina: 32, carbohidratos: 22, grasas: 23 },
             { nombre: 'Puré de papas', porcion: '1 taza (200 g)', kcal: 210, proteina: 4, carbohidratos: 32, grasas: 8 }]
          : [{ nombre: 'Empanada de carne', porcion: '2 unidades', kcal: 580, proteina: 22, carbohidratos: 56, grasas: 30 }],
        confianza: 'media', nota: '[MOCK] Respuesta simulada para desarrollo.' } }] }));
    }
    // ---- Función ----
    if (url.pathname === '/api/analyze') {
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) headers.set(k, Array.isArray(v) ? v.join(',') : v);
      headers.set('x-real-ip', req.socket.remoteAddress || '127.0.0.1');
      const body = ['GET', 'HEAD'].includes(req.method) ? undefined : await readBody(req);
      const handler = api[req.method] || api.GET;
      const r = await handler(new Request(url, { method: req.method, headers, body }));
      res.writeHead(r.status, Object.fromEntries(r.headers));
      return res.end(Buffer.from(await r.arrayBuffer()));
    }
    // ---- Estáticos ----
    const file = path.join(ROOT, url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname));
    if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end('404'); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  } catch (e) {
    console.error(e);
    res.writeHead(500); res.end('error');
  }
}).listen(PORT, () => console.log(`Bocado en http://localhost:${PORT} (${MOCK ? 'modo MOCK' : 'API REAL'})`));
