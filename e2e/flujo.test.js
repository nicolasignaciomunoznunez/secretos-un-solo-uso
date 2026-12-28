import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { startApp } from '../api/test/helpers.js';

let t, server, browser, origin, sender, reader;
const problems = [];
const requests = [];

beforeAll(async () => {
  if (!existsSync('web/dist/index.html')) throw new Error('Primero ejecuta npm run build');
  t = await startApp();
  await new Promise((resolve) => { server = t.app.listen(0, resolve); });
  origin = `http://localhost:${server.address().port}`;
  // CHROME_PATH permite usar un Chromium que no esté en la ubicación habitual de Chrome.
  const executablePath = process.env.CHROME_PATH;
  browser = await chromium.launch({ ...(executablePath ? { executablePath } : { channel: 'chrome' }), args: process.env.CI ? ['--no-sandbox'] : [] });
});
afterAll(async () => {
  await browser?.close();
  server?.close();
  await t?.stop();
});
beforeEach(async () => {
  [sender, reader] = [await newPage(), await newPage()];
  return () => Promise.all([sender.context().close(), reader.context().close()]);
});

async function newPage() {
  const context = await browser.newContext({ locale: 'es-CL' });
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  page.on('pageerror', (error) => problems.push(error.message));
  // Un bloqueo de la CSP aparece como error de consola. Los 4xx esperados de la API, también.
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) problems.push(message.text());
  });
  page.on('request', (request) => requests.push(request.url() + (request.postData() ?? '') + JSON.stringify(request.headers())));
  return page;
}

const button = (page, name) => page.getByRole('button', { name });
const heading = (page, name) => page.getByRole('heading', { name }).waitFor();

async function createLink({ text, file, passphrase }) {
  await sender.goto(origin);
  if (text) await sender.getByLabel('Secreto', { exact: true }).fill(text);
  if (file) {
    await sender.getByLabel('Archivo').check({ force: true });
    await sender.locator('input[type=file]').setInputFiles(file);
  }
  if (passphrase) await sender.getByLabel('Contraseña (opcional)').fill(passphrase);
  await button(sender, 'Crear enlace').click();
  return sender.getByLabel('Enlace para enviar').inputValue();
}

it('un texto se lee una vez y quien lo envió se entera', async () => {
  // Se debe mostrar como texto, nunca interpretarse como HTML.
  const text = '<img src=x onerror="throw Error(1)">\nclave: ñ';
  const link = await createLink({ text });
  const receipt = await sender.getByRole('link', { name: 'Seguir este secreto' }).getAttribute('href');

  await reader.goto(link);
  await button(reader, 'Abrir y destruir').click();
  expect(await reader.getByLabel('Contenido del secreto').textContent()).toBe(text);
  expect(reader.url()).toBe(`${origin}/s`);

  const late = await reader.context().newPage();
  await late.goto(link);
  await heading(late, 'Este secreto ya fue leído');
  await late.getByText('Si no fuiste tú').waitFor();

  await sender.goto(origin + receipt);
  await heading(sender, 'Ya lo leyeron');

  // La clave del enlace nunca salió del navegador.
  const linkKey = new URL(link).hash.slice(1);
  expect(requests.length).toBeGreaterThan(5);
  expect(requests.filter((request) => request.includes(linkKey) || request.includes('onerror'))).toEqual([]);
});

it('un archivo con contraseña sobrevive a un error y se descarga igual', async () => {
  const buffer = Buffer.from('<script>alert(1)</script>');
  const link = await createLink({ file: { name: 'llaves año.html', mimeType: 'text/html', buffer }, passphrase: 'camión' });
  await reader.goto(link);
  await reader.getByLabel('Contraseña').fill('avión');
  await button(reader, 'Abrir y destruir').click();
  await reader.getByRole('alert').getByText('no es correcta').waitFor();
  await reader.getByText('Quedan 4 intentos').waitFor();

  await reader.getByLabel('Contraseña').fill('camión');
  await button(reader, 'Abrir y destruir').click();
  const [download] = await Promise.all([reader.waitForEvent('download'), button(reader, 'Descargar archivo').click()]);
  expect(download.suggestedFilename()).toBe('llaves año.html');
  expect(await readFile(await download.path())).toEqual(buffer);
});

it('quien lo envió puede destruirlo antes', async () => {
  const link = await createLink({ text: 'me equivoqué' });
  await sender.goto(origin + (await sender.getByRole('link', { name: 'Seguir este secreto' }).getAttribute('href')));
  await heading(sender, 'Todavía no lo leen');
  await button(sender, 'Destruir ahora').click();
  await heading(sender, 'Lo destruiste');

  await reader.goto(link);
  await heading(reader, 'Quien creó este secreto lo destruyó');
  await reader.goto(`${origin}/s#cortado`);
  await reader.reload();
  await reader.getByText('incompleto o mal copiado').waitFor();
});

it('sin errores de JavaScript ni bloqueos de la CSP', () => expect(problems).toEqual([]));
