import { afterAll, beforeAll, expect, it } from 'vitest';
import { startApp } from './helpers.js';

let t;
beforeAll(async () => { t = await startApp({ CREATE_RATE_LIMIT: '6', MAX_STORED_MB: '0.001' }); });
afterAll(() => t?.stop());

it('se niega a guardar más allá del espacio y lo recupera al leer', async () => {
  // Cada secreto corto ocupa 284 bytes; en 1.048 caben tres.
  const secrets = [await t.createSecret(), await t.createSecret(), await t.createSecret()];
  await expect(t.createSecret()).rejects.toThrow('503');
  await t.openSecret(secrets[0].linkKey);
  await t.createSecret();
});

it('limita cuántos secretos crea una misma IP', async () => {
  await t.http.post('/api/secrets').send({}).expect(400);
  const res = await t.http.post('/api/secrets').send({}).expect(429);
  expect(res.body.error.code).toBe('rate_limited');
});
