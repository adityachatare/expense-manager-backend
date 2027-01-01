import { Router } from 'express';
import type { AppDeps } from '../../deps.js';
import { clientIp } from '../../middleware/ip.js';
import { defaultsBody } from '../accounts/schema.js';
import { setDefaults } from '../accounts/service.js';
import { changeEmailBody, changePasswordBody } from '../auth/schema.js';
import { changeEmail, changePassword, resendVerifyEmail } from '../auth/service.js';
import { getMe } from './repository.js';
import { patchMeBody } from './schema.js';
import { deleteMe, patchMe } from './service.js';

export function meRoutes(deps: AppDeps): Router {
  const router = Router();
  router.get('/', async (_req, res) => {
    res.json(await getMe(deps.pool, res.locals.auth.userId));
  });
  router.patch('/', async (req, res) => {
    res.json(await patchMe(deps, res.locals.auth, patchMeBody.parse(req.body)));
  });
  router.delete('/', async (_req, res) => {
    await deleteMe(deps, res.locals.auth);
    res.status(204).end();
  });
  router.put('/payment-defaults', async (req, res) => {
    res.json(await setDefaults(deps, res.locals.auth, defaultsBody.parse(req.body)));
  });
  router.put('/password', async (req, res) => {
    const input = changePasswordBody.parse(req.body);
    res.json(await changePassword(deps, res.locals.auth, input, clientIp(req)));
  });
  router.put('/email', async (req, res) => {
    await changeEmail(deps, res.locals.auth, changeEmailBody.parse(req.body), clientIp(req));
    res.status(204).end();
  });
  router.post('/email/resend', async (_req, res) => {
    await resendVerifyEmail(deps, res.locals.auth);
    res.status(204).end();
  });
  return router;
}
