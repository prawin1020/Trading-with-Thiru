import { defineConfig } from 'prisma/config';
import { databaseUrl } from './src/db/url.ts';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: { url: databaseUrl() },
});
