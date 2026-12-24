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
];

let failed = 0;
for (const [name, init, expected] of cases) {
  const r = await fetch(U, init);
  const ok = r.status === expected;
  if (!ok) failed++;
  console.log(`${ok ? '✔' : '✘'} ${name} (recibido ${r.status})`);
}
console.log(failed ? `\n${failed} prueba(s) fallaron` : '\nTodas las pruebas pasaron');
process.exit(failed ? 1 : 0);
