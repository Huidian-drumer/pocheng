import { createServer } from 'node:http';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const outputDirectory = resolve(process.argv[2] ?? 'docs/reports/evidence/local-browser');
const port = Number(process.argv[3] ?? 4317);

if (!Number.isInteger(port) || port < 1024 || port > 65_535) {
  throw new RangeError('Evidence receiver port must be an integer between 1024 and 65535.');
}

await mkdir(outputDirectory, { recursive: true });

const server = createServer((request, response) => {
  response.setHeader('Access-Control-Allow-Origin', '*');
  response.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  response.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (request.method === 'OPTIONS') {
    response.writeHead(204).end();
    return;
  }

  const match = /^\/evidence\/([^/?#]+)$/.exec(request.url ?? '');
  if (request.method !== 'POST' || !match) {
    response.writeHead(404).end('Not found.');
    return;
  }

  const filename = decodeURIComponent(match[1]).replaceAll(/[^A-Za-z0-9._-]/g, '_');
  if (!filename || filename === '.' || filename === '..') {
    response.writeHead(400).end('Invalid filename.');
    return;
  }

  const chunks = [];
  request.on('data', (chunk) => chunks.push(chunk));
  request.on('end', async () => {
    try {
      const body = Buffer.concat(chunks);
      await writeFile(resolve(outputDirectory, filename), body);
      process.stdout.write(`saved ${filename} ${body.length} bytes\n`);
      response.writeHead(201, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Saved.');
    } catch (error) {
      process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
      response.writeHead(500).end('Write failed.');
    }
  });
});

server.listen(port, '127.0.0.1', () => {
  process.stdout.write(`evidence receiver http://127.0.0.1:${port} -> ${outputDirectory}\n`);
});
