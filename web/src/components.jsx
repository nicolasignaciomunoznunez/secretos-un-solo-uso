import { useEffect, useId, useRef, useState } from 'react';

/** Carta dentro de un sobre abierto. `pocket` es lo que va en el frente del sobre. */
export function Letter({ title, pocket, children }) {
  const heading = useRef(null);
  useEffect(() => {
    document.title = `${title} · Secretos de un solo uso`;
    // Al cambiar de paso, el foco va al título: se lee en voz alta y la carta queda a la vista.
    if (!heading.current.closest('.envelope').contains(document.activeElement)) heading.current.focus();
  }, [title]);
  return (
    <div className="envelope">
      <section className="letter">
        <h1 ref={heading} tabIndex="-1">{title}</h1>
        {children}
      </section>
      <div className="pocket">{pocket}</div>
    </div>
  );
}

export function Field({ label, hint, children }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children({ id, 'aria-describedby': hint ? `${id}-hint` : undefined })}
      {hint && <small id={`${id}-hint`}>{hint}</small>}
    </div>
  );
}

export const ErrorNotice = ({ error }) => error && <p className="notice" role="alert">{error.message}</p>;

export const Loading = () => <p role="status">Cargando…</p>;

export function CopyButton({ value, children = 'Copiar', ...props }) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!result) return undefined;
    const timer = setTimeout(() => setResult(null), 2500);
    return () => clearTimeout(timer);
  }, [result]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setResult('Copiado');
    } catch {
      setResult('Cópialo a mano');
    }
  }
  return <button type="button" onClick={copy} {...props}><span aria-live="polite">{result ?? children}</span></button>;
}
