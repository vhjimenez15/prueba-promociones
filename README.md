# API de eventos de promociones

API REST para gestionar **promociones** y los **eventos de su ciclo de vida**, construida con:

| Tecnología | Uso |
| --- | --- |
| **NestJS 12** | Framework HTTP, inyección de dependencias |
| **Prisma 7 + PostgreSQL** | Persistencia de promociones y eventos |
| **BullMQ + Redis** | Cola de eventos y job diferido que finaliza promociones automáticamente |
| **Zod** | Validación de entrada y generación de la documentación OpenAPI |
| **Swagger UI** | Documentación interactiva en `/docs` |

Los datos de referencia del proyecto (`datos.json`) están en `prisma/data/promotions.seed.json` y se cargan solos al arrancar.

---

## 🚀 Ejecutar con Docker (recomendado)

Solo necesitas **Docker** (con Docker Compose v2). No hace falta instalar Node, Postgres ni Redis.

```bash
git clone <url-del-repo>
cd prueba-30-12-2026
docker compose up --build -d
```

Eso levanta tres contenedores:

| Contenedor | Qué hace | Puerto en tu máquina |
| --- | --- | --- |
| `promos-api` | Compila la API, aplica migraciones, carga el seed y arranca | `3000` |
| `promos-postgres` | PostgreSQL 17 | `5433` |
| `promos-redis` | Redis 7 (BullMQ) | `6379` |

La primera vez tarda 1 o 2 minutos en construir la imagen. Para saber cuándo está lista:

```bash
docker compose logs -f api
# ... espera a ver:  API escuchando en http://localhost:3000
```

Luego abre **http://localhost:3000/docs** 👈 Swagger UI, desde ahí puedes probar todos los endpoints con el botón **Try it out**.

Para detener todo:

```bash
docker compose down          # conserva los datos
docker compose down -v       # borra también los volúmenes (base y cola)
```

> Si el puerto 3000, 5433 o 6379 ya está ocupado en tu máquina, cambia el lado izquierdo del mapeo `ports` en `docker-compose.yml` (por ejemplo `'3001:3000'`).

---

## 📖 Documentación de la API (Swagger)

| URL | Contenido |
| --- | --- |
| http://localhost:3000/docs | Swagger UI interactivo |
| http://localhost:3000/docs/openapi.json | Especificación OpenAPI en JSON (importable en Postman / Insomnia) |
| http://localhost:3000/docs/openapi.yaml | La misma especificación en YAML |

Cada endpoint muestra el esquema del body, los parámetros, ejemplos y las respuestas posibles. Los esquemas se generan directamente de las validaciones Zod, así que la documentación siempre coincide con lo que la API acepta.

**Cómo probar desde Swagger:** abre un endpoint → **Try it out** → edita el JSON de ejemplo → **Execute**. La respuesta y el `curl` equivalente aparecen debajo.

También hay un archivo listo para la extensión *REST Client* de VS Code en [`docs/requests.http`](docs/requests.http) con todo el recorrido.

---

## 🧪 Recorrido sugerido para probar (5 minutos)

Con la API arriba, en una terminal:

```bash
# 1) Ver los datos de referencia ya cargados
curl http://localhost:3000/promotions

# 2) Crear una promoción que termina en 1 minuto (ajusta la fecha a ~1 min en el futuro, en UTC)
curl -X POST http://localhost:3000/promotions -H 'content-type: application/json' -d '{
  "campaignName": "Promo Flash",
  "sellerId": 555,
  "amount": 9990.5,
  "typeMoney": "clp",
  "country": " Chile ",
  "finishAt": "2026-12-30T15:00:00Z"
}'
#    -> responde 201 con status ACTIVE (y normaliza "clp" -> "CLP", " Chile " -> "chile")

# 3) Pausar y reactivar (transiciones de estado)
curl -X POST http://localhost:3000/promotions/2/pause
curl -X POST http://localhost:3000/promotions/2/activate

# 4) Intentar una transición inválida -> 409 Conflict
curl -X POST http://localhost:3000/promotions/2/pause   # ACTIVE -> PAUSED, ok
curl -X POST http://localhost:3000/promotions/2/pause   # ya está PAUSED -> 409
curl -X POST http://localhost:3000/promotions/2/activate

# 5) Ver el historial de eventos (CREATED, PAUSED, ACTIVATED... cada uno con su jobId y estado PROCESSED)
curl http://localhost:3000/promotions/2/events

# 6) Esperar a que pase finishAt y comprobar que la promoción quedó FINISHED sola
curl http://localhost:3000/promotions/2
curl http://localhost:3000/promotions/2/events     # aparece un evento FINISHED con source "scheduler"

# 7) Estado de la cola BullMQ
curl http://localhost:3000/promotions/queue/stats

# 8) Validación -> 400 con un mensaje por campo
curl -X POST http://localhost:3000/promotions -H 'content-type: application/json' \
  -d '{"campaignName":"","amount":0,"typeMoney":"PESOS","finishAt":"2020-01-01"}'

# 9) Importar los datos de referencia (mismo formato que datos.json; hace upsert por id)
curl -X POST http://localhost:3000/promotions/import -H 'content-type: application/json' \
  --data-binary @prisma/data/promotions.seed.json
```

