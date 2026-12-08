import type { IncomingMessage, ServerResponse } from 'node:http';
import express from 'express';
import { initDatabase } from '../server/db';
import { registerApiRoutes } from '../server/routes';

initDatabase();

const app = express();
app.set('trust proxy', 1);
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(self)');
  next();
});
app.use(express.json({ limit: '45mb' }));
registerApiRoutes(app);

export default function handler(req: IncomingMessage, res: ServerResponse) {
  return app(req as never, res as never);
}
