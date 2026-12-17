# Investigación de la API de CoinMarketCap

> Fuentes: [Pricing](https://coinmarketcap.com/api/pricing/), [Errores y límites](https://coinmarketcap.com/api/documentation/guides/errors-and-rate-limits) y [Referencia de endpoints](https://coinmarketcap.com/api/documentation/pro-api-reference/endpoint-overview). Consultadas el 15/12/2026 y revisadas el 17/12/2026.
>
> Los valores marcados con ✅ se verificaron con llamadas reales usando una clave del plan Basic (ver [§6](#6-verificación-con-llamadas-reales)). La colección de Postman ([§7](#7-colección-de-postman)) incluye las llamadas de referencia al proveedor.
>
> Volver al [documento de análisis](ANALISIS.md).

## 1. Límites del plan Basic (gratuito)

| Concepto | Valor |
|---|---|
| Créditos mensuales | **15 000** ✅ (`credit_limit_monthly` de `/v1/key/info`) |
| Límite por minuto | **50 solicitudes/min** ✅ (`rate_limit_minute`), ventana de 60 s |
| Reinicio de créditos | Día 1 de cada mes, 00:00 UTC ✅ |
| Conversiones por llamada | 1 (se usa `convert=USD`) |
| Costo de `quotes/latest` | 1 crédito por cada 100 monedas pedidas |
| Endpoints usados | Catálogo (`map`), cotizaciones *latest*, `key/info` y `quotes/historical`, que respondió en las pruebas (ver la nota) |

> **Nota sobre el enunciado.** La prueba indica que el plan gratuito no ofrece datos históricos. Al probarlo con una clave real, `quotes/historical` **sí respondió** en el plan Basic, con datos de hasta un mes.
>
> **Decisión.** La fuente del historial sigue siendo **el propio sistema**: la tarea programada guarda un snapshot cada 5 minutos, como pide el cliente. El endpoint histórico solo se usa para **precargar una vez** los últimos 30 días cuando se agrega una moneda, y esos puntos se guardan en la misma tabla (`source = 'backfill'`). La gráfica siempre se arma desde MySQL. Si CMC retira el endpoint del plan gratuito, solo se pierde la precarga: el backend responde `PROVIDER_PLAN_RESTRICTED`, la interfaz muestra un aviso y la moneda queda agregada.

## 2. Endpoints seleccionados

### 2.1 Endpoints de CoinMarketCap que usa el backend

Base: `https://pro-api.coinmarketcap.com` (`CMC_BASE_URL`). Autenticación con la cabecera `X-CMC_PRO_API_KEY`, nunca en la URL. Toda la integración está en una sola clase, `CoinMarketCapClient` (`src/integrations/coinmarketcap/coinmarketcap.client.ts`).

| Endpoint | Método del cliente | Para qué lo usamos | Costo | Frecuencia en el sistema |
|---|---|---|---|---|
| `GET /v1/cryptocurrency/map?listing_status=active&sort=cmc_rank&start=…&limit=5000` | `getCoinMap()` | Catálogo de monedas (id, nombre, símbolo, slug, rank) para la búsqueda local (F1). Se pagina de a 5 000 (hoy son 2 páginas, unas 7 700 monedas activas) con un timeout de 45 s | **0 créditos** ✅ | 1 vez al día (03:15 UTC) y al arrancar si el catálogo tiene menos de 100 monedas |
| `GET /v3/cryptocurrency/quotes/latest?id=…&convert=USD&skip_invalid=true` | `getLatestQuotes(ids)` | Precio, % 1 h/24 h/7 d, volumen 24 h, capitalización y `last_updated` de **todas** las monedas seguidas, en lotes de 100 ids (F3, F5) | 1 crédito por lote | Cada 5 min (snapshot) + 1 llamada al agregar una moneda |
| `GET /v3/cryptocurrency/quotes/historical?id=…&time_start=…&time_end=…&interval=1h&count=10000&convert=USD` | `getHistoricalQuotes(id, from, to)` | Precarga de 30 días de historial horario al agregar una moneda | **≈ 8 créditos** por moneda (720 puntos) ✅ | Una vez por moneda (controlado con `history_backfilled_at`) |
| `GET /v1/key/info` | `getCreditUsage()` | Estado del sistema: créditos usados en el mes y en el día, límite mensual y por minuto | **0 créditos** ✅ (cuenta para el límite por minuto) | En caché 10 min |

**Descartados:**

- `GET /v2/cryptocurrency/info`: solo se usó para comprobar que el logo sigue el patrón `https://s2.coinmarketcap.com/static/img/coins/64x64/{id}.png`. El sistema construye esa URL y **no llama a este endpoint** (ahorra 1 crédito por alta).
- `GET /v1/cryptocurrency/listings/latest`: trae el top N completo. Solo necesitamos las monedas seguidas, así que `quotes/latest` con `id=` es más preciso y barato.
- `quotes/historical` con intervalo de 5 min: 3 créditos por cada 24 h. Precargar 30 días así costaría unos 90 créditos por moneda; la precarga horaria cuesta 8.
- Búsqueda por texto en CMC: el plan Basic no la ofrece. La búsqueda se hace sobre el catálogo local, sin gastar créditos.

**¿Por qué `id` y no `symbol`?** Los símbolos no son únicos en CMC (hay 5 monedas "BTC" en distintas redes ✅). El id numérico de CMC sí lo es, y es lo que se guarda como `cmc_id`.

### 2.2 Endpoints propios del backend (los consume React)

Ninguno expone la clave. Solo dos llaman a CMC, y únicamente por una acción del usuario. Base: `/api`.

| Método | Ruta | Parámetros (validados con Zod) | Respuesta | CMC |
|---|---|---|---|---|
| GET | `/health` | — | `{ status: "ok", time }` | No |
| GET | `/status` | — | `level` (`ok`/`degraded`/`down`), `provider`, `data`, `credits`, `settings`, `serverTime` | No (usa `key/info` en caché) |
| GET | `/coins/search` | `q` de 1 a 50 caracteres; `limit` de 1 a 25 (por defecto 10) | `data`: `[{ cmcId, name, symbol, slug, rank, logoUrl, inWatchlist }]` | No |
| GET | `/coins/:cmcId/history` | `range=24h\|7d\|30d` **o** `from` y `to` en ISO 8601, con `from < to` y 366 días como máximo | `data`: `[{ t, price }]` y `meta`: `{ from, to, totalPoints, points, sampled, … }`. `data` vacío si no hay datos | No |
| GET | `/watchlist` | — | Monedas de la lista con su última cotización | No |
| POST | `/watchlist` | Body `{ cmcId }` | 201 con `{ data, warning }`; 409 si ya está; 422 si la lista está llena; 404 si no existe | **Sí**, 1 crédito |
| DELETE | `/watchlist/:cmcId` | `cmcId` entero positivo | 204 | No |
| POST | `/watchlist/:cmcId/backfill` | `cmcId` | `{ data: { inserted, alreadyBackfilled } }` | **Sí**, ≈8 créditos la primera vez |
| GET | `/quotes` | — | `data` y `meta: { lastUpdatedAt, stale, snapshotIntervalMinutes, providerError, serverTime }` | No |
| GET | `/stream` | — | `text/event-stream` con los eventos `connected`, `quotes.updated`, `watchlist.changed`, `history.updated` y `provider.status` | No |

## 3. Estimación de consumo de créditos

Presupuesto: 15 000 créditos/mes ≈ **500 créditos/día** (mes de 30 días).

`quotes/latest` cuesta **1 crédito por cada 100 monedas**, y el backend pide todas las monedas seguidas en una sola llamada (la lista admite como máximo 50, S-05). Por eso lo que define el consumo es **el intervalo**, no el número de monedas.

| Intervalo de snapshot | Llamadas/día | Créditos/mes (≤ 100 monedas) | % del plan | ¿Viable? |
|---|---|---|---|---|
| 1 min | 1 440 | 43 200 | 288 % | ❌ |
| 2 min | 720 | 21 600 | 144 % | ❌ |
| 3 min | 480 | 14 400 | 96 % | ❌ sin margen |
| **5 min** | **288** | **8 640** | **58 %** | ✅ **elegido** |
| 10 min | 144 | 4 320 | 29 % | ✅ pero historial menos fino |
| 15 min | 96 | 2 880 | 19 % | ✅ pero gráfica de 24 h pobre |

Consumo adicional estimado al mes:

| Concepto | Supuesto | Créditos/mes |
|---|---|---|
| Altas de monedas | 100 altas × (1 cotización + 8 de precarga) | ≈ 900 |
| Catálogo diario (`map`) | 2 páginas al día | 0 |
| Estado (`key/info`) | en caché 10 min | 0 |
| **Total** | | **≈ 9 540 (64 % del plan)** |

Queda un margen de unos 36 % para reintentos, pruebas manuales y crecimiento. Como referencia, durante todo el desarrollo y las pruebas del 17/12/2026 `/v1/key/info` reportó unos 680 créditos usados en el mes.

**Justificación de los 5 minutos:**

1. Es el intervalo más corto que deja un margen holgado. Con 3 min se usaría el 96 % y cualquier reintento o prueba agotaría el plan antes de fin de mes.
2. Da 288 puntos por día y moneda, suficientes para gráficas de 24 h, 7 d y 30 d.
3. El costo no crece con el número de monedas (hasta 100), porque todas van en una sola llamada.
4. Es configurable con `SNAPSHOT_INTERVAL_MINUTES` (un divisor de 60; por defecto 5). Si dos instalaciones comparten la misma clave, hay que subirlo a 10 o usar una clave por instalación.

**Actualización en pantalla (F4) sin gastar créditos.** El navegador consulta la API propia con `refetchInterval` (15 s, 30 s, 60 s o 5 min, elegible en la interfaz) y además recibe el evento SSE `quotes.updated` cuando hay datos nuevos. Las dos vías leen de MySQL y de la caché: **el número de usuarios conectados o de pestañas abiertas no afecta el consumo de créditos**. Un polling más rápido que el snapshot no trae precios nuevos de CMC, pero sí refleja enseguida los cambios de la lista hechos desde otro dispositivo.

## 4. Manejo de errores y límites

`CoinMarketCapClient` traduce cada respuesta de CMC a un error propio (`cmc.errors.ts`), y el middleware de errores de Express lo convierte al formato uniforme `{ "error": { "code", "message", "details" } }`. Además, `ProviderHealth` guarda el último éxito y el último error, que se informan en `/api/status` y en `meta.providerError` de `/api/quotes`.

| HTTP de CMC | `error_code` CMC | Significado | Error propio | Respuesta del sistema |
|---|---|---|---|---|
| 401 / 402 | 1001, 1002 / 1003, 1004 | Clave inválida o ausente; problema de pago | `PROVIDER_NOT_CONFIGURED` (503) | No se reintenta. La interfaz muestra "El servicio de datos no está configurado" y conserva los últimos datos |
| — | — | `CMC_API_KEY` vacía en `.env` | `PROVIDER_NOT_CONFIGURED` (503) | El cliente no llama a CMC. `/api/status` responde `level: "down"` |
| 403 | 1005, 1006, 1007 | Endpoint no incluido en el plan | `PROVIDER_PLAN_RESTRICTED` (503) | Se registra en el log y la función se degrada (p. ej., se omite la precarga) |
| 429 | 1008 / 1011 | Límite por minuto o por IP | `PROVIDER_RATE_LIMIT` (503) | *Cooldown* de 60 s en caché: no se vuelve a llamar a CMC hasta que vence. La interfaz muestra "Se alcanzó el límite de consultas a CoinMarketCap" con la hora del reintento |
| 429 | 1009 | Límite diario de créditos | `PROVIDER_RATE_LIMIT` (503) | *Cooldown* hasta las 00:00 UTC del día siguiente |
| 429 | 1010 | Límite mensual de créditos | `PROVIDER_RATE_LIMIT` (503) | *Cooldown* hasta las 00:00 UTC del día 1 del mes siguiente |
| Otros 4xx | — | Parámetro inválido | `PROVIDER_BAD_REQUEST` (502) | Se registra. Con `skip_invalid=true` no ocurre en el snapshot |
| 5xx / red / timeout | — | CMC no responde | `PROVIDER_UNAVAILABLE` (503) | Timeout de 10 s (`AbortSignal.timeout`) y hasta 2 reintentos con espera de 0,5 s y 1 s. Si siguen fallando, la tarea emite `provider.status` por SSE, y cuando los datos se atrasan la interfaz muestra "El proveedor de datos no responde" |

Además, la API propia limita a 120 peticiones por minuto por IP (`TOO_MANY_REQUESTS`), para que un cliente abusivo no pueda forzar altas repetidas que gasten créditos.

En todos los casos la SPA sigue funcionando con los últimos datos guardados. Los marca como **desactualizados** cuando el dato más reciente tiene más de 2 intervalos de instantánea (11 minutos con el intervalo de 5).

## 5. Seguridad de la clave

- La clave vive solo en el `.env` del backend (variable `CMC_API_KEY`), que está en `.gitignore`. Se entrega `.env.example` sin la clave.
- La configuración se valida al arrancar con Zod. Solo `src/config/env.ts` lee `process.env`, y solo `CoinMarketCapClient` usa la clave, en la cabecera `X-CMC_PRO_API_KEY`.
- La clave nunca se registra: pino-http solo guarda el método, la ruta y el estado de cada petición, y los errores del cliente registran la ruta de CMC, no la cabecera.
- La clave no aparece en ninguna respuesta de la API: `/api/status` solo informa si el proveedor está `configured`.
- El navegador nunca llama a CMC: toda la información pasa por los endpoints propios. El frontend no tiene ninguna variable `VITE_*` con la clave, porque Vite incrusta esas variables en el JavaScript público.
- La colección de Postman usa la variable `{{cmc_api_key}}`, vacía y marcada como secreta en el entorno exportado.

## 6. Verificación con llamadas reales

Pruebas del 15/12/2026 con una clave del plan Basic, previas a la implementación. Las mismas consultas de referencia están en la carpeta *CoinMarketCap (referencia)* de la colección de Postman.

| # | Llamada | Resultado | Créditos | Observación |
|---|---|---|---|---|
| 1 | `GET /v1/key/info` | 200 | 0 | `credit_limit_monthly: 15000`, `rate_limit_minute: 50`, reinicio el día 1 a las 00:00 UTC |
| 2 | `GET /v1/cryptocurrency/map?listing_status=active&sort=cmc_rank&limit=5000` | 200 | 0 | 5 000 monedas por página. Hay **5 monedas con símbolo BTC**, lo que confirma el uso de `cmc_id` |
| 3 | `GET /v3/cryptocurrency/quotes/latest?id=1,1027,5426&convert=USD` | 200 | 1 | `data` es un **arreglo** y `quote` es un **arreglo** de conversiones (`[{ symbol: "USD", price, … }]`) |
| 4 | `GET /v2/cryptocurrency/quotes/latest?id=1,1027` | 200 | 1 | Formato anterior: `data` es un objeto indexado por id y `quote.USD` es un objeto |
| 5 | `GET /v2/cryptocurrency/info?id=1,1027&aux=logo` | 200 | 1 | Logo PNG de 64×64 con URL predecible |
| 6 | `GET /v3/cryptocurrency/quotes/historical?id=1&interval=1h` (30 días) | 200 | **8** | 720 puntos horarios |
| 7 | `GET /v3/cryptocurrency/quotes/historical?id=1&interval=5m` (24 h) | 200 | 3 | 288 puntos |
| 8 | `GET /v3/cryptocurrency/quotes/latest?id=1,999999999&skip_invalid=true` | 200 | 1 | Con `skip_invalid=true`, un id inválido **no rompe el lote** |
| 9 | `GET /v3/cryptocurrency/quotes/latest?id=999999999` | **400** | 0 | `"No data found for 'id': '999999999'"` |
| 10 | Clave inválida | **401** | 0 | `error_code: 1001`, `"This API Key is invalid."` |
| 11 | Sin clave | **401** | 0 | `error_code: "1002"`, `"API key missing."` |

Con la aplicación terminada (17/12/2026), el catálogo sincronizado tenía 7 669 monedas activas y la lista de prueba, BTC, ETH, SOL y BNB.

### Hallazgos que afectan la implementación

1. **Se usa v3 para las cotizaciones.** El cliente normaliza los dos formatos (`quote` como arreglo en v3, como objeto `quote.USD` en v2 y en el histórico) a un tipo interno `QuoteData`. Servicios y repositorios no dependen de la versión de la API. Hay una prueba automática para cada formato.
2. **`error_code` llega a veces como número y a veces como texto** (`1001` frente a `"1002"`). El cliente lo convierte siempre a número antes de compararlo.
3. **Siempre se envía `skip_invalid=true`.** Si una moneda seguida es retirada de CMC, el snapshot del resto de la lista se sigue guardando.
4. **`last_updated` de cada cotización se guarda como `quoted_at`** (en el histórico, `timestamp`). Es la hora real del dato, no la de nuestra consulta: si CMC no actualizó entre dos ejecuciones, el índice único evita duplicados.
5. **Los números llegan como `number` de JavaScript.** Se guardan como cadenas en columnas `DECIMAL`; los porcentajes pueden venir `null`.
6. **Precarga al agregar una moneda (≈8 créditos).** La gráfica de 30 días funciona desde el primer momento, sin esperar días de snapshots y sin datos ficticios.

## 7. Colección de Postman

Ubicación en el repositorio del backend: carpeta `postman/`.

- `CryptoInvestment.postman_collection.json` ("CryptoInvestment API (Node.js)"). Carpetas:
  - *Sistema*: health y status.
  - *Monedas*: búsqueda; historial 24 h, 7 d, 30 d y desde/hasta; casos de error.
  - *Watchlist*: listar, agregar, agregar una moneda inexistente, precargar historial y quitar.
  - *Cotizaciones*: `/quotes` y el stream SSE.
  - *CoinMarketCap (referencia)*: `key/info`, `map`, `quotes/latest` y `quotes/historical` directos al proveedor.

  Cada petición tiene pruebas del código de estado y del formato de error.
- `CryptoInvestment.local.postman_environment.json`: variables `base_url`, `cmc_id`, `cmc_base_url` y `cmc_api_key`, esta última **vacía** y de tipo *secret*.

Para usarla, importe los dos archivos y seleccione el entorno "CryptoInvestment — Local". Las peticiones a la API propia no necesitan clave. Solo para la carpeta de referencia escriba la clave en el valor actual (*current value*) de `cmc_api_key`, y no exporte el entorno con la clave puesta.
