import { Router } from 'express';
import type { AuthContext } from '../../middleware/auth.js';
import { itemParams } from '../../validation.js';

interface ItemService {
  put(auth: AuthContext, id: string, body: unknown): Promise<{ created: boolean; data: object }>;
  delete(auth: AuthContext, id: string): Promise<void>;
}

/** PUT and DELETE for one kind of item. */
export function itemRoutes(service: ItemService): Router {
  const router = Router();
  router.put('/:id', async (req, res) => {
    const { id } = itemParams.parse(req.params);
    const { created, data } = await service.put(res.locals.auth, id, req.body);
    res.status(created ? 201 : 200).json(data);
  });
  router.delete('/:id', async (req, res) => {
    await service.delete(res.locals.auth, itemParams.parse(req.params).id);
    res.status(204).end();
  });
  return router;
}
