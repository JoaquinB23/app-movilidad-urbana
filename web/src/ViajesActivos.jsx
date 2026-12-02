import { useCallback, useEffect, useState } from 'react';
import { ETIQUETAS_ESTADO, pedir } from './api.js';

export default function ViajesActivos({ token }) {
  const [viajes, setViajes] = useState(null);
  const [error, setError] = useState('');
  const [cargando, setCargando] = useState(false);
  const actualizar = useCallback(async () => {
    setCargando(true);
    try {
      const datos = await pedir('/operador/viajes', { token });
      setViajes(datos.viajes);
      setError('');
    } catch (err) { setError(err.message); }
    finally { setCargando(false); }
  }, [token]);
  useEffect(() => { actualizar(); }, [actualizar]);
  return <section className="tarjeta">
    <div className="cabecera-lista"><h2>Viajes activos</h2>
      <button className="secundario" onClick={actualizar} disabled={cargando}>Actualizar</button></div>
    {error && <p role="alert" className="error">{error}</p>}
    {cargando && <p role="status">Cargando viajes…</p>}
    {viajes?.length === 0 && <p className="tenue">No hay viajes activos.</p>}
    <ul className="lista">{viajes?.map(v => <li key={v.id}>
      <span>{new Date(v.creadoEn).toLocaleString('es-AR')}</span><strong>{ETIQUETAS_ESTADO[v.estado]}</strong>
      <span>{v.origen.lat}, {v.origen.lng} → {v.destino.lat}, {v.destino.lng}</span>
    </li>)}</ul>
  </section>;
}
