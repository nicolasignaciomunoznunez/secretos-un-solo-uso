import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { locateSecret, prepareOpen } from '@sus/crypto';
import { CopyButton, ErrorNotice, Field, Letter, Loading } from '../components.jsx';
import { findSecret, openSecret } from '../lib/api.js';
import { formatBytes, formatDate } from '../lib/format.js';

export function ReadPage({ linkKey }) {
  const [info, setInfo] = useState(null);
  const [content, setContent] = useState(null);
  const [failure, setFailure] = useState(null);

  useEffect(() => {
    let active = true;
    locateSecret(linkKey).then(findSecret).then(
      (data) => active && setInfo(data),
      (error) => active && setFailure(error),
    );
    return () => { active = false; };
  }, [linkKey]);

  function onOpened(opened) {
    // La clave ya no sirve; se saca de la barra de direcciones y del historial.
    history.replaceState(history.state, '', '/s');
    setContent(opened);
  }

  if (content) return <Opened content={content} />;
  if (failure) return <Unavailable error={failure} />;
  if (!info) return <Letter title="Buscando el secreto"><Loading /></Letter>;
  return <Sealed linkKey={linkKey} info={info} onOpened={onOpened} onGone={setFailure} />;
}

function Sealed({ linkKey, info, onOpened, onGone }) {
  const [passphrase, setPassphrase] = useState('');
  const [attemptsLeft, setAttemptsLeft] = useState(info.attemptsLeft);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { id, access, decrypt } = await prepareOpen(linkKey, info.hasPassphrase ? passphrase : '');
      const { ciphertext } = await openSecret(id, access);
      onOpened(await decrypt(ciphertext));
    } catch (e) {
      if (e.status === 404 || e.status === 410) return onGone(e);
      if (e.code === 'denied') setAttemptsLeft(e.details.attemptsLeft);
      // Sin respuesta no se sabe si alcanzó a entregarse: se dice, en vez de invitar a reintentar a ciegas.
      setError(e.status === 0 ? new Error('Se cortó la conexión. Recarga la página para ver si el secreto sigue disponible.') : e);
      setBusy(false);
    }
    return undefined;
  }

  return (
    <form onSubmit={submit}>
      <Letter
        title="Te enviaron un secreto"
        pocket={
          <>
            <ErrorNotice error={error} />
            <button className="primary seal" disabled={busy}>{busy ? 'Abriendo…' : 'Abrir y destruir'}</button>
          </>
        }
      >
        <p>Solo se puede abrir una vez. Ten a mano dónde guardarlo, porque al cerrar esta página no podrás volver a verlo.</p>
        {info.hasPassphrase && (
          <Field label="Contraseña" hint={attemptsLeft === 1 ? 'Queda un intento. Si fallas, el secreto se destruye.' : `Quedan ${attemptsLeft} intentos.`}>
            {(props) => (
              <input {...props} type="password" required autoFocus autoComplete="off" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} />
            )}
          </Field>
        )}
        <p className="aside">Vence el {formatDate(info.expiresAt)}.</p>
      </Letter>
    </form>
  );
}

function Opened({ content }) {
  const isFile = content.type === 'file';
  return (
    <Letter
      title={isFile ? 'Este es tu archivo' : 'Este es el secreto'}
      pocket={isFile ? <Download file={content} /> : <CopyButton value={content.text} className="primary">Copiar secreto</CopyButton>}
    >
      {isFile
        ? <p><strong className="filename">{content.name}</strong> ({formatBytes(content.bytes.length)})</p>
        : <pre tabIndex="0" aria-label="Contenido del secreto">{content.text}</pre>}
      <p className="aside">Ya se borró del servidor. Esta es la única copia: guárdala antes de salir.</p>
    </Letter>
  );
}

function Download({ file }) {
  function save() {
    // Tipo genérico: un HTML o SVG malicioso se descarga, nunca se ejecuta en este sitio.
    const url = URL.createObjectURL(new Blob([file.bytes], { type: 'application/octet-stream' }));
    Object.assign(document.createElement('a'), { href: url, download: file.name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
  return <button type="button" className="primary" onClick={save}>Descargar archivo</button>;
}

function Unavailable({ error }) {
  const when = error.details?.closedAt && formatDate(error.details.closedAt);
  return (
    <Letter title={error.status ? error.message : 'No se pudo abrir'} pocket={<Link to="/" className="button">Crear un secreto</Link>}>
      {!error.status && <p>{error.message}.</p>}
      {error.code === 'opened' && (
        <p>Se abrió el {when}. <strong>Si no fuiste tú, avisa a quien te lo envió</strong>: otra persona lo leyó y hay que cambiar esa clave.</p>
      )}
      {['expired', 'locked', 'revoked', 'not_found'].includes(error.code) && <p>Pide a quien te lo envió que cree uno nuevo.</p>}
    </Letter>
  );
}
