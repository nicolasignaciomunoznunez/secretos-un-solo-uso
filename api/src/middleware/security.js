import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import { HttpError } from '../lib/errors.js';

/**
 * Un script ajeno en esta página podría leer la clave del enlace, así que la CSP solo permite los
 * archivos propios y Trusted Types impide convertir texto en HTML o código.
 */
export const securityHeaders = ({ https }) => [
  helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'none'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'"],
        fontSrc: ["'self'"],
        connectSrc: ["'self'"],
        formAction: ["'none'"],
        frameAncestors: ["'none'"],
        baseUri: ["'none'"],
        requireTrustedTypesFor: ["'script'"],
        trustedTypes: ["'none'"],
        // Solo con HTTPS: en http://localhost el navegador no podría cargar los archivos.
        ...(https && { upgradeInsecureRequests: [] }),
      },
    },
    strictTransportSecurity: https,
    referrerPolicy: { policy: 'no-referrer' },
  }),
  (_req, res, next) => {
    res.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), display-capture=()');
    // Los enlaces no deben aparecer en buscadores.
    res.set('X-Robots-Tag', 'noindex, nofollow');
    next();
  },
];

export const limiter = (limit, windowMs) =>
  rateLimit({
    limit,
    windowMs,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, _res, next) =>
      next(new HttpError(429, 'rate_limited', 'Demasiadas solicitudes. Espera unos minutos.')),
  });
