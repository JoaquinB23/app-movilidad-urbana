import { ErrorDatosInvalidos } from '../viajes/errores.js';
import { ErrorViajeNoReasignable } from './errores.js';

const ESTADOS_REASIGNABLES = Object.freeze(['asignado', 'chofer_en_camino']);

function validarPuertos(repositorios) {
  const requeridos = {
    viajes: ['buscarPorIdParaActualizar', 'guardar', 'registrarEvento'],
    choferes: ['buscarPorIdParaActualizar'],
    asignaciones: ['buscarAbiertaPorViaje', 'cerrar'],
    ofertas: ['listarPorViaje', 'actualizar'],
    reasignacion: ['segundosSinReportar'],
  };
  for (const [nombre, metodos] of Object.entries(requeridos)) {
    for (const metodo of metodos) {
      if (typeof repositorios?.[nombre]?.[metodo] !== 'function') {
        throw new ErrorDatosInvalidos(`Falta el método ${nombre}.${metodo} en la transacción.`);
      }
    }
  }
}

export function crearReasignarViaje({ transaccion, reloj, busEventos = null }) {
  if (typeof transaccion?.ejecutar !== 'function') {
    throw new ErrorDatosInvalidos('El puerto Transaccion es obligatorio.');
  }
  if (typeof reloj?.ahora !== 'function') {
    throw new ErrorDatosInvalidos('El puerto Reloj es obligatorio.');
  }

  // `exigirInactividadS`: solo el worker lo pasa; revalida DENTRO de la
  // transacción que el chofer siga sin reportar (SKIP LOCKED + revalidación).
  return async function reasignarViaje({ viajeId, motivo, asignacionEsperadaId, exigirInactividadS = null } = {}) {
    if (typeof viajeId !== 'string' || viajeId.length === 0) {
      throw new ErrorDatosInvalidos('viajeId es obligatorio.');
    }
    if (typeof motivo !== 'string' || motivo.trim().length === 0) {
      throw new ErrorDatosInvalidos('La reasignación requiere un motivo no vacío.');
    }

    const resultado = await transaccion.ejecutar(async (repositorios) => {
      validarPuertos(repositorios);

      // 1) Lock del viaje: a partir de acá ninguna otra transacción (otra
      //    corrida del worker, un rechazar-continuar simultáneo, una
      //    cancelación) puede tocar este viaje hasta el COMMIT.
      const viaje = await repositorios.viajes.buscarPorIdParaActualizar(viajeId);
      if (!viaje) throw new ErrorViajeNoReasignable('El viaje no existe.');
      if (!ESTADOS_REASIGNABLES.includes(viaje.estado)) {
        throw new ErrorViajeNoReasignable();
      }

      const asignacion = await repositorios.asignaciones.buscarAbiertaPorViaje(viajeId);
      if (!asignacion) throw new ErrorViajeNoReasignable('El viaje no tiene asignación abierta.');
      if (asignacionEsperadaId !== undefined && asignacion.id !== asignacionEsperadaId) {
        throw new ErrorViajeNoReasignable('La asignación que se intentó rechazar ya terminó.');
      }

      // 2) Lock del chofer saliente (orden global viaje -> chofer).
      const choferAnterior = await repositorios.choferes.buscarPorIdParaActualizar(asignacion.choferId);

      // 3) Revalidación del umbral DENTRO de la transacción (caso worker).
      //    Si el chofer reportó mientras esperábamos el lock, no se reasigna:
      //    la carrera "reasignación vs. chofer que vuelve" se decide acá, en
      //    el mismo instante, con el viaje bloqueado.
      if (exigirInactividadS !== null) {
        const segundos = await repositorios.reasignacion.segundosSinReportar(asignacion.choferId);
        if (segundos !== null && segundos < exigirInactividadS) {
          throw new ErrorViajeNoReasignable('El chofer volvió a reportar ubicación; no se reasigna.');
        }
      }

      const ahora = reloj.ahora();

      await repositorios.asignaciones.cerrar(asignacion.id, motivo.trim());
      // Liberar la oferta aceptada permite que la siguiente aceptación use el índice único.
      const ofertas = await repositorios.ofertas.listarPorViaje(viaje.id);
      for (const oferta of ofertas) {
        if (oferta.estado === 'aceptada') {
          await repositorios.ofertas.actualizar({ ...oferta, estado: 'cancelada', respondidaEn: ahora });
        }
      }
      const estadoAnterior = viaje.estado;
      const viajeActualizado = { ...viaje, estado: 'solicitado', actualizadoEn: ahora };
      await repositorios.viajes.guardar(viajeActualizado);
      await repositorios.viajes.registrarEvento({
        viajeId: viaje.id,
        evento: 'reasignar',
        actorTipo: 'sistema',
        actorId: null,
        estadoAnterior,
        estadoNuevo: 'solicitado',
        motivo: motivo.trim(),
        en: ahora,
      });

      return {
        viaje: viajeActualizado,
        asignacionCerrada: { ...asignacion, hasta: ahora, motivoFin: motivo.trim() },
        asignacionNueva: null,
        choferAnteriorId: choferAnterior?.id ?? asignacion.choferId,
        choferNuevoId: null,
      };
    });

    // Se publica DESPUES del commit (igual que aceptarOferta): una reasignacion
    // revertida nunca avisa. El evento no lleva ids de choferes: cada SSE
    // revalida contra la base quien participa ahora, y asi el chofer anterior
    // no se entera de quien lo reemplazo.
    busEventos?.publicar(`seguimiento:viaje:${resultado.viaje.id}`, {
      tipo: 'reasignado',
      datos: { viajeId: resultado.viaje.id, estado: resultado.viaje.estado },
    });
    return resultado;
  };
}
