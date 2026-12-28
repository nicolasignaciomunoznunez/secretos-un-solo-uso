import { expect, it } from 'vitest';
import { createByteQuota } from '../src/lib/byte-quota.js';

it('separa las claves, devuelve lo liberado y se renueva al terminar la ventana', () => {
  let time = 0;
  const reserve = createByteQuota({ limit: 100, windowMs: 1000, now: () => time });
  const release = reserve('a', 60);
  expect(release).toBeTypeOf('function');
  expect(reserve('a', 41)).toBeNull();
  expect(reserve('b', 100)).not.toBeNull();
  release();
  expect(reserve('a', 100)).not.toBeNull();
  time = 999;
  expect(reserve('a', 1)).toBeNull();
  time = 1000;
  expect(reserve('a', 100)).not.toBeNull();
});
