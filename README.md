# Movilidad urbana

Trabajo práctico final de Programación IV, UTN FRRe. Comisión 1, grupo 8. Variante H · Reasignación de choferes ante fallas.

El pasajero marca origen y destino, consulta la tarifa estimada y pide un viaje. La API busca con PostGIS choferes habilitados y disponibles cerca del origen. Cada oferta tiene vencimiento. Cuando un chofer acepta, ambas partes siguen el recorrido y los cambios de estado en tiempo real mediante eventos enviados por el servidor (SSE). Al finalizar se calcula la tarifa final y el pasajero registra un pago simulado. Un viaje finalizado pendiente de pago impide pedir otro, incluso después de recargar la página.

## 1. Preparar la máquina

Usá Node.js 22 actualizado (22.13 o superior de la rama 22), npm y Docker con Compose v2. En Windows, iniciá Docker Desktop con contenedores Linux. Los comandos siguientes se ejecutan desde la carpeta que contiene `package.json` y `docker-compose.yml`. La primera instalación requiere conexión para descargar imágenes y dependencias.

- **Desde el ZIP:** extraé el archivo completo y abrí una terminal en la carpeta del proyecto. Incluye un `.env` para una instalación local limpia.
- **Desde GitHub:** cloná el repositorio y prepará la configuración antes de arrancar. En PowerShell:

```powershell
git clone https://github.com/JoaquinB23/app-movilidad-urbana.git
cd app-movilidad-urbana
Copy-Item .env.example .env
```

