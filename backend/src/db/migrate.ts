import { createDatabase } from './index.js';
import { ensureSchema } from './schema.js';
import { loadConfig, loadEnvFile } from '../config.js';

loadEnvFile();
const config = loadConfig();
const db = await createDatabase(config.databaseUrl);
try {
  await ensureSchema(db);
  console.log(`Schema ${config.databaseUrl.startsWith('postgres') ? 'PostgreSQL' : 'SQLite'} ready.`);
} finally {
  await db.close();
}
