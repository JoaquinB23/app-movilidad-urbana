import { ErrorNoEncontrado } from '../identidad/errores.js';
import { ErrorViajeNoReasignable } from './errores.js';
import { ultimoRelevo, limiteRelevo } from './relevo.js';

export function crearRetomarViaje({ transaccion, reloj, repositorioAdministracion, busEventos }) {
  return async function retomarViaje({ viajeId, actor }) {
    const [umbral, espera] = await Promise.all(['umbral_reasignacion_s', 'tiempo_busqueda_s']
      .map(nombre => repositorioAdministracion.obtenerParametro(nombre)));
    const resultado = await transaccion.ejecutar(async repos => {
      const viaje = await repos.viajes.buscarPorIdParaActualizar(viajeId);
      const asignacion = await repos.asignaciones.buscarAbiertaPorViaje(viajeId);
      if (!asignacion || actor?.rol !== 'chofer' || actor.id !== asignacion.choferId) {
        throw new ErrorNoEncontrado('El viaje solicitado no fue encontrado.');
      }
      const evento = ultimoRelevo(viaje);
      const ahora = reloj.ahora();
      if (!evento?.motivo?.startsWith('sin_reporte_ubicacion') || ahora >= limiteRelevo(evento, espera)) {
        throw new ErrorViajeNoReasignable('El viaje ya no admite continuar con esta asignación.');
      }
      const edad = await repos.reasignacion.segundosSinReportar(actor.id, evento.en);
      if (edad === null || edad >= (Number(umbral) || 60)) {
        throw new ErrorViajeNoReasignable('Enviá una ubicación reciente antes de continuar.');
      }
      const estado = evento.desde;
      const cambio = { evento: 'retomar', actor: 'chofer', desde: viaje.estado, hacia: estado, en: ahora };
      await repos.ofertas.cancelarPendientesPorViaje(viajeId, null, ahora);
      await repos.viajes.guardar({ ...viaje, estado, actualizadoEn: ahora, historial: [...viaje.historial, cambio] });
      await repos.viajes.registrarEvento({ viajeId, evento: 'retomar', actorTipo: 'chofer', actorId: actor.id,
        estadoAnterior: viaje.estado, estadoNuevo: estado, motivo: null, en: ahora });
      return { viajeId, estado };
    });
    busEventos?.publicar('seguimiento:viaje:' + viajeId, { tipo: 'estado', datos: { ...resultado, motivo: 'retomar' } });
    return resultado;
  };
}
