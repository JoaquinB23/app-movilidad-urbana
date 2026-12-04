// PostgreSQL real: si el reporte gana se conserva al chofer; si pierde se espera aceptación.

import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { crearReasignarViaje } from '../../src/dominio/reasignacion/reasignar-viaje.js';
import { crearAceptarOferta } from '../../src/dominio/viajes/casos-de-uso/aceptar-oferta.js';
import { crearReintentarBusqueda } from '../../src/dominio/viajes/casos-de-uso/reintentar-busqueda.js';
import { crearRepositorioViajesPg } from '../../src/infra/db/repo-viajes-pg.js';
import { crearServicioGeoPostgis } from '../../src/infra/db/servicio-geo-postgis.js';
import { crearParametrosViajes } from '../../src/infra/parametros-viajes.js';
import { crearWorkerReasignacion } from '../../src/workers/reasignacion.js';
import { crearGeneradorIdPg } from '../../src/infra/db/generador-id-pg.js';
import { crearPoolPg } from '../../src/infra/db/pool-pg.js';
import { crearRelojPg } from '../../src/infra/db/reloj-pg.js';
import { crearTransaccionPg } from '../../src/infra/db/transaccion-pg.js';
import { crearRepositorioAdministracionPg } from '../../src/infra/db/repo-administracion-pg.js';
import { migrar } from '../../src/infra/db/migrar.js';

const urlTest = process.env.DATABASE_URL_TEST;
const urlPrincipal = process.env.DATABASE_URL;

function identificarBase(url) {
  const parsed = new URL(url);
  return [parsed.protocol, parsed.hostname.toLowerCase(), parsed.port || '5432', decodeURIComponent(parsed.pathname)].join('|');
}

if (!urlTest || urlTest.trim() === '') {
  throw new Error('Falta DATABASE_URL_TEST; definila para ejecutar las pruebas de concurrencia.');
}
if (urlPrincipal && identificarBase(urlPrincipal) === identificarBase(urlTest)) {
  throw new Error('DATABASE_URL_TEST no puede ser igual a DATABASE_URL; se rechazó la ejecución.');
}

const PREFIJO_EMAIL = 'it-reasig-';
const pool = crearPoolPg({ connectionString: urlTest });
const transaccion = crearTransaccionPg({ pool });
const reasignarViaje = crearReasignarViaje({
  transaccion,
  reloj: crearRelojPg(),
  generadorId: crearGeneradorIdPg(),
});

const consulta = (sql, valores) => pool.query(sql, valores);

async function limpiar() {
  const patron = `${PREFIJO_EMAIL}%@test.invalid`;
  // TRUNCATE como el ayudante de integración: el worker detecta CUALQUIER
  // asignación abierta sin reporte, así que no pueden quedar restos de otros
  // tests. ubicaciones_actuales se vacía por la misma razón (candidatos).
  await consulta('TRUNCATE TABLE viajes_eventos, asignaciones_viaje, ofertas_viaje, ubicaciones_actuales');
  await consulta(`DELETE FROM viajes WHERE pasajero_id IN (
    SELECT id FROM usuarios WHERE email LIKE $1)`, [patron]);
  await consulta(`DELETE FROM choferes WHERE usuario_id IN (
    SELECT id FROM usuarios WHERE email LIKE $1)`, [patron]);
  await consulta('DELETE FROM usuarios WHERE email LIKE $1', [patron]);
}

async function crearChofer({ disponible = true, habilitado = true, reportoHaceSegundos = null } = {}) {
  const id = randomUUID();
  const sufijo = randomUUID();
  await consulta(
    `INSERT INTO usuarios (id, email, password_hash, nombre, rol)
     VALUES ($1, $2, 'hash-test', 'Chofer', 'chofer')`,
    [id, `${PREFIJO_EMAIL}chofer-${sufijo}@test.invalid`]
  );
  await consulta(
    `INSERT INTO choferes (usuario_id, patente, vehiculo_marca, vehiculo_modelo, vehiculo_color, habilitado, disponible)
     VALUES ($1, $2, 'Marca', 'Modelo', 'Color', $3, $4)`,
    [id, `R${sufijo.slice(0, 7)}`, habilitado, disponible]
  );
  if (reportoHaceSegundos !== null) {
    await actualizarReporte(id, reportoHaceSegundos);
  }
  return id;
}

