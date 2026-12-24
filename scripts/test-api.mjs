// Pruebas de humo de la API contra el servidor de desarrollo en modo mock.
// Uso: en una terminal `node scripts/dev.mjs`, en otra `node scripts/test-api.mjs`
const BASE = process.env.BASE || 'http://localhost:3000';
const U = `${BASE}/api/analyze`;
const ORIGIN = { Origin: BASE };
const J = { 'Content-Type': 'application/json' };
// PNG 40x40 válido mínimo generado en memoria (sin dependencias)
import zlib from 'node:zlib';
function png(w, h) {
  const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h, 120);
  for (let y = 0; y < h; y++) raw[y * (w * 3 + 1)] = 0;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const F = `${BASE}/api/food`;
const P = `${BASE}/api/plan`;
const B = `${BASE}/api/body`;
const SAME = { 'Sec-Fetch-Site': 'same-origin' };
const META = { kcal: 1900, p: 130, c: 200, f: 60, comidas: 3 };

// [nombre, init, status esperado, url (por defecto analyze)]
const cases = [
  ['GET → 405', { method: 'GET' }, 405],
  ['Origen ajeno → 403', { method: 'POST', headers: { ...J, Origin: 'https://evil.example' }, body: JSON.stringify({ text: 'dos empanadas' }) }, 403],
  ['Sin JSON → 415', { method: 'POST', headers: ORIGIN, body: 'hola' }, 415],
  ['JSON roto → 400', { method: 'POST', headers: { ...J, ...ORIGIN }, body: '{nope' }, 400],
  ['Texto corto → 400', { method: 'POST', headers: { ...J, ...ORIGIN }, body: JSON.stringify({ text: 'ab' }) }, 400],
  ['PHP como imagen → 415', { method: 'POST', headers: { ...J, ...ORIGIN }, body: JSON.stringify({ image: Buffer.from('<?php echo 1; ?>' + 'A'.repeat(100)).toString('base64') }) }, 415],
  ['Imagen enorme → 413', { method: 'POST', headers: { ...J, ...ORIGIN }, body: JSON.stringify({ image: png(5000, 40).toString('base64') }) }, 413],
  ['Texto OK → 200', { method: 'POST', headers: { ...J, ...ORIGIN }, body: JSON.stringify({ text: 'dos empanadas de carne', meal: 'cena' }) }, 200],
  ['PNG OK → 200', { method: 'POST', headers: { ...J, ...ORIGIN }, body: JSON.stringify({ image: png(64, 64).toString('base64'), meal: 'almuerzo' }) }, 200],
  // Código de barras
  ['food: POST → 405', { method: 'POST', headers: ORIGIN }, 405, F],
  ['food: otro sitio → 403', { headers: { 'Sec-Fetch-Site': 'cross-site' } }, 403, `${F}?code=7790000000001`],
  ['food: código inválido → 400', { headers: SAME }, 400, `${F}?code=12ab`],
  ['food: inyección en código → 400', { headers: SAME }, 400, `${F}?code=7790000000001/../../x`],
  ['food: no existe → 404', { headers: SAME }, 404, `${F}?code=7790000000002`],
  ['food: OK → 200', { headers: SAME }, 200, `${F}?code=7790000000001`],
  // Plan de comidas
  ['plan: GET → 405', { method: 'GET' }, 405, P],
  ['plan: origen ajeno → 403', { method: 'POST', headers: { ...J, Origin: 'https://evil.example' }, body: JSON.stringify(META) }, 403, P],
  ['plan: meta inválida → 400', { method: 'POST', headers: { ...J, ...ORIGIN }, body: JSON.stringify({ ...META, kcal: 100 }) }, 400, P],
  ['plan: comidas inválidas → 400', { method: 'POST', headers: { ...J, ...ORIGIN }, body: JSON.stringify({ ...META, comidas: 9 }) }, 400, P],
  ['plan: kcal como texto → 400', { method: 'POST', headers: { ...J, ...ORIGIN }, body: JSON.stringify({ ...META, kcal: '1900' }) }, 400, P],
  ['plan: cuerpo enorme → 413', { method: 'POST', headers: { ...J, ...ORIGIN }, body: JSON.stringify({ ...META, preferencias: 'x'.repeat(4.5 * 1024 * 1024) }) }, 413, P],
  // Captura de balanza
  ['body: GET → 405', { method: 'GET' }, 405, B],
  ['body: origen ajeno → 403', { method: 'POST', headers: { ...J, Origin: 'https://evil.example' }, body: JSON.stringify({ images: [png(64, 64).toString('base64')] }) }, 403, B],
  ['body: sin imágenes → 400', { method: 'POST', headers: { ...J, ...ORIGIN }, body: JSON.stringify({ images: [] }) }, 400, B],
  ['body: 7 imágenes → 400', { method: 'POST', headers: { ...J, ...ORIGIN }, body: JSON.stringify({ images: Array(7).fill(png(40, 40).toString('base64')) }) }, 400, B],
  ['body: texto como imagen → 415', { method: 'POST', headers: { ...J, ...ORIGIN }, body: JSON.stringify({ images: [Buffer.from('<script>x</script>' + 'A'.repeat(100)).toString('base64')] }) }, 415, B],
  ['body: OK → 200', { method: 'POST', headers: { ...J, ...ORIGIN }, body: JSON.stringify({ images: [png(64, 64).toString('base64'), png(64, 64).toString('base64')] }) }, 200, B],
  ['heladera: sin foto ni lista → 400', { method: 'POST', headers: { ...J, ...ORIGIN }, body: JSON.stringify({ modo: 'heladera', kcal: 700, p: 50, c: 60, f: 25, momento: 'cena' }) }, 400, P],
  ['heladera: momento inválido → 400', { method: 'POST', headers: { ...J, ...ORIGIN }, body: JSON.stringify({ modo: 'heladera', kcal: 700, p: 50, c: 60, f: 25, momento: 'x', disponibles: 'huevos, arroz' }) }, 400, P],
  ['heladera: pocas kcal → 400', { method: 'POST', headers: { ...J, ...ORIGIN }, body: JSON.stringify({ modo: 'heladera', kcal: 40, p: 5, c: 5, f: 2, momento: 'cena', disponibles: 'huevos' }) }, 400, P],
  ['heladera: foto falsa → 415', { method: 'POST', headers: { ...J, ...ORIGIN }, body: JSON.stringify({ modo: 'heladera', kcal: 700, p: 50, c: 60, f: 25, momento: 'cena', image: Buffer.from('<?php ?>' + 'A'.repeat(99)).toString('base64') }) }, 415, P],
  ['heladera: lista OK → 200', { method: 'POST', headers: { ...J, ...ORIGIN }, body: JSON.stringify({ modo: 'heladera', kcal: 700, p: 50, c: 60, f: 25, momento: 'cena', disponibles: 'huevos, arroz, atún, tomate' }) }, 200, P],
  ['heladera: foto OK → 200', { method: 'POST', headers: { ...J, ...ORIGIN }, body: JSON.stringify({ modo: 'heladera', kcal: 700, p: 50, c: 60, f: 25, momento: 'cena', image: png(64, 64).toString('base64') }) }, 200, P],
  ['plan: modo inválido → 400', { method: 'POST', headers: { ...J, ...ORIGIN }, body: JSON.stringify({ ...META, modo: 'x' }) }, 400, P],
  ['plan: OK → 200', { method: 'POST', headers: { ...J, ...ORIGIN }, body: JSON.stringify({ ...META, preferencias: 'sin lactosa' }) }, 200, P],
];

let failed = 0;
for (const [name, init, expected, url = U] of cases) {
  const r = await fetch(url, init);
  const ok = r.status === expected;
  if (!ok) failed++;
  console.log(`${ok ? '✔' : '✘'} ${name} (recibido ${r.status})`);
}
console.log(failed ? `\n${failed} prueba(s) fallaron` : '\nTodas las pruebas pasaron');
process.exit(failed ? 1 : 0);
