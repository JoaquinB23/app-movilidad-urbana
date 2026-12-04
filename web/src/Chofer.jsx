import { useCallback, useEffect, useRef, useState } from 'react';

import { ETIQUETAS_ESTADO, formatearPesos, pedir, seguir } from './api.js';
import Mapa from './Mapa.jsx';
import { distanciaMetros, formatearDistancia } from './geo.js';

const TERMINALES = new Set(['finalizado', 'cancelado_pasajero', 'cancelado_chofer', 'sin_choferes']);
const ESTADOS_CHOFER = {
  ...ETIQUETAS_ESTADO,
  solicitado: 'Esperando que otro chofer acepte el relevo.',
  reasignado: 'Ya no tenés asignado este viaje',
  sin_choferes: 'Terminó la búsqueda de reemplazo. Ya no tenés asignado este viaje.',
};
const INTERVALO_UBICACION_MS = 3000;
const INTERVALO_OFERTAS_MS = 2000;

// Siguiente accion del chofer segun el estado del viaje.
const SIGUIENTE = Object.freeze({
  asignado: { ruta: 'en-camino', texto: 'Salir en camino', testid: 'btn-en-camino' },
  chofer_en_camino: { ruta: 'iniciar', texto: 'Iniciar viaje', testid: 'btn-iniciar' },
  en_curso: { ruta: 'finalizar', texto: 'Finalizar viaje', testid: 'btn-finalizar' },
});

