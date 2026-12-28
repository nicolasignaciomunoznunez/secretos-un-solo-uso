/**
 * Cupo de bytes por clave (la IP) en una ventana de tiempo. Vive en memoria: las IP no se guardan.
 * Se reserva antes de escribir y se devuelve si no se guardó, así las solicitudes simultáneas no lo pasan.
 */
export function createByteQuota({ limit, windowMs, now = Date.now }) {
  // Todas las ventanas duran lo mismo, así que el orden de inserción es también el de vencimiento.
  const usage = new Map();

  function dropExpired() {
    for (const [key, { resetAt }] of usage) {
      if (resetAt > now()) break;
      usage.delete(key);
    }
  }

  /** Devuelve una función que libera lo reservado, o null si no cabe en el cupo. */
  return function reserve(key, bytes) {
    dropExpired();
    const entry = usage.get(key) ?? { used: 0, resetAt: now() + windowMs };
    if (entry.used + bytes > limit) return null;
    entry.used += bytes;
    usage.set(key, entry);
    return () => { entry.used -= bytes; };
  };
}
