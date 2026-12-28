import { useState } from 'react';
import { Link } from 'react-router';
import { MAX_CONTENT_BYTES, createReceipt, sealSecret } from '@sus/crypto';
import { CopyButton, ErrorNotice, Field, Letter } from '../components.jsx';
import { createSecret } from '../lib/api.js';
import { formatBytes } from '../lib/format.js';

const EXPIRY = [[3600, '1 hora'], [86_400, '1 día'], [604_800, '7 días']];

export function CreatePage() {
  const [created, setCreated] = useState(null);
  return created
    ? <Created {...created} onReset={() => setCreated(null)} />
    : <CreateForm onCreated={setCreated} />;
}

function CreateForm({ onCreated }) {
  const [type, setType] = useState('text');
  const [text, setText] = useState('');
  const [file, setFile] = useState(null);
  const [ttlSeconds, setTtl] = useState(86_400);
  const [passphrase, setPassphrase] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function readContent() {
    if (type === 'text') {
      if (new TextEncoder().encode(text).length > MAX_CONTENT_BYTES) throw new Error('El texto supera 1 MB');
      return { type, text };
    }
    if (file.size > MAX_CONTENT_BYTES) throw new Error(`El archivo pesa ${formatBytes(file.size)} y el máximo es 1 MB`);
    return { type, name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) };
  }

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { linkKey, ...sealed } = await sealSecret(await readContent(), passphrase);
      const { receipt, receiptHash } = await createReceipt();
      const hasPassphrase = passphrase !== '';
      await createSecret({ ...sealed, receiptHash, hasPassphrase, ttlSeconds });
      onCreated({ linkKey, receipt, hasPassphrase, expiry: EXPIRY.find(([value]) => value === ttlSeconds)[1] });
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit}>
      <Letter
        title="Envía un secreto que solo se puede leer una vez"
        pocket={
          <>
            <ErrorNotice error={error} />
            <button className="primary" disabled={busy}>{busy ? 'Cifrando…' : 'Crear enlace'}</button>
            <p>Se cifra aquí, en tu navegador. El servidor no recibe la clave.</p>
          </>
        }
      >
        <fieldset className="tabs">
          <legend className="sr-only">Qué quieres enviar</legend>
          {[['text', 'Texto'], ['file', 'Archivo']].map(([value, label]) => (
            <label key={value}>
              <input type="radio" name="type" checked={type === value} onChange={() => setType(value)} />
              <span>{label}</span>
            </label>
          ))}
        </fieldset>
        {type === 'text' ? (
          <Field label="Secreto">
            {(props) => (
              <textarea
                {...props} rows="5" required autoComplete="off" spellCheck="false"
                placeholder="Una contraseña, una clave de API, un mensaje…"
                value={text} onChange={(e) => setText(e.target.value)}
              />
            )}
          </Field>
        ) : (
          <Field label="Archivo" hint="Hasta 1 MB. También se cifra el nombre.">
            {(props) => <input {...props} type="file" required onChange={(e) => setFile(e.target.files[0] ?? null)} />}
          </Field>
        )}
        <div className="columns">
          <Field label="Vence en" hint="Si nadie lo lee, se borra.">
            {(props) => (
              <select {...props} value={ttlSeconds} onChange={(e) => setTtl(Number(e.target.value))}>
                {EXPIRY.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            )}
          </Field>
          <Field label="Contraseña (opcional)" hint="Envíala por otro medio, no junto al enlace.">
            {(props) => (
              <input {...props} type="text" autoComplete="off" spellCheck="false" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} />
            )}
          </Field>
        </div>
      </Letter>
    </form>
  );
}

function Created({ linkKey, receipt, hasPassphrase, expiry, onReset }) {
  const link = `${location.origin}/s#${linkKey}`;
  return (
    <Letter
      title="Tu enlace está listo"
      pocket={
        <>
          <CopyButton value={link} className="primary">Copiar enlace</CopyButton>
          <button type="button" className="quiet" onClick={onReset}>Crear otro</button>
        </>
      }
    >
      <p>Se abre una sola vez y vence en {expiry}. No lo abras para probarlo, porque se destruye.</p>
      <Field label="Enlace para enviar">
        {(props) => <input {...props} className="mono" readOnly value={link} onFocus={(e) => e.target.select()} />}
      </Field>
      {hasPassphrase && <p>Quien lo reciba también necesita la contraseña. Tiene cinco intentos.</p>}
      <p className="aside">
        <Link to={`/r#${receipt}`} target="_blank">Seguir este secreto</Link>{' '}
        te muestra si ya lo leyeron y te deja destruirlo antes. Guarda esa página: no hay otra forma de volver a ella.
      </p>
    </Letter>
  );
}
