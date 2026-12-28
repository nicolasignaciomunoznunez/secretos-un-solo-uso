import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import express from 'express';
import { pinoHttp } from 'pino-http';
import { errorHandler, notFoundHandler } from './middleware/errors.js';
import { limiter, securityHeaders } from './middleware/security.js';
import { receiptRouter, secretsRouter } from './routes.js';
import { createStore } from './store.js';

const WEB_DIST = join(import.meta.dirname, '../../web/dist');

// El id de un secreto permite consultar su estado: no debe quedar en el registro.
const redactUrl = (url) => url.split('?')[0].replace(/^(\/api\/secrets\/)[^/]+/, '$1:id');

export function createApp({ db, config, logger, store = createStore({ db, maxStoredBytes: config.maxStoredBytes }) }) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);

  app.use(
    pinoHttp({
      logger,
      genReqId: () => randomUUID(),
      // Lista cerrada de campos: ni cabeceras, ni IP, ni contenido llegan al registro.
      serializers: {
        req: ({ id, method, url }) => ({ id, method, url: redactUrl(url) }),
        res: ({ statusCode }) => ({ statusCode }),
      },
    }),
  );
  app.use(securityHeaders(config));

  app.get('/api/health', async (_req, res) => {
    await db.one('SELECT 1 AS ok');
    res.json({ status: 'ok' });
  });

  const api = express.Router();
  api.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  api.use(limiter(config.apiRateLimit, 60_000));
  api.use('/secrets', secretsRouter({ store, config }));
  api.use('/receipt', receiptRouter({ store }));
  api.use(notFoundHandler);
  app.use('/api', api);

  if (existsSync(WEB_DIST)) {
    app.use(express.static(WEB_DIST, { index: false }));
    // Las rutas de la web las resuelve React.
    app.get('/{*path}', (_req, res) => res.sendFile(join(WEB_DIST, 'index.html')));
  }

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
