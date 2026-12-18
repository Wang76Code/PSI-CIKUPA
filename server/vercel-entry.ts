import 'dotenv/config';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createApiApp } from './app.ts';

const app = createApiApp();

// Let Express parse JSON request bodies consistently instead of Vercel's pre-parser
export const config = {
  api: {
    bodyParser: false,
  },
};

export default function handler(req: IncomingMessage, res: ServerResponse): void {
  const rawUrl = req.url ?? '/';
  if (rawUrl === '/' || rawUrl.startsWith('/?')) {
    req.url = rawUrl === '/' ? '/api' : `/api${rawUrl}`;
  } else if (rawUrl !== '/api' && !rawUrl.startsWith('/api/') && !rawUrl.startsWith('/api?')) {
    req.url = rawUrl.startsWith('/') ? `/api${rawUrl}` : `/api/${rawUrl}`;
  }
  app(req as Parameters<typeof app>[0], res as Parameters<typeof app>[1]);
}
