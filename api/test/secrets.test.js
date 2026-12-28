import { MAX_CIPHERTEXT_BYTES, MAX_CONTENT_BYTES, prepareOpen, sealSecret } from '@sus/crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp } from './helpers.js';

let t;
beforeAll(async () => { t = await startApp(); });
afterAll(() => t?.stop());

describe('lectura única', () => {
  it('entrega el secreto una vez y borra el contenido', async () => {
    const secret = await t.createSecret({ text: 'contraseña: ñ&<>"' });
    const { content } = await t.openSecret(secret.linkKey);
    expect(content.text).toBe('contraseña: ñ&<>"');
    expect(await t.row(secret.id)).toMatchObject({ state: 'opened', ciphertext: null, ciphertext_bytes: 0 });

    const second = await t.openSecret(secret.linkKey);
    expect(second.res.status).toBe(410);
    expect(second.res.body.error.code).toBe('opened');
    expect(second.res.body.error.details.closedAt).toBeTruthy();
  });

  it('con muchas lecturas simultáneas, solo una lo recibe', async () => {
    // Varias rondas y las pruebas de acceso ya calculadas, para que las lecturas de verdad se crucen.
    for (let round = 0; round < 10; round++) {
      const { linkKey, id } = await t.createSecret();
      const { access } = await prepareOpen(linkKey);
      const results = await Promise.all(
        Array.from({ length: 10 }, () => t.store.open(Buffer.from(id, 'base64url'), Buffer.from(access, 'base64url'))),
      );
      expect(results.filter((r) => r.result === 'delivered')).toHaveLength(1);
      expect(results.filter((r) => r.result === 'opened')).toHaveLength(9);
    }
  });

  it('consultar el enlace no lo gasta', async () => {
    const { id, linkKey } = await t.createSecret();
    for (let i = 0; i < 3; i++) {
      const res = await t.http.get(`/api/secrets/${id}`).expect(200);
      expect(res.body).toMatchObject({ hasPassphrase: false, attemptsLeft: 5 });
      expect(res.headers['cache-control']).toBe('no-store');
    }
    expect((await t.openSecret(linkKey)).res.status).toBe(200);
  });
});

