import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  createReceipt, fromBase64Url, locateSecret, paddedLength, prepareOpen, sealSecret, toBase64Url,
} from '../src/index.js';

const text = (value) => ({ type: 'text', text: value });
const hash = (value) => createHash('sha256').update(Buffer.from(value, 'base64url')).digest('base64url');

async function open(sealed, passphrase) {
  const opening = await prepareOpen(sealed.linkKey, passphrase);
  return opening.decrypt(sealed.ciphertext);
}

describe('cifrado', () => {
  it.each(['', 'clave: ñandú 🔑\n', '\uFEFFcon BOM', 'x'.repeat(100_000)])('recupera el texto exacto (%#)', async (value) => {
    expect(await open(await sealSecret(text(value)))).toEqual(text(value));
  });

  it('recupera un archivo con su nombre y sus bytes', async () => {
    const bytes = crypto.getRandomValues(new Uint8Array(50_001));
    const file = { type: 'file', name: 'certificado año 2026.p12', bytes };
    expect(await open(await sealSecret(file))).toEqual(file);
  });

  it('el id y la prueba de acceso coinciden entre quien crea y quien abre', async () => {
    const sealed = await sealSecret(text('a'), 'frase');
    const opening = await prepareOpen(sealed.linkKey, 'frase');
    expect(opening.id).toBe(sealed.id);
    expect(await locateSecret(sealed.linkKey)).toBe(sealed.id);
    expect(hash(opening.access)).toBe(sealed.accessHash);
  });

  it('una contraseña equivocada cambia la prueba de acceso y no descifra', async () => {
    const sealed = await sealSecret(text('a'), 'correcta');
    for (const wrong of ['Correcta', undefined]) {
      const opening = await prepareOpen(sealed.linkKey, wrong);
      expect(opening.id).toBe(sealed.id);
      expect(hash(opening.access)).not.toBe(sealed.accessHash);
      await expect(opening.decrypt(sealed.ciphertext)).rejects.toThrow('alterado');
    }
  });

  it('acepta la misma contraseña escrita con otra forma Unicode', async () => {
    const sealed = await sealSecret(text('a'), 'camión'.normalize('NFC'));
    expect(await open(sealed, 'camión'.normalize('NFD'))).toEqual(text('a'));
  });

  it('detecta un bit cambiado en cualquier parte', async () => {
    const sealed = await sealSecret(text('a'));
    const opening = await prepareOpen(sealed.linkKey);
    const original = fromBase64Url(sealed.ciphertext);
    for (const position of [0, 12, 100, original.length - 1]) {
      const altered = original.slice();
      altered[position] ^= 1;
      await expect(opening.decrypt(toBase64Url(altered))).rejects.toThrow('alterado');
    }
  });

  it('no repite clave, id ni cifrado para el mismo contenido', async () => {
    const [a, b] = await Promise.all([sealSecret(text('a')), sealSecret(text('a'))]);
    for (const field of ['linkKey', 'id', 'accessHash', 'ciphertext']) expect(a[field]).not.toBe(b[field]);
  });

  it('rechaza enlaces cortados o con otros caracteres', async () => {
    const { linkKey } = await sealSecret(text('a'));
    for (const bad of ['', linkKey.slice(1), `${linkKey}A`, 'á'.repeat(43)]) {
      await expect(locateSecret(bad)).rejects.toThrow('mal copiado');
    }
  });
});

it('el servidor recibe el hash del comprobante, no el comprobante', async () => {
  const { receipt, receiptHash } = await createReceipt();
  expect(hash(receipt)).toBe(receiptHash);
});

describe('relleno', () => {
  it('secretos cortos de distinto largo ocupan lo mismo', async () => {
    const [pin, password] = await Promise.all([sealSecret(text('1234')), sealSecret(text('una clave bastante más larga'))]);
    expect(pin.ciphertext.length).toBe(password.ciphertext.length);
  });

  it('nunca recorta y agrega como máximo un 12 %', () => {
    for (let length = 257; length < 2_000_000; length = Math.ceil(length * 1.01)) {
      const padded = paddedLength(length);
      expect(padded).toBeGreaterThanOrEqual(length);
      expect(padded / length).toBeLessThan(1.12);
    }
  });
});
