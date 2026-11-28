'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const host = '127.0.0.1';
const port = Number(process.env.PORT || 4173);
const apiHandler = require(path.join(root, 'api', 'lotto.js'));
const E2E_HISTORY = JSON.parse(fs.readFileSync(
  path.join(root, 'tests', 'fixtures', 'lucky645-history.json'),
  'utf8'
));
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon'
};

http.createServer((request, response) => {
  if (!['GET', 'HEAD'].includes(request.method || 'GET')) {
    response.writeHead(405, { 'content-type': 'text/plain; charset=utf-8' });
    response.end('Method not allowed');
    return;
  }

  let pathname;
  try {
    pathname = decodeURIComponent(new URL(request.url || '/', 'http://' + host).pathname);
  } catch (_) {
    response.writeHead(400);
    response.end('Bad request');
    return;
  }
  if (pathname === '/api/lotto') {
    const parsedUrl = new URL(request.url || '/', 'http://' + host);
    const query = Object.fromEntries(parsedUrl.searchParams.entries());
    // Branch E2E uses a fixed, verified draw snapshot so UI tests never depend
    // on public upstream availability. Deployed-site smoke tests still hit live APIs.
    if (query.type === 'all' || query.type === 'latest') {
      const payload = query.type === 'all' ? E2E_HISTORY : E2E_HISTORY[E2E_HISTORY.length - 1];
      response.writeHead(200, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'x-lotto-test-fixture': 'verified-history'
      });
      response.end(JSON.stringify(payload));
      return;
    }
    Promise.resolve(apiHandler({ method: request.method, url: request.url, query }, response))
      .catch(() => {
        if (!response.headersSent) {
          response.writeHead(500, { 'content-type': 'application/json; charset=utf-8' });
          response.end(JSON.stringify({ error: 'test_api_failed' }));
        }
      });
    return;
  }

  if (pathname === '/') pathname = '/index.html';

  const file = path.resolve(root, '.' + pathname);
  if (file !== root && !file.startsWith(root + path.sep)) {
    response.writeHead(403);
    response.end('Forbidden');
    return;
  }

  fs.stat(file, (statError, stat) => {
    if (statError || !stat.isFile()) {
      response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      response.end('Not found');
      return;
    }
    response.writeHead(200, {
      'content-type': types[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'content-length': stat.size,
      'cache-control': 'no-store'
    });
    if (request.method === 'HEAD') {
      response.end();
      return;
    }
    fs.createReadStream(file).pipe(response);
  });
}).listen(port, host, () => {
  process.stdout.write('LUCKY 645 test server listening on http://' + host + ':' + port + '\n');
});
