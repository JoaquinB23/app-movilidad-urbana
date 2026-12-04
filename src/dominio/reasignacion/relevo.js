import { aplicarTransicion } from '../viajes/maquina-estados.js';

export function ultimoRelevo(viaje) {
  return viaje?.estado === 'solicitado' && viaje.historial?.findLast(e => e.evento === 'reasignar');
}

export function limiteRelevo(evento, segundos) {
  return evento && segundos > 0 ? new Date(evento.en).getTime() + segundos * 1000 : Infinity;
}

export async function cerrarBusqueda(repos, viaje, ahora, asignacion) {
  const motivo = asignacion ? 'relevo_sin_choferes' : null;
  if (asignacion) {
    await repos.ofertas.cancelarPendientesPorViaje(viaje.id, null, ahora);
    await repos.asignaciones.cerrar(asignacion.id, motivo, ahora);
  }
  const cerrado = aplicarTransicion(viaje, 'agotar_candidatos', 'sistema', { en: ahora });
  await repos.viajes.guardar({ ...cerrado, actualizadoEn: ahora });
  await repos.viajes.registrarEvento({ viajeId: viaje.id, evento: 'agotar_candidatos', actorTipo: 'sistema',
    actorId: null, estadoAnterior: viaje.estado, estadoNuevo: cerrado.estado, motivo, en: ahora });
  return { viajeId: viaje.id, estado: cerrado.estado };
}
