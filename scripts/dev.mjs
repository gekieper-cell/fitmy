// Servidor de desarrollo local que emula Vercel: sirve los estáticos y ejecuta las funciones de api/.
// Uso:
//   node scripts/dev.mjs                 → modo mock (sin clave): Claude y Redis simulados
//   ANTHROPIC_API_KEY=sk-ant-... REAL=1 node scripts/dev.mjs   → llama a la API real de Claude
//   AI_PROVIDER=gemini node scripts/dev.mjs  → modo mock simulando Gemini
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
  process.env.GEMINI_API_KEY ||= 'gemini-mock-000000000000000000';
  process.env.GEMINI_API_URL = `http://localhost:${PORT}/__mock/gemini`;
  process.env.UPSTASH_REDIS_REST_URL = `http://localhost:${PORT}/__mock/redis`;
  process.env.UPSTASH_REDIS_REST_TOKEN = 'mock-token';
  process.env.OFF_API_URL = `http://localhost:${PORT}/__mock/off`;
}
// file:// URL needed on Windows
const load = (name) => import(pathToFileURL(path.join(ROOT, 'api', `${name}.mjs`)).href);
const API = { analyze: await load('analyze'), food: await load('food'), plan: await load('plan'), body: await load('body') };

function mockInput(name, hasImage) {
  if (name === 'registrar_composicion') return {
    fecha: '2026-12-24', peso_kg: 105.5, imc: 33.3, grasa_pct: 31.7, masa_grasa_kg: 33.4, masa_magra_kg: 72.1, masa_muscular_kg: 68.1,
    agua_pct: 48, masa_osea_kg: 3.9, proteina_pct: 16, grasa_visceral: 18, metabolismo_basal_kcal: 1927, nota: '[MOCK] Lectura simulada.' };
  if (name === 'plan_comidas') return MOCK_PLAN;
  return {
    items: hasImage
      ? [{ nombre: 'Milanesa de carne', porcion: '1 unidad (180 g)', kcal: 430, proteina: 32, carbohidratos: 22, grasas: 23 },
         { nombre: 'Puré de papas', porcion: '1 taza (200 g)', kcal: 210, proteina: 4, carbohidratos: 32, grasas: 8 }]
      : [{ nombre: 'Empanada de carne', porcion: '2 unidades', kcal: 580, proteina: 22, carbohidratos: 56, grasas: 30 }],
    confianza: 'media', nota: '[MOCK] Respuesta simulada para desarrollo.' };
}

const MOCK_PLAN = {
  comidas: [
    { momento: 'desayuno', nombre: 'Yogur con avena y banana', ingredientes: ['200 g de yogur natural', '40 g de avena', '1 banana'], preparacion: 'Mezclar todo en un bowl.', kcal: 380, proteina: 18, carbohidratos: 62, grasas: 7 },
    { momento: 'almuerzo', nombre: 'Pollo grillado con arroz y ensalada', ingredientes: ['150 g de pechuga', '80 g de arroz crudo', 'lechuga y tomate', '1 cda de aceite'], preparacion: 'Grillar el pollo, hervir el arroz y armar la ensalada.', kcal: 620, proteina: 48, carbohidratos: 70, grasas: 15 },
    { momento: 'cena', nombre: 'Tortilla de papa y verduras', ingredientes: ['2 huevos', '150 g de papa', 'cebolla y morrón'], preparacion: 'Cocinar las verduras, sumar los huevos batidos y dorar.', kcal: 480, proteina: 22, carbohidratos: 40, grasas: 24 },
  ],
  lista_compras: ['Yogur natural 200 g', 'Avena 40 g', 'Banana 1', 'Pechuga 150 g', 'Arroz 80 g', 'Lechuga, tomate', 'Huevos 2', 'Papa 150 g', 'Cebolla y morrón'],
  nota: '[MOCK] Plan simulado para desarrollo.',
};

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
    if (MOCK && url.pathname.startsWith('/__mock/off/api/v2/product/')) {
      const code = url.pathname.split('/').pop();
      res.writeHead(code === '7790000000001' ? 200 : 404, { 'content-type': 'application/json' });
      return res.end(JSON.stringify(code === '7790000000001'
        ? { status: 1, product: { product_name: 'Galletitas de agua (MOCK)', brands: 'Marca X', serving_size: '30 g', serving_quantity: 30, nutriments: { 'energy-kcal_100g': 420, proteins_100g: 10, carbohydrates_100g: 70, fat_100g: 11 } } }
        : { status: 0 }));
    }
    if (MOCK && url.pathname === '/__mock/anthropic') {
      const body = JSON.parse((await readBody(req)).toString());
      const name = body.tool_choice?.name;
      const hasImage = body.messages?.[0]?.content?.some((c) => c.type === 'image');
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ content: [{ type: 'tool_use', name, input: mockInput(name, hasImage) }] }));
    }
    const gem = MOCK && url.pathname.match(/^\/__mock\/gemini\/models\/([a-z0-9.-]+):generateContent$/);
    if (gem) {
      const body = JSON.parse((await readBody(req)).toString());
      const decl = body.tools?.[0]?.functionDeclarations?.[0];
      const ok = req.headers['x-goog-api-key'] && decl?.parameters?.type === 'OBJECT' && body.toolConfig?.functionCallingConfig?.mode === 'ANY' && body.systemInstruction?.parts?.[0]?.text;
      if (!ok) { res.writeHead(400, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: { status: 'INVALID_ARGUMENT' } })); }
      const hasImage = body.contents?.[0]?.parts?.some((p) => p.inlineData);
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { role: 'model', parts: [{ functionCall: { name: decl.name, args: mockInput(decl.name, hasImage) } }] } }] }));
    }
    // ---- Función ----
    const fn = url.pathname.match(/^\/api\/(analyze|food|plan|body)$/);
    if (fn) {
      const api = API[fn[1]];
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
