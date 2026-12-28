import express from 'express';
import { MAX_CIPHERTEXT_BYTES, MIN_CIPHERTEXT_BYTES } from '@sus/crypto';
import { ipKeyGenerator } from 'express-rate-limit';
import { z } from 'zod';
import { createByteQuota } from './lib/byte-quota.js';
import { HttpError, notFound } from './lib/errors.js';
import { limiter } from './middleware/security.js';
import { validate } from './middleware/validate.js';
import { MAX_ATTEMPTS } from './store.js';

const HOUR = 3600;
const TTL_SECONDS = [HOUR, 24 * HOUR, 7 * 24 * HOUR];

const bytes = (min, max = min) =>
  z
    .string()
    .regex(/^[\w-]+$/, 'debe venir en base64url')
    .transform((v) => Buffer.from(v, 'base64url'))
    .refine((v) => v.length >= min && v.length <= max, 'tiene un largo no permitido');

const idParams = z.strictObject({ id: bytes(16) });
const openBody = z.strictObject({ access: bytes(32) });
const createBody = z.strictObject({
  id: bytes(16),
  accessHash: bytes(32),
  receiptHash: bytes(32),
  ciphertext: bytes(MIN_CIPHERTEXT_BYTES, MAX_CIPHERTEXT_BYTES),
  hasPassphrase: z.boolean(),
  ttlSeconds: z.literal(TTL_SECONDS),
});

const GONE = {
  opened: 'Este secreto ya fue leído',
  expired: 'Este secreto venció sin ser leído',
  locked: 'Este secreto se destruyó por exceso de contraseñas incorrectas',
  revoked: 'Quien creó este secreto lo destruyó',
};
const gone = (state, closedAt) => new HttpError(410, state, GONE[state], { closedAt });

export function secretsRouter({ store, config }) {
  const router = express.Router();
  const reserveBytes = createByteQuota({ limit: config.maxBytesPerIp, windowMs: 24 * HOUR * 1000 });

  router.post(
    '/',
    limiter(config.createRateLimit, 10 * 60_000),
    // base64 ocupa 4/3 del original; el resto del cuerpo cabe de sobra en 1 KB.
    express.json({ limit: Math.ceil(MAX_CIPHERTEXT_BYTES / 3) * 4 + 1024 }),
    validate({ body: createBody }),
    async (req, res) => {
      // En IPv6 la clave es la subred: una sola persona suele tener millones de direcciones.
      const release = reserveBytes(ipKeyGenerator(req.ip), req.valid.body.ciphertext.length);
      if (!release) throw new HttpError(429, 'quota', 'Alcanzaste el máximo de datos por día. Intenta mañana.');
      let result;
      try {
        result = await store.create(req.valid.body);
      } finally {
        if (result !== 'created') release();
      }
      if (result === 'full') throw new HttpError(503, 'full', 'No queda espacio para más secretos. Intenta más tarde.');
      if (result === 'duplicate') throw new HttpError(409, 'duplicate', 'Este secreto ya fue enviado');
      res.status(201).end();
    },
  );

  // Consultar no destruye: así la vista previa de un chat o un antivirus no gastan el enlace.
  router.get('/:id', validate({ params: idParams }), async (req, res) => {
    const secret = await store.find(req.valid.params.id);
    if (!secret) throw notFound('Este secreto no existe o se borró hace tiempo');
    if (secret.state !== 'pending') throw gone(secret.state, secret.closed_at);
    res.json({
      hasPassphrase: Boolean(secret.has_passphrase),
      attemptsLeft: MAX_ATTEMPTS - secret.failed_attempts,
      expiresAt: secret.expires_at,
    });
  });

  router.post(
    '/:id/open',
    express.json({ limit: '1kb' }),
    validate({ params: idParams, body: openBody }),
    async (req, res) => {
      const { result, ciphertext, attemptsLeft, closedAt } = await store.open(req.valid.params.id, req.valid.body.access);
      if (result === 'missing') throw notFound('Este secreto no existe o se borró hace tiempo');
      if (result === 'denied') throw new HttpError(403, 'denied', 'La contraseña no es correcta', { attemptsLeft });
      if (result !== 'delivered') throw gone(result, closedAt);
      res.json({ ciphertext: ciphertext.toString('base64url') });
    },
  );

  return router;
}

/** El comprobante viaja en una cabecera y no en la URL, para que no quede en registros. */
export function receiptRouter({ store }) {
  const router = express.Router();

  router.use((req, _res, next) => {
    const token = /^Bearer ([\w-]{43})$/.exec(req.get('authorization') ?? '')?.[1];
    if (!token) throw new HttpError(401, 'unauthorized', 'Falta el comprobante o no es válido');
    req.receipt = Buffer.from(token, 'base64url');
    next();
  });

  router.get('/', async (req, res) => {
    const secret = await store.findByReceipt(req.receipt);
    if (!secret) throw notFound('No hay un secreto con este comprobante o se borró hace tiempo');
    res.json({
      state: secret.state,
      hasPassphrase: Boolean(secret.has_passphrase),
      failedAttempts: secret.failed_attempts,
      createdAt: secret.created_at,
      expiresAt: secret.expires_at,
      closedAt: secret.closed_at,
    });
  });

  router.delete('/', async (req, res) => {
    if (!(await store.revoke(req.receipt))) {
      throw new HttpError(409, 'not_pending', 'Este secreto ya no estaba disponible');
    }
    res.status(204).end();
  });

  return router;
}
