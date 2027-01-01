import { Router } from 'express';
import type { AppDeps } from '../../deps.js';
import { syncQuery } from './schema.js';
import { sync } from './service.js';

export function syncRoutes(deps: AppDeps): Router {
  const router = Router();
  router.get('/', async (req, res) => {
    res.json(await sync(deps, res.locals.auth, syncQuery.parse(req.query).cursor));
  });
  return router;
}