En Linux o macOS usá `cp .env.example .env`. En la copia, elegí `DB_PASSWORD`, una contraseña de demostración en `SEED_PASSWORD` y un `JWT_SECRETO` aleatorio de al menos 32 caracteres. Podés generar el secreto con `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. Usá la misma contraseña de PostgreSQL en las dos URLs de conexión. Si cambiás el puerto publicado, actualizá `DB_PUERTO_HOST`, el puerto en ambas URLs y, si corresponde, `DB_PUERTO`. Para la aplicación usá la base `movilidad` y para las pruebas `movilidad_test`.

## 2. Levantar la base, la API y la web

Ejecutá los comandos en este orden:

```sh
npm ci
npm run web:install
docker compose --profile app up -d --build --wait
docker compose ps
npm run seed
npm run web:dev
```

Compose arranca PostgreSQL 16 con PostGIS y la API de Express. La API aplica las migraciones pendientes al iniciar. El seed crea o actualiza las cuentas de demostración y restablece la habilitación y disponibilidad de sus choferes. Ejecutalo al preparar la demo. Dejá la terminal de Vite abierta mientras usás la web.

Abrí la [aplicación](http://localhost:5173). En otra pestaña podés verificar [la salud del proceso](http://localhost:3000/health) y [la disponibilidad de la API y la base](http://localhost:3000/ready). El segundo endpoint debe responder HTTP 200. Para diagnosticar un fallo de arranque usá `docker compose logs --tail=100 db api`. Con un volumen PostgreSQL existente, las credenciales del `.env` deben coincidir con las de ese volumen.

## 3. Iniciar sesión y completar un viaje

Abrí la web en una pestaña por rol. Cada pestaña conserva su propia sesión. Todas las cuentas del seed usan la contraseña indicada en `SEED_PASSWORD` del archivo `.env` de esa instalación.

| Rol | Cuenta | Qué permite probar |
|---|---|---|
| Pasajero | `pasajero1@movilidad.invalid` | Estimar, pedir, seguir, cancelar y pagar un viaje propio. |
| Chofer | `chofer1@movilidad.invalid` | Informar ubicación, recibir ofertas, aceptar y completar el recorrido. Arranca habilitado. |
| Operador | `operador1@movilidad.invalid` | Supervisar los viajes activos. La API permite cancelar con motivo. |
| Administrador | `admin1@movilidad.invalid` | Consultar viajes activos y editar parámetros en **Desarrollador**. La API también administra choferes, tarifas y zonas. |
| Cuentas adicionales | `pasajero2@movilidad.invalid`, `chofer2@movilidad.invalid` | Probar aislamiento entre pasajeros y habilitación de un segundo chofer. |

1. **Chofer:** marcá tu ubicación en el mapa y pulsá **Estar disponible**. Dejá abierta esa pestaña para que siga enviando ubicación.
2. **Pasajero:** elegí un origen cercano al chofer y un destino distinto. Pulsá **Estimar** y después **Pedir viaje**.
3. **Chofer:** aceptá la oferta antes de su vencimiento. Pulsá **Salir en camino**, **Iniciar viaje** y **Finalizar viaje** a medida que avances. Observá los cambios en la pestaña del pasajero.
4. **Pasajero:** comprobá la tarifa final y pulsá **Pagar**. Después del pago se habilita el siguiente pedido.

## 4. Probar la reasignación ante fallas

Prepará dos choferes habilitados, disponibles y cerca del origen. Para habilitar a `chofer2`, el administrador puede obtener su identificador con `GET /admin/choferes` y usar `PATCH /admin/choferes/:id/habilitacion`. El contrato HTTP se detalla en la [referencia de la API](docs/api.md).

Pedí un viaje y aceptalo con el primer chofer. Antes de iniciar el recorrido, abrí **Soltar este viaje**, ingresá un motivo y pulsá **Avisar que no puedo continuar**. Para probar la otra falla, cerrá la pestaña del chofer asignado para interrumpir sus reportes. El umbral se configura en segundos desde **Administrador → Desarrollador**. El worker detecta la falta de ubicación en su siguiente ciclo y vuelve a comprobarla bajo bloqueo.

El pasajero recibe un aviso y conserva el mismo pedido. La asignación original sigue abierta durante la búsqueda. Si la causa fue la pérdida de ubicación, volvé a la pantalla del primer chofer, marcá su posición en el mapa y comprobá que esté disponible. Tras enviar una ubicación nueva, aparece **Puedo continuar**. Al pulsarlo, el viaje recupera el estado previo (`asignado` o `chofer_en_camino`), las ofertas pendientes se cancelan y el pasajero recibe el aviso. Si el chofer indicó expresamente que no podía continuar, el relevo sigue su curso.

Si el segundo chofer acepta primero, la API cierra la asignación anterior y abre la nueva en una transacción. Las dos confirmaciones bloquean la misma fila del viaje para que haya un solo ganador. Mientras espera, el pasajero puede cancelar.

En **Administrador → Desarrollador**, **Duración de la búsqueda de chofer o reemplazo (s)** controla ambos plazos. Para un reemplazo, el tiempo empieza cuando se abre el relevo. Si vence sin confirmación, el viaje termina en `sin_choferes` y el original queda libre. Con `0`, se ofrecen los candidatos disponibles y la búsqueda termina cuando se agotan. Para ensayar el botón, probá con 5 segundos de inactividad y 60 segundos de búsqueda. [Decisión sobre continuidad y vencimiento](docs/adr/ADR-011-permitir-retomar-y-limitar-la-espera-de-relevo.md).

## 5. Verificar y apagar

Con la base de pruebas disponible, corré:

```sh
npm run lint
npm audit --omit=dev --audit-level=high
npm test
npx playwright install chromium
npm run e2e
```

Las pruebas de integración y concurrencia usan PostgreSQL real. La suite E2E inicia sus propios servidores en los puertos 3310 y 5174 y prepara datos en `DATABASE_URL_TEST`. Ejecutá ambas suites en secuencia. Para ver el reporte del navegador usá `npx playwright show-report`.

Para cerrar la demo, presioná Ctrl+C en la terminal del frontend y ejecutá `docker compose --profile app down`. El volumen conserva los datos. Para retomar, ejecutá `docker compose --profile app up -d --wait` y `npm run web:dev`.

**Desarrollo con recarga de la API.** Con la API de Compose detenida, podés levantar solo la base mediante `docker compose up -d --wait db`, ejecutar `npm run setup` y arrancar `npm run dev`. Levantá la web en otra terminal.

## Comandos

| Comando | Qué hace |
|---|---|
| `npm run dev` | API con recarga automática |
| `npm start` | API (producción) |
| `npm test` | **toda** la suite: dominio, integración, seguridad y concurrencia (necesita la base de test) |
| `npm run e2e` | pruebas E2E con Playwright (levanta API y frontend contra la base de test); reporte con `npx playwright show-report` |
| `npm run lint` | ESLint, incluida la regla que impide que `src/dominio` importe infraestructura |
| `npm run migrate` | aplica las migraciones pendientes |
| `npm run seed` | usuarios por rol |
| `npm run carga:seed` | 500 choferes y 50 pasajeros de carga (`-- --borrar` los quita) |
| `npm run carga:simulador` | 500 choferes enviando ubicación cada 2 s (`ACEPTAR_OFERTAS=1` para que acepten viajes) |
| `npm run carga:autocannon -- --health` | carga sobre un endpoint (`--health`, `--ready`, `--ubicacion`) |

Los tests de integración y concurrencia usan `DATABASE_URL_TEST`, que tiene
que apuntar a una base **distinta** de `DATABASE_URL` (Compose crea
`movilidad_test`); si son iguales, los tests se niegan a correr.

## Roles y permisos

Autenticación por JWT (`Authorization: Bearer <token>`, HS256) y contraseñas
con argon2id. Decisiones en `docs/adr/ADR-004-autenticacion-autorizacion.md`.

| Ruta | pasajero | chofer | operador | administrador |
|---|---|---|---|---|
| `POST /auth/registro/pasajero`, `POST /auth/registro/chofer` (el chofer queda **sin habilitar**) | público | público | público | público |
| `POST /auth/login` (rate limit propio) | público | público | público | público |
| `GET /me` | ✔ | ✔ | ✔ | ✔ |
| `POST /viajes/estimacion`, `POST /viajes` (con `Idempotency-Key`) | ✔ | ✖ | ✖ | ✖ |
| `GET /viajes/:id` | ✔ (dueño) | ✔ (asignado) | ✔ | ✔ |
| `GET /viajes/:id/eventos` | ✔ (dueño) | ✔ (si lo tuvo) | ✔ | ✔ |
| `GET /choferes/me/ofertas`, `POST /ofertas/:id/aceptar`, `/rechazar` | ✖ | ✔ (propias) | ✖ | ✖ |
| `POST /viajes/:id/en-camino`, `/iniciar`, `/finalizar` | ✖ | ✔ (asignado) | ✖ | ✖ |
| `POST /viajes/:id/cancelar` | ✔ (dueño) | ✔ (asignado) | ✖ | ✖ |
| `POST /viajes/:id/cobro` (con `Idempotency-Key`) | ✔ (dueño) | ✖ | ✖ | ✖ |
| `GET /pasajeros/me/viajes` / `GET /choferes/me/viajes` | ✔ (propios) | ✔ (propios) | ✖ | ✖ |
| `GET /operador/viajes`, `POST /operador/viajes/:id/cancelar` (con motivo) | ✖ | ✖ | ✔ | solo `GET` |
| `PUT /choferes/me/disponibilidad`, `POST /choferes/me/ubicacion` (rate limit por chofer) | ✖ | ✔ (habilitado) | ✖ | ✖ |
| `GET /viajes/:id/estado`, `/seguimiento` (SSE), `/recorrido` | ✔ (dueño) | ✔ (asignado) | ✖ | ✖ |
| `POST /viajes/:id/rechazar-continuar` (dispara la reasignación) | ✖ | ✔ (solo el asignado) | ✖ | ✖ |
| `POST /viajes/:id/retomar` (confirma continuidad tras inactividad) | ✖ | ✔ (solo el original, con ubicación reciente y relevo pendiente) | ✖ | ✖ |
| `GET /viajes/:id/asignaciones` (historial de choferes con motivo) | ✔ (dueño) | ✖ | ✔ | ✔ |
| `GET /admin/choferes`, `PATCH /admin/choferes/:id/habilitacion` | ✖ | ✖ | ✖ | ✔ |
| `GET\|PUT /admin/tarifas`, `/admin/zonas`, `/admin/parametros` | ✖ | ✖ | ✖ | ✔ |
| `GET /metricas` (JSON: latencias, lag del event loop, memoria) | ✖ | ✖ | ✖ | ✔ |
| `GET /health`, `GET /ready`, `GET /metrics` (Prometheus) | público | público | público | público |

- **dueño / asignado / propias** = autorización **por recurso** verificada en
  el servidor. Viajes, ofertas y asignaciones responden **404** ante un recurso
  ajeno, igual que ante uno inexistente, para no confirmar que existe (helper
  `autorizarRecurso`, `src/dominio/identidad/autorizacion.js`). El seguimiento
  de ubicaciones responde **403** ante un viaje ajeno; está documentado como
  hallazgo en `tests/seguridad/ubicaciones-privacidad.test.js`.
- El seguimiento solo lo ven los participantes actuales: tras una
  reasignación, el chofer reemplazado pierde el stream (`acceso_revocado`).
- `PUT /admin/parametros` edita, entre otros, `tiempo_limite_oferta_s` y
  `umbral_reasignacion_s` (variante H). El catálogo de parámetros es cerrado.
- `GET /metrics` exige `Authorization: Bearer` si se define `METRICAS_TOKEN`.

## Estructura

```
src/dominio/      reglas de negocio y puertos (sin Express, sin pg)
src/infra/        adaptadores: db (PostgreSQL), http (Express), memoria (tests), seguridad
src/workers/      búsqueda, vencimiento de ofertas, reasignación y retención
src/composicion.js  único lugar que crea e inyecta adaptadores
src/servidor.js     escucha, arranca workers y apaga de forma ordenada
src/config/         configuración validada desde variables de entorno
migraciones/      SQL numerado: 001 base, 1xx viajes, 2xx ubicaciones, 3xx identidad
tests/            dominio, integracion, seguridad, concurrencia
web/              frontend de los cuatro roles (React + Vite)
e2e/              pruebas E2E con Playwright (dos sesiones)
scripts/carga/    seed de carga, simulador de choferes, autocannon y mediciones
scripts/k6/       solicitud de viajes y tiempo hasta la asignación
observabilidad/   Grafana Alloy y dashboard
docs/             ADR, mediciones, modelo, API, evidencia de recuperación
```

## Observabilidad

- Logs JSON (pino) con el id de pedido propagado por `AsyncLocalStorage`; el
  mismo id vuelve en `X-Request-Id` y en todo cuerpo de error.
- `GET /metrics` en formato Prometheus: duración por patrón de ruta, lag del
  event loop, memoria, CPU, cola del historial y pool de PostgreSQL.
- Grafana Cloud: completar `GRAFANA_CLOUD_*` en `.env` y
  `docker compose --profile observabilidad up -d alloy`; importar
  `observabilidad/grafana/dashboard-movilidad.json`.

## Mediciones y carga

El informe está en `docs/mediciones.md`, con hipótesis, entorno, comandos
exactos y resultados de tres corridas por escenario. La versión ingenua y la
final se eligen sin tocar código: `HISTORIAL_MODO=directo|cola` y
`GEO_ESTRATEGIA=ingenua|postgis`.

## Integración continua

`.github/workflows/ci.yml` corre en cada PR: lint, `npm audit` de producción,
toda la suite contra PostGIS real, análisis estático de seguridad (CodeQL) y
las pruebas E2E con Playwright (con el reporte como artefacto).

## Dependencias y `npm audit`

`npm audit --omit=dev` no reporta vulnerabilidades (la CI falla si aparece una
alta o crítica). Quedan **3 moderadas solo en desarrollo**, en `autocannon`
(vía `hyperid` → `uuid`): se usa únicamente para generar carga en la máquina
de quien mide, no se instala en producción, y la corrección exige saltar a
autocannon 9 (versión mayor). Se revisará al actualizar las herramientas de
medición.

## Cómo recorrer la documentación

Empezá por la [guía de temas aplicados](docs/temas-aplicados.md). Explica las decisiones del equipo siguiendo un viaje, desde el pedido hasta el cobro y la recuperación ante una falla.

| Para revisar | Dónde mirar |
|---|---|
| Alcance, estados e invariantes | [Enunciado](docs/enunciado.md) y [modelo](docs/modelo.md) |
| API y ejemplos para la demo | [Referencia HTTP](docs/api.md) y [colección de pedidos](docs/demo.http) |
| Decisiones y alternativas consideradas | [Registro de decisiones](docs/adr/) |
| Concurrencia, idempotencia y recuperación | [Pruebas y comandos de exposición](docs/temas-exposiciones.md) y [evidencia de recuperación](docs/evidencia-recuperacion.md) |
| Rendimiento con ubicaciones y pedidos de viaje | [Mediciones, comandos y resultados](docs/mediciones.md) |
