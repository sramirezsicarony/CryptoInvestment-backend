# Documento de análisis — CryptoInvestment (Node.js + React)

> Aplicación web de una sola página (SPA) para que el grupo de inversores **CryptoInvestment** siga un conjunto personalizado de criptomonedas en tiempo real y consulte su historial de precios.
>
> La solución está en dos repositorios: **`crypto-investment-backend`** (Node.js 22, Express 5, TypeScript, Prisma 7, MySQL 8) y **`crypto-investment-frontend`** (React 19, Vite 8, TypeScript, TanStack Query 5, Recharts 3).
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
| No hay historial de precios | Persistir los datos en el tiempo y consultar líneas de tiempo por rango de fechas | El plan gratuito de CoinMarketCap limita los créditos y las peticiones por minuto |
| Cada socio consulta por su lado | Ver la misma información desde cualquier dispositivo | La API key no puede quedar expuesta en el navegador ni en el repositorio |

El enunciado insiste en que **no se busca la solución más compleja**. Por eso cada pieza adicional (SSE, caché, precarga histórica) responde a un requisito concreto y se puede retirar sin romper el resto: si el SSE se cae, el polling sigue; si la precarga falla, los snapshots siguen construyendo el historial.

## 2. Supuestos

Ante las ambigüedades del enunciado se asumió lo siguiente. Cada supuesto se puede revisar con el cliente sin rediseñar el sistema.

