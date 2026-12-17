import { Router } from 'express';

export const apiRouter = Router();

/** Comprobación de vida del servicio (para Docker y el balanceador). */
apiRouter.get('/health', (_req, res) => {
  res.json({ status: 'ok', time: new Date().toISOString() });
});
