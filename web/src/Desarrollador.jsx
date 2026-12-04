import { useEffect, useState } from 'react';
import { pedir } from './api.js';

const nombres = {
  tiempo_limite_oferta_s: 'Vigencia de la oferta (s)', umbral_reasignacion_s: 'Tiempo sin ubicación antes de buscar otro chofer (segundos)',
  tiempo_busqueda_s: 'Duración de la búsqueda de chofer o reemplazo (s)', radio_busqueda_m: 'Radio de búsqueda (m)',
  max_candidatos: 'Máximo de candidatos', distancia_maxima_m: 'Distancia máxima del viaje (m)',
  tarifa_minima_centavos: 'Tarifa mínima (pesos)',
};

export default function Desarrollador({ token }) {
  const [valores, setValores] = useState(null);
  const [original, setOriginal] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const [mensaje, setMensaje] = useState('');
  useEffect(() => {
    let activo = true;
    pedir('/admin/parametros', { token }).then(datos => {
      if (activo) { const visibles = { ...datos, tarifa_minima_centavos: datos.tarifa_minima_centavos / 100 }; setValores(visibles); setOriginal(visibles); }
    }).catch(error => { if (activo) setMensaje(error.message); });
    return () => { activo = false; };
  }, [token]);
  async function guardar(reset) {
    setOcupado(true);
    setMensaje('');
    try {
      const cambios = Object.fromEntries(Object.entries(valores).filter(([k,v]) => Number(v) !== original[k])
        .map(([k,v]) => [k, k === 'tarifa_minima_centavos' ? Math.round(Number(v) * 100) : Number(v)]));
      const datos = reset
        ? await pedir('/admin/parametros/restablecer', { metodo: 'POST', token })
        : await pedir('/admin/parametros', { metodo: 'PUT', token, cuerpo: cambios });
      const guardados = { ...original, ...datos };
      if ('tarifa_minima_centavos' in datos) guardados.tarifa_minima_centavos = datos.tarifa_minima_centavos / 100;
      setOriginal(guardados); setValores(guardados);
      setMensaje(reset ? 'Valores predeterminados restablecidos.' : 'Cambios guardados.');
    } catch (err) { setMensaje(err.message); }
    finally { setOcupado(false); }
  }
  return <section className="tarjeta"><h2>Parámetros de la aplicación</h2>
    <p className="tenue">Los cambios se aplican a las próximas operaciones del servidor.</p>
    {valores && <form onSubmit={e => { e.preventDefault(); guardar(false); }}>
      <fieldset className="parametros" disabled={ocupado}>
        {Object.entries(nombres).filter(([k]) => k in valores).map(([k, texto]) =>
          <label key={k}>{texto}<input type="number" step={k === 'tarifa_minima_centavos' ? '0.01' : '1'} min={['tiempo_busqueda_s','tarifa_minima_centavos'].includes(k) ? 0 : 1}
            required value={valores[k]} onChange={e => setValores({ ...valores, [k]: e.target.value })} />
            {k === 'tiempo_busqueda_s' && <small className="tenue">Para un relevo, el plazo empieza al buscar reemplazo. Con 0 se ofrecen los candidatos disponibles y la búsqueda termina cuando se agotan.</small>}
          </label>)}
      </fieldset>
      <div className="acciones"><button disabled={ocupado || !Object.keys(original).some(k => original[k] !== Number(valores[k]))}>Guardar cambios</button>
        <button type="button" className="secundario" disabled={ocupado} onClick={() => guardar(true)}>Restablecer valores predeterminados</button></div>
    </form>}<p role="status">{mensaje || (!valores ? 'Cargando parámetros…' : '')}</p></section>;
}
