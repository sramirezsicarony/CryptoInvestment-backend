# CryptoInvestment — Backend

API REST en **Node.js + Express + TypeScript** para seguir criptomonedas en tiempo real con datos de
**CoinMarketCap**. Guarda una lista de seguimiento (watchlist), toma instantáneas periódicas de las
cotizaciones en **MySQL** y sirve el historial para las gráficas de la SPA
([repositorio del frontend](https://github.com/sramirezsicarony/CryptoInvestment-frontend)).

Prueba técnica para IGNIWEB S.A.S.

**Aplicación desplegada:** <https://node.3-148-89-98.sslip.io> · API: <https://node.3-148-89-98.sslip.io/api/health>. Corre en una instancia EC2 de AWS detrás de Caddy (HTTPS automático con Let's Encrypt), con MySQL 8.4 y una instantánea cada 10 minutos.

## Contenido

- [Stack y decisiones](#stack-y-decisiones)
- [Arquitectura](#arquitectura)
- [Requisitos](#requisitos)
- [Instalación](#instalación)
- [Variables de entorno](#variables-de-entorno)
- [Base de datos: migraciones y seeders](#base-de-datos-migraciones-y-seeders)
- [Ejecutar la API](#ejecutar-la-api)
- [Tarea programada de instantáneas](#tarea-programada-de-instantáneas)
- [Endpoints](#endpoints)
- [Pruebas](#pruebas)
- [Colección de Postman](#colección-de-postman)
- [Uso de créditos de CoinMarketCap](#uso-de-créditos-de-coinmarketcap)
- [Documentación](#documentación)

## Stack y decisiones

| Pieza | Elección | Por qué |
| --- | --- | --- |
| Runtime | Node.js 22 (ESM) | LTS actual; `fetch` y `AbortSignal.timeout` nativos. |
| Framework | Express 5 | Ligero y suficiente para una API de pocos recursos. Express 5 propaga solo los errores de los controladores `async`. |
| Lenguaje | TypeScript estricto | Tipos compartidos entre capas; `noUncheckedIndexedAccess` para los datos del proveedor. |
| ORM | Prisma 7 + adaptador `mariadb` | Esquema declarativo, migraciones versionadas y cliente tipado. El adaptador funciona con MySQL 8 y MariaDB. |
| Validación | Zod 4 | Un esquema por entrada; los errores salen con el formato uniforme de la API. |
| Tareas | node-cron 4 | Corre dentro de la API, en UTC y sin solapar ejecuciones (`noOverlap`). |
| Tiempo real | Server-Sent Events (`/api/stream`) | Solo hace falta servidor → cliente. SSE reconecta solo y pasa por proxies HTTP; el polling queda de respaldo. |
| Caché | Memoria con TTL | Evita repetir llamadas a CoinMarketCap y a la base en ráfagas de peticiones (5 s para cotizaciones). |
| Logs | pino / pino-http | JSON estructurado; en desarrollo se ve legible con `pino-pretty`. |
| Seguridad | helmet, CORS con lista blanca, rate limit 120/min, JSON ≤ 10 KB | La clave de CoinMarketCap solo vive en el `.env` del servidor. |
| Pruebas | Vitest + supertest | Unitarias e integración contra una base de pruebas real; CoinMarketCap siempre simulado. |

## Arquitectura

Estructura por capas: cada capa solo llama a la de abajo.

```
src/
├── routes/          Rutas → middlewares de validación → controladores
├── controllers/     HTTP: leen la petición validada y responden JSON
├── services/        Reglas de negocio (watchlist, cotizaciones, historial, instantáneas, catálogo, estado)
├── repositories/    Acceso a datos con Prisma
├── integrations/
│   └── coinmarketcap/  Cliente HTTP: reintentos, pausas por límite de uso, salud del proveedor
├── jobs/            Programador (node-cron)
├── cli/             Tareas ejecutables a mano o desde el cron del sistema
├── schemas/         Esquemas Zod de entrada
├── middlewares/     Validación y manejador de errores
├── lib/             Prisma, logger, caché y bus de eventos (alimenta el SSE)
├── config/          Lectura y validación del .env
├── errors/          AppError y códigos de error
└── utils/           Mapeo a DTO y muestreo de series
prisma/              Esquema, migraciones y seeder
database/schema.sql  Script SQL equivalente a las migraciones
postman/             Colección y entorno de Postman
tests/               Pruebas unitarias y de integración
```

Todas las respuestas de error tienen el mismo formato:

```json
{ "error": { "code": "VALIDATION_ERROR", "message": "La fecha \"desde\" debe ser anterior a la fecha \"hasta\"", "details": [{ "field": "from", "message": "..." }] } }
```

## Requisitos

- **Node.js 22** o superior y npm 10.
- **MySQL 8** o **MariaDB 10.6+** (en desarrollo se probó con la MariaDB 10.11 de XAMPP).
- Una clave del plan **Basic (gratuito)** de CoinMarketCap: <https://pro.coinmarketcap.com/signup>.

## Instalación

```bash
git clone https://github.com/sramirezsicarony/CryptoInvestment-backend.git crypto-investment-backend
cd crypto-investment-backend
npm install
cp .env.example .env        # en PowerShell: Copy-Item .env.example .env
```

Edite `.env`: como mínimo `DATABASE_URL` y `CMC_API_KEY`.

## Variables de entorno

Todas se validan al arrancar: si falta una obligatoria o tiene un valor inválido, la API se detiene
con un mensaje que dice cuál es.

| Variable | Por defecto | Descripción |
| --- | --- | --- |
| `NODE_ENV` | `development` | `development`, `production` o `test`. |
| `PORT` | `3000` | Puerto HTTP. |
| `CORS_ORIGINS` | `http://localhost:5173` | Orígenes permitidos, separados por coma. |
| `LOG_LEVEL` | `info` | Nivel de pino (`debug`, `info`, `warn`, `error`, `silent`). |
| `DATABASE_URL` | — | `mysql://usuario:clave@host:puerto/base`. |
| `CMC_API_KEY` | — | Clave de CoinMarketCap. **Nunca se sube al repositorio** (`.env` está en `.gitignore`). |
| `CMC_BASE_URL` | `https://pro-api.coinmarketcap.com` | URL base del proveedor. |
| `CMC_TIMEOUT_MS` | `10000` | Tiempo máximo por petición. |
| `CMC_MAX_RETRIES` | `2` | Reintentos ante errores 5xx o de red, con espera creciente. |
| `CMC_CONVERT` | `USD` | Moneda de conversión. |
| `SCHEDULER_ENABLED` | `true` | `true`: la API ejecuta las tareas programadas. `false`: se ejecutan aparte (ver más abajo). |
| `SNAPSHOT_INTERVAL_MINUTES` | `5` | Frecuencia de las instantáneas (divisor de 60). |
| `CATALOG_SYNC_CRON` | `15 3 * * *` | Sincronización diaria del catálogo de monedas (cron, UTC). |
| `WATCHLIST_MAX_ITEMS` | `50` | Máximo de monedas en seguimiento. |
| `BACKFILL_DAYS` | `30` | Días de historial que se precargan al agregar una moneda. |
| `HISTORY_MAX_POINTS` | `500` | Máximo de puntos que devuelve el historial (se muestrea). |
| `DISPLAY_TIMEZONE` | `America/Bogota` | Zona horaria de referencia para la interfaz. Los datos se guardan en UTC. |

## Base de datos: migraciones y seeders

1. Cree la base de datos (las migraciones crean las tablas, no la base):

   ```sql
   CREATE DATABASE crypto_investment_node CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
   ```

2. Aplique las migraciones y genere el cliente de Prisma:

   ```bash
   npm run db:migrate      # prisma migrate deploy
   npm run db:generate     # prisma generate (también lo hace `npm run build`)
   ```

3. Cargue los datos iniciales (opcional):

   ```bash
   npm run db:seed
   ```

   El seeder registra 10 monedas conocidas y deja **BTC, ETH y SOL** en la watchlist. No inventa
   precios: las cotizaciones llegan con la primera instantánea.

Otros comandos:

| Comando | Uso |
| --- | --- |
| `npm run db:migrate:dev` | Crea una migración nueva tras cambiar `prisma/schema.prisma`. |
| `npm run db:reset` | Borra la base, reaplica las migraciones y ejecuta el seeder (solo desarrollo). |

**Sin Prisma:** [`database/schema.sql`](database/schema.sql) crea la base y las tablas con SQL puro
(generado desde las mismas migraciones):

```bash
mysql -u root -p < database/schema.sql
```

### Modelo de datos

![Modelo entidad-relación](docs/modelo_er.png)

- `cryptocurrencies`: catálogo de CoinMarketCap (id, nombre, símbolo, slug, ranking, activa).
- `watchlist_items`: monedas seguidas. Una sola lista global, sin usuarios, como pide la prueba.
- `price_snapshots`: precio, % de cambio 1h/24h/7d, volumen 24h y capitalización por moneda e
  instante. La clave única `(cryptocurrency_id, quoted_at)` vuelve idempotentes las inserciones.
  Quitar una moneda de la watchlist **no** borra su historial.

## Ejecutar la API

```bash
npm run dev       # desarrollo, recarga al guardar
```

```bash
npm run build     # compila a dist/
npm start         # producción
```

La API queda en `http://localhost:3000/api`. Pruebe con `GET /api/health`.

Al arrancar con `SCHEDULER_ENABLED=true`:

1. Si el catálogo está vacío, lo descarga de `/v1/cryptocurrency/map` (0 créditos, ~7 600 monedas activas).
2. Toma una instantánea inmediata para no esperar al primer ciclo.
3. Programa las tareas periódicas.

## Tarea programada de instantáneas

| Tarea | Frecuencia | Qué hace | Créditos |
| --- | --- | --- | --- |
| Instantánea | cada `SNAPSHOT_INTERVAL_MINUTES` (5 min) | Pide `/v3/cryptocurrency/quotes/latest` para todas las monedas seguidas (100 por llamada) y guarda una fila por moneda en `price_snapshots`. | 1 por cada 100 monedas |
| Catálogo | `CATALOG_SYNC_CRON` (03:15 UTC) | Sincroniza `/v1/cryptocurrency/map` y marca como inactivas las monedas que ya no aparecen. | 0 |

Las dos usan node-cron en UTC con `noOverlap`: si una ejecución tarda, la siguiente no se superpone.
Después de cada instantánea se emite `quotes.updated` por SSE y la SPA se actualiza sola.

**Ejecutarlas fuera de la API.** Con varias réplicas de la API, o si prefiere el cron del sistema,
ponga `SCHEDULER_ENABLED=false` y programe los comandos:

```bash
npm run jobs:snapshot          # una instantánea (desarrollo, con tsx)
npm run jobs:sync-coins        # sincroniza el catálogo
npm run jobs:snapshot:prod     # lo mismo, con el código compilado de dist/
```

Ejemplo de crontab en Linux:

```cron
*/5 * * * *  cd /ruta/crypto-investment-backend && npm run jobs:snapshot:prod >> logs/snapshot.log 2>&1
15 3 * * *   cd /ruta/crypto-investment-backend && npm run jobs:sync-coins:prod >> logs/catalog.log 2>&1
```

En Windows se configura lo mismo con el Programador de tareas.

## Endpoints

Base: `/api`.

| Método | Ruta | Descripción |
| --- | --- | --- |
| GET | `/health` | Estado del proceso y de la conexión a la base. |
| GET | `/status` | Última instantánea, estado de CoinMarketCap (`ok` / `degraded` / `down`), créditos del mes y del día, y configuración activa. |
| GET | `/coins/search?q=bit&limit=10` | Busca por nombre o símbolo en el catálogo local. Prioriza símbolo exacto, nombre exacto, prefijos y ranking. |
| GET | `/coins/:cmcId/history?range=24h\|7d\|30d` | Historial guardado con un rango rápido. |
| GET | `/coins/:cmcId/history?from=…&to=…` | Historial entre dos fechas ISO 8601 (máx. 366 días, ≤ 500 puntos). |
| GET | `/watchlist` | Monedas seguidas. |
| POST | `/watchlist` | Body `{ "cmcId": 1 }`. Agrega la moneda y guarda su primera cotización. |
| DELETE | `/watchlist/:cmcId` | Quita la moneda (el historial se conserva). |
| POST | `/watchlist/:cmcId/backfill` | Precarga `BACKFILL_DAYS` de historial horario. Solo una vez por moneda. |
| GET | `/quotes` | Última cotización de cada moneda seguida, con `meta.stale` si los datos están atrasados. |
| GET | `/stream` | SSE: `quotes.updated`, `watchlist.changed`, `history.updated`, `provider.status`. |

Códigos de error principales:

| HTTP | `error.code` | Cuándo |
| --- | --- | --- |
| 400 | `VALIDATION_ERROR` | El cuerpo no es un JSON válido. |
| 404 | `NOT_FOUND`, `COIN_NOT_FOUND` | La moneda no está en la watchlist o no existe en el catálogo. |
| 409 | `ALREADY_IN_WATCHLIST` | La moneda ya está en la lista. |
| 422 | `VALIDATION_ERROR` | Parámetros inválidos (`details` dice qué campo falló). |
| 422 | `WATCHLIST_FULL` | Se llegó al máximo de monedas (`WATCHLIST_MAX_ITEMS`). |
| 429 | `TOO_MANY_REQUESTS` | Más de 120 peticiones por minuto desde la misma IP. |
| 503 | `PROVIDER_RATE_LIMIT`, `PROVIDER_UNAVAILABLE`, `PROVIDER_NOT_CONFIGURED` | CoinMarketCap limitó el uso, no responde o falta la clave. |

Si CoinMarketCap falla, la API sigue sirviendo los últimos datos guardados y lo indica en
`/status` y en `meta` de `/quotes`. La interfaz muestra entonces un aviso.

## Pruebas

Las pruebas usan una base aparte y **nunca** llaman a CoinMarketCap (el cliente se reemplaza por
respuestas simuladas).

```sql
CREATE DATABASE crypto_investment_node_test CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
```

```bash
npm test                  # aplica las migraciones a la base de pruebas y ejecuta todo
npm run typecheck
npm run lint
```

Si la base de pruebas tiene otra URL, defina `TEST_DATABASE_URL`.

Qué se prueba:

- **Cliente de CoinMarketCap:** reintentos, pausas por límite de uso (1008/1009/1010/1011), errores
  de plan, lotes de 100 y formato del historial.
- **Programador:** expresiones cron.
- **Muestreo:** del historial.
- **Integración:** búsqueda, watchlist, cotizaciones, historial, estado, validaciones, errores del
  proveedor y flujo SSE.

## Colección de Postman

En [`postman/`](postman):

- `CryptoInvestment.postman_collection.json`: todas las peticiones de la API, con pruebas de código de estado y del formato de error.
- `CryptoInvestment.local.postman_environment.json`: `base_url`, `cmc_id` y `cmc_api_key`, que viene **vacía y marcada como secreta**.

La carpeta “CoinMarketCap (referencia)” llama directamente al proveedor. Solo para esas peticiones
escriba su clave en el valor actual de `cmc_api_key`, y no exporte el entorno con la clave puesta.

## Uso de créditos de CoinMarketCap

El plan Basic da **15 000 créditos al mes**; la clave usada en desarrollo reporta un límite de 50 peticiones por minuto (`/v1/key/info`).

| Operación | Créditos |
| --- | --- |
| Instantánea cada 5 min (hasta 100 monedas) | 1 × 288 al día ≈ **8 640 al mes (58 %)** |
| Agregar una moneda (cotización inicial) | 1 |
| Precarga de 30 días de historial horario | ≈ 8 por moneda |
| Catálogo (`/v1/cryptocurrency/map`) | 0 |
| Consulta de uso (`/v1/key/info`, cada 10 min como máximo) | 0 |

Las páginas de la SPA **no** consumen créditos: leen de MySQL y de la caché. Cuando CoinMarketCap
responde 429, el cliente pausa las llamadas: 60 s por minuto excedido, hasta el día siguiente (UTC)
por límite diario y hasta el día 1 por límite mensual.

> Con 5 minutos de intervalo, **una sola instalación** cabe en el plan gratuito. Si dos instancias
> comparten la misma clave, suba `SNAPSHOT_INTERVAL_MINUTES` a 10 o use una clave por instancia.

## Documentación

- [Análisis y decisiones (RF/RNF, endpoints, arquitectura)](docs/ANALISIS.md)
- [Uso de la API de CoinMarketCap](docs/API_COINMARKETCAP.md)
- [Modelo entidad-relación (PDF)](docs/modelo_er.pdf)
- [Documentación técnica completa (Word)](docs/Documentacion_Tecnica_CryptoInvestment.docx)
- [Guía de ejecución paso a paso (Word)](docs/Guia_Ejecucion_CryptoInvestment.docx)
- [Resumen ejecutivo de la entrega (HTML)](docs/Resumen_Ejecutivo_CryptoInvestment.html)