describe('contraseña', () => {
  it('un error no destruye el secreto e informa cuántos intentos quedan', async () => {
    const { linkKey } = await t.createSecret({ text: 'hola', passphrase: 'correcta' });
    const wrong = await t.openSecret(linkKey, 'otra');
    expect(wrong.res.status).toBe(403);
    expect(wrong.res.body.error.details).toEqual({ attemptsLeft: 4 });
    expect((await t.openSecret(linkKey, 'correcta')).content.text).toBe('hola');
  });

  it('al quinto error se destruye, aunque los intentos lleguen juntos', async () => {
    const { linkKey, id, receipt } = await t.createSecret({ passphrase: 'correcta' });
    const results = await Promise.all(['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((p) => t.openSecret(linkKey, p)));
    expect(results.map(({ res }) => res.status).sort()).toEqual([403, 403, 403, 403, 410, 410, 410]);
    expect(await t.row(id)).toMatchObject({ state: 'locked', ciphertext: null, failed_attempts: 5 });
    expect((await t.openSecret(linkKey, 'correcta')).res.status).toBe(410);

    const status = await t.http.get('/api/receipt').auth(receipt, { type: 'bearer' }).expect(200);
    expect(status.body).toMatchObject({ state: 'locked', failedAttempts: 5 });
  });

  it('conocer el id no basta para leer', async () => {
    const { id } = await t.createSecret();
    const access = Buffer.alloc(32).toString('base64url');
    const res = await t.http.post(`/api/secrets/${id}/open`).send({ access }).expect(403);
    expect(res.body.ciphertext).toBeUndefined();
  });
});

describe('vencimiento', () => {
  it('un secreto vencido no se entrega aunque la limpieza no haya corrido', async () => {
    const { id, linkKey, receipt } = await t.createSecret();
    await t.expire(id);
    expect((await t.openSecret(linkKey)).res.body.error.code).toBe('expired');
    const res = await t.http.get(`/api/secrets/${id}`).expect(410);
    expect(res.body.error.code).toBe('expired');
    await t.http.delete('/api/receipt').auth(receipt, { type: 'bearer' }).expect(409);
  });

  it('la limpieza borra el contenido vencido y luego la fila, sin tocar los vigentes', async () => {
    const [old, current] = [await t.createSecret(), await t.createSecret()];
    await t.expire(old.id);
    await t.store.purge();
    expect(await t.row(old.id)).toMatchObject({ state: 'expired', ciphertext: null });

    await t.root.query("UPDATE secrets SET closed_at = UTC_TIMESTAMP(3) - INTERVAL 8 DAY WHERE state = 'expired'");
    await t.store.purge();
    expect(await t.row(old.id)).toBeUndefined();
    await t.http.get(`/api/secrets/${old.id}`).expect(404);
    expect((await t.openSecret(current.linkKey)).res.status).toBe(200);
  });

  it('guarda el plazo pedido', async () => {
    const { id } = await t.createSecret({ ttlSeconds: 86_400 });
    const { created_at: from, expires_at: to } = await t.row(id);
    expect(to - from).toBe(86_400_000);
  });
});

describe('comprobante', () => {
  const as = (request, receipt) => request.auth(receipt, { type: 'bearer' });

  it('muestra si ya fue leído, sin permitir leerlo', async () => {
    const { linkKey, receipt, id } = await t.createSecret();
    const before = await as(t.http.get('/api/receipt'), receipt).expect(200);
    expect(before.body).toMatchObject({ state: 'pending', closedAt: null });
    expect(JSON.stringify(before.body)).not.toContain(id);
    await t.openSecret(linkKey);
    const after = await as(t.http.get('/api/receipt'), receipt).expect(200);
    expect(after.body.state).toBe('opened');
    expect(after.body.closedAt).toBeTruthy();
  });

  it('permite destruirlo antes de que se lea', async () => {
    const { linkKey, receipt, id } = await t.createSecret();
    await as(t.http.delete('/api/receipt'), receipt).expect(204);
    expect(await t.row(id)).toMatchObject({ state: 'revoked', ciphertext: null });
    expect((await t.openSecret(linkKey)).res.body.error.code).toBe('revoked');
    await as(t.http.delete('/api/receipt'), receipt).expect(409);
  });

  it('exige un comprobante válido', async () => {
    await t.http.get('/api/receipt').expect(401);
    await as(t.http.get('/api/receipt'), 'corto').expect(401);
    await as(t.http.get('/api/receipt'), 'A'.repeat(43)).expect(404);
  });
});

describe('lo que el servidor alcanza a ver', () => {
  it('ni la base ni el registro contienen el texto, la clave, la prueba de acceso ni el id', async () => {
    const secret = await t.createSecret({ text: 'TEXTO-SECRETO', passphrase: 'FRASE-SECRETA' });
    const { access } = await prepareOpen(secret.linkKey, 'FRASE-SECRETA');
    const stored = Buffer.concat(Object.values(await t.row(secret.id)).filter(Buffer.isBuffer));
    await t.openSecret(secret.linkKey, 'FRASE-SECRETA');
    await t.http.get('/api/receipt').auth(secret.receipt, { type: 'bearer' });

    for (const value of ['TEXTO-SECRETO', 'FRASE-SECRETA']) expect(stored.includes(value)).toBe(false);
    for (const value of [secret.linkKey, access, secret.receipt]) {
      expect(stored.includes(Buffer.from(value, 'base64url'))).toBe(false);
    }
    const logs = t.logs.join('');
    expect(logs).toContain('/api/secrets/:id/open');
    for (const value of ['TEXTO', 'FRASE', secret.linkKey, access, secret.receipt, secret.id, '127.0.0.1']) {
      expect(logs).not.toContain(value);
    }
  });
});

describe('entradas no válidas', () => {
  const valid = async () => {
    const { linkKey, ...sealed } = await sealSecret({ type: 'text', text: 'a' });
    return { ...sealed, receiptHash: Buffer.alloc(32, sealed.id).toString('base64url'), hasPassphrase: false, ttlSeconds: 3600 };
  };

  it.each([
    ['plazo fuera de la lista', { ttlSeconds: 999_999_999 }],
    ['id corto', { id: 'abc' }],
    ['id que no es texto', { id: { $ne: null } }],
    ['cifrado vacío', { ciphertext: '' }],
    ['cifrado que delata un contenido sin relleno', { ciphertext: 'A'.repeat(40) }],
    ['campo desconocido', { state: 'opened' }],
  ])('rechaza: %s', async (_name, change) => {
    const res = await t.http.post('/api/secrets').send({ ...(await valid()), ...change }).expect(400);
    expect(res.body.error.details.length).toBeGreaterThan(0);
  });

  it('acepta el archivo más grande permitido y rechaza uno mayor', async () => {
    const { linkKey, ...sealed } = await sealSecret({ type: 'file', name: 'x'.repeat(255), bytes: new Uint8Array(MAX_CONTENT_BYTES) });
    await t.http.post('/api/secrets').send({ ...(await valid()), ...sealed }).expect(201);
    const tooBig = Buffer.alloc(MAX_CIPHERTEXT_BYTES + 1).toString('base64url');
    await t.http.post('/api/secrets').send({ ...(await valid()), ciphertext: tooBig }).expect(400);
    await t.http.post('/api/secrets').send({ ...(await valid()), ciphertext: tooBig + tooBig }).expect(413);
  });

  it('no permite reemplazar un secreto existente', async () => {
    const body = await valid();
    await t.http.post('/api/secrets').send(body).expect(201);
    await t.http.post('/api/secrets').send(body).expect(409);
  });

  it('responde 400 a un JSON roto y 404 a una ruta desconocida', async () => {
    await t.http.post('/api/secrets').type('json').send('{"id":').expect(400);
    await t.http.get('/api/nada').expect(404);
  });
});

it('la cuenta de la aplicación no puede cambiar la estructura', async () => {
  await expect(t.db.run('DROP TABLE secrets')).rejects.toMatchObject({ code: 'ER_TABLEACCESS_DENIED_ERROR' });
  await expect(t.db.run('SELECT * FROM schema_migrations')).rejects.toMatchObject({ code: 'ER_TABLEACCESS_DENIED_ERROR' });
});

it('envía las cabeceras que protegen la clave del enlace', async () => {
  const { headers } = await t.http.get('/api/health').expect(200);
  expect(headers['referrer-policy']).toBe('no-referrer');
  expect(headers['content-security-policy']).toContain("default-src 'none'");
  expect(headers['content-security-policy']).toContain("require-trusted-types-for 'script'");
  expect(headers['x-powered-by']).toBeUndefined();
});
