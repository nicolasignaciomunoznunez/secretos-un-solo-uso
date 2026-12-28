import { readFileSync } from 'node:fs';
import { z } from 'zod';

const bool = z.enum(['true', 'false']).transform((v) => v === 'true');

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(0).max(65535).default(3000),
    DB_HOST: z.string().default('127.0.0.1'),
    DB_PORT: z.coerce.number().int().default(3306),
    DB_NAME: z.string().regex(/^\w+$/).default('secretos'),
    DB_USER: z.string().min(1),
    DB_PASSWORD: z.string().min(1),
    // TLS hacia MySQL. Desactivarlo solo es razonable si la base está en la misma máquina o red privada.
    DB_TLS: bool.optional(),
    DB_TLS_CA_FILE: z.string().optional(),
    // Activa HSTS y upgrade-insecure-requests. Solo se apaga para probar en http://localhost.
    HTTPS: bool.optional(),
    // Cantidad de proxies de confianza delante de la app; con 0 se ignora X-Forwarded-For.
    TRUST_PROXY: z.coerce.number().int().min(0).default(0),
    // Secretos que una misma IP puede crear cada 10 minutos.
    CREATE_RATE_LIMIT: z.coerce.number().int().positive().default(30),
    // Solicitudes por minuto y por IP a toda la API.
    API_RATE_LIMIT: z.coerce.number().int().positive().default(120),
    // Megabytes que una misma IP puede guardar en 24 horas, para que no agote sola el espacio total.
    MAX_MB_PER_IP: z.coerce.number().positive().default(20),
    // Espacio total para secretos pendientes, para que nadie llene el disco.
    MAX_STORED_MB: z.coerce.number().positive().default(1024),
    LOG_LEVEL: z.enum(['silent', 'error', 'warn', 'info', 'debug']).default('info'),
  })
  .transform((env) => ({
    port: env.PORT,
    db: {
      host: env.DB_HOST,
      port: env.DB_PORT,
      database: env.DB_NAME,
      user: env.DB_USER,
      password: env.DB_PASSWORD,
      ...tlsOptions(env),
    },
    https: env.HTTPS ?? env.NODE_ENV === 'production',
    trustProxy: env.TRUST_PROXY,
    createRateLimit: env.CREATE_RATE_LIMIT,
    apiRateLimit: env.API_RATE_LIMIT,
    maxBytesPerIp: env.MAX_MB_PER_IP * 1024 * 1024,
    maxStoredBytes: env.MAX_STORED_MB * 1024 * 1024,
    logLevel: env.LOG_LEVEL,
  }));

function tlsOptions({ DB_TLS: enabled, DB_TLS_CA_FILE: caFile, NODE_ENV: mode }) {
  // Sin TLS, MySQL 8 exige pedirle su clave pública para cifrar la contraseña.
  if (!(enabled ?? mode === 'production')) return { allowPublicKeyRetrieval: true };
  return {
    ssl: {
      minVersion: 'TLSv1.2',
      verifyIdentity: true,
      ...(caFile && { ca: readFileSync(caFile, 'utf8') }),
    },
  };
}

/** Valida el entorno al arrancar: es preferible no iniciar que iniciar mal configurado. */
export function loadConfig(env = process.env) {
  const result = schema.safeParse(env);
  if (!result.success) {
    const problems = result.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Configuración no válida:\n${problems.join('\n')}`);
  }
  return result.data;
}
