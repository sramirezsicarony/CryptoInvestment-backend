# Investigación de la API de CoinMarketCap

> Fuentes: [Pricing](https://coinmarketcap.com/api/pricing/), [Errores y límites](https://coinmarketcap.com/api/documentation/guides/errors-and-rate-limits), [Referencia de endpoints](https://coinmarketcap.com/api/documentation/pro-api-reference/endpoint-overview). Consultadas el 15/12/2026 y revisadas el 17/12/2026.
>
> Los valores marcados con ✅ se verificaron con llamadas reales usando una clave del plan Basic (ver [§6](#6-verificación-con-llamadas-reales)). Las mismas llamadas están en la colección de Postman ([§7](#7-colección-de-postman)).
>
> Volver al [documento de análisis](ANALISIS.md).

## 1. Límites del plan Basic (gratuito)

| Concepto | Valor |
|---|---|
| Créditos mensuales | **15 000** ✅ (`credit_limit_monthly` de `/v1/key/info`) |
| Límite por minuto | **50 solicitudes/min** ✅ (`rate_limit_minute`), ventana de 60 s |
| Reinicio de créditos | Día 1 de cada mes, 00:00 UTC ✅ |
| Conversiones por llamada | 1 (se usa `convert=USD`) |
| Frecuencia de actualización de los datos en CMC | Cada 15 s aprox. (top de monedas, cada 5 s) |
| Endpoints disponibles | Catálogo (`map`), `info`, cotizaciones y listados *latest*, `key/info`; `quotes/historical` respondió en las pruebas (ver nota) |

> **Nota sobre el enunciado.** La prueba indica que el plan gratuito no ofrece datos históricos. Al probarlo con la clave real, `quotes/historical` **sí respondió** en el plan Basic, con datos de hasta un mes.
>
> **Decisión.** La fuente del historial sigue siendo **el propio sistema**: la tarea programada guarda un snapshot cada 5 minutos, como pide el cliente. El endpoint histórico se usa solo para **precargar una vez** los últimos 30 días cuando se agrega una moneda, y esos puntos se guardan en la misma tabla (`source = 'backfill'`). La gráfica siempre se arma desde MySQL. Si CMC retira el endpoint del plan gratuito, solo se pierde la precarga (el backend lo trata como error 403 y deja la moneda agregada).

## 2. Endpoints seleccionados

### 2.1 Endpoints de CoinMarketCap usados por el backend

Base: `https://pro-api.coinmarketcap.com`. Autenticación con la cabecera `X-CMC_PRO_API_KEY` (nunca en la URL).

| Endpoint | Para qué lo usamos | Costo | Frecuencia en el sistema |
|---|---|---|---|
| `GET /v1/cryptocurrency/map?listing_status=active&sort=cmc_rank&limit=5000&start=…` | Catálogo de monedas (id, nombre, símbolo, slug, rank) para la búsqueda local (F1) | **0 créditos** ✅ | 1 vez al día (node-cron) y al arrancar si la tabla está vacía |
| `GET /v3/cryptocurrency/quotes/latest?id=…&convert=USD&skip_invalid=true` | Precio, % 1 h/24 h/7 d, volumen 24 h, capitalización y `last_updated` de **todas** las monedas seguidas en una sola llamada (F3, F5) | 1 crédito por cada 250 monedas | Cada 5 min (snapshot) + 1 llamada al agregar una moneda |
| `GET /v3/cryptocurrency/quotes/historical?id=…&interval=1h&time_start=…&time_end=…` | Precarga de 30 días de historial horario al agregar una moneda | **8 créditos** por moneda (720 puntos) ✅ | Una vez por moneda (controlado con `history_backfilled_at`) |
| `GET /v1/key/info` | Estado del sistema: créditos usados y restantes | **0 créditos** ✅ (cuenta para el límite por minuto) | Cacheado 10 min |

**Descartados:**

- `GET /v2/cryptocurrency/info`: solo se usó para verificar que el logo sigue el patrón `https://s2.coinmarketcap.com/static/img/coins/64x64/{id}.png`. El sistema construye esa URL y **no llama a este endpoint** (ahorra 1 crédito por alta).
- `GET /v1/cryptocurrency/listings/latest`: trae el top N completo; solo necesitamos las monedas seguidas, así que `quotes/latest` con `id=` es más preciso y barato.
- `quotes/historical` con intervalo de 5 min: 3 créditos por cada 24 h. Precargar 30 días así costaría ≈90 créditos por moneda; la precarga horaria cuesta 8.
- Búsqueda por texto en CMC: el plan Basic no la ofrece; la búsqueda se hace sobre el catálogo local (0 créditos).

**¿Por qué `id` y no `symbol`?** Los símbolos no son únicos en CMC (hay 5 monedas "BTC" en distintas redes ✅). El id numérico de CMC sí lo es, y es lo que se guarda como `cmc_id`.

### 2.2 Endpoints propios del backend (consumidos por React)

Ninguno expone la clave. Solo los dos marcados llaman a CMC, y únicamente por una acción del usuario.

| Método | Ruta | Parámetros (validados con Zod) | Respuesta | CMC |
|---|---|---|---|---|
| GET | `/api/health` | — | `{ status: "ok", db: "up" }` | No |
| GET | `/api/coins/search` | `q` (1–50 caracteres), `limit` opcional | Lista de `{ cmcId, name, symbol, rank, logoUrl, inWatchlist }` | No |
| GET | `/api/watchlist` | — | Monedas de la lista con su último snapshot | No |
| POST | `/api/watchlist` | Body `{ cmcId }` | 201 con la moneda y su cotización; 409 si ya está; 422 si la lista está llena | **Sí**, 1 crédito |
| POST | `/api/watchlist/:cmcId/history` | `cmcId` entero positivo | Número de puntos precargados (0 si ya se había hecho) | **Sí**, 8 créditos la primera vez |
| DELETE | `/api/watchlist/:cmcId` | `cmcId` | 204 | No |
| GET | `/api/quotes` | — | `{ data: [...], lastUpdated, stale }` | No |
| GET | `/api/coins/:cmcId/history` | `range=24h\|7d\|30d` **o** `from` y `to` en ISO 8601 (`from < to`) | `{ points: [{ t, price }], from, to }`; `points` vacío si no hay datos | No |
| GET | `/api/status` | — | Último snapshot, cooldown, créditos usados/restantes | No (usa `key/info` cacheado) |
| GET | `/api/stream` | — | Flujo `text/event-stream` con eventos `snapshot`, `watchlist`, `status` y `ping` | No |

## 3. Estimación de consumo de créditos

Presupuesto: 15 000 créditos/mes ≈ **500 créditos/día** (mes de 30 días).

El costo de `quotes/latest` es **1 crédito por llamada hasta 250 monedas**, así que lo que define el consumo es **el intervalo**, no la cantidad de monedas seguidas (la lista se limita a 50, S-05).

| Intervalo de snapshot | Llamadas/día | Créditos/mes (≤ 250 monedas) | % del plan | ¿Viable? |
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
| Catálogo diario (`map`) | 1–2 páginas al día | 0 |
| Estado (`key/info`) | cacheado 10 min | 0 |
| **Total** | | **≈ 9 540 (64 % del plan)** |

Queda un margen de ≈36 % para reintentos, pruebas manuales y crecimiento.

**Justificación de los 5 minutos:**

1. Es el intervalo más corto que deja un margen holgado. Con 3 min se usaría el 96 % y cualquier reintento o prueba agotaría el plan antes de fin de mes.
2. Da 288 puntos por día y moneda: suficiente para gráficas de 24 h, 7 d y 30 d.
3. El costo no crece con el número de monedas (hasta 250), porque todas van en una sola llamada.
4. Es configurable con la variable `SNAPSHOT_CRON` (expresión cron, por defecto `*/5 * * * *`).

**Actualización en pantalla (F4) sin gastar créditos.** El navegador consulta la API propia con `refetchInterval` (15 s, 30 s, 60 s o 5 min, elegible en la interfaz) y además recibe el evento SSE `snapshot` cuando hay datos nuevos. Ambos leen de MySQL y de la caché; **el número de usuarios conectados o de pestañas abiertas no afecta el consumo de créditos**. Un polling más rápido que el snapshot no muestra precios nuevos de CMC, pero sí refleja al instante los cambios de la lista hechos desde otro dispositivo.

## 4. Manejo de errores y límites

El cliente de CMC (`CoinMarketCapClient`) traduce cada respuesta a una excepción propia, y un middleware de errores de Express la convierte al formato uniforme `{ "error": { "code", "message" } }`.

| HTTP | `error_code` CMC | Significado | Respuesta del sistema |
|---|---|---|---|
| 400 | — | Parámetro inválido (p. ej. id inexistente sin `skip_invalid`) | Se registra; con `skip_invalid=true` no ocurre en el snapshot |
| 401 | 1001 / 1002 | Clave inválida o ausente | Log de error. La UI muestra "Servicio de datos no configurado" y conserva los últimos datos |
| 402 | 1003 / 1004 | Problema de pago o plan | Igual que el anterior |
| 403 | 1005 / 1006 / 1007 | Endpoint no incluido en el plan | Log y degradación: p. ej., la precarga se omite y la moneda queda agregada |
| 429 | 1008 | Límite por minuto | *Cooldown* de 60 s en caché: no se vuelve a llamar a CMC hasta que vence. La API propia responde `RATE_LIMIT` y la UI muestra "Se alcanzó el límite de consultas a CoinMarketCap". Se emite el evento SSE `status` |
| 429 | 1009 / 1010 | Límite diario o mensual de créditos | *Cooldown* hasta el día siguiente o el 1.º del mes siguiente (00:00 UTC). La UI avisa |
| 429 | 1011 | Límite por IP | Igual que 1008 |
| 5xx / timeout | — | CMC no responde | Timeout de 10 s (`AbortSignal.timeout`) y hasta 2 reintentos con espera creciente (*backoff*). Luego `PROVIDER_UNAVAILABLE` y la UI muestra "El proveedor de datos no responde. Mostrando datos de hh:mm" |

Además, el backend protege su propia API con un *rate limit* por IP (`express-rate-limit`) para que un cliente abusivo no pueda forzar altas repetidas que gasten créditos.

En todos los casos la SPA sigue funcionando con los últimos datos guardados y marca los datos como **desactualizados** cuando el último snapshot es más antiguo que 2 intervalos.

## 5. Seguridad de la clave

- La clave vive solo en el `.env` del backend (variable `CMC_API_KEY`), que está en `.gitignore`. Se entrega `.env.example` sin la clave.
- La configuración se valida al arrancar con Zod; solo el módulo de configuración lee `process.env` y solo `CoinMarketCapClient` usa la clave, en la cabecera `X-CMC_PRO_API_KEY`.
- La clave nunca se registra en logs ni aparece en respuestas de la API.
- El navegador nunca llama a CMC: toda la información pasa por los endpoints propios. El frontend no tiene ninguna variable `VITE_*` con la clave (Vite incrusta esas variables en el JavaScript público).
- En Docker, la clave entra como variable de entorno del contenedor del backend en tiempo de ejecución; no queda dentro de la imagen.
- La colección de Postman usa la variable `{{cmc_api_key}}`, de tipo *secret* y vacía en el archivo exportado.

## 6. Verificación con llamadas reales

Pruebas del 15/12/2026 con una clave del plan Basic (las mismas peticiones están en la carpeta *CoinMarketCap* de la colección de Postman).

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

### Hallazgos que afectan la implementación

1. **Se usa v3 para cotizaciones.** El cliente normaliza su formato (arreglo de monedas y arreglo `quote`) a un tipo interno `Quote`, de modo que servicios y repositorios no dependen de la versión de la API.
2. **`error_code` llega a veces como número y a veces como texto** (`1001` frente a `"1002"`). El cliente lo convierte siempre a número antes de compararlo.
3. **Siempre se envía `skip_invalid=true`.** Si una moneda seguida es retirada de CMC, el snapshot del resto de la lista se sigue guardando.
4. **`last_updated` de cada cotización se guarda como `quoted_at`.** Es la hora real del dato, no la de nuestra consulta. Si CMC no actualizó entre dos ejecuciones, el índice único evita filas duplicadas.
5. **Los números grandes llegan como `number` de JavaScript.** Se convierten a `Prisma.Decimal` al guardar; los porcentajes pueden venir `null`.
6. **Precarga al agregar una moneda (8 créditos).** La gráfica de 30 días funciona desde el primer momento, sin esperar días de snapshots y sin datos ficticios.

## 7. Colección de Postman

Ubicación en el repositorio del backend: carpeta `postman/`.

- `CryptoInvestment.postman_collection.json`: carpeta **CoinMarketCap** (llamadas directas de la §6, con tests que validan el código HTTP y la forma de la respuesta) y carpeta **API CryptoInvestment** (todos los endpoints propios de la §2.2, incluidos los casos de error: búsqueda vacía, moneda duplicada, rango inválido).
- `CryptoInvestment.postman_environment.json`: variables `api_url` (p. ej. `http://localhost:3000`), `cmc_base_url`, `cmc_ids` y `cmc_api_key` (**vacía**, tipo *secret*).

Para usarla: importar ambos archivos en Postman, seleccionar el entorno y escribir la clave en el valor actual (*current value*) de `cmc_api_key`, que no se exporta.
