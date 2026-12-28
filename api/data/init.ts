import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

// Keep the historical ts-node command using the same migrations as deployments.
execFileSync(
  'dbmate',
  [
    '--migrations-dir',
    resolve(__dirname, '../../db/migrations'),
    '--no-dump-schema',
    'migrate',
    '--strict',
  ],
  {
    stdio: 'inherit',
    env: {
      ...process.env,
      DATABASE_URL:
        process.env.DATABASE_URL || 'postgresql://localhost:5432/trip_tracker?sslmode=disable',
    },
  }
);