---

## 🔌 Endpoints

| Método | Ruta | Descripción |
| --- | --- | --- |
| `POST` | `/promotions` | Crea una promoción. `status` opcional (`DRAFT` o `ACTIVE`, por defecto `ACTIVE`). Emite `CREATED`. |
| `GET` | `/promotions` | Lista paginada. Filtros: `status`, `country`, `sellerId`, `page`, `limit`. |
| `GET` | `/promotions/:id` | Detalle. |
| `PATCH` | `/promotions/:id` | Actualiza campos. Emite `UPDATED`; si cambia `finishAt` en una `ACTIVE`, reprograma la finalización. |
| `POST` | `/promotions/:id/activate` | `DRAFT/PAUSED → ACTIVE`. Emite `ACTIVATED` y programa la finalización automática. |
| `POST` | `/promotions/:id/pause` | `ACTIVE → PAUSED`. Emite `PAUSED` y cancela la finalización programada. |
| `POST` | `/promotions/:id/finish` | `ACTIVE/PAUSED → FINISHED`. Emite `FINISHED`. |
| `POST` | `/promotions/:id/cancel` | `DRAFT/ACTIVE/PAUSED → CANCELLED`. Emite `CANCELLED`. |
| `DELETE` | `/promotions/:id` | Elimina la promoción y sus eventos; cancela el job de finalización. |
| `GET` | `/promotions/:id/events` | Historial de eventos (más reciente primero). |
| `POST` | `/promotions/import` | Carga masiva con la forma de `datos.json` (upsert por `id`, deduplica ids repetidos). |
| `POST` | `/promotions/events/redispatch` | Re-encola eventos `PENDING` que no llegaron a la cola. |
| `GET` | `/promotions/queue/stats` | Contadores de la cola (`waiting`, `active`, `delayed`, `completed`, `failed`). |

Códigos de error: `400` validación (un mensaje por campo), `404` no existe, `409` transición de estado inválida.

### Ejemplo de promoción

```json
{
  "id": 1,
  "campaignName": "Promo Cyber Monday",
  "sellerId": 98421,
  "amount": 15000,
  "status": "ACTIVE",
  "typeMoney": "CLP",
  "country": "chile",
  "createdAt": "2027-06-10T19:30:00.000Z",
  "finishAt": "2027-06-10T19:30:00.000Z",
  "updatedAt": "2026-12-30T13:58:19.750Z"
}
```

---

## 🏗️ Cómo funciona por dentro

```
HTTP ──► PromotionsController ──► PromotionsService ──► Prisma (PostgreSQL)
                                        │
                                        │ 1. guarda promoción + evento (PENDING) en una transacción
                                        │ 2. encola el job en BullMQ (patrón outbox)
                                        ▼
                                 PromotionEventsProducer ──► Redis (cola `promotion-events`)
                                                                   │
                                                                   ▼
                                                      PromotionEventsProcessor
                                                       ├─ record-event:     marca el evento PROCESSED
                                                       └─ finish-promotion: job diferido hasta `finishAt`,
                                                                            pasa la promoción a FINISHED
```

- **Estados**: `DRAFT → ACTIVE ⇄ PAUSED → FINISHED | CANCELLED`. `FINISHED` y `CANCELLED` son terminales.
- **Eventos**: `CREATED`, `UPDATED`, `ACTIVATED`, `PAUSED`, `FINISHED`, `CANCELLED`. Cada uno se guarda en `promotion_events` con un snapshot de la promoción, su `jobId`, estado de procesamiento (`PENDING | PROCESSED | FAILED`), intentos y error.
- **Finalización automática**: al activar una promoción se encola un job diferido (`promotion-<id>-finish`) que la cierra al llegar `finishAt`. Pausar, cancelar o borrar cancela ese job; cambiar `finishAt` lo reprograma. Los jobs reintentan 3 veces con backoff exponencial.
- **Resiliencia (outbox)**: si Redis no está disponible al escribir, la petición igual responde `2xx` y el evento queda `PENDING` sin `jobId`. Al arrancar la app (o con `POST /promotions/events/redispatch`) se re-encolan los pendientes y se resincronizan los jobs de finalización de todas las promociones `ACTIVE`.
- **Validación**: esquemas Zod + `StandardSchemaValidationPipe` global. Los mismos esquemas alimentan la documentación OpenAPI.

### Modelo de datos

