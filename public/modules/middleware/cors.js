import { cors as honoCors } from 'hono/cors';

export const cors = honoCors({
  origin: (origin, c) => c.env.ALLOWED_ORIGINS?.split(',') || ['https://chitragupta.vayalabs.in', 'https://chitragupta.pages.dev', 'http://localhost:5173'],
  allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowHeaders: ['Content-Type', 'Authorization'],
  maxAge: 86400,
});
