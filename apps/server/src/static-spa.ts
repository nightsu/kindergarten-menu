import fs from 'node:fs';
import path from 'node:path';
import type { Hono } from 'hono';
import { getContentTypeForPath, resolveSafeFileInDir } from './media.js';

/**
 * Registers production static SPA serving (/robots.txt, hashed /assets/* with immutable caching,
 * and path-traversal-proof index.html fallback) when webDistDir exists.
 */
export function registerStaticSpa(app: Hono, webDistDir: string | undefined): void {
  if (!webDistDir || !fs.existsSync(webDistDir)) {
    return;
  }

  const resolvedDistDir = path.resolve(webDistDir);
  const indexHtmlPath = path.join(resolvedDistDir, 'index.html');

  app.get('/robots.txt', (c) => {
    c.header('Content-Type', 'text/plain; charset=utf-8');
    c.header('Cache-Control', 'no-cache');
    return c.body('User-agent: *\nDisallow: /\n', 200);
  });

  app.get('*', (c) => {
    const reqPath = c.req.path;
    if (reqPath.startsWith('/api/')) {
      return c.json({ error: 'Not found' }, 404);
    }

    const relative = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
    const candidate = resolveSafeFileInDir(resolvedDistDir, relative);
    if (candidate) {
      c.header('Content-Type', getContentTypeForPath(candidate));
      if (reqPath.startsWith('/assets/')) {
        c.header('Cache-Control', 'public, max-age=31536000, immutable');
      } else {
        c.header('Cache-Control', 'no-cache, no-store, must-revalidate');
      }
      return c.body(fs.readFileSync(candidate), 200);
    }

    if (fs.existsSync(indexHtmlPath)) {
      c.header('Content-Type', 'text/html; charset=utf-8');
      c.header('Cache-Control', 'no-cache, no-store, must-revalidate');
      return c.body(fs.readFileSync(indexHtmlPath), 200);
    }

    return c.text('Not Found', 404);
  });
}
