import { ErrorDatosInvalidos, ErrorReglaViaje } from '../errores.js';
import { aplicarTransicion } from '../maquina-estados.js';
import { crearEstimarViaje, validarPunto } from './estimar-viaje.js';
import { sigueBuscando } from '../busqueda.js';

function validarParametrosBusqueda(parametros) {
  if (
    !Number.isInteger(parametros.tiempoOfertaSegundos) ||
    parametros.tiempoOfertaSegundos < 0 ||
    !Number.isFinite(parametros.radioBusquedaMetros) ||
    parametros.radioBusquedaMetros < 0 ||
    !Number.isInteger(parametros.maxCandidatos) ||
    parametros.maxCandidatos < 1
  ) {
    throw new ErrorDatosInvalidos('Los parámetros de búsqueda y vencimiento de ofertas son inválidos.');
  }
}

export function crearSolicitarViaje({
  repositorioViajes,
  repositorioOfertas,
  transaccion,
  reloj,
  generadorId,
  estimadorRuta,
  parametrosViajes,
  servicioGeo,
}) {
  const estimarViaje = crearEstimarViaje({ estimadorRuta, parametrosViajes });
  if (
    repositorioViajes !== undefined &&
    (typeof repositorioViajes?.guardar !== 'function' ||
      typeof repositorioViajes?.registrarEvento !== 'function')
  ) {
    throw new ErrorDatosInvalidos('El puerto RepositorioViajes es obligatorio.');
  }
  if (repositorioOfertas !== undefined && typeof repositorioOfertas?.crear !== 'function') {
    throw new ErrorDatosInvalidos('El puerto RepositorioOfertas es obligatorio.');
  }
  if (typeof transaccion?.ejecutar !== 'function') {
    throw new ErrorDatosInvalidos('El puerto Transaccion es obligatorio.');
  }
  if (typeof reloj?.ahora !== 'function') {
    throw new ErrorDatosInvalidos('El puerto Reloj es obligatorio.');
  }
  if (typeof generadorId?.nuevo !== 'function') {
    throw new ErrorDatosInvalidos('El puerto GeneradorId es obligatorio.');
  }
  if (typeof servicioGeo?.buscarCandidatos !== 'function') {
    throw new ErrorDatosInvalidos('El puerto ServicioGeo es obligatorio.');
  }

  return async function solicitarViaje({ pasajero, origen, destino, idempotencia } = {}) {
    if (
      pasajero === null ||
      typeof pasajero !== 'object' ||
      typeof pasajero.id !== 'string' ||
      pasajero.id.trim() === '' ||
      (pasajero.rol !== undefined && pasajero.rol !== 'pasajero')
    ) {
      throw new ErrorDatosInvalidos('El pasajero debe ser un usuario válido.');
    }
    validarPunto(origen, 'origen');
    validarPunto(destino, 'destino');

    // Lecturas ANTES de abrir la transaccion: parametros y candidatos salen
    // del pool, no del cliente de la transaccion. Si se pidieran adentro, cada
    // pedido retendria una conexion mientras espera otra: con carga las 10 del
    // pool quedan "idle in transaction" esperandose entre si y la API se
    // cuelga (tests/dominio/solicitar-viaje-sin-conexion-anidada.test.js).
    const [estimacion, parametros] = await Promise.all([
      estimarViaje({ origen, destino }),
      parametrosViajes.obtener(),
    ]);
    validarParametrosBusqueda(parametros);
    const candidatos = await servicioGeo.buscarCandidatos({
      lat: origen.lat,
      lng: origen.lng,
      radioMetros: parametros.radioBusquedaMetros,
      limite: parametros.maxCandidatos,
    });

    return transaccion.ejecutar(async (repositorios = {}) => {
      const viajes = repositorios.viajes ?? repositorioViajes;
      const ofertas = repositorios.ofertas ?? repositorioOfertas;
      if (
        typeof viajes?.guardar !== 'function' ||
        typeof viajes?.registrarEvento !== 'function' ||
        typeof ofertas?.crear !== 'function'
      ) {
        throw new ErrorDatosInvalidos('La transacción debe proveer los repositorios de viajes y ofertas.');
      }

      if (idempotencia) {
        const previa = await repositorios.idempotencia.reservar(pasajero.id, idempotencia.clave, idempotencia.hash);
        if (previa) {
          if (previa.hash !== idempotencia.hash) {
            throw new ErrorReglaViaje('CLAVE_REUTILIZADA', 'La clave ya corresponde a otro pedido.');
          }
          return { viaje: previa.respuesta };
        }
      }

      if (await viajes.buscarPagoPendiente(pasajero.id)) {
        throw new ErrorReglaViaje('PAGO_PENDIENTE', 'Pagá el viaje anterior antes de pedir otro.');
      }

      async function resultado(viaje, oferta) {
        if (!idempotencia) return { viaje, oferta };
        const respuesta = { id: viaje.id, estado: viaje.estado };
        await repositorios.idempotencia.completar(pasajero.id, idempotencia.clave, respuesta);
        return { viaje: respuesta };
      }

      const ahora = reloj.ahora();
      if (!(ahora instanceof Date) || !Number.isFinite(ahora.getTime())) {
        throw new ErrorDatosInvalidos('El reloj debe devolver una fecha válida.');
      }
      const viaje = {
        id: generadorId.nuevo(),
        pasajeroId: pasajero.id,
        estado: 'solicitado',
        origen: { lat: origen.lat, lng: origen.lng },
        destino: { lat: destino.lat, lng: destino.lng },
        distanciaEstimadaMetros: estimacion.distanciaMetros,
        duracionEstimadaSegundos: estimacion.duracionSegundos,
        tarifaEstimadaCentavos: estimacion.precioCentavos,
        tarifaFinalCentavos: null,
        motivoCierre: null,
        creadoEn: ahora,
        actualizadoEn: ahora,
        historial: [],
      };
      await viajes.guardar(viaje);
      await viajes.registrarEvento({
        viajeId: viaje.id,
        evento: 'viaje_solicitado',
        actorTipo: 'pasajero',
        actorId: pasajero.id,
        estadoAnterior: null,
        estadoNuevo: 'solicitado',
        motivo: null,
        en: ahora,
      });

      // Sin candidatos ahora: el viaje queda "solicitado" (buscando) y el
      // worker de busqueda se lo ofrece al primer chofer que aparezca. Solo
      // sin tiempo de busqueda (0) pasa enseguida a sin_choferes.
      if (candidatos.length === 0 && sigueBuscando(viaje, parametros, ahora)) {
        return resultado(viaje, null);
      }
      if (candidatos.length === 0) {
        const cerrado = aplicarTransicion(viaje, 'agotar_candidatos', 'sistema', { en: ahora });
        await viajes.guardar(cerrado);
        const entrada = cerrado.historial.at(-1);
        await viajes.registrarEvento({
          viajeId: viaje.id,
          evento: entrada.evento,
          actorTipo: entrada.actor,
          actorId: null,
          estadoAnterior: entrada.desde,
          estadoNuevo: entrada.hacia,
          motivo: entrada.motivo,
          en: entrada.en,
        });
        return resultado(cerrado, null);
      }

      const primero = candidatos[0];
      const oferta = {
        id: generadorId.nuevo(),
        viajeId: viaje.id,
        choferId: primero.choferId,
        estado: 'pendiente',
        orden: 1,
        expiraEn: new Date(ahora.getTime() + parametros.tiempoOfertaSegundos * 1000),
        creadaEn: ahora,
        respondidaEn: null,
      };
      await ofertas.crear(oferta);
      return resultado(viaje, oferta);
    });
  };
}
