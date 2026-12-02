import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { config } from './config.js';
import { authRouter } from './routes/auth.js';
import { clientRouter } from './routes/client.js';
import { dataRouter } from './routes/data.js';
import { publicRouter } from './routes/public.js';
import { adminRouter, adminPages } from './routes/admin.js';
import { errorHandler } from './errors.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy) app.set('trust proxy', config.trustProxy);

  app.use(helmet());
  // The mobile app does not need CORS; only list origins for the web build (CORS_ORIGINS).
  if (config.corsOrigins.length) app.use(cors({ origin: config.corsOrigins }));
  // Vercel refuses bodies over 4.5 MB with a non-JSON page: answer "too large" ourselves first.
  app.use(express.json({ limit: '4mb' }));
  app.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  app.get('/health', (_req, res) => res.json({ ok: true }));
  // The bare domain has no page of its own: open the admin dashboard.
  app.get('/', (_req, res) => res.redirect('/admin/'));
  app.use(publicRouter);
  app.use('/admin/api', adminRouter);
  // The page loads its files by relative path ("app.js"), which only works under /admin/.
  app.use('/admin', (req, res, next) => (req.originalUrl.split('?')[0] === '/admin' ? res.redirect(301, '/admin/') : next()), adminPages);
  app.use('/auth', authRouter);
  app.use('/client', clientRouter);
  app.use('/data', dataRouter);

  app.use((_req, res) => res.status(404).json({ error: { code: 'not_found', message: 'Not found.' } }));
  app.use(errorHandler);
  return app;
}
