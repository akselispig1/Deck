// Local dev server: serves /web and the API on http://localhost:8787
// Saves go to rotunda/.local-db.json.  Usage: npm run dev
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeHandler } from './handler.mjs';
import { fileStore } from './stores.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.join(root, '..', 'web');
const PORT = Number(process.env.PORT || 8787);
const handler = makeHandler(fileStore(path.join(root, '..', '.local-db.json')), {
  tokenSecret: process.env.TOKEN_SECRET || 'local-dev-secret',
  signupCode: process.env.SIGNUP_CODE || '',
});
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.ico': 'image/x-icon' };

http
  .createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname.startsWith('/api/')) {
      let body = '';
      for await (const c of req) body += c;
      const r = await handler({
        rawPath: url.pathname,
        requestContext: { http: { method: req.method } },
        headers: req.headers,
        body: body || undefined,
      });
      res.writeHead(r.statusCode, r.headers);
      return res.end(r.body);
    }
    let p = path.normalize(path.join(webDir, url.pathname === '/' ? 'index.html' : url.pathname));
    if (!p.startsWith(webDir) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) p = path.join(webDir, 'index.html');
    res.writeHead(200, { 'content-type': TYPES[path.extname(p)] || 'application/octet-stream', 'cache-control': 'no-cache' });
    fs.createReadStream(p).pipe(res);
  })
  .listen(PORT, () => console.log(`Rotunda running at http://localhost:${PORT}`));
