import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { ErrorNotice, Letter, Loading } from '../components.jsx';
import { findReceipt, revokeSecret } from '../lib/api.js';
import { formatDate } from '../lib/format.js';

const REFRESH_MS = 15_000;
const TITLES = {
  pending: 'Todavía no lo leen',
  opened: 'Ya lo leyeron',
  expired: 'Venció sin que lo leyeran',
  locked: 'Se destruyó por contraseñas incorrectas',
  revoked: 'Lo destruiste antes de que lo leyeran',
};

export function ReceiptPage({ receipt }) {
  const [secret, setSecret] = useState(null);
  const [error, setError] = useState(null);
  const [version, setVersion] = useState(0);
  const isPending = !secret || secret.state === 'pending';

  useEffect(() => {
    if (!isPending) return undefined;
    let active = true;
    const load = () => findReceipt(receipt).then(
      (data) => { if (active) { setSecret(data); setError(null); } },
      (e) => active && setError(e),
    );
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => { active = false; clearInterval(timer); };
  }, [receipt, isPending, version]);

  async function revoke() {
    try {
      await revokeSecret(receipt);
    } catch (e) {
      // 409: se leyó o venció justo antes. Al recargar el estado se ve cuál de las dos.
      if (e.status !== 409) return setError(e);
    }
    return setVersion((v) => v + 1);
  }

  if (!secret) {
    return error
      ? <Letter title="No se encontró el secreto" pocket={<Link to="/" className="button">Crear un secreto</Link>}><p>{error.message}.</p></Letter>
      : <Letter title="Buscando el secreto"><Loading /></Letter>;
  }
  return (
    <Letter
      title={TITLES[secret.state]}
      pocket={
        <>
          <ErrorNotice error={error} />
          {isPending
            ? <button type="button" className="primary seal" onClick={revoke}>Destruir ahora</button>
            : <Link to="/" className="button">Crear otro secreto</Link>}
        </>
      }
    >
      <dl>
        <div><dt>Creado</dt><dd>{formatDate(secret.createdAt)}</dd></div>
        {isPending
          ? <div><dt>Vence</dt><dd>{formatDate(secret.expiresAt)}</dd></div>
          : <div><dt>{secret.state === 'opened' ? 'Leído' : 'Destruido'}</dt><dd>{formatDate(secret.closedAt ?? secret.expiresAt)}</dd></div>}
        {secret.hasPassphrase && <div><dt>Contraseñas incorrectas</dt><dd>{secret.failedAttempts} de 5</dd></div>}
      </dl>
      <p className="aside">
        {isPending
          ? 'Esta página se actualiza sola. Desde aquí no se puede leer el secreto.'
          : 'El contenido ya no existe. Este estado se borra a los siete días.'}
      </p>
    </Letter>
  );
}
