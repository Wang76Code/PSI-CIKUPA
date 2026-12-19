// Static imports ensure Vercel's bundler traces runtime dependencies into the serverless function.
import 'dotenv/config';
import 'express';
import 'zod';

let handlerPromise = null;

function loadHandler() {
  if (!handlerPromise) {
    handlerPromise = import('../server-dist/vercel.js').catch((err) => {
      handlerPromise = null;
      throw err;
    });
  }
  return handlerPromise;
}

export const config = {
  api: {
    bodyParser: false,
  },
};

export default async function handler(req, res) {
  try {
    const mod = await loadHandler();
    await new Promise((resolve, reject) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      res.once('finish', done);
      res.once('close', done);
      try {
        const result = mod.default(req, res);
        if (result && typeof result.then === 'function') {
          result.catch((err) => {
            if (!settled) {
              settled = true;
              reject(err);
            }
          });
        }
      } catch (err) {
        if (!settled) {
          settled = true;
          reject(err);
        }
      }
    });
  } catch (err) {
    console.error('Failed to load API handler:', err);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ error: 'Server API gagal dimuat.' }));
    }
  }
}
