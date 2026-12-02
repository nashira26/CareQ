/**
 * Error handling for the routes in server.ts.
 *
 * Express 4 doesn't catch a rejected async handler: the request hangs and the rejection goes unhandled.
 * asyncRoute passes it to next(err) instead, and apiErrorHandler (mounted on /api after every route)
 * answers with JSON and never with internals.
 */
import type { NextFunction, Request, Response } from 'express';

export const asyncRoute =
  (fn: (req: Request, res: Response) => Promise<unknown>) =>
  (req: Request, res: Response, next: NextFunction) => {
    fn(req, res).catch(next);
  };

/** Last resort for /api errors. Express treats it as an error handler because it takes 4 arguments. */
export function apiErrorHandler(err: unknown, _req: Request, res: Response, next: NextFunction) {
  if (res.headersSent) return next(err);
  // Client errors keep their status (400 bad JSON body, 413 body too large), with a fixed message
  const status = (err as { status?: number }).status;
  if (typeof status === 'number' && status >= 400 && status < 500) {
    return res.status(status).json({ error: status === 413 ? 'That request is too large.' : 'Invalid request.' });
  }
  console.error('[api] unhandled error:', err);
  res.status(500).json({ error: 'Something went wrong on the server. Please try again.' });
}
