#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { buffer } from 'node:stream/consumers';
import { ask, askHidden } from './prompt.js';
import { create, read } from './commands.js';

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

  const passphrase = () => process.env.SECRETO_CLAVE || askHidden('Contraseña: ');
  if (command === 'crear') {
    const { link, receiptLink } = await create({
      server: values.servidor,
      expiry: values.vence,
      file: values.archivo,
      readInput: () => (process.stdin.isTTY ? askHidden('Secreto: ').then(Buffer.from) : buffer(process.stdin)),
      passphrase: values.clave ? await passphrase() : '',
    });
    // Solo el enlace va a la salida estándar, para poder encadenarlo con otro comando.
    console.log(link);
    console.error(`Seguimiento: ${receiptLink}`);
  } else if (command === 'leer') {
    const link = process.stdin.isTTY ? await ask('Enlace: ') : (await buffer(process.stdin)).toString();
    const result = await read({ link: link.trim(), passphrase });
    if (result.savedAs) console.error(`Archivo guardado: ${result.savedAs}`);
    else process.stdout.write(result.text + (process.stdout.isTTY ? '\n' : ''));
  } else {
    throw new Error(`No existe el comando "${command}". Usa --ayuda para ver los disponibles.`);
  }
}

main().catch((error) => {
  console.error(`Error: ${error.message}`);
  process.exitCode = 1;
});
