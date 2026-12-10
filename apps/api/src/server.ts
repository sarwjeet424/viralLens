import { app } from './app.js';
import { env } from './config/env.js';
import { ensureSchema } from './db/pool.js';

async function start() {
  if (env.DATABASE_URL) {
    await ensureSchema();
  } else {
    console.warn(
      '[Warning] DATABASE_URL is not set yet. Set it in .env to enable persistence.'
    );
  }

  app.listen(env.PORT, () => {
    console.log(`ViralLens Express API listening on http://localhost:${env.PORT}`);
  });
}

start().catch((err) => {
  console.error('Failed to start API server:', err);
  process.exit(1);
});
