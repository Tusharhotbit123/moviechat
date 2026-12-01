import { Router } from 'express';
import { HealthController } from '@/controllers/health';

export const healthRouter = Router();

healthRouter.get('/live', (req, res) => HealthController.live(req, res));
