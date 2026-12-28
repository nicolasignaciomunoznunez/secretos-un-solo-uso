import { readFile, stat, writeFile } from 'node:fs/promises';
import { basename, join, parse } from 'node:path';
import { MAX_CONTENT_BYTES, createReceipt, locateSecret, prepareOpen, sealSecret } from '@sus/crypto';

const EXPIRY = { '1h': 3600, '1d': 86_400, '7d': 604_800 };
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export async function create({ server, expiry, file, readInput, passphrase = '' }) {
  const ttlSeconds = Object.hasOwn(EXPIRY, expiry) && EXPIRY[expiry];
  if (!ttlSeconds) throw new Error(`--vence debe ser ${Object.keys(EXPIRY).join(', ')}`);
  const { origin } = safeUrl(server);

  const { linkKey, ...sealed } = await sealSecret(await readContent(file, readInput), passphrase);
  const { receipt, receiptHash } = await createReceipt();
  await request(`${origin}/api/secrets`, { ...sealed, receiptHash, hasPassphrase: passphrase !== '', ttlSeconds });
  return { link: `${origin}/s#${linkKey}`, receiptLink: `${origin}/r#${receipt}` };
}

export async function read({ link, passphrase, directory = process.cwd() }) {
  const { origin, hash } = safeUrl(link);
  const linkKey = hash.slice(1);
  const { hasPassphrase } = await request(`${origin}/api/secrets/${await locateSecret(linkKey)}`);
  const { id, access, decrypt } = await prepareOpen(linkKey, hasPassphrase ? await passphrase() : '');
  const content = await decrypt((await request(`${origin}/api/secrets/${id}/open`, { access })).ciphertext);
  return content.type === 'file' ? { savedAs: await save(directory, content) } : { text: content.text };
}

async function readContent(file, readInput) {
  if (file) {
    if ((await stat(file)).size > MAX_CONTENT_BYTES) throw new Error('El archivo supera 1 MB');
    return { type: 'file', name: basename(file), bytes: new Uint8Array(await readFile(file)) };
  }
  const input = await readInput();
  if (input.length === 0) throw new Error('No llegó ningún contenido');
  if (input.length > MAX_CONTENT_BYTES) throw new Error('El contenido supera 1 MB');
  try {
    return { type: 'text', text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(input) };
  } catch {
    throw new Error('El contenido no es texto. Para enviarlo tal cual usa --archivo.');
  }
}

/** El nombre lo eligió otra persona: se descarta cualquier ruta y nunca se pisa un archivo existente. */
async function save(directory, { name, bytes }) {
  const { name: base, ext } = parse(cleanName(name));
  for (let copy = 0; ; copy++) {
    const path = join(directory, copy ? `${base} (${copy})${ext}` : `${base}${ext}`);
    try {
      await writeFile(path, bytes, { flag: 'wx', mode: 0o600 });
      return path;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
}

function cleanName(name) {
  // eslint-disable-next-line no-control-regex -- los caracteres de control son justo lo que se quita
  const clean = String(name).split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '_').replace(/^\.+/, '').slice(0, 120);
  return clean || 'secreto';
}

function safeUrl(text) {
  let url;
  try {
    url = new URL(text);
  } catch {
    throw new Error('La dirección no es válida');
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname))) {
    throw new Error('La dirección debe usar HTTPS');
  }
  return url;
}

async function request(url, body) {
  let response;
  try {
    response = await fetch(url, body && {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error(`No se pudo conectar con ${new URL(url).origin}`);
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error?.message ?? `El servidor respondió ${response.status}`);
  return data;
}
