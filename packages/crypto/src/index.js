/**
 * Cifrado de secretos con WebCrypto. Funciona igual en el navegador y en Node.
 *
 * De la clave del enlace (256 bits al azar) salen, con HKDF, tres valores independientes:
 *   id      ubica el secreto en el servidor
 *   access  demuestra que quien pide el secreto tiene el enlace y la contraseña
 *   key     cifra el contenido con AES-256-GCM; nunca sale del equipo
 *
 * El servidor recibe `id` y el SHA-256 de `access`. Con eso no puede calcular `key`.
 */

const VERSION = 1;
const PASSPHRASE_ITERATIONS = 600_000;
const KEY_BYTES = 32;
const IV_BYTES = 12;
const MIN_PADDED_BYTES = 256;

const encoder = new TextEncoder();
// `fatal` evita mostrar en silencio un texto dañado; `ignoreBOM` conserva el contenido tal cual.
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

export class SecretError extends Error {}

/** Cifra un texto o archivo. Devuelve la clave del enlace y lo que se envía al servidor. */
export async function sealSecret(content, passphrase = '') {
  const linkKey = randomBytes(KEY_BYTES);
  const { id, access, key } = await deriveAll(linkKey, passphrase);
  const iv = randomBytes(IV_BYTES);
  const sealed = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: associatedData(id) },
    key,
    pad(encodeContent(content)),
  );
  return {
    linkKey: toBase64Url(linkKey),
    id: toBase64Url(id),
    accessHash: toBase64Url(await sha256(access)),
    ciphertext: toBase64Url(concat(iv, new Uint8Array(sealed))),
  };
}

/** Calcula el id a partir del enlace. No necesita la contraseña. */
export async function locateSecret(linkKey) {
  return toBase64Url(await deriveBits(parseKey(linkKey), 'id', 16));
}

/** Prepara la apertura: `access` se envía al servidor y `decrypt` descifra lo que responda. */
export async function prepareOpen(linkKey, passphrase = '') {
  const { id, access, key } = await deriveAll(parseKey(linkKey), passphrase);
  return {
    id: toBase64Url(id),
    access: toBase64Url(access),
    async decrypt(ciphertext) {
      const bytes = fromBase64Url(ciphertext);
      let plain;
      try {
        plain = await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: bytes.subarray(0, IV_BYTES), additionalData: associatedData(id) },
          key,
          bytes.subarray(IV_BYTES),
        );
      } catch {
        throw new SecretError('El contenido fue alterado y no se puede descifrar');
      }
      return decodeContent(new Uint8Array(plain));
    },
  };
}

/** Comprobante de quien crea el secreto: permite ver su estado y destruirlo, no leerlo. */
export async function createReceipt() {
  const token = randomBytes(KEY_BYTES);
  return { receipt: toBase64Url(token), receiptHash: toBase64Url(await sha256(token)) };
}

async function deriveAll(linkKey, passphrase) {
  const id = await deriveBits(linkKey, 'id', 16);
  // La contraseña se mezcla con la clave del enlace: quien vea la base no puede probar contraseñas,
  // y quien tenga solo el enlace tiene que probarlas contra el servidor, que cuenta los intentos.
  const material = passphrase ? concat(linkKey, await stretch(passphrase, linkKey)) : linkKey;
  const access = await deriveBits(material, 'access', 32);
  const key = await crypto.subtle.importKey(
    'raw', await deriveBits(material, 'encryption', 32), 'AES-GCM', false, ['encrypt', 'decrypt'],
  );
  return { id, access, key };
}

async function deriveBits(material, purpose, length) {
  const base = await crypto.subtle.importKey('raw', material, 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(), info: encoder.encode(`sus/v${VERSION}/${purpose}`) },
    base,
    length * 8,
  );
  return new Uint8Array(bits);
}

async function stretch(passphrase, linkKey) {
  // Un mismo carácter acentuado puede venir codificado de dos formas según el teclado.
  const base = await crypto.subtle.importKey(
    'raw', encoder.encode(passphrase.normalize('NFC')), 'PBKDF2', false, ['deriveBits'],
  );
  const salt = await deriveBits(linkKey, 'salt', 16);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: PASSPHRASE_ITERATIONS },
    base,
    KEY_BYTES * 8,
  );
  return new Uint8Array(bits);
}

// Ata el cifrado a su versión y a su id: un contenido no se puede mover a otro secreto.
const associatedData = (id) => concat(Uint8Array.of(VERSION), id);

// Formato: largo de la cabecera (4 bytes), cabecera JSON, contenido.
function encodeContent(content) {
  const isFile = content.type === 'file';
  const body = isFile ? content.bytes : encoder.encode(content.text);
  const header = encoder.encode(
    JSON.stringify({ type: isFile ? 'file' : 'text', size: body.length, ...(isFile && { name: content.name }) }),
  );
  const length = new Uint8Array(4);
  new DataView(length.buffer).setUint32(0, header.length);
  return concat(length, header, body);
}

function decodeContent(bytes) {
  const headerEnd = 4 + new DataView(bytes.buffer, bytes.byteOffset).getUint32(0);
  const { type, size, name } = JSON.parse(decoder.decode(bytes.subarray(4, headerEnd)));
  const body = bytes.slice(headerEnd, headerEnd + size);
  return type === 'file' ? { type, name, bytes: body } : { type: 'text', text: decoder.decode(body) };
}

function pad(bytes) {
  const padded = new Uint8Array(paddedLength(bytes.length));
  padded.set(bytes);
  return padded;
}

/** Esquema Padmé: oculta el largo real agregando como máximo un 12 % de relleno. */
export function paddedLength(length) {
  if (length <= MIN_PADDED_BYTES) return MIN_PADDED_BYTES;
  const exponent = Math.floor(Math.log2(length));
  const step = 2 ** (exponent - Math.floor(Math.log2(exponent)) - 1);
  return Math.ceil(length / step) * step;
}

function parseKey(text) {
  let key;
  try {
    key = fromBase64Url(text);
  } catch {
    key = null;
  }
  if (key?.length !== KEY_BYTES) throw new SecretError('El enlace está incompleto o mal copiado');
  return key;
}

const randomBytes = (length) => crypto.getRandomValues(new Uint8Array(length));
const sha256 = async (bytes) => new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));

function concat(...parts) {
  const result = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

export function toBase64Url(bytes) {
  let binary = '';
  // Por tramos: String.fromCharCode tiene un máximo de argumentos.
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export function fromBase64Url(text) {
  if (!/^[\w-]*$/.test(text)) throw new SecretError('Codificación no válida');
  return Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
}

/** Límites comunes a la web, la terminal y la API. */
export const MAX_CONTENT_BYTES = 1024 * 1024;
const MAX_HEADER_BYTES = 2048;
const TAG_BYTES = 16;
export const MIN_CIPHERTEXT_BYTES = IV_BYTES + MIN_PADDED_BYTES + TAG_BYTES;
export const MAX_CIPHERTEXT_BYTES = IV_BYTES + paddedLength(4 + MAX_HEADER_BYTES + MAX_CONTENT_BYTES) + TAG_BYTES;