// Último reporte de ubicación del chofer, hace `haceSegundos` (cerca del origen).
async function actualizarReporte(choferId, haceSegundos) {
  await consulta(
    `INSERT INTO ubicaciones_actuales (chofer_id, geom, timestamp)
     VALUES ($1, ST_MakePoint(-58.98, -27.45)::geography, now() - make_interval(secs => $2))
     ON CONFLICT (chofer_id) DO UPDATE SET geom = EXCLUDED.geom, timestamp = EXCLUDED.timestamp`,
    [choferId, haceSegundos]
  );
}

async function crearViajeAsignado(choferId) {
  const pasajeroId = randomUUID();
  const viajeId = randomUUID();
  const sufijo = randomUUID();
  await consulta(
    `INSERT INTO usuarios (id, email, password_hash, nombre, rol)
     VALUES ($1, $2, 'hash-test', 'Pasajero', 'pasajero')`,
    [pasajeroId, `${PREFIJO_EMAIL}pasajero-${sufijo}@test.invalid`]
  );
  await consulta(
    `INSERT INTO viajes (id, pasajero_id, estado, origen_lat, origen_lng, destino_lat, destino_lng,
       distancia_estimada_m, duracion_estimada_s, tarifa_estimada_centavos)
     VALUES ($1, $2, 'asignado', -27.45, -58.98, -27.46, -58.97, 1000, 120, 5000)`,
    [viajeId, pasajeroId]
  );
  await consulta(
    `INSERT INTO asignaciones_viaje (id, viaje_id, chofer_id, desde)
     VALUES ($1, $2, $3, now() - interval '10 minutes')`,
    [randomUUID(), viajeId, choferId]
  );
  return viajeId;
}

async function asignacionesAbiertas(viajeId) {
  const { rows } = await consulta(
    'SELECT chofer_id FROM asignaciones_viaje WHERE viaje_id = $1 AND hasta IS NULL',
    [viajeId]
  );
  return rows.map((r) => r.chofer_id);
}

