# CLAUDE.md — Bocado

Contexto del proyecto para Claude Code. Leelo completo antes de hacer cambios.

## Qué es
**Bocado** es una web app (PWA) para contar calorías y macros, pensada para **iPhone** (Safari / "Agregar a inicio").
El usuario saca una foto de su comida o la describe en texto, una función serverless le pide a **Claude** una estimación estructurada (alimentos, porción, kcal, proteínas, carbohidratos y grasas), y el usuario la revisa y corrige antes de guardarla.

- Inspirada en las **funciones** de la app Welmi (contador de calorías con foto por IA). Es un producto **original**: no se copia marca, nombre, diseño, textos ni íconos de Welmi.
- "Bocado" es un nombre **provisorio**. Marca y colores definitivos: pendientes de definir con el dueño.
- Destino: **Vercel** (antes había una versión con proxy PHP para Hostinger, que quedó descartada).
- Idioma de la interfaz: **español rioplatense** (voseo: "tocá", "sacá", "probá").

## Dueño y forma de trabajo
- El dueño es el jefe de infraestructura y también trabaja en ciberseguridad. Espera criterio de seguridad en cada cambio.
- **Validar antes de suponer.** Ante dudas sobre APIs, límites de Vercel, IDs de modelos o comportamiento de iOS, verificá en la documentación oficial y no respondas de memoria.
- Hacer cambios chicos y probarlos (ver *Pruebas*). No agregar dependencias ni frameworks sin justificarlo.

## Decisiones tomadas (no cambiar sin consultar)
1. **Datos solo en el dispositivo**: `localStorage` (clave `bocado.v1`). Sin cuentas, sin login y sin base de datos de usuarios. Hay exportación, importación y borrado en Ajustes.
2. **Las fotos no se guardan** en ningún lado. El cliente las reduce a 1280 px de lado máximo y las recodifica a JPEG, con lo que se eliminan los metadatos EXIF (incluido el GPS). El servidor tampoco las registra.
3. **Alcance (v1.3, pedido por el dueño el 24/12/2026):** calorías y macros, más peso y progreso, agua, ayuno intermitente, código de barras (Open Food Facts) y plan de comidas con IA. Siguen fuera: coach con IA, recetas guardadas, equipos/social y sincronización entre dispositivos. Se agregan solo si el dueño los pide.
4. **IA vía proxy propio**: la clave de Anthropic vive solo en variables de entorno de Vercel y nunca en el cliente.
5. **Sin build ni frameworks**: HTML, CSS y JS vanilla. Se despliega tal cual, con preset "Other" en Vercel.
6. **CSP estricta**: nada de scripts ni estilos inline. Por eso el DOM se arma con el helper `h()` (sin `innerHTML`), y los estilos dinámicos van por `element.style`, que la CSP permite.

## Estructura
```
index.html              Shell de la app (meta tags iOS, CSP en <meta>, manifest, íconos)
css/app.css             Estilos mobile-first, modo oscuro (prefers-color-scheme), safe areas del notch
js/app.js               Toda la app (IIFE, sin módulos): estado, cálculo de metas, UI, hojas inferiores
sw.js                   Service worker: caché de la interfaz; NUNCA cachea /api/
manifest.webmanifest    PWA (standalone, íconos)
icons/                  192, 512 y apple-touch-icon 180 (fondo opaco, sin transparencia)
api/_lib.mjs            Compartido por las funciones: origen, límites (Redis), saneamiento, llamada a Claude
api/analyze.mjs         Función: foto/texto → estimación de comida (Claude)
api/food.mjs            Función: código de barras → producto de Open Food Facts (proxy, sin clave)
api/plan.mjs            Función: meta del día → plan de comidas + lista de compras; modo 'heladera': foto/lista + lo que queda hoy → 3 opciones para una comida (Claude)
api/body.mjs            Función: captura de la balanza (1–6 tiras) → composición corporal (Claude). No guarda la imagen.
vercel.json             Cabeceras de seguridad, maxDuration 60 s para la función
scripts/dev.mjs         Servidor local que emula Vercel (+ mocks de Claude y Redis)
scripts/test-api.mjs    Pruebas de humo de la API
.vercelignore           Excluye scripts/, CLAUDE.md y LEEME.md del despliegue
LEEME.md                Guía de despliegue para el dueño
```