| # | Supuesto | Justificación | Impacto si cambia |
|---|---|---|---|
| S-01 | **Hay una sola lista de seguimiento, compartida por todo el grupo, y no hay inicio de sesión.** | El reto habla de "un grupo" que necesita algo simple y pide que la selección "se vea igual desde cualquier dispositivo". Una lista global en MySQL cumple ambas cosas sin el costo de la autenticación. | Para tener listas por usuario se agrega una tabla `users` y una columna `user_id` en `watchlist_items`; el índice único pasa a ser `(user_id, cryptocurrency_id)`. |
| S-02 | La moneda de referencia es el **USD**. | Es la referencia estándar del mercado cripto, y el plan Basic permite una conversión por llamada sin costo extra. | Se cambia la variable `CMC_CONVERT`. Cada conversión adicional cuesta un crédito más por llamada. |
| S-03 | Las fechas se **guardan en UTC** y se **muestran en America/Bogota**. | El cliente es colombiano. Guardar en UTC evita ambigüedades si el servidor cambia de zona. | La zona de visualización se configura con `VITE_DISPLAY_TIMEZONE` en el frontend (y `DISPLAY_TIMEZONE` la informa el backend en `/api/status`). |
| S-04 | "Tiempo real" significa **datos que se actualizan solos, sin recargar**: polling configurable (15 s, 30 s, 60 s o 5 min) más un aviso inmediato por **Server-Sent Events** cuando el backend guarda un snapshot o cambia la lista. | El enunciado pide polling y valora SSE o WebSockets. Los datos de origen se refrescan cada pocos segundos en CMC, pero el plan limita los créditos: "tiempo real" no puede significar un dato nuevo de CMC por segundo. | Si el cliente pidiera más frecuencia habría que pasar a un plan pago de CMC y bajar `SNAPSHOT_INTERVAL_MINUTES`; el frontend no cambia. |
| S-05 | La lista admite **hasta 50 monedas** (`WATCHLIST_MAX_ITEMS`). | Es un límite de usabilidad del tablero. Una sola llamada a CMC cubre hasta 100 monedas por un crédito, así que con 50 el costo no cambia. | Se ajusta con la variable de entorno. |
| S-06 | Quitar una moneda de la lista **no borra su historial**. | El historial tiene valor para el cliente. Si la vuelve a agregar, recupera sus datos. | — |
| S-07 | El historial de 30 días se **precarga una sola vez, al agregar la moneda**, con datos horarios de `quotes/historical`. | Así la gráfica (F5) tiene datos desde el primer uso. Cuesta unos 8 créditos por moneda y se verificó con una clave real (ver [API §6](API_COINMARKETCAP.md#6-verificación-con-llamadas-reales)). | Si CMC retira el endpoint del plan gratuito, solo se pierde la precarga: los snapshots siguen construyendo el historial. |
| S-08 | La gráfica usa **siempre el historial almacenado por el sistema**, nunca una consulta en vivo a CMC. | Es lo que pide F5 ("construida con los datos almacenados por el propio sistema"). | — |
| S-09 | Se ejecuta **una sola instancia** del backend, que también corre las tareas programadas. | Simplicidad: la caché en memoria, el cron y las conexiones SSE viven en el mismo proceso. | Con varias instancias se pone `SCHEDULER_ENABLED=false` y las tareas se programan una sola vez con el cron del sistema (`npm run jobs:snapshot:prod`). La caché y el SSE pasarían a Redis (ver [§9](#9-fuera-de-alcance)). |

## 3. Requerimientos funcionales

Prioridad: **M** = obligatorio (mínimo del enunciado), **D** = deseable (mejora propuesta).

| ID | Requerimiento | Origen | Prioridad | Criterios de aceptación |
|---|---|---|---|---|
| **RF-01** | Buscar criptomonedas por nombre o símbolo. | F1 | M | 1. Al escribir "bitcoin", "BTC" o "btc", Bitcoin aparece de primero. 2. La búsqueda espera 300 ms sin teclear (*debounce*) y responde sin recargar la página. 3. Cada resultado muestra logo, nombre, símbolo y ranking. Orden: símbolo exacto, nombre exacto, prefijo del nombre, prefijo del símbolo y luego ranking. 4. Con la caja vacía no se busca; sin coincidencias se muestra "Sin resultados". 5. Se maneja con el teclado (↑ ↓ Enter Esc). 6. Las monedas que ya están en la lista se marcan como tales. |
| **RF-02** | Agregar una moneda de los resultados a la lista de seguimiento. | F1, F2 | M | 1. Al pulsar "Agregar", la moneda aparece en el tablero con su cotización sin esperar otra petición. 2. Si ya está en la lista, se avisa y no se duplica (HTTP 409 `ALREADY_IN_WATCHLIST`). 3. La acción queda guardada en MySQL. 4. Con 50 monedas, el backend responde 422 `WATCHLIST_FULL`. 5. Si CoinMarketCap falla en ese momento, la moneda se agrega igual y se muestra un aviso; la siguiente instantánea completa sus datos. |
| **RF-03** | Quitar una moneda de la lista. | F2 | M | 1. Al pulsar "Quitar", la moneda desaparece de inmediato (actualización optimista) y vuelve si el servidor falla. 2. Su historial se conserva (S-06). |
| **RF-04** | La lista persiste y es la misma en todos los dispositivos. | F2 | M | 1. Una moneda agregada desde el navegador A aparece en el navegador B en segundos (evento SSE `watchlist.changed`) o, como máximo, en el siguiente ciclo de polling. 2. La lista sobrevive al reinicio del servidor. |
| **RF-05** | Tablero con precio actual, variación % (1 h, 24 h y 7 d), volumen 24 h y capitalización de mercado. | F3 | M | 1. Cada moneda muestra los 6 datos. 2. Los precios usan formato USD (`es-CO`), con más decimales para valores menores a 1 USD. 3. El volumen y la capitalización usan notación compacta ("US$ 1,23 mil M"), y el valor exacto aparece en un *tooltip*. 4. Si falta un dato, se muestra "—". |
| **RF-06** | Indicar visualmente alzas y bajas. | F3 | M | 1. Las variaciones positivas van en verde con ▲ y las negativas en rojo con ▼. 2. Cuando el precio cambia en una actualización, la celda destella en verde o rojo durante 1,6 s. |
| **RF-07** | Actualizar los datos automáticamente a un intervalo configurable, sin recargar la página, mostrando la hora de la última actualización. | F4 | M | 1. Selector de intervalo de 15 s, 30 s (por defecto), 60 s o 5 min, que se recuerda en `localStorage`, y un botón "Actualizar". 2. El encabezado muestra "Última actualización: hh:mm:ss" en hora de Bogotá. 3. El polling se pausa con la pestaña oculta y se actualiza al volver. 4. Cuando llega el evento SSE `quotes.updated`, el tablero se refresca sin esperar al siguiente ciclo. |
| **RF-08** | Guardar periódicamente instantáneas (snapshots) de las cotizaciones de la lista. | Persistencia histórica | M | 1. Una tarea de node-cron guarda una fila por moneda cada 5 minutos (`SNAPSHOT_INTERVAL_MINUTES`), con una sola llamada a CMC. 2. Si CMC no actualizó el dato, no se duplica (índice único y `createMany({ skipDuplicates: true })`). 3. Un fallo de la API se registra en el log y no detiene las ejecuciones siguientes. 4. Dos ejecuciones no se solapan (`noOverlap`). 5. Al arrancar se toma una instantánea inmediata. |
| **RF-09** | Precargar 30 días de historial al agregar una moneda. | F5, S-07 | D | 1. Después de agregar una moneda, la gráfica de 30 d muestra datos. 2. Si la precarga falla, la moneda queda agregada y se muestra un aviso. 3. La precarga va en una petición aparte (`POST /api/watchlist/:cmcId/backfill`), para que el alta responda rápido. 4. Solo se ejecuta una vez por moneda (`history_backfilled_at`). |
| **RF-10** | Gráfica del historial de precios por moneda (Recharts), con rangos rápidos de 24 h, 7 d y 30 d. | F5 | M | 1. Al elegir una moneda y un rango (7 d por defecto), la gráfica se dibuja con datos de nuestra base de datos. 2. El eje de tiempo y el *tooltip* usan la hora de Bogotá. 3. Los rangos largos se reducen a 500 puntos como máximo (`HISTORY_MAX_POINTS`). 4. Debajo de la gráfica se indican los puntos guardados, el período y la variación en el rango. |
| **RF-11** | Filtrar la gráfica por un rango de fechas (desde / hasta). | F5 | M | 1. Las fechas se eligen como días del calendario de Bogotá y se envían en UTC. 2. Si "desde" es posterior a "hasta", el formulario muestra un error, y el backend responde 422 si se fuerza la petición. 3. El rango máximo es de 366 días. 4. Si un rango no tiene datos, se muestra "No hay datos para el rango seleccionado". |
| **RF-12** | Mostrar mensajes de error claros. | F7 | M | 1. Backend caído: "No se puede conectar con el servidor", con la hora de los datos mostrados y el estado "Sin conexión". 2. Límite excedido: "Se alcanzó el límite de consultas a CoinMarketCap", con la hora del reintento. 3. Proveedor caído: "El proveedor de datos no responde". 4. Clave ausente o inválida: "El servicio de datos no está configurado". 5. Rango sin datos: mensaje dentro de la gráfica. 6. La interfaz nunca muestra trazas técnicas y siempre conserva los últimos datos. |
| **RF-13** | Sincronizar a diario el catálogo de monedas de CMC. | F1 | M | 1. Una tarea de node-cron (`CATALOG_SYNC_CRON`, 03:15 UTC) actualiza `cryptocurrencies` desde `/v1/cryptocurrency/map`. 2. Las monedas que dejan de aparecer se marcan como inactivas y nunca se borran. 3. Si al arrancar el catálogo tiene menos de 100 monedas, se sincroniza de inmediato. 4. No consume créditos. |
| **RF-14** | Mostrar el estado del sistema: conexión, datos desactualizados y créditos usados. | F4, F7 | D | 1. El encabezado indica "En vivo" (SSE conectado), "En línea" (solo polling), "Datos desactualizados" o "Sin conexión". 2. Los datos se marcan como desactualizados si el último dato tiene más de 2 intervalos de instantánea (más 1 minuto de margen). 3. El pie muestra los créditos usados en el mes. 4. `GET /api/status` resume el estado como `ok`, `degraded` o `down`. |
| **RF-15** | Avisar a los clientes conectados cuando hay datos nuevos. | Actualización de datos (opcional que suma) | D | 1. `GET /api/stream` mantiene una conexión SSE. 2. Se emiten estos eventos: `quotes.updated` tras cada instantánea; `watchlist.changed` al agregar o quitar una moneda; `history.updated` tras una precarga; `provider.status` ante un error del proveedor. 3. Un comentario de *heartbeat* cada 25 s evita que los proxies corten la conexión. 4. Si la conexión cae, el navegador reconecta a los 5 s y el polling sigue funcionando. |

## 4. Requerimientos no funcionales

| ID | Categoría | Requerimiento | Criterio de aceptación / métrica |
|---|---|---|---|
| **RNF-01** | Usabilidad | Una sola página (SPA): todas las acciones ocurren sin recargar. | El frontend es una SPA de Vite con una sola vista. Todo lo demás son peticiones `fetch` a `/api/*` y una conexión `EventSource`. |
| **RNF-02** | Adaptabilidad | Diseño responsive para celular, tablet y escritorio. | No hay desplazamiento horizontal a 360, 768 y 1366 px (`scrollWidth − clientWidth = 0`, medido). Por debajo de 1024 px el tablero pasa de tabla a tarjetas. |
| **RNF-03** | Seguridad | La API key nunca se expone. | 1. Solo existe en el `.env` del backend, que no se versiona. `.env.example` va sin la clave. 2. El navegador nunca llama a CMC. 3. La clave no aparece en el repositorio, en el historial de Git, en los logs ni en las respuestas de la API. 4. El frontend no tiene ninguna variable `VITE_*` con secretos. |
| **RNF-04** | Costo | El consumo de créditos queda dentro del plan gratuito, con margen. | Consumo estimado ≤ 64 % de 15 000 créditos al mes. El número de usuarios conectados no aumenta el consumo. |
| **RNF-05** | Rendimiento | Respuestas rápidas de la API propia. | La búsqueda y las lecturas (`/quotes`, historial) solo consultan MySQL con índices. `/api/quotes` se guarda 5 s en caché para ráfagas de peticiones. El historial devuelve como máximo 500 puntos. |
| **RNF-06** | Disponibilidad y resiliencia | El sistema tolera fallos del proveedor. | 1. Timeout de 10 s por llamada (45 s para el catálogo). 2. Hasta 2 reintentos con espera creciente (0,5 s y 1 s) ante errores de red o 5xx. 3. Tras un 429, pausa (*cooldown*) sin llamar a CMC. 4. La interfaz sigue mostrando los últimos datos guardados. |
| **RNF-07** | Integridad de datos | Precisión numérica en precios y montos. | Columnas `DECIMAL` (Prisma `Decimal`), nunca `FLOAT`. Índice único `(cryptocurrency_id, quoted_at)`. |
| **RNF-08** | Tiempo | Manejo consistente de zonas horarias. | node-cron en UTC, columnas `DATETIME` en UTC y fechas ISO 8601 con `Z` en la API. La interfaz convierte a America/Bogota con `Intl.DateTimeFormat` (S-03). |
| **RNF-09** | Mantenibilidad | Código tipado, organizado por capas y probado. | 1. TypeScript estricto en ambos repositorios. 2. Backend en capas `routes → controllers → services → repositories`. 3. 40 pruebas en el backend (Vitest y Supertest, con base de pruebas y CMC simulado) y 30 en el frontend (Vitest, Testing Library y jsdom). 4. ESLint (backend) y oxlint (frontend) sin errores. |
| **RNF-10** | Seguridad | Validación de entradas y protección contra abuso. | 1. Toda entrada (query, params, body) pasa por esquemas Zod. 2. `helmet`, CORS con lista blanca (`CORS_ORIGINS`) y cuerpos JSON de 10 KB como máximo. 3. *Rate limit* de 120 peticiones por minuto por IP en `/api/*` (el SSE queda fuera). 4. Consultas con Prisma (parametrizadas), sin SQL concatenado. |
| **RNF-11** | Trazabilidad | Historial de cambios legible en ambos repositorios. | Ramas `main`, `develop` y `feature/*`, integradas por pull request. Commits pequeños con Conventional Commits y una etiqueta por versión (`v1.0.0` en adelante), publicada como release. |
| **RNF-12** | Accesibilidad | La información no depende solo del color. | Alzas y bajas con color y flecha (▲/▼). Buscador con rol *combobox* operable con teclado. `aria-live` en la hora de actualización. Se respeta `prefers-reduced-motion`. |
| **RNF-13** | Compatibilidad | Funciona en navegadores modernos. | Últimas versiones de Chrome, Edge, Firefox y Safari, en escritorio y móvil (todos soportan `EventSource`). |
| **RNF-14** | Portabilidad | El proyecto se instala igual en cualquier máquina. | Node.js 22 y MySQL 8 o MariaDB 10.6+. La base se crea con migraciones de Prisma (`npm run db:migrate`) o con `database/schema.sql`, y todo se configura por `.env`. |
| **RNF-15** | Observabilidad | Los fallos se pueden diagnosticar. | Logs JSON con pino: cada instantánea, sincronización y error del proveedor (sin cabeceras ni clave). `GET /api/health` y `GET /api/status`. |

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

**`cryptocurrencies`**: catálogo local de monedas, sincronizado a diario desde `/v1/cryptocurrency/map` (0 créditos, unas 7 700 monedas activas).

| Campo | Tipo MySQL | Nulo | Clave / índice | Descripción |
|---|---|---|---|---|
| id | INT UNSIGNED AUTO_INCREMENT | No | PK | Identificador interno |
| cmc_id | INT UNSIGNED | No | UNIQUE `cryptocurrencies_cmc_id_unique` | Id de CoinMarketCap. Es único, a diferencia del símbolo (hay 5 monedas "BTC") |
| name | VARCHAR(150) | No | INDEX | Nombre ("Bitcoin") |
| symbol | VARCHAR(30) | No | INDEX | Símbolo ("BTC") |
| slug | VARCHAR(150) | No | — | Identificador URL ("bitcoin") |
| cmc_rank | INT UNSIGNED | Sí | INDEX | Ranking por capitalización; ordena los resultados de la búsqueda |
| is_active | BOOLEAN (TINYINT(1)) | No | — | Sigue activa en CMC. Las monedas nunca se borran, solo se desactivan |
| created_at / updated_at | DATETIME(3) | No | — | Auditoría, en UTC. `updated_at` marca la última sincronización |

El logo no se guarda: se construye con el patrón `https://s2.coinmarketcap.com/static/img/coins/64x64/{cmc_id}.png` (DT-12).

**`watchlist_items`**: la lista de seguimiento compartida (S-01).

| Campo | Tipo MySQL | Nulo | Clave / índice | Descripción |
|---|---|---|---|---|
| id | INT UNSIGNED AUTO_INCREMENT | No | PK | |
| cryptocurrency_id | INT UNSIGNED | No | FK → cryptocurrencies.id, **UNIQUE** | Una moneda está a lo sumo una vez en la lista |
| position | SMALLINT UNSIGNED | No | — | Orden en el tablero (orden de alta) |
| history_backfilled_at | DATETIME(3) | Sí | — | Cuándo se hizo la precarga de 30 días (`null` = pendiente). Evita repetirla y gastar los créditos dos veces |
| created_at / updated_at | DATETIME(3) | No | — | Fecha en que se agregó / última modificación |

**`price_snapshots`**: el historial que construye el propio sistema.

| Campo | Tipo MySQL | Nulo | Clave / índice | Descripción |
|---|---|---|---|---|
| id | BIGINT UNSIGNED AUTO_INCREMENT | No | PK | BIGINT porque es la tabla que crece (unos 2 millones de filas al año con 20 monedas) |
| cryptocurrency_id | INT UNSIGNED | No | FK → cryptocurrencies.id | |
| price_usd | DECIMAL(30,12) | No | — | Precio. 12 decimales para monedas que valen fracciones de centavo |
| percent_change_1h / _24h / _7d | DECIMAL(16,6) | Sí | — | Variación %. CMC puede devolver `null` |
| volume_24h | DECIMAL(32,2) | Sí | — | Volumen de 24 h en USD |
| market_cap | DECIMAL(32,2) | Sí | — | Capitalización en USD |
| quoted_at | DATETIME | No | **UNIQUE `price_snapshots_coin_quoted_at_unique` (cryptocurrency_id, quoted_at)** | Momento del dato según CMC (`last_updated`), en UTC y a la precisión de segundos |
| source | ENUM('snapshot','backfill') | No | — | `snapshot` (tarea programada) o `backfill` (precarga) |
| created_at | DATETIME(3) | No | — | Momento en que se guardó la fila |

> Los tipos corresponden al esquema Prisma (`prisma/schema.prisma`) y a la migración generada (`prisma/migrations/20261217195241_init/migration.sql`). El script `database/schema.sql` crea en un paso la base `crypto_investment_node` y sus tablas (`mysql -u root -p < database/schema.sql`). El seeder (`npm run db:seed`) registra 10 monedas conocidas y deja BTC, ETH y SOL en la lista, sin inventar precios.

### 5.3 Decisiones del modelo

- **`DECIMAL` y no `FLOAT`**: los flotantes binarios introducen errores de redondeo en valores monetarios; un precio de 0.00001234 USD necesita precisión exacta. Prisma lo expone como `Decimal`, así que la precisión se conserva hasta la serialización.
- **`cmc_id` como clave natural única**: los símbolos se repiten entre redes; el id de CMC es estable. La API propia usa `cmc_id` en las rutas (`/api/coins/1/history`), y el `id` interno solo sirve para las llaves foráneas.
- **Índice único compuesto `(cryptocurrency_id, quoted_at)`**: cumple dos funciones.
  1. *Idempotencia*: si el cron corre dos veces sobre el mismo dato de CMC (que no se actualizó), no se duplica la fila. `createMany({ skipDuplicates: true })` genera un `INSERT IGNORE`.
  2. *Rendimiento*: la consulta del historial (`WHERE cryptocurrency_id = ? AND quoted_at BETWEEN ? AND ? ORDER BY quoted_at`) usa ese mismo índice por su prefijo izquierdo. No hace falta otro índice, y el `ORDER BY` sale del índice sin ordenar en memoria.
- **`quoted_at` a segundos (`DATETIME(0)`)**: el backend trunca los milisegundos antes de insertar, para que el índice único compare exactamente el mismo valor.
- **`DATETIME` en UTC y no `TIMESTAMP`**: evita conversiones implícitas por la zona horaria de la sesión de MySQL y el límite del año 2038. Prisma lee y escribe `DateTime` en UTC.
- **`watchlist_items` separada de `cryptocurrencies`**: el catálogo tiene miles de monedas y la lista unas pocas. La separación permite el índice único que impide duplicados y deja el modelo listo para listas por usuario (S-01).
- **`history_backfilled_at` en la lista**: marca que la precarga ya se hizo; si el navegador repite la petición, el backend responde `alreadyBackfilled: true` sin volver a gastar créditos.
- **Borrado**: `watchlist_items` y `price_snapshots` tienen `ON DELETE CASCADE` hacia `cryptocurrencies`. En operación normal nunca se borran monedas del catálogo (solo se pone `is_active = false`), así que quitar una moneda de la lista solo borra su fila en `watchlist_items` y el historial se conserva (S-06).

### 5.4 Cómo se almacena el historial

```
             cada 5 min (node-cron, UTC)                         al agregar una moneda
            ┌──────────────────────────┐                       ┌───────────────────────────┐
            │ snapshotService          │                       │ backfillHistory           │
            │ 1 llamada quotes/latest  │                       │ quotes/historical 1h × 30d│
            │ con TODOS los ids (≤100) │                       │ ≈8 créditos, una sola vez │
            └────────────┬─────────────┘                       └─────────────┬─────────────┘
                         │ INSERT IGNORE por (cryptocurrency_id, quoted_at)  │
                         ▼                                                   ▼
                  ┌───────────────────────────────────────────────────────────────┐
                  │                        price_snapshots                        │
                  └───────────────┬───────────────────────────────┬───────────────┘
                                  │ evento SSE "quotes.updated"   │ SELECT por rango + muestreo (≤ 500 puntos)
                                  ▼                               ▼
                    React Query invalida ["quotes"],    GET /api/coins/:cmcId/history → Recharts
                    ["history"] y ["status"]
```

- **Granularidad**: un punto cada 5 min por moneda (288 al día), más 720 puntos horarios de la precarga.
- **Volumen estimado**: 20 monedas × 288 al día ≈ 5 760 filas diarias, unos 2,1 millones al año. Con el índice compuesto, MySQL lo maneja sin problema.
- **Muestreo**: un rango de 30 días tiene unas 8 600 instantáneas por moneda. El endpoint divide el rango en intervalos iguales y conserva el último punto de cada uno (el "cierre"), más el primero y el último del rango. Así devuelve como máximo 500 puntos y la gráfica es fluida en celulares.
- **Mejora futura**: compactar en agregados horarios los snapshots con más de 90 días.

## 6. Arquitectura

```
┌──────── Navegador · crypto-investment-frontend ────────┐          ┌──────────── crypto-investment-backend (Node.js 22) ────────────┐       ┌──────────────┐
│ React 19 + Vite + TypeScript (SPA)                     │  fetch   │ Express 5: helmet · cors · rate limit 120/min · Zod            │       │ CoinMarket-  │
│ - CoinSearch (debounce 300 ms)                         │ ───────▶ │ routes → controllers → services → repositories (Prisma 7)      │       │ Cap API      │
│ - WatchlistBoard (tabla / tarjetas)                    │  JSON    │ CoinMarketCapClient (única pieza que conoce la clave)          │ HTTPS │ (plan Basic) │
│ - PriceHistoryPanel + RangeSelector + PriceChart       │ ◀─────── │ MemoryCache: cooldown 429 · key/info 10 min · /quotes 5 s      │──────▶│              │
│ - AppHeader · DataHealthAlert · Toaster · AppFooter    │          │ node-cron (UTC): snapshot */5 min · catálogo 03:15             │       └──────────────┘
│ TanStack Query (refetchInterval) + EventSource (SSE)   │ ◀─ SSE ─ │ GET /api/stream ← bus de eventos de dominio                    │
│ Context + useReducer: preferencias y notificaciones    │          │ MySQL 8 / MariaDB: cryptocurrencies · watchlist_items ·        │
└────────────────────────────────────────────────────────┘          │                    price_snapshots                             │
                                                                    └────────────────────────────────────────────────────────────────┘
```

**Principio clave**: el polling y el SSE del navegador **nunca** consumen créditos. Solo leen de MySQL y de la caché. El único componente que habla con CMC es el backend, y lo hace a un ritmo fijo y presupuestado (cron) o por una acción explícita del usuario (agregar una moneda).

### 6.1 Endpoints propios

Base: `/api`. Las respuestas usan `{ "data": … }`, con `meta` cuando hace falta.

| Método | Ruta | Descripción | Llama a CMC |
|---|---|---|---|
| GET | `/health` | Comprobación de vida del proceso | No |
| GET | `/status` | Nivel `ok`/`degraded`/`down`, estado del proveedor (último éxito, último error, cooldown), datos (último snapshot, desactualizado, tamaño de lista y catálogo), créditos y configuración activa | Solo `key/info`, en caché 10 min (0 créditos) |
| GET | `/coins/search?q=&limit=` | Búsqueda en el catálogo local (`limit` de 1 a 25, 10 por defecto) | No |
| GET | `/coins/:cmcId/history?range=24h\|7d\|30d` | Historial con un rango rápido | No |
| GET | `/coins/:cmcId/history?from=&to=` | Historial entre dos fechas ISO 8601 (máx. 366 días) | No |
| GET | `/watchlist` | Monedas seguidas con su última cotización guardada | No |
| POST | `/watchlist` | Body `{ "cmcId": 1 }`. Agrega la moneda y guarda su primera cotización. Responde 201 con `data` y `warning` | Sí: `quotes/latest` (1 crédito) |
| DELETE | `/watchlist/:cmcId` | Quita la moneda (204); el historial se conserva | No |
| POST | `/watchlist/:cmcId/backfill` | Precarga `BACKFILL_DAYS` días de historial horario, una vez por moneda | Solo la primera vez: `quotes/historical` (≈8 créditos) |
| GET | `/quotes` | Última cotización de cada moneda seguida. `meta`: `lastUpdatedAt`, `stale`, `snapshotIntervalMinutes`, `providerError` y `serverTime` | No |
| GET | `/stream` | Server-Sent Events: `connected`, `quotes.updated`, `watchlist.changed`, `history.updated` y `provider.status` | No |

Todas las respuestas de error tienen el mismo formato: `{ "error": { "code": "VALIDATION_ERROR", "message": "…", "details": [ … ] } }`.

| HTTP | `error.code` | Cuándo |
|---|---|---|
| 400 | `VALIDATION_ERROR` | El cuerpo no es un JSON válido |
| 404 | `NOT_FOUND`, `COIN_NOT_FOUND` | La ruta no existe, la moneda no está en la lista o no existe en el catálogo |
| 409 | `ALREADY_IN_WATCHLIST` | La moneda ya se sigue |
| 422 | `VALIDATION_ERROR`, `WATCHLIST_FULL` | Parámetros inválidos (`details` dice qué campo falló) o lista llena |
| 429 | `TOO_MANY_REQUESTS` | Más de 120 peticiones por minuto desde la misma IP |
| 502 | `PROVIDER_BAD_REQUEST` | CoinMarketCap rechazó la consulta (4xx no previsto) |
| 503 | `PROVIDER_RATE_LIMIT`, `PROVIDER_UNAVAILABLE`, `PROVIDER_NOT_CONFIGURED`, `PROVIDER_PLAN_RESTRICTED` | CoinMarketCap limitó el uso, no responde, falta la clave o el endpoint no está en el plan |
| 500 | `INTERNAL_ERROR` | Error inesperado (se registra en el log; al cliente no llegan trazas) |

El detalle de la integración está en [API_COINMARKETCAP.md](API_COINMARKETCAP.md).

## 7. Decisiones técnicas

| # | Decisión | Alternativas consideradas | Motivo |
|---|---|---|---|
| DT-01 | **Express 5 + TypeScript estricto**, con capas `routes → controllers → services → repositories` | NestJS | Express es lo mínimo que cumple el lineamiento y deja ver la arquitectura sin la "magia" de los decoradores. Express 5 propaga solos los errores de los controladores `async` al middleware de errores. Las capas dan la misma separación que NestJS con mucho menos código. |
| DT-02 | **Prisma 7** con migraciones SQL versionadas y el adaptador `mariadb` | Sequelize, TypeORM, SQL a mano | Esquema declarativo y tipado de extremo a extremo, migraciones SQL legibles en `prisma/migrations`, `createMany({ skipDuplicates })` para la idempotencia y soporte de `Decimal`. El adaptador funciona igual con MySQL 8 y con MariaDB. Para la sincronización masiva del catálogo se usa `$executeRaw` parametrizado (`INSERT … ON DUPLICATE KEY UPDATE` en bloques de 1 000). |
| DT-03 | **MySQL 8** (compatible con MariaDB 10.6+) | PostgreSQL | Es obligatorio en el enunciado. Ofrece `DECIMAL`, `ENUM` e índices compuestos. En desarrollo se probó con MariaDB 10.11. |
| DT-04 | **Snapshot cada 5 min** | 1, 2, 3 o 10 min | Los snapshots usan el 58 % del plan (64 % sumando la precarga) y dan 288 puntos al día por moneda. Cada 3 min usaría el 96 %. Detalle en [API_COINMARKETCAP.md §3](API_COINMARKETCAP.md#3-estimación-de-consumo-de-créditos). |
| DT-05 | **node-cron dentro de la API**, con la opción de correr las tareas fuera (`SCHEDULER_ENABLED=false` + `npm run jobs:*:prod` desde el cron del sistema) | BullMQ + Redis, solo cron del sistema operativo | Cumple el requisito sin infraestructura extra: horario UTC y `noOverlap` para no solapar ejecuciones. Los mismos servicios se exponen como comandos de consola para varias réplicas o para probarlos a mano. BullMQ solo se justifica con colas persistentes. |
| DT-06 | **Polling con TanStack Query + Server-Sent Events** | Solo polling, WebSockets (Socket.IO) | El polling (`refetchInterval`) cumple F4 y es la red de seguridad. SSE añade lo que el enunciado valora: el backend avisa en cuanto guarda un snapshot o cambia la lista, y el cliente invalida sus consultas. SSE es unidireccional (servidor → cliente), justo lo necesario; funciona sobre HTTP normal, el navegador reconecta solo y no requiere librerías. WebSockets serían bidireccionales sin necesidad. |
| DT-07 | **TanStack Query** para el estado del servidor, y **Context + `useReducer`** para el estado de la interfaz (preferencias y notificaciones) | Redux Toolkit, Zustand, `useEffect` + `useState` a mano | Casi todo el estado de la app es estado del servidor (lista, cotizaciones, historial, estado). TanStack Query resuelve la caché, los reintentos, el `refetchInterval`, la pausa con la pestaña oculta, los estados de carga y error, la actualización optimista y la invalidación. El estado propio de la interfaz es pequeño (intervalo elegido y avisos emergentes) y no justifica un store global. Los avisos usan un reducer puro, fácil de probar. |
| DT-08 | **Recharts 3** (gráfica de área) | Chart.js (react-chartjs-2), ApexCharts | Componentes React declarativos (`AreaChart`, `Tooltip`, `ResponsiveContainer`), SVG que se adapta al contenedor (F6) y tipos TypeScript. Las marcas del eje X se calculan con una utilidad propia (`timeTicks`) según el rango y el ancho. |
| DT-09 | **Búsqueda sobre el catálogo local** | Llamar a CMC en cada búsqueda | Respuesta inmediata y 0 créditos; el plan Basic no ofrece búsqueda por texto. El servicio ordena por relevancia para que "btc" muestre Bitcoin y no otra de las monedas con símbolo BTC. |
| DT-10 | **`quotes/latest` v3 por `id`, con `skip_invalid=true` y en lotes de 100** | v2, búsqueda por `symbol` | v3 es la versión vigente. El `id` es único, y `skip_invalid` evita que una moneda retirada rompa el lote. Cada lote de 100 cuesta 1 crédito. |
| DT-11 | **Precarga de 30 días** al agregar una moneda, en un endpoint aparte | Datos sintéticos, esperar días de snapshots, hacerla dentro del alta | Da datos reales desde el primer uso por unos 8 créditos. Va en una petición separada porque la llamada a CMC tarda varios segundos: el alta responde enseguida y la gráfica se completa después (evento `history.updated`). |
| DT-12 | **Logo construido con el id de CMC** | Llamar a `/v2/cryptocurrency/info` | La URL sigue el patrón `…/static/img/coins/64x64/{id}.png` (verificado). Ahorra 1 crédito por alta. Si la imagen falla, la interfaz muestra las primeras letras del símbolo. |
| DT-13 | **Caché en memoria con TTL** (`MemoryCache`) | Redis | Con una sola instancia (S-09) no hace falta otro servicio. Guarda el *cooldown* tras un 429, la respuesta de `key/info` (10 min) y `/api/quotes` (5 s, se invalida con cada snapshot o cambio en la lista). El historial y la lista viven en MySQL, no en la caché. |
| DT-14 | **Zod 4** para validar las entradas y las variables de entorno | express-validator, Joi | Un mismo esquema valida y da el tipo TypeScript. El middleware `validate` deja el resultado ya convertido en `res.locals`. El backend no arranca si una variable tiene un formato inválido, y dice cuál es. |
| DT-15 | **UTC en la base de datos y America/Bogota en la interfaz** | Guardar en hora de Bogotá | Es el estándar para series de tiempo y evita ambigüedades si el servidor cambia de zona. El frontend formatea con `Intl.DateTimeFormat` y `timeZone`. |
| DT-16 | **Sin autenticación** (S-01) | JWT, sesiones | Es lo más simple que cumple el reto, y el modelo permite evolucionar a varios usuarios. |
| DT-17 | **Dos repositorios** (front y back) con `main` / `develop` / `feature/*` | Monorepo | Lo exige el enunciado. Cada repositorio tiene su README, sus pruebas y su versión `v1.0.0`. |
| DT-18 | **Vitest** en ambos repositorios (+ Supertest en el backend, Testing Library y jsdom en el frontend) | Jest | Una sola herramienta, compatible con TypeScript y ESM sin configuración extra. Supertest prueba los endpoints sin abrir puertos. El cliente de CMC recibe un `fetch` simulado, así que las pruebas no gastan créditos. |
| DT-19 | **CSS Modules + variables CSS** | Tailwind, librería de componentes | Estilos con alcance de componente y sin dependencias. Los puntos de corte (1023, 767, 640 y 480 px) se ajustaron a las tres resoluciones exigidas. |
| DT-20 | **pino / pino-http** para los logs | `console.log`, Winston | Logs JSON estructurados y rápidos. En desarrollo se leen con `pino-pretty`. Solo se registran método, ruta y estado (nunca cabeceras), así que la clave no puede filtrarse. |

## 8. Matriz de trazabilidad

| Enunciado | Requerimientos | Verificación (numeral 6 del enunciado) |
|---|---|---|
| F1 Búsqueda | RF-01, RF-02, RF-13 | Trabajo en tiempo real con monedas |
| F2 Lista persistente | RF-02, RF-03, RF-04, RF-15 | Trabajo en tiempo real: persistencia entre navegadores |
| F3 Tablero | RF-05, RF-06 | Actualización dinámica de datos |
| F4 Actualización automática | RF-07, RF-08, RF-14, RF-15 | Actualización dinámica de datos |
| F5 Historial | RF-08, RF-09, RF-10, RF-11 | Historial por rango de fechas |
| F6 Responsive | RNF-02 | Adaptabilidad a 360, 768 y 1366 px |
| F7 Errores | RF-12, RF-14, RNF-06 | Manejo de errores |
| Seguridad de la API key | RNF-03, DT-20 | Revisión del repositorio, de `.env.example` y de las respuestas de la API |
| Límites del plan | RNF-04, DT-04, DT-10 | Estimación de créditos y `GET /api/status` |
| Persistencia histórica (snapshots) | RF-08, DT-05 | Filas en `price_snapshots` cada 5 min |
| SSE / WebSockets (opcional) | RF-15, DT-06 | Agregar una moneda en un navegador y verla aparecer en otro |
| Caché en el backend | DT-13, RNF-05 | Pruebas del cliente de CMC (cooldown) y `/api/quotes` |
| Control de versiones | RNF-11, DT-17 | Historial de ramas y commits en ambos repositorios |

## 9. Fuera de alcance

- Autenticación y listas por usuario (S-01).
- Alertas de precio, portafolio con cantidades compradas o conversión a otras monedas.
- Escalado horizontal: con varias instancias, la caché y el *cooldown* pasarían a Redis, el cron a un único *worker* (ya posible con `SCHEDULER_ENABLED=false`) y el SSE a un canal pub/sub.
- Compactación del historial antiguo (mejora futura, §5.4).
- Archivos de despliegue en los repositorios: la aplicación está publicada en https://node.3-148-89-98.sslip.io (opcional del enunciado), pero los contenedores y el proxy se configuran solo en el servidor.
