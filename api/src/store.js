import { createHash, timingSafeEqual } from 'node:crypto';

export const MAX_ATTEMPTS = 5;
/** Días que se conserva el estado de un secreto cerrado, ya sin su contenido. */
export const RETENTION_DAYS = 7;

const NOW = 'UTC_TIMESTAMP(3)';
const PURGE_BATCH = 500;
const sha256 = (bytes) => createHash('sha256').update(bytes).digest();

/** Un secreto vencido se informa como tal aunque la limpieza periódica todavía no lo haya borrado. */
const STATE = `IF(state = 'pending' AND expires_at <= ${NOW}, 'expired', state) AS state`;

export function createStore({ db, maxStoredBytes }) {
  return { create, find, open, findByReceipt, revoke, purge };

  /** Devuelve 'created', 'full' o 'duplicate'. */
  async function create({ id, accessHash, receiptHash, ciphertext, hasPassphrase, ttlSeconds }) {
    // Dos solicitudes simultáneas podrían pasarse del tope por un secreto; basta para proteger el disco.
    const { used } = await db.one("SELECT COALESCE(SUM(ciphertext_bytes), 0) AS used FROM secrets WHERE state = 'pending'");
    if (Number(used) + ciphertext.length > maxStoredBytes) return 'full';
    try {
      await db.run(
        `INSERT INTO secrets (id, access_hash, receipt_hash, ciphertext, ciphertext_bytes, has_passphrase, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ${NOW}, ${NOW} + INTERVAL ? SECOND)`,
        [id, accessHash, receiptHash, ciphertext, ciphertext.length, hasPassphrase, ttlSeconds],
      );
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') return 'duplicate';
      throw error;
    }
    return 'created';
  }

  function find(id) {
    return db.one(`SELECT ${STATE}, has_passphrase, failed_attempts, expires_at, closed_at FROM secrets WHERE id = ?`, [id]);
  }

  /**
   * Entrega el contenido y lo borra en la misma transacción. FOR UPDATE hace esperar a una segunda
   * lectura simultánea, que al continuar ya lo encuentra abierto: solo una puede recibirlo.
   */
  function open(id, access) {
    return db.transaction(async (tx) => {
      const secret = await tx.one(
        `SELECT ${STATE}, access_hash, ciphertext, failed_attempts, closed_at FROM secrets WHERE id = ? FOR UPDATE`,
        [id],
      );
      if (!secret) return { result: 'missing' };
      if (secret.state !== 'pending') return { result: secret.state, closedAt: secret.closed_at };

      if (timingSafeEqual(secret.access_hash, sha256(access))) {
        await close(tx, 'opened', 'id = ?', [id]);
        return { result: 'delivered', ciphertext: secret.ciphertext };
      }

      const attempts = secret.failed_attempts + 1;
      await tx.run('UPDATE secrets SET failed_attempts = ? WHERE id = ?', [attempts, id]);
      if (attempts < MAX_ATTEMPTS) return { result: 'denied', attemptsLeft: MAX_ATTEMPTS - attempts };
      await close(tx, 'locked', 'id = ?', [id]);
      return { result: 'locked' };
    });
  }

  function findByReceipt(receipt) {
    return db.one(
      `SELECT ${STATE}, has_passphrase, failed_attempts, created_at, expires_at, closed_at
       FROM secrets WHERE receipt_hash = ?`,
      [sha256(receipt)],
    );
  }

  /** Destruye un secreto pendiente. Devuelve false si ya no lo estaba. */
  async function revoke(receipt) {
    const { affectedRows } = await close(db, 'revoked', `receipt_hash = ? AND expires_at > ${NOW}`, [sha256(receipt)]);
    return affectedRows === 1;
  }

  /** Borra el contenido vencido y, pasado el plazo, la fila completa. Puede correr en varias instancias. */
  async function purge() {
    const { affectedRows: expired } = await db.run(
      `UPDATE secrets SET state = 'expired', ciphertext = NULL, ciphertext_bytes = 0, closed_at = expires_at
       WHERE state = 'pending' AND expires_at <= ${NOW} LIMIT ${PURGE_BATCH}`,
    );
    const { affectedRows: deleted } = await db.run(
      `DELETE FROM secrets WHERE closed_at < ${NOW} - INTERVAL ${RETENTION_DAYS} DAY LIMIT ${PURGE_BATCH}`,
    );
    return { expired, deleted, more: expired === PURGE_BATCH || deleted === PURGE_BATCH };
  }
}

const close = (executor, state, condition, params) =>
  executor.run(
    `UPDATE secrets SET state = ?, ciphertext = NULL, ciphertext_bytes = 0, closed_at = ${NOW}
     WHERE state = 'pending' AND ${condition}`,
    [state, ...params],
  );