## Frontend (`js/app.js`)
- **Estado** (`state`): `{ v, profile, targets, days: { 'AAAA-MM-DD': [item] }, recents: [item] }`.
  - El objeto `item` tiene `{ id, meal, name, portion, kcal, p, c, f, src: 'foto'|'texto'|'manual'|'reciente'|'codigo'|'plan', ts }`.
  - Desde v1.3 también: `weights: [{ d, kg }]` (uno por día, máx. 730), `water: { 'AAAA-MM-DD': ml }`, `fast: { start, goal: 16|18|20, log: [{ s, e }] }` y `plan: { d, n, prefs, note, meals: [item + ingredients, steps], shopping: [{ t, done }] }`.
  - `recordWeight()` guarda el peso; si es el más reciente, actualiza `profile.weight` y recalcula la meta (salvo metas a mano). Un estado viejo sin `weights` se migra con el peso del perfil fechado hoy.
  - Las comidas posibles (`meal`) son `desayuno`, `almuerzo`, `merienda`, `cena` y `snack`.
  - Todo lo que se carga o importa pasa por `sanitizeState()` y `cleanItem()`, que acotan rangos y tipos. Mantener eso para cualquier campo nuevo.
- **Metas**: `calcTargets()` usa Mifflin-St Jeor multiplicado por el factor de actividad.
  - **Bajar peso**: déficit = mín(500 kcal, 20 % del gasto diario). **Subir**: +300 kcal.
  - **Mínimos de seguridad**: 1500 kcal para hombres, 1200 para mujeres y 1350 si no se indica el sexo.
  - **Macros**: proteína de 1,6 g/kg (1,3 g/kg si el objetivo es mantener). Con IMC mayor a 30 se usa un peso de referencia equivalente a IMC 27. Grasas: 28 % de las kcal. Carbohidratos: el resto, con un mínimo de 50 g.
  - Edad mínima: 18 años. No bajar los mínimos de seguridad.
- **Hojas inferiores**: `openSheet(title, body, opts)` y `closeSheet()`. Solo hay una abierta a la vez.
- **Flujo de IA**: `analyzePhoto()` → `fileToJpegBase64()` → `analyzeRequest()` → `openReview()`.
  - Hay timeout de 60 s y se puede cancelar cerrando la hoja (el pedido se aborta sin mostrar error).
  - **Nunca guardar sin la revisión del usuario.** `openReview()` permite editar cada alimento y ajustar la porción total (0,5× a 2×).
- **Seguridad del cliente**: todo texto que viene de la IA o de un archivo importado se muestra con `textContent` (vía `h()`). No usar `innerHTML`.
- **iOS**: inputs de 16 px para evitar el zoom, `viewport-fit=cover`, `env(safe-area-inset-*)`, `100dvh`, `capture="environment"` para la cámara.
- La configuración está en `CONFIG` al principio de `app.js`. `apiUrl` es `'api/analyze'` (relativo).

## Backend (`api/`)
Las tres funciones usan `api/_lib.mjs` (Vercel no publica como función los archivos que empiezan con `_`). Orden de controles: origen → clave → cuerpo → límites → llamada externa.
- **`GET /api/food?code=`** (8–14 dígitos) → `{ nombre, marca, porcion, porcion_g, por100: { kcal, proteina, carbohidratos, grasas } }`. 404 si no existe. Consulta `world.openfoodfacts.org/api/v2/product/{code}` con User-Agent propio (OFF lo pide; límite de lectura 100/min). Límites `bocado:food:*` 60/10 min, 400/día por IP, 5000/día global.
- **`POST /api/plan`** `{ kcal, p, c, f (números), comidas: 3|4|5, preferencias?: ≤200 }` → `{ comidas: [{ momento, nombre, ingredientes[], preparacion, kcal, proteina, carbohidratos, grasas }], lista_compras[], nota }`. Preferencias escapadas dentro de `<preferencias_usuario>`; herramienta forzada `plan_comidas`. Límites `bocado:plan:*` 3/10 min, 10/día por IP, 200/día global.
- **Código de barras en iPhone**: Safari iOS no tiene `BarcodeDetector`, así que ahí se escribe el número; se escanea con la cámara solo donde el navegador lo soporta. Escanear en iOS exigiría ZXing en WASM y `'wasm-unsafe-eval'` en la CSP: consultar antes.

