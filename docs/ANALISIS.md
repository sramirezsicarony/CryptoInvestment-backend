# Documento de análisis — CryptoInvestment (Node.js + React)

> Aplicación web de una sola página (SPA) para que el grupo de inversores **CryptoInvestment** siga un conjunto personalizado de criptomonedas en tiempo real y consulte su historial de precios.
>
> Solución en dos repositorios: **`crypto-investment-backend`** (Node.js 22 + Express 5 + TypeScript + Prisma + MySQL 8) y **`crypto-investment-frontend`** (React + Vite + TypeScript + TanStack Query + Recharts).
>
> Documentos relacionados: [Investigación de la API de CoinMarketCap](API_COINMARKETCAP.md) · [Diagrama entidad-relación (PNG)](modelo_er.png) · [Diagrama entidad-relación (PDF)](modelo_er.pdf)

## Contenido

1. [Contexto y necesidad del cliente](#1-contexto-y-necesidad-del-cliente)
2. [Supuestos](#2-supuestos)
3. [Requerimientos funcionales](#3-requerimientos-funcionales)
4. [Requerimientos no funcionales](#4-requerimientos-no-funcionales)
5. [Modelo de datos](#5-modelo-de-datos)
6. [Arquitectura](#6-arquitectura)
7. [Decisiones técnicas](#7-decisiones-técnicas)
8. [Matriz de trazabilidad](#8-matriz-de-trazabilidad)
9. [Fuera de alcance](#9-fuera-de-alcance)

## 1. Contexto y necesidad del cliente

| Situación actual | Necesidad | Restricción del cliente |
|---|---|---|
| Hojas de cálculo y sitios web dispersos | Una vista consolidada de sus monedas, con precio, variación y volumen en tiempo real | **Simplicidad**: una sola página con cambios dinámicos y sin recargas |
| No hay historial de precios | Persistir los datos en el tiempo y consultar líneas de tiempo por rango de fechas | El plan gratuito de CoinMarketCap limita créditos y peticiones por minuto |
| Cada socio consulta por su lado | Ver la misma información desde cualquier dispositivo | La API key no puede quedar expuesta en el navegador ni en el repositorio |

El enunciado insiste en que **no se busca la solución más compleja**. Por eso cada pieza que se agrega (SSE, caché, precarga histórica) se justifica por un requisito concreto y se puede apagar sin romper el resto.

## 2. Supuestos

Ante ambigüedades del enunciado se asumió lo siguiente. Cada supuesto se puede revisar con el cliente sin rediseñar el sistema.

| # | Supuesto | Justificación | Impacto si cambia |
|---|---|---|---|
| S-01 | **Hay una sola lista de seguimiento, compartida por todo el grupo, y no hay inicio de sesión.** | El reto habla de "un grupo" que necesita algo simple y pide que la selección "se vea igual desde cualquier dispositivo". Una lista global en MySQL cumple ambas cosas sin el costo de autenticación. | Para listas por usuario se agrega una tabla `users` y una columna `user_id` en `watchlist_items` (el índice único pasa a ser `(user_id, cryptocurrency_id)`). |
| S-02 | La moneda de referencia es el **USD**. | Es la referencia estándar del mercado cripto, y el plan Basic permite 1 conversión por llamada sin costo extra. | Cambiar la variable `CMC_CONVERT`. Cada conversión adicional cuesta 1 crédito más por llamada. |
| S-03 | Las fechas se **guardan en UTC** y se **muestran en America/Bogota**. | El cliente es colombiano; guardar en UTC evita ambigüedades si el servidor cambia de zona. | La zona de visualización es configurable en el frontend (`VITE_DISPLAY_TIMEZONE`). |
| S-04 | "Tiempo real" significa **datos que se actualizan solos sin recargar**: polling configurable (15 s, 30 s, 60 s, 5 min) más un aviso inmediato por **Server-Sent Events** cuando el backend guarda un snapshot o cambia la lista. | El enunciado pide polling y valora SSE/WebSockets. Los datos de origen se refrescan cada 5–15 s en CMC y el plan limita créditos, así que "tiempo real" no puede significar un dato nuevo de CMC por segundo. | Si el cliente pidiera más frecuencia habría que pasar a un plan pago de CMC; el frontend no cambia. |
| S-05 | La lista admite **hasta 50 monedas**. | Es un límite de usabilidad del tablero. Una sola llamada a CMC cubre hasta 250 monedas por 1 crédito, así que el costo no depende de este número. | Se ajusta en la validación (Zod). |
| S-06 | Quitar una moneda de la lista **no borra su historial**. | El historial tiene valor para el cliente. Si la vuelve a agregar, recupera sus datos. | — |
| S-07 | El historial de 30 días se **precarga una vez al agregar la moneda**, con datos horarios de `quotes/historical`. | Así la gráfica (F5) tiene datos desde el primer uso. Cuesta 8 créditos por moneda y se verificó con la clave real en el proyecto anterior (ver [API §6](API_COINMARKETCAP.md#6-verificación-con-llamadas-reales)). | Si CMC retira el endpoint del plan gratuito, solo se pierde la precarga: los snapshots siguen construyendo el historial. |
| S-08 | El historial que muestra la gráfica es **siempre el almacenado por el sistema**, nunca una consulta en vivo a CMC. | Es lo que pide F5 ("construida con los datos almacenados por el propio sistema"). | — |
| S-09 | Se ejecuta **una sola instancia** del backend. | Simplicidad: la caché en memoria, el cron y las conexiones SSE viven en el mismo proceso. | Con varias instancias habría que mover caché y cron a Redis/un único worker (ver [§9](#9-fuera-de-alcance)). |

## 3. Requerimientos funcionales

Prioridad: **M** = obligatorio (mínimo del enunciado), **D** = deseable (mejora propuesta).

| ID | Requerimiento | Origen | Prioridad | Criterios de aceptación |
|---|---|---|---|---|
| **RF-01** | Buscar criptomonedas por nombre o símbolo. | F1 | M | 1. Al escribir "bitcoin", "BTC" o "btc" aparece Bitcoin entre los resultados. 2. La búsqueda se lanza con *debounce* (≈300 ms) y responde en menos de 1 s, sin recargar. 3. Se muestran logo, nombre, símbolo y ranking, ordenados primero por coincidencia exacta del símbolo y luego por ranking. 4. Con la caja vacía no se busca; sin coincidencias se muestra "Sin resultados". 5. Se puede navegar con el teclado. |
| **RF-02** | Agregar una moneda de los resultados a la lista de seguimiento. | F1, F2 | M | 1. Al pulsar "Agregar", la moneda aparece en el tablero con su cotización en menos de 3 s. 2. Si ya está en la lista, se avisa y no se duplica (HTTP 409). 3. La acción queda guardada en MySQL. 4. Con 50 monedas, el botón se deshabilita y el backend responde 422. |
| **RF-03** | Quitar una moneda de la lista. | F2 | M | 1. Al pulsar "Quitar", la moneda desaparece del tablero sin recargar (actualización optimista con reversión si falla). 2. Su historial se conserva (S-06). |
| **RF-04** | La lista persiste y es la misma en todos los dispositivos. | F2 | M | 1. Una moneda agregada desde el navegador A aparece en el navegador B **en segundos** gracias al evento SSE `watchlist`, o como máximo en el siguiente ciclo de polling. 2. La lista sobrevive al reinicio del servidor. |
| **RF-05** | Tablero con precio actual, variación % (1 h, 24 h y 7 d), volumen 24 h y capitalización de mercado. | F3 | M | 1. Cada moneda muestra los 6 datos. 2. Precios en formato USD, con más decimales para valores menores a 1 USD. 3. Volumen y capitalización en notación compacta ("US$ 1,23 B") con el valor exacto en un *tooltip*. |
| **RF-06** | Indicar visualmente alzas y bajas. | F3 | M | 1. Variaciones positivas en verde con ▲ y negativas en rojo con ▼; cero o nulo en gris con "—". 2. Si el precio cambia en una actualización, la celda destaca un instante. |
| **RF-07** | Actualizar los datos automáticamente a un intervalo configurable, sin recargar, mostrando la hora de la última actualización. | F4 | M | 1. Selector de intervalo (15 s, 30 s, 60 s, 5 min) que se recuerda en `localStorage`. 2. La barra de estado muestra "Última actualización: hh:mm:ss" (hora de Bogotá). 3. El polling se pausa con la pestaña oculta y se reanuda al volver (comportamiento de TanStack Query). 4. Cuando llega un evento SSE `snapshot`, el tablero se refresca sin esperar al siguiente ciclo. |
| **RF-08** | Guardar periódicamente instantáneas (snapshots) de las cotizaciones de la lista. | Persistencia histórica | M | 1. Una tarea programada (node-cron) guarda una fila por moneda cada 5 min (configurable con `SNAPSHOT_CRON`). 2. Si CMC no actualizó el dato, no se duplica (índice único + `createMany({ skipDuplicates })`/*upsert*). 3. Un fallo de la API no detiene las ejecuciones siguientes. 4. Dos ejecuciones no se solapan. |
| **RF-09** | Precargar 30 días de historial al agregar una moneda. | F5, S-07 | D | 1. Tras agregar una moneda, la gráfica de 30 d muestra datos. 2. Si la precarga falla, la moneda queda agregada igual y se muestra un aviso. 3. La precarga va en una petición aparte, para que agregar responda rápido (RF-02). 4. Solo se ejecuta una vez por moneda. |
| **RF-10** | Gráfica (Recharts) del historial de precios por moneda, con rangos rápidos de 24 h, 7 d y 30 d. | F5 | M | 1. Al elegir una moneda y un rango, la gráfica se dibuja con datos de nuestra base de datos. 2. El eje de tiempo y el *tooltip* se muestran en la zona horaria de visualización. 3. Los rangos largos se reducen a ≈500 puntos como máximo. |
| **RF-11** | Filtrar la gráfica por rango de fechas (desde / hasta). | F5 | M | 1. Con "desde" posterior a "hasta" se muestra un error de validación en el formulario (y el backend responde 422 si se fuerza). 2. Un rango sin datos muestra "No hay datos para el rango seleccionado". |
| **RF-12** | Mostrar mensajes de error claros. | F7 | M | 1. API caída: "El proveedor de datos no responde. Mostrando datos de hh:mm". 2. Límite excedido: "Se alcanzó el límite de consultas a CoinMarketCap". 3. Rango sin datos: mensaje dentro de la gráfica. 4. Backend inaccesible: aviso de conexión. 5. La aplicación nunca queda en blanco ni muestra trazas técnicas (hay un *error boundary*). |
| **RF-13** | Sincronizar a diario el catálogo de monedas de CMC. | F1 | M | 1. Una tarea node-cron diaria actualiza `cryptocurrencies` desde `/v1/cryptocurrency/map` sin borrar monedas en uso. 2. Si la tabla está vacía al arrancar, se sincroniza de inmediato. 3. No consume créditos. |
| **RF-14** | Indicador del estado del sistema: último snapshot, datos desactualizados, conexión en vivo y créditos usados. | F4, F7 | D | 1. La barra de estado muestra un indicador verde, ámbar o rojo. 2. Los datos se marcan como desactualizados si el último snapshot tiene más de 2 intervalos. 3. Se ve si la conexión SSE está activa ("En vivo") o si se depende solo del polling. |
| **RF-15** | Notificar a los clientes conectados cuando hay datos nuevos. | Actualización de datos (opcional que suma) | D | 1. `GET /api/stream` mantiene una conexión SSE. 2. Tras cada snapshot se emite `snapshot`; tras agregar/quitar, `watchlist`; ante 429 o caída del proveedor, `status`. 3. Hay un *heartbeat* periódico para que proxies no corten la conexión. 4. Si la conexión cae, el navegador reconecta solo y el polling sigue funcionando. |

## 4. Requerimientos no funcionales

| ID | Categoría | Requerimiento | Criterio de aceptación / métrica |
|---|---|---|---|
| **RNF-01** | Usabilidad | Una sola página (SPA): todas las acciones ocurren sin recargar. | El frontend es una SPA de Vite con una sola vista. Todo lo demás son peticiones `fetch` a `/api/*` y una conexión `EventSource`. |
| **RNF-02** | Adaptabilidad | Diseño responsive para celular, tablet y escritorio. | Sin scroll horizontal a 360 px, 768 px y 1366 px o más. En celular el tablero pasa de tabla a tarjetas. |
| **RNF-03** | Seguridad | La API key nunca se expone. | 1. Solo existe en `.env` del backend, que no se versiona (`.env.example` va sin la clave). 2. El navegador nunca llama a CMC. 3. La clave no aparece en el repositorio, en el historial de Git, en los logs ni en las respuestas de la API. 4. El frontend no tiene ninguna variable con la clave. |
| **RNF-04** | Costo | El consumo de créditos debe quedar dentro del plan gratuito, con margen. | Consumo estimado ≤ 64 % de 15 000 créditos/mes. El número de usuarios conectados no aumenta el consumo. |
| **RNF-05** | Rendimiento | Respuestas rápidas de la API propia. | En local: búsqueda < 200 ms, cotizaciones e historial < 300 ms. El historial devuelve como máximo ≈500 puntos. |
| **RNF-06** | Disponibilidad y resiliencia | El sistema tolera fallos del proveedor. | Timeout de 10 s por llamada y hasta 2 reintentos con espera creciente ante 5xx o timeout. Tras un 429, pausa (*cooldown*) en caché sin llamar a CMC. La interfaz sigue mostrando los últimos datos guardados. |
| **RNF-07** | Integridad de datos | Precisión numérica en precios y montos. | Columnas `DECIMAL` (Prisma `Decimal`), nunca `FLOAT`. Los valores viajan en JSON como cadenas o números sin pérdida significativa. Índice único `(cryptocurrency_id, quoted_at)`. |
| **RNF-08** | Tiempo | Manejo consistente de zonas horarias. | Proceso Node con `TZ=UTC`, columnas `DATETIME` en UTC y fechas ISO 8601 con `Z` en la API. La interfaz convierte a America/Bogota (S-03). |
| **RNF-09** | Mantenibilidad | Código tipado, organizado por capas y probado. | TypeScript en modo estricto en ambos repos. Backend en capas `routes → controllers → services → repositories`. Tests con Vitest (+ Supertest en el backend) que simulan CMC, sin gastar créditos. ESLint sin errores. |
| **RNF-10** | Seguridad | Validación de entradas y protección contra abuso. | Toda entrada (query, params, body) pasa por esquemas Zod. `helmet` para cabeceras seguras, CORS restringido al origen del frontend y *rate limit* por IP en `/api/*`. Consultas con Prisma (parametrizadas), sin SQL concatenado. |
| **RNF-11** | Trazabilidad | Historial de cambios legible en ambos repositorios. | Ramas `main`, `develop` y `feature/*`, integradas por merge/pull request. Commits pequeños con Conventional Commits. |
| **RNF-12** | Accesibilidad | La información no depende solo del color. | Alzas y bajas con color y flecha (▲/▼). Contraste AA. Controles operables con teclado y con etiquetas accesibles. |
| **RNF-13** | Compatibilidad | Funciona en navegadores modernos. | Últimas versiones de Chrome, Edge, Firefox y Safari, en escritorio y móvil (`EventSource` está soportado en todos). |
| **RNF-14** | Portabilidad | El proyecto se levanta igual en cualquier máquina. | `docker compose up` levanta MySQL, backend (aplica migraciones) y frontend. También se puede ejecutar sin Docker con Node 22 y un MySQL 8 local. |
| **RNF-15** | Observabilidad | Los fallos se pueden diagnosticar. | Logs estructurados de cada ejecución del cron (monedas, créditos, duración, error). `GET /api/health` para el chequeo del contenedor. |

## 5. Modelo de datos

### 5.1 Diagrama entidad-relación

![Modelo entidad-relación](modelo_er.png)

Versión en PDF: [modelo_er.pdf](modelo_er.pdf). El mismo modelo en Mermaid:

```mermaid
erDiagram
    CRYPTOCURRENCIES ||--o| WATCHLIST_ITEMS : "se sigue en"
    CRYPTOCURRENCIES ||--o{ PRICE_SNAPSHOTS : "tiene historial"

    CRYPTOCURRENCIES {
        int id PK "UNSIGNED, AUTO_INCREMENT"
        int cmc_id UK "id de CoinMarketCap"
        varchar name "150, INDEX"
        varchar symbol "30, INDEX"
        varchar slug "150"
        int cmc_rank "NULL, INDEX"
        boolean is_active
        datetime created_at "UTC"
        datetime updated_at "UTC"
    }
    WATCHLIST_ITEMS {
        int id PK
        int cryptocurrency_id FK, UK
        smallint position
        datetime history_backfilled_at "NULL, UTC"
        datetime created_at "UTC"
        datetime updated_at "UTC"
    }
    PRICE_SNAPSHOTS {
        bigint id PK
        int cryptocurrency_id FK
        decimal price_usd "30,12"
        decimal percent_change_1h "16,6 NULL"
        decimal percent_change_24h "16,6 NULL"
        decimal percent_change_7d "16,6 NULL"
        decimal volume_24h "32,2 NULL"
        decimal market_cap "32,2 NULL"
        datetime quoted_at "UTC, last_updated de CMC"
        enum source "snapshot | backfill"
        datetime created_at "UTC"
    }
```

### 5.2 Diccionario de datos

**`cryptocurrencies`**: catálogo local de monedas, sincronizado a diario desde `/v1/cryptocurrency/map` (0 créditos).

| Campo | Tipo MySQL | Nulo | Clave / índice | Descripción |
|---|---|---|---|---|
| id | INT UNSIGNED AUTO_INCREMENT | No | PK | Identificador interno |
| cmc_id | INT UNSIGNED | No | UNIQUE | Id de CoinMarketCap. Es único, a diferencia del símbolo (hay 5 monedas "BTC") |
| name | VARCHAR(150) | No | INDEX | Nombre ("Bitcoin") |
| symbol | VARCHAR(30) | No | INDEX | Símbolo ("BTC") |
| slug | VARCHAR(150) | No | — | Identificador URL ("bitcoin") |
| cmc_rank | INT UNSIGNED | Sí | INDEX | Ranking por capitalización; ordena los resultados de búsqueda |
| is_active | BOOLEAN (TINYINT(1)) | No | — | Sigue activa en CMC. Nunca se borran monedas, solo se desactivan |
| created_at / updated_at | DATETIME(3) | No | — | Auditoría, en UTC |

El logo no se guarda: se construye con el patrón `https://s2.coinmarketcap.com/static/img/coins/64x64/{cmc_id}.png` (DT-12).

**`watchlist_items`**: la lista de seguimiento compartida (S-01).

| Campo | Tipo MySQL | Nulo | Clave / índice | Descripción |
|---|---|---|---|---|
| id | INT UNSIGNED AUTO_INCREMENT | No | PK | |
| cryptocurrency_id | INT UNSIGNED | No | FK → cryptocurrencies.id, **UNIQUE** | Una moneda está a lo sumo una vez en la lista |
| position | SMALLINT UNSIGNED | No | — | Orden en el tablero (orden de alta) |
| history_backfilled_at | DATETIME(3) | Sí | — | Cuándo se hizo la precarga de 30 días (`null` = pendiente); evita repetirla y gastar créditos dos veces |
| created_at / updated_at | DATETIME(3) | No | — | Fecha en que se agregó / última modificación |

**`price_snapshots`**: el historial que construye el propio sistema.

| Campo | Tipo MySQL | Nulo | Clave / índice | Descripción |
|---|---|---|---|---|
| id | BIGINT UNSIGNED AUTO_INCREMENT | No | PK | BIGINT porque es la tabla que crece (≈2 M filas/año con 20 monedas) |
| cryptocurrency_id | INT UNSIGNED | No | FK → cryptocurrencies.id | |
| price_usd | DECIMAL(30,12) | No | — | Precio. 12 decimales para monedas de fracciones de centavo |
| percent_change_1h / _24h / _7d | DECIMAL(16,6) | Sí | — | Variación %. CMC puede devolver `null` |
| volume_24h | DECIMAL(32,2) | Sí | — | Volumen 24 h en USD |
| market_cap | DECIMAL(32,2) | Sí | — | Capitalización en USD |
| quoted_at | DATETIME | No | **UNIQUE (cryptocurrency_id, quoted_at)** | Momento del dato según CMC (`last_updated`), en UTC |
| source | ENUM('snapshot','backfill') | No | — | `snapshot` (tarea programada) o `backfill` (precarga) |
| created_at | DATETIME(3) | No | — | Momento en que se guardó la fila |

> Los tipos de estas tablas corresponden al esquema Prisma (`prisma/schema.prisma`) y a la migración SQL generada (`prisma/migrations/20261217195241_init/migration.sql`). El script `database/schema.sql` crea la base `crypto_investment_node` completa en un paso (`mysql -u root < database/schema.sql`) y `prisma/seed.ts` carga datos de prueba.

### 5.3 Decisiones del modelo

- **`DECIMAL` y no `FLOAT`**: los flotantes binarios introducen errores de redondeo en valores monetarios (un precio de 0.00001234 USD necesita precisión exacta). Prisma lo expone como `Prisma.Decimal` (decimal.js), así que la precisión se conserva también en Node.
- **`cmc_id` como clave natural única**: los símbolos se repiten entre redes; el id de CMC es estable. La API propia usa `cmc_id` en las rutas (`/api/coins/1/history`), y el `id` interno solo sirve para las llaves foráneas.
- **Índice único compuesto `(cryptocurrency_id, quoted_at)`**: cumple dos funciones a la vez.
  1. *Idempotencia*: si el cron corre dos veces sobre el mismo dato de CMC (que no se actualizó), no se duplica la fila (`createMany({ skipDuplicates: true })` genera `INSERT IGNORE`).
  2. *Rendimiento*: la consulta del historial (`WHERE cryptocurrency_id = ? AND quoted_at BETWEEN ? AND ? ORDER BY quoted_at`) usa ese mismo índice por su prefijo izquierdo; no hace falta otro índice y el `ORDER BY` sale del índice sin ordenar en memoria.
- **`DATETIME` en UTC y no `TIMESTAMP`**: evita conversiones implícitas por la zona horaria de la sesión MySQL y el límite del año 2038. Prisma lee y escribe `DateTime` en UTC.
- **`watchlist_items` separada de `cryptocurrencies`**: el catálogo tiene miles de monedas y la lista unas pocas. Separarlas permite el índice único que impide duplicados y deja el modelo listo para listas por usuario (S-01).
- **`history_backfilled_at` en la lista**: marca que la precarga ya se hizo; si el navegador repite la petición, el backend responde sin volver a gastar 8 créditos.
- **Borrado**: `watchlist_items` y `price_snapshots` tienen `ON DELETE CASCADE` hacia `cryptocurrencies`. En operación normal nunca se borran monedas del catálogo (solo `is_active = false`), así que quitar una moneda de la lista solo borra su fila de `watchlist_items` y conserva el historial (S-06).

### 5.4 Cómo se almacena el historial

```
             cada 5 min (node-cron)                              al agregar una moneda
            ┌──────────────────────────┐                       ┌───────────────────────────┐
            │ job: snapshot            │                       │ precarga (backfill)       │
            │ 1 llamada quotes/latest  │                       │ quotes/historical 1h × 30d│
            │ con TODOS los ids        │                       │ 8 créditos, una sola vez  │
            └────────────┬─────────────┘                       └─────────────┬─────────────┘
                         │ INSERT IGNORE por (cryptocurrency_id, quoted_at)  │
                         ▼                                                   ▼
                  ┌───────────────────────────────────────────────────────────────┐
                  │                        price_snapshots                        │
                  └───────────────┬───────────────────────────────┬───────────────┘
                                  │ evento SSE "snapshot"         │ SELECT por rango + muestreo (≤ ~500 puntos)
                                  ▼                               ▼
                    TanStack Query invalida            GET /api/coins/:cmcId/history → Recharts
                    ["quotes"] en todos los clientes
```

- **Granularidad**: 1 punto cada 5 min por moneda (288 al día), más 720 puntos horarios de la precarga.
- **Volumen estimado**: 20 monedas × 288 al día ≈ 5 760 filas diarias, unos 2,1 millones al año. Con el índice compuesto, MySQL lo maneja sin problema.
- **Muestreo**: para rangos largos el endpoint reduce los puntos a ≈500 (toma un punto por cubeta de tiempo), para que la gráfica sea fluida en celulares.
- **Mejora futura**: compactar a agregados horarios los snapshots con más de 90 días.

## 6. Arquitectura

```
┌──────── Navegador · crypto-investment-frontend ────────┐          ┌──────────── crypto-investment-backend (Node.js 22) ────────────┐       ┌──────────────┐
│ React + Vite + TypeScript (SPA)                        │  fetch   │ Express 5: helmet · cors · rate limit · Zod                    │       │ CoinMarket-  │
│ - SearchBox (debounce)                                 │ ───────▶ │ routes → controllers → services → repositories (Prisma)        │       │ Cap API      │
│ - WatchlistTable / WatchlistCards                      │  JSON    │ CoinMarketCapClient (única pieza que conoce la clave)          │ HTTPS │ (plan Basic) │
│ - PriceChart (Recharts) + RangeSelector                │ ◀─────── │ Caché en memoria: cooldown 429, key/info, última cotización    │──────▶│              │
│ - StatusBar · ErrorBanner                              │          │ node-cron: snapshot (*/5 min) · sync catálogo (diario)         │       └──────────────┘
│ TanStack Query (refetchInterval) + EventSource (SSE)   │ ◀─ SSE ─ │ GET /api/stream: eventos snapshot · watchlist · status         │
└────────────────────────────────────────────────────────┘          │ MySQL 8: cryptocurrencies · watchlist_items · price_snapshots  │
                                                                    └────────────────────────────────────────────────────────────────┘
```

**Principio clave**: el polling y el SSE del navegador **nunca** consumen créditos. Solo leen de MySQL y de la caché. El único componente que habla con CMC es el backend, y lo hace a un ritmo fijo y presupuestado (cron) o por una acción explícita del usuario (agregar una moneda).

### 6.1 Endpoints propios

| Método | Ruta | Descripción | Llama a CMC |
|---|---|---|---|
| GET | `/api/health` | Chequeo de vida (proceso y base de datos) | No |
| GET | `/api/coins/search?q=` | Búsqueda en el catálogo local | No |
| GET | `/api/watchlist` | Lista con el último snapshot de cada moneda | No |
| POST | `/api/watchlist` | Agregar moneda (`{ "cmcId": 1 }`) y devolver su cotización | Sí: `quotes/latest` (1 crédito) |
| POST | `/api/watchlist/:cmcId/history` | Precargar 30 días de historial (la SPA la llama tras agregar) | Solo la primera vez: `quotes/historical` (8 créditos) |
| DELETE | `/api/watchlist/:cmcId` | Quitar moneda | No |
| GET | `/api/quotes` | Últimas cotizaciones, `lastUpdated` e indicador de datos desactualizados (lo consulta el polling) | No |
| GET | `/api/coins/:cmcId/history?range=24h\|7d\|30d` o `?from=&to=` | Serie histórica por rango | No |
| GET | `/api/status` | Estado del sistema: último snapshot, cooldown activo y créditos | `key/info` cacheado (0 créditos) |
| GET | `/api/stream` | Server-Sent Events (`snapshot`, `watchlist`, `status`, `ping`) | No |

Formato de error uniforme: `{ "error": { "code": "RATE_LIMIT", "message": "…" } }`. Códigos: `VALIDATION_ERROR` (422), `NOT_FOUND` (404), `ALREADY_IN_WATCHLIST` (409), `WATCHLIST_FULL` (422), `RATE_LIMIT` (429/503), `PROVIDER_UNAVAILABLE` (503), `INTERNAL_ERROR` (500). El detalle de la integración está en [API_COINMARKETCAP.md](API_COINMARKETCAP.md).

## 7. Decisiones técnicas

| # | Decisión | Alternativas consideradas | Motivo |
|---|---|---|---|
| DT-01 | **Express 5 + TypeScript**, con capas `routes → controllers → services → repositories` | NestJS | Express es lo mínimo que cumple el lineamiento y deja ver la arquitectura sin "magia" de decoradores. Express 5 propaga solo los errores de los manejadores `async` al middleware de errores. Las capas dan la misma separación que NestJS con mucho menos código. |
| DT-02 | **Prisma ORM** con migraciones SQL versionadas | Sequelize, TypeORM, SQL a mano | Esquema declarativo y tipado de extremo a extremo (el cliente generado tipa cada consulta), migraciones SQL legibles en `prisma/migrations`, `createMany({ skipDuplicates })` para la idempotencia y soporte de `Decimal`. TypeORM y Sequelize exigen más configuración y su tipado es más débil. |
| DT-03 | **MySQL 8** | PostgreSQL | Obligatorio en el enunciado. Tiene `DECIMAL`, `ENUM` e índices compuestos, y corre en Docker con una imagen oficial. |
| DT-04 | **Snapshot cada 5 min** | 1, 2, 3 o 10 min | Los snapshots usan el 58 % del plan (64 % sumando la precarga) y dan 288 puntos al día por moneda. Cada 3 min usaría el 96 %. Detalle en [API_COINMARKETCAP.md §3](API_COINMARKETCAP.md#3-estimación-de-consumo-de-créditos). |
| DT-05 | **node-cron** dentro del proceso del backend | BullMQ + Redis, cron del sistema operativo | Cumple el requisito sin infraestructura extra. Se evita el solapamiento con una bandera de "en ejecución". BullMQ solo se justifica con varias instancias o colas persistentes (S-09). |
| DT-06 | **Polling con TanStack Query + Server-Sent Events** | Solo polling, WebSockets (Socket.IO) | El polling (`refetchInterval`) cumple F4 y es la red de seguridad. SSE suma lo que el enunciado valora: el backend avisa en cuanto guarda un snapshot o cambia la lista y el cliente invalida las consultas. SSE es unidireccional (servidor → cliente), que es justo lo que se necesita; funciona sobre HTTP normal, el navegador reconecta solo y no requiere librería. WebSockets serían bidireccionales sin necesidad. |
| DT-07 | **TanStack Query** como manejo de estado del servidor; `useState`/`useReducer` y un hook `useLocalStorage` para el estado de la interfaz | Redux Toolkit, Zustand, Context + `useEffect` | Casi todo el estado de la app es *estado del servidor* (lista, cotizaciones, historial). TanStack Query resuelve caché, reintentos, `refetchInterval`, pausa con la pestaña oculta, estados de carga/error e invalidación tras mutaciones. El estado puramente local (moneda seleccionada, rango, intervalo) es pequeño y no justifica un store global. |
| DT-08 | **Recharts** | Chart.js (react-chartjs-2), ApexCharts | Componentes React declarativos (`<LineChart>`, `<Tooltip>`, `<ResponsiveContainer>`), SVG que se adapta al contenedor (F6) y tipado TypeScript. Es suficiente para una serie de precio por moneda. |
| DT-09 | **Búsqueda sobre el catálogo local** | Llamar a CMC en cada búsqueda | Respuesta instantánea y 0 créditos. CMC no ofrece búsqueda por texto en el plan Basic. |
| DT-10 | **`quotes/latest` v3 por `id` con `skip_invalid=true`** | v2, búsqueda por `symbol` | v3 es la versión vigente. El `id` es único y `skip_invalid` evita que una moneda retirada rompa el lote. |
| DT-11 | **Precarga de 30 días** al agregar, en un endpoint aparte | Datos sintéticos, esperar días de snapshots, hacerla dentro del alta | Datos reales desde el primer uso por 8 créditos. Va en una petición separada porque la llamada a CMC tarda varios segundos; así el alta responde en ≈1 s y la gráfica se completa después. |
| DT-12 | **Logo construido con el id de CMC** | Llamar a `/v2/cryptocurrency/info` | La URL sigue el patrón `…/static/img/coins/64x64/{id}.png` (verificado). Ahorra 1 crédito por alta; si la imagen falla, la interfaz muestra las iniciales. |
| DT-13 | **Caché en memoria** (Map con TTL) | Redis | Una sola instancia (S-09): no hace falta otro servicio. Guarda el *cooldown* tras un 429, la respuesta de `key/info` (10 min) y la última cotización. Está detrás de una pequeña interfaz, así que cambiarla por Redis no toca los servicios. |
| DT-14 | **Zod** para validar entradas y variables de entorno | express-validator, Joi | Un mismo esquema valida y da el tipo TypeScript (`z.infer`). El backend no arranca si falta una variable obligatoria (por ejemplo `CMC_API_KEY`). |
| DT-15 | **UTC en la base de datos y America/Bogota en la interfaz** | Guardar en hora de Bogotá | Estándar para series de tiempo; evita ambigüedades si el servidor cambia de zona. El frontend formatea con `Intl.DateTimeFormat` y `timeZone`. |
| DT-16 | **Sin autenticación** (S-01) | JWT, sesiones | Es lo más simple que cumple el reto; el modelo ya permite evolucionar a varios usuarios. |
| DT-17 | **Dos repositorios** (front y back) con `main` / `develop` / `feature/*` | Monorepo | Lo exige el enunciado. Cada repo tiene su README, su Dockerfile y su CI de tests. |
| DT-18 | **Vitest** (+ Supertest en el backend) | Jest | Misma herramienta en front y back, compatible con TypeScript y ESM sin configuración extra. Supertest prueba los endpoints Express sin abrir puertos; el cliente de CMC se simula para no gastar créditos. |
| DT-19 | **Docker Compose** (MySQL + backend + frontend) | Instalación manual | El evaluador levanta todo con un comando; el backend aplica las migraciones (`prisma migrate deploy`) al arrancar. |

## 8. Matriz de trazabilidad

| Enunciado | Requerimientos | Verificación (numeral 6 del enunciado) |
|---|---|---|
| F1 Búsqueda | RF-01, RF-02, RF-13 | Trabajo en tiempo real con monedas |
| F2 Lista persistente | RF-02, RF-03, RF-04, RF-15 | Trabajo en tiempo real: persistencia entre navegadores |
| F3 Tablero | RF-05, RF-06 | Actualización dinámica de datos |
| F4 Actualización automática | RF-07, RF-08, RF-15 | Actualización dinámica de datos |
| F5 Historial | RF-08, RF-09, RF-10, RF-11 | Historial por rango de fechas |
| F6 Responsive | RNF-02 | Adaptabilidad a 360, 768 y 1366 px |
| F7 Errores | RF-12, RF-14, RNF-06 | Manejo de errores |
| Seguridad de la API key | RNF-03 | Revisión del repo, de `.env.example` y de las respuestas de la API |
| Límites del plan | RNF-04, DT-04 | Estimación de créditos y `GET /api/status` |
| Persistencia histórica (snapshots) | RF-08, DT-05 | Registros en `price_snapshots` cada 5 min |
| SSE / WebSockets (opcional) | RF-15, DT-06 | Agregar una moneda en un navegador y verla aparecer en otro |
| Control de versiones | RNF-11, DT-17 | Historial de ramas y commits en ambos repos |

## 9. Fuera de alcance

- Autenticación y listas por usuario (S-01).
- Alertas de precio, portafolio con cantidades compradas o conversión a otras monedas.
- Escalado horizontal: con varias instancias, la caché y el *cooldown* pasarían a Redis, el cron a un único *worker* (o BullMQ) y el SSE a un canal pub/sub.
- Compactación del historial antiguo (mejora futura, §5.4).
