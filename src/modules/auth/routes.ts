import { Router } from 'express';
import type { AppDeps } from '../../deps.js';
import { clientIp } from '../../middleware/ip.js';
import * as schema from './schema.js';
import * as service from './service.js';
import { logout, refresh } from './sessions.js';

export function authRoutes(deps: AppDeps): Router {
  const router = Router();

  router.post('/signup', async (req, res) => {
    const input = schema.signupBody.parse(req.body);
    const { created, session } = await service.signup(deps, input, clientIp(req));
    res.status(created ? 201 : 200).json(session);
  });
  router.post('/login', async (req, res) => {
    const { username, password } = schema.loginBody.parse(req.body);
    res.json(await service.login(deps, username, password, clientIp(req)));
  });
  router.post('/refresh', async (req, res) => {
    res.json(await refresh(deps, schema.refreshBody.parse(req.body).refreshToken));
  });
  router.post('/logout', async (req, res) => {
    await logout(deps, schema.refreshBody.parse(req.body).refreshToken);
    res.status(204).end();
  });

  router.post('/invite/lookup', async (req, res) => {
    const { token } = schema.linkBody.parse(req.body);
    res.json(await service.lookupInvite(deps, token, clientIp(req)));
  });
  router.post('/invite/decline', async (req, res) => {
    const { token } = schema.linkBody.parse(req.body);
    await service.declineInvite(deps, token, clientIp(req));
    res.status(204).end();
  });
  router.post('/join', async (req, res) => {
    const input = schema.joinBody.parse(req.body);
    const { created, session } = await service.join(deps, input, clientIp(req));
    res.status(created ? 201 : 200).json(session);
  });

  router.post('/password/forgot', async (req, res) => {
    await service.forgotPassword(deps, schema.forgotBody.parse(req.body).login, clientIp(req));
    res.status(202).json({ ok: true });
  });
  router.post('/password/reset', async (req, res) => {
    const { token, password } = schema.resetBody.parse(req.body);
    await service.resetPassword(deps, token, password, clientIp(req));
    res.status(204).end();
  });
  router.post('/email/verify', async (req, res) => {
    await service.verifyEmail(deps, schema.linkBody.parse(req.body).token, clientIp(req));
    res.status(204).end();
  });
  return router;
}
