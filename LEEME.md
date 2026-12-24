# Bocado — despliegue en Vercel

Web app (PWA) para contar calorías y macros, con estimación de comidas por foto usando la API de Claude.
Esta versión reemplaza el proxy PHP por una **función de Vercel en Node.js** (`api/analyze.mjs`), que es un runtime oficial y no necesita dependencias.

```
index.html, css/, js/, icons/, sw.js, manifest.webmanifest  → app estática
api/analyze.mjs   → función: estima comidas por foto o texto (Claude)
api/plan.mjs      → función: plan de comidas del día + "¿Qué cocino?" con lo que tenés (Claude)
api/body.mjs      → función: lee la captura de la balanza (composición corporal) (Claude)
api/food.mjs      → función: producto por código de barras (Open Food Facts)
api/_lib.mjs      → código compartido (no es una función)
vercel.json       → cabeceras de seguridad y duración máxima de la función
```

## Opción A — Desde GitHub (recomendada: cada push se despliega solo)
1. Creá un repositorio **privado** en GitHub y subí el contenido de esta carpeta (no la carpeta en sí: `index.html` tiene que quedar en la raíz).
2. En https://vercel.com/new → **Import Git Repository** → elegí el repo.
   - Framework Preset: **Other**. No hace falta comando de build ni directorio de salida.
3. Antes de desplegar, cargá las variables de entorno (ver más abajo) y tocá **Deploy**.

## Opción B — Con la CLI desde tu PC
```bash
cd bocado-vercel
npx vercel@latest login
npx vercel@latest              # primer despliegue (preview); responde las preguntas
npx vercel@latest env add ANTHROPIC_API_KEY production
npx vercel@latest --prod       # producción
```

## Variables de entorno (Project → Settings → Environment Variables)
| Variable | Obligatoria | Valor |
|---|---|---|
| `ANTHROPIC_API_KEY` | Una de las dos | Clave de https://console.anthropic.com (paga; los datos no se usan para entrenar). Marcar **Sensitive** |
| `GEMINI_API_KEY` | Una de las dos | Clave gratis de https://aistudio.google.com (Get API key). Marcar **Sensitive**. **Ojo:** en el plan gratis Google puede usar lo que se envía (capturas, fotos, comidas) para mejorar sus productos y puede ser leído por personas |
| `AI_PROVIDER` | No | `claude` o `gemini`. Si no está: Claude cuando hay `ANTHROPIC_API_KEY`, si no Gemini |
| `GEMINI_MODEL` | No | `gemini-3.8-flash` (por defecto). Usa `thinkingLevel: LOW`, así que debe ser un modelo Gemini 3 o posterior |
| `ANTHROPIC_MODEL` | No | `claude-sonnet-5-5` (por defecto) o `claude-haiku-5-5` (más barato) |
| `ALLOWED_ORIGINS` | No | Ej.: `https://bocado.rioplatense.com`. Si no la definís, se acepta solo el mismo dominio que sirve la app (incluye las URLs `*.vercel.app`) |
| `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` | Muy recomendado | Las crea Vercel solo al agregar Upstash Redis (también sirven `KV_REST_API_URL` / `KV_REST_API_TOKEN`) |
| `RATE_LIMIT_REQUIRED` | No | `true` para rechazar análisis si Redis no está disponible (protección estricta de costos) |
| `LIMIT_IP_10MIN` / `LIMIT_IP_DAY` / `LIMIT_GLOBAL_DAY` | No | Análisis de comidas: 15 / 80 / 1000 por defecto |
| `LIMIT_PLAN_IP_10MIN` / `LIMIT_PLAN_IP_DAY` / `LIMIT_PLAN_GLOBAL_DAY` | No | Planes de comidas con IA: 3 / 10 / 200 por defecto |
| `LIMIT_FOOD_IP_10MIN` / `LIMIT_FOOD_IP_DAY` / `LIMIT_FOOD_GLOBAL_DAY` | No | Búsquedas por código de barras: 60 / 400 / 5000 por defecto |
| `LIMIT_BODY_IP_10MIN` / `LIMIT_BODY_IP_DAY` / `LIMIT_BODY_GLOBAL_DAY` | No | Lecturas de capturas de la balanza: 5 / 20 / 300 por defecto |
| `LIMIT_COCINA_IP_10MIN` / `LIMIT_COCINA_IP_DAY` / `LIMIT_COCINA_GLOBAL_DAY` | No | "¿Qué cocino?": 5 / 20 / 300 por defecto |
| `IP_HASH_SALT` | No | Cadena aleatoria para el hash de IPs |

