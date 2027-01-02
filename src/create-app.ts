import express, { type Express } from 'express';
import helmet from 'helmet';
import type { AppDeps } from './deps.js';
import { requireAuth } from './middleware/auth.js';
import { errorHandler, notFound } from './middleware/errors.js';
import { requestId } from './middleware/requestId.js';
import { bankRoutes, cardRoutes } from './modules/accounts/routes.js';
import { authRoutes } from './modules/auth/routes.js';
import { categoryRoutes } from './modules/categories/routes.js';
import { cronRoutes } from './modules/cron/routes.js';
import { expenseRoutes } from './modules/expenses/routes.js';
import { householdRoutes } from './modules/household/routes.js';
import { linkRoutes } from './modules/links/routes.js';
import { meRoutes } from './modules/me/routes.js';
import { photoRoutes } from './modules/photos/routes.js';
import { syncRoutes } from './modules/sync/routes.js';
import { vehicleRoutes } from './modules/vehicles/routes.js';

export function createApp(deps: AppDeps, app: Express = express()): Express {
  // Sends Express's own last-resort error page without a stack trace.
  app.set('env', 'production');
  app.set('trust proxy', deps.config.trustProxy ? 1 : false);
  app.disable('etag');
  app.use(requestId(deps.logger));
  app.use(helmet());
  app.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  app.get('/health', (_req, res) => {
    res.json({ ok: true });
  });
  app.use('/open', linkRoutes());

  app.use(express.json({ limit: '100kb' }));
  app.use('/v1/auth', authRoutes(deps));
  app.use('/v1/cron', cronRoutes(deps));

  const protect = requireAuth(deps);
  app.use('/v1/me', protect, meRoutes(deps));
  app.use('/v1/household', protect, householdRoutes(deps));
  app.use('/v1/sync', protect, syncRoutes(deps));
  app.use('/v1/expenses', protect, expenseRoutes(deps));
  app.use('/v1/categories', protect, categoryRoutes(deps));
  app.use('/v1/banks', protect, bankRoutes(deps));
  app.use('/v1/cards', protect, cardRoutes(deps));
  app.use('/v1/vehicles', protect, vehicleRoutes(deps));
  app.use('/v1/photos', protect, photoRoutes(deps));

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
