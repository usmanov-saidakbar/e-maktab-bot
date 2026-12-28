import express from 'express';
import path from 'node:path';
import { ROOT, config } from './config.js';
import { adminApi } from './admin-api.js';
import { testApi } from './test-api.js';
import { mcpRouter } from './mcp.js';
import { HttpError } from './errors.js';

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
  app.use('/api/admin', adminApi);
  app.use('/api/t/:token', testApi);
  app.use('/mcp', mcpRouter);
  app.get('/t/:token', (req, res) => res.sendFile(path.join(pub, 'test', 'index.html')));
  app.use('/assets', express.static(pub, { index: false }));
  app.get('/', (req, res) => res.sendFile(path.join(pub, 'admin', 'index.html')));

  app.use((err, req, res, next) => {
    if (err instanceof HttpError || err.status === 401 || err.status === 403)
      return res.status(err.status).json({ error: err.code, ...err.extra });
    if (err.code === 'LIMIT_FILE_SIZE' || err.code === 'LIMIT_FILE_COUNT') return res.status(413).json({ error: 'file_too_big' });
    if (err.type === 'entity.parse.failed' || err.type === 'entity.too.large') return res.status(400).json({ error: 'bad_request' });
    console.error(err);
    res.status(500).json({ error: 'server_error' });
  });
  return app;
}