- `promotions`: `id`, `campaign_name`, `seller_id`, `amount` (`numeric(14,2)`), `status`, `type_money`, `country`, `created_at`, `finish_at`, `updated_at`.
- `promotion_events`: `id`, `promotion_id` (FK con borrado en cascada), `type`, `payload` (JSON), `job_id`, `status`, `error`, `attempts`, `created_at`, `processed_at`.

> Las fechas sin zona horaria de `datos.json` (p. ej. `2027-06-10T14:30:00`) se interpretan en la zona horaria del servidor.

---

## 💻 Desarrollo local (sin Docker para la API)

Requisitos: Node.js 22.12+ y pnpm 11. Postgres y Redis sí se levantan con Docker.

```bash
pnpm install                # también ejecuta `prisma generate`
cp .env.example .env
pnpm infra:up               # solo Postgres (5433) y Redis (6379)
pnpm prisma:migrate         # aplica migraciones
pnpm prisma:seed            # carga los datos de referencia
pnpm start:dev              # http://localhost:3000  (Swagger en /docs)
```

### Scripts

| Script | Acción |
| --- | --- |
| `pnpm docker:up` / `pnpm docker:down` / `pnpm docker:logs` | Stack completo con Docker (API + Postgres + Redis) |
| `pnpm infra:up` / `pnpm infra:down` | Solo Postgres y Redis |
| `pnpm start:dev` | API en modo watch |
| `pnpm build` / `pnpm start:prod` | Compila a `dist/` y ejecuta |
| `pnpm test` | Tests unitarios (20 tests: servicio y processor) |
| `pnpm test:e2e` | Test e2e (requiere Postgres y Redis arriba) |
| `pnpm lint` / `pnpm format` | oxlint / prettier |
| `pnpm prisma:migrate` / `pnpm prisma:deploy` | Migraciones en desarrollo / producción |
| `pnpm prisma:seed` | Carga los datos de referencia (idempotente) |
| `pnpm prisma:studio` | Prisma Studio para ver la base |

### Variables de entorno

| Variable | Descripción | Default (`.env.example`) |
| --- | --- | --- |
| `PORT` | Puerto HTTP | `3000` |
| `DATABASE_URL` | Conexión PostgreSQL | `postgresql://promos:promos@localhost:5433/promos?schema=public` |
| `REDIS_HOST` / `REDIS_PORT` / `REDIS_PASSWORD` | Conexión Redis para BullMQ | `localhost` / `6379` / vacío |
| `PROMOTIONS_QUEUE_PREFIX` | Prefijo de claves en Redis | `promos` |
| `SEED_ON_START` | Solo en Docker: ejecutar el seed al arrancar | `true` |

Se validan al arrancar con Zod (`src/config/env.ts`).

### Estructura

```
docker-compose.yml           API + PostgreSQL + Redis
Dockerfile                   imagen multi-stage de la API
docker-entrypoint.sh         migra, hace seed y arranca
docs/requests.http           colección de peticiones para VS Code REST Client
prisma/
  schema.prisma              modelo de datos
  migrations/                migraciones SQL
  seed.ts                    seed desde los datos de referencia
  data/promotions.seed.json  datos de referencia (datos.json)
src/
  config/env.ts              validación de variables de entorno (Zod)
  config/openapi.ts          conversor Zod -> OpenAPI para Swagger
  prisma/                    PrismaService (driver adapter pg)
  promotions/
    promotions.controller.ts      endpoints + decoradores Swagger
    promotions.service.ts         reglas de negocio, transiciones, outbox
    promotions.schemas.ts         esquemas Zod de entrada (DTOs)
    promotions.openapi.ts         esquemas Zod de respuesta (solo docs)
    promotions.constants.ts       nombre de cola, jobs, ids
    promotion-events.producer.ts  encola jobs en BullMQ
    promotion-events.processor.ts consume la cola
    *.spec.ts                     tests unitarios
```

---

## 🛠️ Problemas frecuentes

| Síntoma | Solución |
| --- | --- |
| `port is already allocated` al hacer `docker compose up` | Cambia el puerto del lado izquierdo en `docker-compose.yml` (`'3001:3000'`, `'5434:5432'`, ...). |
| La API reinicia en bucle | `docker compose logs api`. Normalmente Postgres aún no estaba listo; el contenedor reintenta solo. |
| Quiero empezar de cero | `docker compose down -v && docker compose up --build -d`. |
| Swagger no carga | Espera al log `Swagger UI en http://localhost:3000/docs`; la primera compilación tarda. |

## Observabilidad

El proyecto incluye `@nestjs/observe`. Para conectarlo ejecuta `npx @nestjs/observe link`, que escribe `OBSERVE_APP_KEY` y `OBSERVE_APP_SECRET` en `.env`. Hasta entonces no se envía telemetría.