Después de cambiar variables hay que **volver a desplegar** (Deployments → ⋯ → Redeploy).

### Límites de uso con Redis (importante para los costos)
Las funciones de Vercel no tienen disco persistente y pueden correr en varias instancias, así que los contadores tienen que vivir en Redis:
**Project → Storage → Create Database → Upstash for Redis (Marketplace)** → conectalo al proyecto. El plan gratuito alcanza de sobra.
Sin Redis, la función usa un límite en memoria por instancia, que es débil. En ese caso apoyate en el tope de gasto de la consola de Anthropic.

## Dominio propio
Project → Settings → **Domains** → agregá, por ejemplo, `bocado.rioplatense.com`. En la zona DNS de Hostinger creá el **CNAME** que te indique Vercel (normalmente `cname.vercel-dns.com`).
Si definiste `ALLOWED_ORIGINS`, agregá ahí el dominio nuevo.

## Seguridad (resumen)
- La clave vive solo en las variables de entorno de Vercel y nunca llega al navegador.
- La función acepta únicamente `POST` JSON del mismo origen o de los orígenes permitidos. Valida que la imagen sea JPG, PNG o WEBP leyendo sus bytes, controla tamaño y resolución, y acota y limpia la respuesta de la IA.
- El límite por IP usa `x-real-ip`. Vercel sobrescribe esa cabecera, así que el cliente no la puede falsificar. Los contadores guardan un hash con sal, nunca el IP en claro.
- Las fotos no se guardan ni se registran. El teléfono las reduce a 1280 px y les elimina los metadatos EXIF, como la ubicación.
- Los datos del usuario quedan solo en su dispositivo (`localStorage`).
- Cabeceras: CSP estricta, HSTS, `X-Frame-Options: DENY`, `nosniff`, `Permissions-Policy`.
- Recomendado: tope de gasto mensual en la consola de Anthropic y **Deployment Protection** de Vercel en los previews.

## Probar
Abrí la URL en Safari del iPhone → completá el perfil → sacale una foto a un plato.
Para instalarla: **Compartir → Agregar a inicio**.
Los errores de la función se ven en Vercel → Project → **Logs**. Nunca se registran claves ni imágenes.

## Peso desde Apple Salud (Atajo de iOS)
Una web no puede leer Apple Salud. El puente es un Atajo que copia tu último peso al portapapeles:
1. Si tenés balanza Xiaomi, en **Mi Fitness** o **Zepp Life** activá la escritura de peso en Apple Salud.
2. En la app **Atajos**, creá un atajo nuevo con estas acciones:
   - **Buscar muestras de salud**: tipo *Peso*, ordenar por *Fecha de inicio* (más reciente primero), límite *1*.
   - **Copiar al portapapeles** (el resultado de la acción anterior).
3. Corré el atajo, abrí la app y en **Ajustes** tocá **Pegar peso de Apple Salud**. iOS te pide permiso para pegar.
4. Se abre el perfil con el peso nuevo: revisalo y tocá **Guardar**. La meta se recalcula.

Acepta textos como `80,4 kg`, `80.4` o `176 lb` (convierte libras a kg). Fuera de 30–300 kg lo rechaza.
El peso no pasa por el servidor: queda solo en el dispositivo.

## Composición corporal desde la balanza

En **Progreso → Composición corporal → 📷 Captura**, elegí la captura de pantalla de la app de la balanza (Mi Fitness, Zepp Life u otra). La app la corta en tiras para que se lea bien, la IA transcribe los valores y vos los revisás antes de guardar. La captura no se guarda. Si querés, recortá tu nombre antes de subirla.

Con la masa magra cargada, podés activar **Calcular mi meta con la masa magra** (fórmula Katch-McArdle).

## Actualizar
Al cambiar archivos de la app, subí `VERSION` en `sw.js` para que los teléfonos descarguen la versión nueva.
