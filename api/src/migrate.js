import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import mysql from 'mysql2/promise';

const DIRECTORY = join(import.meta.dirname, '../migrations');

/**
 * Crea la base, aplica las migraciones pendientes y da a la aplicación solo los permisos que usa.
 * Se ejecuta con una cuenta administradora distinta de la que usa la API.
 */
export async function migrate({ admin, app }) {
  const connection = await mysql.createConnection({ ...admin, multipleStatements: true, timezone: 'Z' });
  const database = connection.escapeId(app.database);
  try {
    await connection.query(`CREATE DATABASE IF NOT EXISTS ${database} CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
    await connection.query(`USE ${database}`);
    await connection.query(
      `CREATE TABLE IF NOT EXISTS schema_migrations (
         name VARCHAR(100) NOT NULL PRIMARY KEY,
         applied_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3))`,
    );
    const [rows] = await connection.query('SELECT name FROM schema_migrations');
    const applied = new Set(rows.map((r) => r.name));
    const pending = (await readdir(DIRECTORY)).filter((f) => f.endsWith('.sql') && !applied.has(f)).sort();
    for (const name of pending) {
      await connection.query(await readFile(join(DIRECTORY, name), 'utf8'));
      await connection.execute('INSERT INTO schema_migrations (name) VALUES (?)', [name]);
    }

    await connection.query("CREATE USER IF NOT EXISTS ?@'%' IDENTIFIED BY ?", [app.user, app.password]);
    await connection.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ${database}.secrets TO ?@'%'`, [app.user]);
    return pending;
  } finally {
    await connection.end();
  }
}