export default function Chofer({ token }) {
  const [disponible, setDisponible] = useState(false);
  const [ofertas, setOfertas] = useState([]);
  const [viaje, setViaje] = useState(null); // { id, estado, tarifaFinalCentavos }
  const [envios, setEnvios] = useState(0);
  const [ultimoEnvio, setUltimoEnvio] = useState(0);
  const [inicioInactividad, setInicioInactividad] = useState(null);
  const [error, setError] = useState(null);
  const posicion = useRef(null);
  // Copia en el estado para dibujarla en el mapa (el ref no re-renderiza).
  const [posicionVista, setPosicionVista] = useState(null);

  async function ejecutar(accion) {
    setError(null);
    try {
      await accion();
    } catch (err) {
      setError(err.message);
    }
  }

  // Recupera el viaje activo (si se recargo la pagina en medio de un viaje).
  useEffect(() => {
    pedir('/me', { token }).then(perfil => setDisponible(Boolean(perfil.chofer?.disponible)))
      .catch(err => setError(err.message));
    pedir('/choferes/me/viajes?limite=5', { token })
      .then(({ viajes }) => {
        return Promise.all(viajes.filter(v => ['solicitado', 'asignado', 'chofer_en_camino', 'en_curso'].includes(v.estado)).map(async v => {
          try { return await pedir('/viajes/' + v.id, { token }); }
          catch (err) { if (err.status === 404) return null; throw err; }
        })).then(resultados => { const activo = resultados.find(Boolean); if (activo) setViaje(activo); });
      })
      .catch(() => {});
  }, [token]);

  // Reporte periodico de ubicacion mientras esta disponible.
  const enviarUbicacion = useCallback(async () => {
    if (!posicion.current) return;
    const timestamp = new Date();
    await pedir('/choferes/me/ubicacion', {
      metodo: 'POST', token, cuerpo: { ...posicion.current, timestamp: timestamp.toISOString() },
    });
    setUltimoEnvio(timestamp.getTime());
    setPosicionVista({ ...posicion.current });
    setEnvios((n) => n + 1);
  }, [token]);

  useEffect(() => {
    if (!disponible) return undefined;
    enviarUbicacion().catch(() => {});
    const id = setInterval(() => enviarUbicacion().catch(() => {}), INTERVALO_UBICACION_MS);
    return () => clearInterval(id);
  }, [disponible, enviarUbicacion]);

  // Consulta de ofertas vigentes (solo si esta disponible y sin viaje activo).
  const libre = !viaje || TERMINALES.has(viaje.estado) || viaje.estado === 'reasignado';
  useEffect(() => {
    setInicioInactividad(null);
    if (viaje?.estado !== 'solicitado') return;
    let activo = true;
    pedir('/viajes/' + viaje.id + '/eventos', { token }).then(({ eventos }) => {
      const relevo = eventos.findLast(e => e.evento === 'reasignar');
      if (activo && relevo?.motivo?.startsWith('sin_reporte_ubicacion')) setInicioInactividad(Date.parse(relevo.en));
    }).catch(err => { if (activo) setError(err.message); });
    return () => { activo = false; };
  }, [viaje?.id, viaje?.estado, token]);
  useEffect(() => {
    if (!disponible || !libre) {
      setOfertas([]);
      return undefined;
    }
    let vivo = true;
    async function consultar() {
      try {
        const { ofertas: nuevas } = await pedir('/choferes/me/ofertas', { token });
        if (vivo) setOfertas(nuevas);
      } catch {
        /* se reintenta en el proximo ciclo */
      }
    }
    consultar();
    const id = setInterval(consultar, INTERVALO_OFERTAS_MS);
    return () => {
      vivo = false;
      clearInterval(id);
    };
  }, [disponible, libre, token]);

  // Cambios de estado que no dispara el chofer (p. ej. el pasajero cancela).
  useEffect(() => {
    if (!viaje?.id || libre) return undefined;
    return seguir(viaje.id, token, ({ tipo, datos }) => {
      if (tipo === 'snapshot' || tipo === 'estado' || tipo === 'buscando_reemplazo') setViaje((v) => (v ? { ...v, estado: datos.estado } : v));
      if (tipo === 'acceso_revocado') setViaje((v) => (v ? { ...v, estado: 'reasignado' } : v));
    });
  }, [viaje?.id, libre, token]);

  const cambiarDisponibilidad = () => ejecutar(async () => {
    const r = await pedir('/choferes/me/disponibilidad', { metodo: 'PUT', token, cuerpo: { disponible: !disponible } });
    setDisponible(r.disponible);
  });

  const aceptar = (oferta) => ejecutar(async () => {
    const r = await pedir(`/ofertas/${oferta.id}/aceptar`, { metodo: 'POST', token });
    setOfertas([]);
    // Donde buscar y donde dejar al pasajero: lo trae GET /viajes/:id.
    const detalle = await pedir(`/viajes/${r.viajeId}`, { token });
    setViaje({ id: r.viajeId, estado: r.estado, origen: detalle.origen, destino: detalle.destino });
  });

  const rechazar = (oferta) => ejecutar(async () => {
    await pedir(`/ofertas/${oferta.id}/rechazar`, { metodo: 'POST', token });
    setOfertas((lista) => lista.filter((o) => o.id !== oferta.id));
  });

  const avanzar = (ruta) => ejecutar(async () => {
    const r = await pedir(`/viajes/${viaje.id}/${ruta}`, { metodo: 'POST', token });
    setViaje((v) => ({ ...v, estado: r.estado, tarifaFinalCentavos: r.tarifaFinalCentavos }));
  });

  const [motivo, setMotivo] = useState('');
  const cancelar = () => ejecutar(async () => {
    await pedir(`/viajes/${viaje.id}/rechazar-continuar`, { metodo: 'POST', token, cuerpo: { motivo: motivo.trim() } });
    setMotivo('');
    setViaje(v => v?.id === viaje.id && v.estado !== 'reasignado' ? { ...v, estado: 'solicitado' } : v);
  });

  const siguiente = viaje && SIGUIENTE[viaje.estado];
  // En el mapa: el viaje activo o, si esta libre, la primera oferta.
  const enViaje = viaje && !libre && viaje.estado !== 'reasignado';
  const enMapa = enViaje ? viaje : ofertas[0] ?? null;
  const indicacion = !enViaje || viaje.estado === 'solicitado' ? null
    : viaje.estado === 'en_curso' ? 'Llevá al pasajero a B (destino).'
      : 'Buscá al pasajero en A (origen).';

  return (
    <section className="columnas">
      <div className="tarjeta principal">
        <h2>Disponibilidad</h2>
        <button data-testid="toggle-disponible" className={disponible ? 'peligro' : ''} disabled={!disponible && !posicionVista} onClick={cambiarDisponibilidad}>
          {disponible ? 'Dejar de estar disponible' : 'Estar disponible'}
        </button>
        <p className="tenue" data-testid="envios-ubicacion">
          {disponible ? `Disponible · ${envios} ubicaciones enviadas` : 'No disponible'}
        </p>
        <p className="tenue ayuda">
          {enViaje ? indicacion : ofertas[0] ? 'A: dónde buscar al pasajero · B: dónde dejarlo.' : 'Marcá tu ubicación en el mapa para recibir ofertas cercanas.'}
        </p>
        <Mapa
          testid="mapa-chofer"
          chofer={posicionVista}
          origen={enMapa?.origen ?? null}
          destino={enMapa?.destino ?? null}
          etiquetaOrigen="Buscar al pasajero"
          etiquetaDestino="Dejar al pasajero"
          editable
          alHacerClick={(punto) => {
            posicion.current = punto;
            setPosicionVista(punto);
          }}
        />
      </div>

      <div className="tarjeta">
        <h2>Ofertas</h2>
        {!libre && <p className="tenue">Las próximas ofertas aparecen cuando termines este viaje.</p>}
        {libre && ofertas.length === 0 && <p className="tenue">{disponible ? 'Esperando ofertas…' : 'Ponete disponible para recibir ofertas.'}</p>}
        <ul className="lista">
          {ofertas.map((oferta) => (
            <li key={oferta.id} data-testid="oferta-item">
              <span className="detalle-oferta">
                {oferta.origen ? (
                  <>
                    <span data-testid="oferta-retiro">Pasajero a {formatearDistancia(distanciaMetros(posicionVista, oferta.origen))} de vos</span>
                    <span className="tenue">
                      Viaje de {formatearDistancia(distanciaMetros(oferta.origen, oferta.destino))} · {formatearPesos(oferta.tarifaEstimadaCentavos)}
                      {' '}· vence {new Date(oferta.expiraEn).toLocaleTimeString('es-AR')}
                    </span>
                  </>
                ) : (
                  <span>Viaje nuevo · vence {new Date(oferta.expiraEn).toLocaleTimeString('es-AR')}</span>
                )}
              </span>
              <span className="acciones">
                <button data-testid="btn-aceptar" onClick={() => aceptar(oferta)}>Aceptar</button>
                <button data-testid="btn-rechazar" className="secundario" onClick={() => rechazar(oferta)}>Rechazar</button>
              </span>
            </li>
          ))}
        </ul>
      </div>

      <div className="tarjeta ancha">
        <h2>Viaje actual</h2>
        {!viaje && <p className="tenue">Sin viaje asignado.</p>}
        {viaje && (
          <>
            <p className={`estado estado-${viaje.estado}`} data-testid="estado-viaje-chofer" data-estado={viaje.estado}>
              {ESTADOS_CHOFER[viaje.estado] ?? viaje.estado}
            </p>
            {indicacion && <p data-testid="indicacion-chofer">{indicacion}</p>}
            <div className="acciones">
              {viaje.estado === 'solicitado' && disponible && inicioInactividad !== null && ultimoEnvio >= inicioInactividad && (
                <button onClick={() => avanzar('retomar')}>Puedo continuar</button>
              )}
              {siguiente && (
                <button data-testid={siguiente.testid} onClick={() => avanzar(siguiente.ruta)}>{siguiente.texto}</button>
              )}
              {(viaje.estado === 'asignado' || viaje.estado === 'chofer_en_camino') && (
                <details><summary>Soltar este viaje</summary><label>Motivo<input value={motivo} maxLength={500} onChange={e => setMotivo(e.target.value)} /></label>
                <button data-testid="btn-cancelar-chofer" disabled={motivo.trim().length < 3} className="peligro" onClick={cancelar}>Avisar que no puedo continuar</button></details>
              )}
            </div>
            {viaje.estado === 'finalizado' && (
              <p>Tarifa final: <strong data-testid="tarifa-final-chofer">{formatearPesos(viaje.tarifaFinalCentavos)}</strong></p>
            )}
          </>
        )}
        {error && <p className="error" role="alert">{error}</p>}
      </div>
    </section>
  );
}
