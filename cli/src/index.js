#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { buffer } from 'node:stream/consumers';
import { create, read } from './commands.js';
import { ask, askHidden } from './prompt.js';
import { printable } from './text.js';

const HELP = `Uso:
  secreto crear [--vence 1h|1d|7d] [--archivo ruta] [--clave]
  secreto leer

  crear   Cifra lo que llega por la entrada estándar, o un archivo, y muestra el enlace.
  leer    Pide el enlace y muestra el secreto, o guarda el archivo en la carpeta actual.

  --clave      Protege el enlace con una contraseña, que se pide sin mostrarla.
  --servidor   Dirección del servicio. También se puede definir en SECRETOS_URL.

La contraseña se puede entregar en SECRETO_CLAVE. Ni ella ni el enlace se aceptan como
argumentos, porque quedarían en el historial y en la lista de procesos.

Ejemplo:  printf %s "$TOKEN" | secreto crear --vence 1h`;

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      vence: { type: 'string', default: '1d' },
      archivo: { type: 'string' },
      clave: { type: 'boolean', default: false },
      servidor: { type: 'string', default: process.env.SECRETOS_URL ?? 'http://localhost:3000' },
      ayuda: { type: 'boolean', short: 'h', default: false },
    },
  });
  const [command, ...extra] = positionals;
  if (values.ayuda || !command) return console.log(HELP);
  if (extra.length) throw new Error('Sobran argumentos. El enlace y el secreto se entregan por la entrada estándar.');

  if (command === 'crear') {
    const { link, receiptLink } = await create({
      server: values.servidor,
      expiry: values.vence,
      file: values.archivo,
      readInput: () => (process.stdin.isTTY ? askHidden('Secreto: ').then(Buffer.from) : buffer(process.stdin)),
      passphrase: values.clave ? await newPassphrase() : '',
    });
    // Solo el enlace va a la salida estándar, para poder encadenarlo con otro comando.
    console.log(link);
    console.error(`Seguimiento: ${receiptLink}`);
  } else if (command === 'leer') {
    const link = process.stdin.isTTY ? await ask('Enlace: ') : (await buffer(process.stdin)).toString();
    const result = await read({ link: link.trim(), passphrase: () => process.env.SECRETO_CLAVE || askHidden('Contraseña: ') });
    if (result.savedAs) console.error(`Archivo guardado: ${result.savedAs}`);
    else showText(result.text);
  } else {
    throw new Error(`No existe el comando "${command}". Usa --ayuda para ver los disponibles.`);
  }
}

/** Pidió protegerlo con contraseña: sin una, es mejor no crear el secreto que crearlo desprotegido. */
async function newPassphrase() {
  const fromEnv = process.env.SECRETO_CLAVE;
  const passphrase = fromEnv ?? (await askHidden('Contraseña: '));
  if (!passphrase) throw new Error('La contraseña está vacía. No se creó el secreto.');
  if (fromEnv === undefined && (await askHidden('Repite la contraseña: ')) !== passphrase) {
    throw new Error('Las contraseñas no coinciden. No se creó el secreto.');
  }
  return passphrase;
}

/** Redirigido, el texto sale exacto. En pantalla, sin nada que la terminal pueda ejecutar. */
function showText(text) {
  if (!process.stdout.isTTY) return process.stdout.write(text);
  const safe = printable(text);
  if (safe !== text) console.error('Aviso: el secreto trae caracteres de control. Se muestran con su código, como \\u001b.');
  return process.stdout.write(`${safe}\n`);
}

main().catch((error) => {
  // El mensaje puede venir del servidor del enlace, que tampoco es de confianza.
  console.error(`Error: ${printable(error.message)}`);
  process.exitCode = 1;
});
