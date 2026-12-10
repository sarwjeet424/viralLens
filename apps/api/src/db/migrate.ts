import { ensureSchema, getPool } from './pool.js';

async function main() {
  console.log('Running database schema migration on Supabase PostgreSQL...');
  await ensureSchema();
  console.log('Schema migration completed successfully.');
  await getPool().end();
}

main().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
