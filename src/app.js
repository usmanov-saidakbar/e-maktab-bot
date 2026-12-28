import express from 'express';
import path from 'node:path';
import { ROOT, config } from './config.js';
import { adminApi } from './admin-api.js';
import { testApi } from './test-api.js';
import { mcpRouter } from './mcp.js';
import { HttpError } from './errors.js';

// Only our own files may run or load. Style attributes are set by our own code.
const PAGE_POLICY = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'";

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  // Set TRUST_PROXY=1 only behind a reverse proxy; otherwise anyone could fake their address.
  if (config.trustProxy) app.set('trust proxy', config.trustProxy);
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'SAMEORIGIN',
      'Referrer-Policy': 'no-referrer', // test links are secrets
      'Cache-Control': 'no-store',
    });
    next();
  });
  const pub = path.join(ROOT, 'public');
  const page = (folder) => (req, res) =>
    res.set('Content-Security-Policy', PAGE_POLICY).sendFile(path.join(pub, folder, 'index.html'));
  app.use('/api/admin', adminApi);
  app.use('/api/t/:token', testApi);
  app.use('/mcp', mcpRouter);
  app.get('/t/:token', page('test'));
  // Code is re-checked on every load (so updates show at once); pictures may be cached.
  app.use('/assets', express.static(pub, {
    index: false,
    setHeaders: (res, file) => res.set('Cache-Control', /\.(png|svg|ico|woff2)$/.test(file) ? 'public, max-age=86400' : 'no-cache'),
  }));
  app.get('/favicon.ico', (req, res) => res.sendFile(path.join(pub, 'brand', 'favicon.png')));
  app.get('/', page('admin'));

  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.code, ...err.extra });
    if (err.code === 'LIMIT_FILE_SIZE' || err.code === 'LIMIT_FILE_COUNT') return res.status(413).json({ error: 'file_too_big' });
    if (err.name === 'MulterError') return res.status(400).json({ error: 'bad_request' });
    // Express itself: a broken address, unreadable JSON, a missing file.
    if (err.status >= 400 && err.status < 500) return res.status(err.status).json({ error: err.status === 404 ? 'not_found' : 'bad_request' });
    console.error(err);
    res.status(500).json({ error: 'server_error' });
  });
  return app;
}
