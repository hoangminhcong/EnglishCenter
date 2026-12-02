import { requireDatabaseUrl } from './config/db.js';
import { app } from './app.js';
import { host, port } from './config/env.js';
import { ensureLocalPostgres } from './db/start-local-postgres.ts';

requireDatabaseUrl();
await ensureLocalPostgres();
app.listen(port, host, () => {
  console.log(`English Center API listening on http://${host}:${port}`);
});