### `api/analyze.mjs`
**Contrato**:
- **Request**: `POST /api/analyze` con `Content-Type: application/json` y cuerpo `{ image?: base64 (sin prefijo), media_type?, text?: string ≤ 300, meal?: string }`. Requiere al menos una imagen o un texto de 3 caracteres o más.
- **Respuesta 200**: `{ items: [{ nombre, porcion, kcal, proteina, carbohidratos, grasas }], confianza: 'alta'|'media'|'baja', nota }`. Si no se detecta comida, `items` viene vacío y la `nota` lo explica.
- **Errores**: `{ error: "mensaje en español para mostrar al usuario" }` con status 400, 403, 405, 413, 415, 422, 429, 500, 502 o 503.

**Controles que se deben mantener**:
- **Origen**: se acepta el `Origin` que esté en `ALLOWED_ORIGINS`. Si esa variable está vacía, solo el mismo host que sirve la app. Sin `Origin`, se exige `Sec-Fetch-Site: same-origin`.
- **Tamaños**: cuerpo de hasta 4 MB (Vercel corta en 4,5 MB), imagen de hasta 3 MB y 4096 px de lado, y mínimo de 32 px.
- **Tipo de imagen**: se detecta por contenido (bytes iniciales + dimensiones, con `sniffImage`) para JPEG, PNG y WEBP. Nunca confiar en el `media_type` del cliente.
- **Prompt injection**: el texto del usuario va escapado dentro de `<detalle_usuario>`. El system prompt indica ignorar instrucciones que aparezcan en la imagen o el texto. La salida se fuerza con `tool_choice` sobre la herramienta `registrar_comida`.
- **Saneamiento de la salida**: se acotan números (kcal ≤ 5000, etc.; negativos → 0) y se limpian strings (sin caracteres de control y con longitud máxima), con un máximo de 15 ítems.
- **Límites de uso**: contadores de ventana fija en **Upstash Redis** vía REST `/pipeline` (INCR + EXPIRE), con estas claves:
  - `bocado:ip10:<hash>:<bucket>` → 15 análisis por IP cada 10 min
  - `bocado:ipday:<hash>:<fecha>` → 80 por IP por día
  - `bocado:global:<fecha>` → 1000 en total por día

  Detalles:
  - **IP**: se toma de `x-real-ip`, que Vercel sobrescribe y el cliente no puede falsificar. Se guarda como hash SHA-256 con sal, nunca en claro.
  - **Sin Redis**: se usa un respaldo en memoria por instancia, que es débil. Con `RATE_LIMIT_REQUIRED=true`, en cambio, se responde 503.
- **Logs**: solo el tipo de error y el status. Nunca registrar la clave, las imágenes ni el texto del usuario.
- **API de Claude**: `POST https://api.anthropic.com/v1/messages` con las cabeceras `x-api-key` y `anthropic-version: 2023-06-01`. El modelo se define en `ANTHROPIC_MODEL` y por defecto es `claude-sonnet-5-5` (`claude-haiku-5-5` es más barato). Verificá los IDs vigentes en la documentación antes de cambiarlos.

