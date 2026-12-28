import { spawn } from 'node:child_process';
import { chmod, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createReceipt, sealSecret } from '@sus/crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { startApp } from '../../api/test/helpers.js';

const CLI = join(import.meta.dirname, '../src/index.js');
let t, server, origin, directory;

beforeAll(async () => {
  t = await startApp();
  await new Promise((resolve) => { server = t.app.listen(0, resolve); });
  origin = `http://localhost:${server.address().port}`;
  directory = await mkdtemp(join(tmpdir(), 'secreto-'));
});
afterAll(async () => {
  server?.close();
  await t?.stop();
  if (directory) await rm(directory, { recursive: true });
});

/** Ejecuta el comando real, como en una terminal con la entrada redirigida. */
function run(args, input = '', env = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI, ...args], { cwd: directory, env: { PATH: process.env.PATH, SECRETOS_URL: origin, ...env } });
    let stdout = '', stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('close', (code) => resolve({ code, stdout, stderr }));
    child.stdin.on('error', () => {}); // el comando puede terminar sin leer la entrada
    child.stdin.end(input);
  });
}

it('un secreto va y vuelve exacto, una sola vez', async () => {
  const secret = 'línea 1\nlínea 2 $(whoami)\n';
  const created = await run(['crear', '--vence', '1h'], secret);
  expect(created).toMatchObject({ code: 0 });
  expect(created.stdout).toMatch(/^http:\/\/localhost:\d+\/s#[\w-]{43}\n$/);
  expect(created.stderr).toContain('/r#');

  expect(await run(['leer'], created.stdout)).toEqual({ code: 0, stdout: secret, stderr: '' });
  const again = await run(['leer'], created.stdout);
  expect(again).toMatchObject({ code: 1, stdout: '' });
  expect(again.stderr).toContain('ya fue leído');
});

it('usa la contraseña del entorno', async () => {
  const { stdout: link } = await run(['crear', '--clave'], 'hola', { SECRETO_CLAVE: 'frase' });
  expect((await run(['leer'], link)).stderr).toContain('SECRETO_CLAVE');
  expect((await run(['leer'], link, { SECRETO_CLAVE: 'otra' })).stderr).toContain('no es correcta');
  expect((await run(['leer'], link, { SECRETO_CLAVE: 'frase' })).stdout).toBe('hola');
});

it('guarda un archivo sin pisar el que ya existe y solo legible por su dueño', async () => {
  await writeFile(join(directory, 'llave.pem'), 'original');
  await chmod(join(directory, 'llave.pem'), 0o644);
  const { stdout: link } = await run(['crear', '--archivo', 'llave.pem']);
  await writeFile(join(directory, 'llave.pem'), 'otro');
  expect((await run(['leer'], link)).code).toBe(0);
  expect(await readFile(join(directory, 'llave.pem'), 'utf8')).toBe('otro');
  expect(await readFile(join(directory, 'llave (1).pem'), 'utf8')).toBe('original');
  expect((await stat(join(directory, 'llave (1).pem'))).mode & 0o777).toBe(0o600);
});

it.each([['../../fuera.txt', 'fuera.txt'], ['..\\..\\win.ini', 'win.ini'], ['.bashrc', 'bashrc'], ['..', 'secreto']])(
  'un nombre malicioso no escapa de la carpeta: %s',
  async (name, expected) => {
    const { linkKey, ...sealed } = await sealSecret({ type: 'file', name, bytes: new Uint8Array(3) });
    const { receiptHash } = await createReceipt();
    await t.http.post('/api/secrets').send({ ...sealed, receiptHash, hasPassphrase: false, ttlSeconds: 3600 }).expect(201);
    expect((await run(['leer'], `${origin}/s#${linkKey}`)).code).toBe(0);
    expect(await readdir(directory)).toContain(expected);
  },
);

it('explica los errores de uso y no envía nada sin HTTPS', async () => {
  expect((await run(['crear'])).stderr).toContain('ningún contenido');
  expect((await run(['crear', '--vence', '1y'], 'a')).stderr).toContain('--vence');
  expect((await run(['crear', '--servidor', 'http://ejemplo.cl'], 'a')).stderr).toContain('HTTPS');
  expect((await run(['leer', `${origin}/s#clave`])).stderr).toContain('entrada estándar');
  expect((await run(['leer'], `${origin}/s#corta`)).stderr).toContain('mal copiado');
});
