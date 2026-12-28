import mysql from 'mysql2/promise';

/**
 * Todas las consultas pasan por `execute`, que usa sentencias preparadas en el servidor.
 * `query` arma el SQL en el cliente y acepta objetos como parámetros, así que no se expone.
 */
export function createDb(options) {
  const pool = mysql.createPool({
    ...options,
    timezone: 'Z',
    charset: 'utf8mb4',
    connectionLimit: 10,
    decimalNumbers: true,
  });
  pool.on('connection', (connection) => {
    connection.query("SET time_zone = '+00:00', sql_mode = CONCAT(@@sql_mode, ',STRICT_ALL_TABLES')");
  });

  return { ...wrap(pool), transaction, close: () => pool.end() };

  async function transaction(work) {
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const result = await work(wrap(connection));
      await connection.commit();
      return result;
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }
}

function wrap(executor) {
  const all = async (sql, params = []) => (await executor.execute(sql, params))[0];
  return {
    all,
    one: async (sql, params) => (await all(sql, params))[0] ?? null,
    run: all,
  };
}
