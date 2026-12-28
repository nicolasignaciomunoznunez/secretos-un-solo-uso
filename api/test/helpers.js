import { randomBytes } from 'node:crypto';
import { createReceipt, prepareOpen, sealSecret } from '@sus/crypto';
import mysql from 'mysql2/promise';
import { pino } from 'pino';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createDb } from '../src/db.js';
import { migrate } from '../src/migrate.js';
import { createStore } from '../src/store.js';

/**
 * Levanta la app sobre una base propia, con la cuenta de permisos mínimos. Cada archivo de pruebas
 * usa la suya, así corren en paralelo sin pisarse.
 */
export async function startApp(env = {}) {
  const suffix = randomBytes(5).toString('hex');
  const admin = {
    host: process.env.TEST_DB_HOST ?? '127.0.0.1',
    port: Number(process.env.TEST_DB_PORT ?? 3306),
    user: process.env.TEST_DB_ADMIN_USER ?? 'root',
    password: process.env.TEST_DB_ADMIN_PASSWORD ?? '',
    allowPublicKeyRetrieval: true,
  };
  const config = loadConfig({
    NODE_ENV: 'test',
    DB_HOST: admin.host,
    DB_PORT: String(admin.port),
    DB_NAME: `sus_test_${suffix}`,
    DB_USER: `sus_${suffix}`,
    DB_PASSWORD: randomBytes(16).toString('hex'),
    CREATE_RATE_LIMIT: '100000',
    API_RATE_LIMIT: '100000',
    LOG_LEVEL: 'silent',
    ...env,
  });
  await migrate({ admin, app: config.db });

  const db = createDb(config.db);
  const store = createStore({ db, maxStoredBytes: config.maxStoredBytes });
  // Conexión administradora: mira y altera lo que la API no ofrece, como adelantar un vencimiento.
  const root = await mysql.createConnection({ ...admin, database: config.db.database, timezone: 'Z' });

  const logs = [];
  const logger = pino({ level: 'info' }, { write: (line) => logs.push(line) });
  const app = createApp({ db, config, logger, store });
  const http = request(app);

  /** Cifra y guarda un secreto igual que la web. */
  async function createSecret({ text = 'clave-del-servidor', passphrase, ttlSeconds = 3600 } = {}) {
    const { linkKey, ...sealed } = await sealSecret({ type: 'text', text }, passphrase);
    const { receipt, receiptHash } = await createReceipt();
    const body = { ...sealed, receiptHash, hasPassphrase: Boolean(passphrase), ttlSeconds };
    await http.post('/api/secrets').send(body).expect(201);
    return { linkKey, receipt, ...body };
  }

  async function openSecret(linkKey, passphrase) {
    const opening = await prepareOpen(linkKey, passphrase);
    const res = await http.post(`/api/secrets/${opening.id}/open`).send({ access: opening.access });
    return { res, content: res.ok ? await opening.decrypt(res.body.ciphertext) : null };
  }

  async function row(id) {
    const [[secret]] = await root.execute('SELECT * FROM secrets WHERE id = ?', [Buffer.from(id, 'base64url')]);
    return secret;
  }

  const expire = (id) =>
    root.execute('UPDATE secrets SET expires_at = UTC_TIMESTAMP(3) - INTERVAL 1 SECOND WHERE id = ?', [
      Buffer.from(id, 'base64url'),
    ]);

  async function stop() {
    await db.close();
    await root.query(`DROP DATABASE ${config.db.database}`);
    await root.query(`DROP USER ${config.db.user}`);
    await root.end();
  }

  return { app, http, db, root, store, logs, createSecret, openSecret, row, expire, stop };
}
