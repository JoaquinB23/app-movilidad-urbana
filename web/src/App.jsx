import { useState } from 'react';

import { pedir } from './api.js';
import Pasajero from './Pasajero.jsx';
import ViajesActivos from './ViajesActivos.jsx';
import Desarrollador from './Desarrollador.jsx';
import Chofer from './Chofer.jsx';

// La sesion vive en sessionStorage: cada pestana es una sesion distinta, asi
// se puede probar pasajero y chofer a la vez en el mismo navegador.
function leerSesion() {
  try {
    return JSON.parse(sessionStorage.getItem('sesion') ?? 'null');
  } catch {
    return null;
  }
}

function Login({ alEntrar }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(null);
  const [enviando, setEnviando] = useState(false);

  async function entrar(evento) {
    evento.preventDefault();
    setEnviando(true);
    setError(null);
    try {
      const { token, usuario } = await pedir('/auth/login', { metodo: 'POST', cuerpo: { email, password } });
      alEntrar({ token, usuario });
    } catch (err) {
      setError(err.status === 429 ? 'Demasiados intentos. Volvé a probar en un momento.'
        : err.status === 401 ? 'Email o contraseña incorrectos.' : 'No se pudo iniciar sesión. Probá de nuevo.');
    } finally {
      setEnviando(false);
    }
  }

  return (
    <form className="tarjeta login" onSubmit={entrar}>
      <div className="marca"><i aria-hidden="true" />Movilidad urbana</div>
      <h1>Iniciar sesión</h1>
      <label>
        Email
        <input data-testid="login-email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
      </label>
      <label>
        Contraseña
        <input data-testid="login-password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
      </label>
      <button data-testid="login-entrar" type="submit" disabled={enviando}>{enviando ? 'Entrando…' : 'Entrar'}</button>
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  );
}

export default function App() {
  const [sesion, setSesion] = useState(leerSesion);

  const [vista, setVista] = useState('activos');

  function entrar(nueva) {
    sessionStorage.setItem('sesion', JSON.stringify(nueva));
    setVista('activos');
    setSesion(nueva);
  }

  function salir() {
    sessionStorage.removeItem('sesion');
    setSesion(null);
  }

  if (!sesion) return <main className="acceso"><Login alEntrar={entrar} /></main>;

  const { usuario, token } = sesion;
  return (
    <main>
      <header className="barra">
        <div className="marca"><i aria-hidden="true" />Movilidad urbana</div>
        <span className="cuenta">
          {usuario.nombre} · <strong data-testid="rol">{usuario.rol}</strong>
        </span>
        <button className="secundario" onClick={salir}>Salir</button>
      </header>
      {usuario.rol === 'pasajero' && <Pasajero token={token} />}
      {usuario.rol === 'chofer' && <Chofer token={token} usuario={usuario} />}
      {usuario.rol === 'administrador' && <>
        <nav aria-label="Administración">
          <button aria-pressed={vista === 'activos'} onClick={() => setVista('activos')}>Viajes activos</button>
          <button aria-pressed={vista === 'desarrollador'} onClick={() => setVista('desarrollador')}>Desarrollador</button>
        </nav>
        {vista === 'desarrollador' ? <Desarrollador token={token} /> : <ViajesActivos token={token} />}
      </>}
      {usuario.rol === 'operador' && <ViajesActivos token={token} />}
    </main>
  );
}
