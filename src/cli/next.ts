/**
 * Next.js without its telemetry. In development, only the environment of the
 * process can switch that off, and not next.config.ts.
 *
 *   npm run dev     the server for development, on http://127.0.0.1:3000
 *   npm run build   prepares the server for `npm start`
 *   npm start       the finished server, at the same address
 */
import { createRequire } from 'node:module';

process.env.NEXT_TELEMETRY_DISABLED = '1';

createRequire(import.meta.url)('next/dist/bin/next');