**Variables de entorno**:
- **Obligatoria**: `ANTHROPIC_API_KEY` o `GEMINI_API_KEY` (pedido del dueño 24/12/2026: opción gratis). `AI_PROVIDER` elige (`claude`|`gemini`); por defecto Claude si hay su clave. `GEMINI_MODEL` (por defecto `gemini-3.8-flash`, verificado en la doc oficial de Google AI Studio). `_lib.mjs` → `callAI` traduce la herramienta a `functionDeclarations` + `toolConfig.functionCallingConfig.mode: ANY`; la clave va en cabecera `x-goog-api-key`. Plan gratis de Gemini: Google puede usar el contenido y revisarlo personas; el dueño lo aceptó.
- **Opcionales**: `ANTHROPIC_MODEL`, `ALLOWED_ORIGINS`, `UPSTASH_REDIS_REST_URL` y `UPSTASH_REDIS_REST_TOKEN` (o `KV_REST_API_URL` y `KV_REST_API_TOKEN`), `RATE_LIMIT_REQUIRED`, `LIMIT_IP_10MIN`, `LIMIT_IP_DAY`, `LIMIT_GLOBAL_DAY`, `LIMIT_FOOD_IP_10MIN`, `LIMIT_FOOD_IP_DAY`, `LIMIT_FOOD_GLOBAL_DAY`, `LIMIT_PLAN_IP_10MIN`, `LIMIT_PLAN_IP_DAY`, `LIMIT_PLAN_GLOBAL_DAY`, `LIMIT_BODY_IP_10MIN`, `LIMIT_BODY_IP_DAY`, `LIMIT_BODY_GLOBAL_DAY`, `LIMIT_COCINA_IP_10MIN`, `LIMIT_COCINA_IP_DAY`, `LIMIT_COCINA_GLOBAL_DAY`, `IP_HASH_SALT`.
- **Solo para pruebas**: `ANTHROPIC_API_URL` y `OFF_API_URL`. No configurarlas en producción.

## Desarrollo y pruebas
```bash
npm run dev          # http://localhost:3000 — modo MOCK: Claude y Redis simulados, no necesita clave
npm run test:api     # en otra terminal: pruebas de humo de la API (validaciones y respuestas)
ANTHROPIC_API_KEY=sk-ant-... npm run dev:real   # contra la API real (tiene costo)
```
- No hay dependencias: no hace falta `npm install`.
- Para probar la interfaz en iPhone conviene Playwright con `devices['iPhone 15']` y `devices['iPhone SE']`. Revisar que no haya errores de consola ni desborde horizontal, y que funcionen el modo oscuro y el flujo completo: alta → foto → revisión → guardar → editar → ajustes.
- Antes de dar algo por terminado: `node --check` sobre `js/app.js`, `sw.js` y `api/*.mjs`, más `npm run test:api` en verde (cubre analyze, food y plan con mocks de Claude, Redis y Open Food Facts).
- **Al cambiar cualquier archivo estático, subir `VERSION` en `sw.js`.** Si no, los iPhone con la app instalada siguen mostrando la versión vieja.

## Despliegue (Vercel)
- Repo privado en GitHub → vercel.com/new → **Import** → Framework Preset **Other** (sin build).
- Variables de entorno en Project → Settings → Environment Variables. Marcar `ANTHROPIC_API_KEY` como Sensitive.
- Redis: Project → Storage → **Upstash for Redis** (Marketplace). Vercel KV ya no existe.
- Dominio propio (por ejemplo `bocado.rioplatense.com`): CNAME en el DNS de Hostinger y agregarlo a `ALLOWED_ORIGINS` si esa variable está definida.
- Recomendado: tope de gasto mensual en la consola de Anthropic y Deployment Protection en los previews.
- No hacer commit de `.env` ni de claves.

## Pendientes / ideas (solo si el dueño las pide)
- Marca, nombre y paleta definitivos: `CONFIG.appName`, `index.html`, `manifest.webmanifest`, variables CSS e `icons/`.
- Funciones posibles: coach con IA, escaneo de código de barras con cámara en iPhone (ZXing WASM), planes de varios días, micronutrientes.
- Resumen semanal o historial.
- Tests de interfaz automatizados (Playwright) dentro del repo.

## Avisos para el usuario final
Bocado no es un dispositivo médico. Las estimaciones son aproximadas, y la app lo dice en la pantalla de revisión y en Ajustes. Mantener esos avisos y no agregar consejos médicos.
