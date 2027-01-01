import { Router } from 'express';
import type { AppDeps } from '../../deps.js';
import { inviteBody } from '../auth/schema.js';
import { budgetBody, resetBody } from './schema.js';
import { invitePartner, resetHousehold, setBudget } from './service.js';

export function householdRoutes(deps: AppDeps): Router {
  const router = Router();
  router.post('/invite', async (req, res) => {
    const invite = inviteBody.parse(req.body);
    res.status(201).json(await invitePartner(deps, res.locals.auth, invite));
  });
  router.put('/budget', async (req, res) => {
    const { monthlyBudget } = budgetBody.parse(req.body);
    res.json(await setBudget(deps, res.locals.auth, monthlyBudget));
  });
  router.post('/reset', async (req, res) => {
    resetBody.parse(req.body);
    await resetHousehold(deps, res.locals.auth);
    res.status(204).end();
  });
  return router;
}
