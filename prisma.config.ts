import { defineConfig } from 'prisma/config';
import { databaseUrl } from './src/db/url.ts';

// Without this, every prisma command reports to its maker's update server.
process.env.CHECKPOINT_DISABLE ??= '1';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: { url: databaseUrl() },
});
