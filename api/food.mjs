/**
 * Bocado — busca un producto envasado por código de barras en Open Food Facts (base abierta, sin clave).
 * GET /api/food?code=7790000000000 → { nombre, marca, porcion, porcion_g, por100: {kcal,proteina,carbohidratos,grasas} }
 * Se consulta desde el servidor para mantener la CSP del cliente en connect-src 'self' y no exponer el IP del usuario.
 * Variables opcionales: OFF_API_URL (solo para pruebas), LIMIT_FOOD_IP_10MIN, LIMIT_FOOD_IP_DAY, LIMIT_FOOD_GLOBAL_DAY.
 */
import { env, intEnv, fail, json, methodNotAllowed, originAllowed, limitOrFail, cleanStr, cleanNum } from './_lib.mjs';

export const POST = methodNotAllowed('GET');
export const PUT = POST;
export const DELETE = POST;
export const PATCH = POST;

export async function GET(request) {
  if (!originAllowed(request)) return fail(403, 'Origen no permitido.');
  const code = new URL(request.url).searchParams.get('code') || '';
  if (!/^\d{8,14}$/.test(code)) return fail(400, 'El código tiene que tener entre 8 y 14 números.');

  const limited = await limitOrFail(request, {
    scope: 'food:', ip10: intEnv('LIMIT_FOOD_IP_10MIN', 60), ipDay: intEnv('LIMIT_FOOD_IP_DAY', 400), globalDay: intEnv('LIMIT_FOOD_GLOBAL_DAY', 5000), label: 'búsqueda',
  });
  if (limited) return limited;

  const base = env('OFF_API_URL', 'https://world.openfoodfacts.org').replace(/\/$/, '');
  const fields = 'product_name,product_name_es,brands,serving_size,serving_quantity,nutriments';
  let res;
  try {
    res = await fetch(`${base}/api/v2/product/${code}?fields=${fields}`, {
      // Open Food Facts pide un User-Agent que identifique la app.
      headers: { 'User-Agent': 'Bocado/1.3 (PWA contador de calorias)', Accept: 'application/json' },
      signal: AbortSignal.timeout(8000),
    });
  } catch (e) {
    console.error('[bocado] Error de conexión con Open Food Facts:', e?.name || 'desconocido');
    return fail(502, 'No se pudo consultar la base de productos. Probá de nuevo.');
  }
  let data = null;
  try { data = await res.json(); } catch { /* no JSON */ }
  if (res.status === 404 || (data && data.status === 0)) return fail(404, 'No encontramos ese producto. Podés cargarlo a mano.');
  if (!res.ok || !data?.product) {
    console.error(`[bocado] Open Food Facts respondió ${res.status}`);
    return fail(502, 'La base de productos no respondió bien. Probá de nuevo.');
  }

  const p = data.product;
  const n = p.nutriments && typeof p.nutriments === 'object' ? p.nutriments : {};
  // Si solo viene la energía en kJ, se convierte (1 kcal = 4,184 kJ).
  const kcal100 = cleanNum(n['energy-kcal_100g'], 900) || cleanNum((parseFloat(n['energy_100g']) || 0) / 4.184, 900);
  const por100 = {
    kcal: kcal100,
    proteina: cleanNum(n.proteins_100g, 100),
    carbohidratos: cleanNum(n.carbohydrates_100g, 100),
    grasas: cleanNum(n.fat_100g, 100),
  };
  if (!por100.kcal && !por100.proteina && !por100.carbohidratos && !por100.grasas) {
    return fail(422, 'El producto existe pero no tiene datos nutricionales. Cargalo a mano.');
  }
  return json(200, {
    nombre: cleanStr(p.product_name_es || p.product_name, 80) || `Producto ${code}`,
    marca: cleanStr(String(p.brands || '').split(',')[0], 40),
    porcion: cleanStr(p.serving_size, 40),
    porcion_g: cleanNum(p.serving_quantity, 2000),
    por100,
  });
}