before(async () => {
  const { rows } = await pool.query(`SELECT to_regclass('public.parametros') AS parametros`);
  if (!rows[0].parametros) {
    const urlOriginal = process.env.DATABASE_URL;
    try {
      process.env.DATABASE_URL = urlTest;
      await migrar();
    } finally {
      if (urlOriginal === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = urlOriginal;
    }
  }
});
beforeEach(limpiar);
after(async () => {
  await limpiar();
  await pool.end();
});

// --- 1. worker reasigna y el chofer anterior queda libre ---------------

test('el worker reasigna un viaje cuyo chofer no reporta; el anterior queda libre', async () => {
  const choferMudo = await crearChofer({ reportoHaceSegundos: 300 }); // no reporta hace 5 min
  const candidato = await crearChofer({ reportoHaceSegundos: 2 });
  const viajeId = await crearViajeAsignado(choferMudo);

  const worker = crearWorkerReasignacion({
    transaccion,
    reasignarViaje,
    repositorioAdministracion: crearRepositorioAdministracionPg({ pool }),
    logger: { info() {}, debug() {}, error() {} },
  });
  const resultado = await worker.ejecutarCiclo();
  assert.equal(resultado.reasignados, 1);

  const abiertas = await asignacionesAbiertas(viajeId);
  assert.deepEqual(abiertas, [choferMudo]);

  const deps = {
    transaccion, reloj: crearRelojPg(), generadorId: crearGeneradorIdPg(),
    repositorioViajes: crearRepositorioViajesPg({ consulta }), servicioGeo: crearServicioGeoPostgis({ consulta }),
    parametrosViajes: crearParametrosViajes({ repositorioAdministracion: crearRepositorioAdministracionPg({ pool }) }),
  };
  const { ofertaId } = await crearReintentarBusqueda(deps)({ viajeId });
  const oferta = await consulta('SELECT chofer_id, estado FROM ofertas_viaje WHERE id = $1', [ofertaId]);
  assert.deepEqual(oferta.rows, [{ chofer_id: candidato, estado: 'pendiente' }]);
  assert.deepEqual(await asignacionesAbiertas(viajeId), [choferMudo]);
  const aceptaciones = await Promise.allSettled(Array.from({ length: 50 }, () =>
    crearAceptarOferta(deps)({ ofertaId, actor: { id: candidato, rol: 'chofer' } })));
  assert.equal(aceptaciones.filter(r => r.status === 'fulfilled').length, 1);
  for (const r of aceptaciones.filter(r => r.status === 'rejected')) assert.equal(r.reason.codigo, 'OFERTA_NO_VIGENTE');
  assert.deepEqual(await asignacionesAbiertas(viajeId), [candidato]);
  // El chofer anterior NO queda ocupado: sin asignación abierta a su nombre.
  const { rows } = await consulta(
    'SELECT 1 FROM asignaciones_viaje WHERE chofer_id = $1 AND hasta IS NULL', [choferMudo]);
  assert.equal(rows.length, 0);

  // La asignación cerrada registra el motivo.
  const { rows: cerradas } = await consulta(
    'SELECT motivo_fin FROM asignaciones_viaje WHERE chofer_id = $1 AND hasta IS NOT NULL', [choferMudo]);
  assert.match(cerradas[0].motivo_fin, /sin_reporte_ubicacion/);

});

// --- 2. carrera propia de H: el chofer vuelve a reportar --------------

test('si el chofer volvió a reportar antes del lock, la revalidación aborta la reasignación', async () => {
  const chofer = await crearChofer({ reportoHaceSegundos: 300 });
  await crearChofer({ reportoHaceSegundos: 2 }); // candidato disponible
  const viajeId = await crearViajeAsignado(chofer);

  // Entre la detección (que lo vio inactivo) y la transacción, el chofer reporta.
  await actualizarReporte(chofer, 0);

  await assert.rejects(
    reasignarViaje({ viajeId, motivo: 'sin_reporte_ubicacion: test', exigirInactividadS: 60 }),
    (err) => err.codigo === 'VIAJE_NO_REASIGNABLE'
  );
  assert.deepEqual(await asignacionesAbiertas(viajeId), [chofer]); // conserva su chofer
});

test('carrera de H: reasignación y reporte del chofer simultáneos; se conserva al original o se reabre la búsqueda', async () => {
  const RONDAS = 20;
  for (let i = 0; i < RONDAS; i += 1) {
    const chofer = await crearChofer({ reportoHaceSegundos: 300 });
    await crearChofer({ reportoHaceSegundos: 2 });
    const viajeId = await crearViajeAsignado(chofer);

    // El worker decide reasignar y el chofer reporta EN EL MISMO instante.
    const [resultadoReasignacion, ...reportes] = await Promise.allSettled([
      reasignarViaje({ viajeId, motivo: 'sin_reporte_ubicacion: carrera', exigirInactividadS: 60 }),
      ...Array.from({ length: 50 }, () => actualizarReporte(chofer, 0)),
    ]);

    const abiertas = await asignacionesAbiertas(viajeId);
    for (const reporte of reportes) assert.equal(reporte.status, 'fulfilled');
    // Si gana el reporte conserva la asignación; si gana la búsqueda, debe esperar aceptación.
    if (resultadoReasignacion.status === 'fulfilled') {
      assert.deepEqual(abiertas, [chofer]);
    } else {
      assert.equal(resultadoReasignacion.reason.codigo, 'VIAJE_NO_REASIGNABLE');
      assert.deepEqual(abiertas, [chofer]); // el reporte ganó: conserva el chofer
    }
    await limpiar();
  }
});

// --- 3. dos reasignaciones simultáneas del mismo viaje ----------------

test('rechazar-continuar y worker simultáneos: se inicia una sola búsqueda de reemplazo', async () => {
  const chofer = await crearChofer({ reportoHaceSegundos: 300 });
  await crearChofer({ reportoHaceSegundos: 2 });
  await crearChofer({ reportoHaceSegundos: 3 });
  const viajeId = await crearViajeAsignado(chofer);

  const original = await transaccion.ejecutar((repos) => repos.asignaciones.buscarAbiertaPorViaje(viajeId));
  const resultados = await Promise.allSettled([
    reasignarViaje({ viajeId, motivo: 'rechazo_chofer: no puedo seguir', asignacionEsperadaId: original.id }),
    reasignarViaje({ viajeId, motivo: 'sin_reporte_ubicacion: worker', exigirInactividadS: 60 }),
  ]);

  const abiertas = await asignacionesAbiertas(viajeId);
  const exitosos = resultados.filter((r) => r.status === 'fulfilled');
  const rechazados = resultados.filter((r) => r.status === 'rejected');
  assert.equal(exitosos.length, 1);
  assert.deepEqual(abiertas, [chofer]);
  assert.equal(rechazados[0].reason.codigo, 'VIAJE_NO_REASIGNABLE');
  // El mismo viaje espera una oferta aceptada.
  const { rows } = await consulta('SELECT estado FROM viajes WHERE id = $1', [viajeId]);
  assert.equal(rows[0].estado, 'solicitado');
});

test('el reemplazo conserva el viaje ante rechazos pendientes de la asignación original', async () => {
  const original = await crearChofer({ reportoHaceSegundos: 300 });
  await crearChofer({ reportoHaceSegundos: 2 });
  await crearChofer({ reportoHaceSegundos: 3 });
  const viajeId = await crearViajeAsignado(original);
  const asignacionOriginal = await transaccion.ejecutar(
    (repos) => repos.asignaciones.buscarAbiertaPorViaje(viajeId)
  );

  // El worker confirma entre la autorización del rechazo y su transacción.
  await reasignarViaje({ viajeId, motivo: 'sin_reporte_ubicacion', exigirInactividadS: 60 });
  const resultados = await Promise.allSettled(Array.from({ length: 50 }, () => reasignarViaje({
    viajeId, motivo: 'rechazo_chofer: no puedo seguir', asignacionEsperadaId: asignacionOriginal.id,
  })));

  assert.deepEqual(await asignacionesAbiertas(viajeId), [original]);
  const { rows } = await consulta('SELECT id FROM asignaciones_viaje WHERE viaje_id = $1', [viajeId]);
  assert.equal(rows.length, 1, 'se conserva la asignación abierta hasta aceptar el reemplazo');
  for (const resultado of resultados) {
    assert.equal(resultado.status, 'rejected');
    assert.equal(resultado.reason.codigo, 'VIAJE_NO_REASIGNABLE');
  }
});

// --- 4. SKIP LOCKED: un candidato, dos viajes --------------------------

test('dos viajes compiten por un único candidato: ninguno se asigna sin aceptación', async () => {
  const choferMudoA = await crearChofer({ disponible: false, reportoHaceSegundos: 300 });
  const choferMudoB = await crearChofer({ disponible: false, reportoHaceSegundos: 300 });
  await crearChofer({ reportoHaceSegundos: 2 });
  const viajeA = await crearViajeAsignado(choferMudoA);
  const viajeB = await crearViajeAsignado(choferMudoB);

  const resultados = await Promise.allSettled([
    reasignarViaje({ viajeId: viajeA, motivo: 'sin_reporte_ubicacion: a', exigirInactividadS: 60 }),
    reasignarViaje({ viajeId: viajeB, motivo: 'sin_reporte_ubicacion: b', exigirInactividadS: 60 }),
  ]);

  const exitosas = resultados.filter((r) => r.status === 'fulfilled');
  assert.equal(exitosas.length, 2);
  assert.deepEqual(await asignacionesAbiertas(viajeA), [choferMudoA]);
  assert.deepEqual(await asignacionesAbiertas(viajeB), [choferMudoB]);
});

test('retomar por inactividad y aceptar el relevo tienen un solo ganador', async () => {
  const { crearRetomarViaje } = await import('../../src/dominio/reasignacion/retomar-viaje.js');
  const original = await crearChofer({ reportoHaceSegundos: 300 });
  const reemplazo = await crearChofer({ reportoHaceSegundos: 0 });
  const viajeId = await crearViajeAsignado(original);
  const repositorioAdministracion = crearRepositorioAdministracionPg({ pool });
  const deps = { transaccion, reloj: crearRelojPg(), generadorId: crearGeneradorIdPg(),
    repositorioAdministracion, repositorioViajes: crearRepositorioViajesPg({ consulta }),
    servicioGeo: crearServicioGeoPostgis({ consulta }), parametrosViajes: crearParametrosViajes({ repositorioAdministracion }) };
  await reasignarViaje({ viajeId, motivo: 'sin_reporte_ubicacion: ensayo', exigirInactividadS: 60 });
  const { ofertaId } = await crearReintentarBusqueda(deps)({ viajeId });
  const retomar = crearRetomarViaje(deps);
  const actor = { id: original, rol: 'chofer' };
  await assert.rejects(retomar({ viajeId, actor }), { codigo: 'VIAJE_NO_REASIGNABLE' });
  await actualizarReporte(original, 0);
  const resultados = await Promise.allSettled(Array.from({ length: 50 }, (_, i) => i % 2
    ? crearAceptarOferta(deps)({ ofertaId, actor: { id: reemplazo, rol: 'chofer' } })
    : retomar({ viajeId, actor })));
  const ganador = resultados.findIndex(r => r.status === 'fulfilled');
  assert.equal(resultados.filter(r => r.status === 'fulfilled').length, 1);
  for (const r of resultados.filter(r => r.status === 'rejected')) {
    assert.ok(['NO_ENCONTRADO', 'VIAJE_NO_REASIGNABLE', 'OFERTA_NO_VIGENTE'].includes(r.reason.codigo));
  }
  assert.deepEqual(await asignacionesAbiertas(viajeId), [ganador % 2 ? reemplazo : original]);
  assert.equal((await deps.repositorioViajes.buscarPorId(viajeId)).estado, 'asignado');
  const oferta = await transaccion.ejecutar(r => r.ofertas.buscarPorId(ofertaId));
  assert.equal(oferta.estado, ganador % 2 ? 'aceptada' : 'cancelada');
});

for (const espera of [0, 10]) {
  test('el relevo cierra sin choferes y libera al original con tiempo de búsqueda ' + espera, async () => {
    const original = await crearChofer({ reportoHaceSegundos: 300 });
    const viajeId = await crearViajeAsignado(original);
    await reasignarViaje({ viajeId, motivo: 'rechazo_chofer: avería' });
    const repositorioViajes = crearRepositorioViajesPg({ consulta });
    const inicio = (await repositorioViajes.buscarPorId(viajeId)).historial.at(-1).en;
    let ahora = new Date(inicio);
    const deps = { transaccion, repositorioViajes, reloj: { ahora: () => ahora }, generadorId: crearGeneradorIdPg(),
      parametrosViajes: { obtener: async () => ({ tiempoBusquedaSegundos: espera, tiempoOfertaSegundos: 30, maxCandidatos: 5, radioBusquedaMetros: 5000 }) },
      servicioGeo: crearServicioGeoPostgis({ consulta }) };
    const reintentar = crearReintentarBusqueda(deps);
    let ofertaId;
    if (espera) {
      await crearChofer({ reportoHaceSegundos: 0 });
      ofertaId = (await reintentar({ viajeId })).ofertaId;
      assert.deepEqual(await asignacionesAbiertas(viajeId), [original]);
      ahora = new Date(+ahora + espera * 1000);
    }
    assert.equal((await reintentar({ viajeId })).estado, 'sin_choferes');
    assert.deepEqual(await asignacionesAbiertas(viajeId), []);
    assert.equal((await repositorioViajes.buscarPorId(viajeId)).estado, 'sin_choferes');
    if (ofertaId) {
      const oferta = await transaccion.ejecutar(r => r.ofertas.buscarPorId(ofertaId));
      assert.equal(oferta.estado, 'cancelada');
    }
  });
}
