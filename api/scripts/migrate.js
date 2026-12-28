import { migrate } from '../src/migrate.js';
import { loadScriptConfig } from './env.js';

const { config, admin } = loadScriptConfig();
const applied = await migrate({ admin, app: config.db });
console.log(applied.length ? `Migraciones aplicadas: ${applied.join(', ')}` : 'La base ya está al día');
