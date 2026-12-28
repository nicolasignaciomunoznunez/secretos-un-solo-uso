import { badRequest } from '../lib/errors.js';

/** Valida params y body. Los datos limpios quedan en `req.valid`; lo no declarado se rechaza. */
export const validate = (schemas) => (req, _res, next) => {
  req.valid = {};
  for (const [part, schema] of Object.entries(schemas)) {
    const result = schema.safeParse(req[part] ?? {});
    if (!result.success) {
      throw badRequest(
        'Los datos enviados no son válidos',
        result.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })),
      );
    }
    req.valid[part] = result.data;
  }
  next();
};
