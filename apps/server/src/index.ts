import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { createApp } from './app.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

for (const envCandidate of [
  path.resolve(process.cwd(), '.env'),
  path.resolve(__dirname, '../../../.env'),
]) {
  if (fs.existsSync(envCandidate) && typeof process.loadEnvFile === 'function') {
    process.loadEnvFile(envCandidate);
    break;
  }
}

const port = Number(process.env['PORT'] ?? '3000');
const host = process.env['HOST'] ?? '127.0.0.1';
const webDistDir =
  process.env['WEB_DIST_DIR'] ?? path.resolve(__dirname, '../../web/dist');

const { app, close } = createApp({
  webDistDir,
  enableScheduler: true,
});

const server = serve(
  {
    fetch: app.fetch,
    port,
    hostname: host,
  },
  (info) => {
    console.log(
      `[kabu-menu] server listening on http://${info.address}:${info.port}`,
    );
  },
);

function shutdown() {
  server.close(() => {
    close();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
