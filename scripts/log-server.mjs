#!/usr/bin/env node
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');
const logsDir = path.join(projectRoot, 'logs');
const logFilePath = path.join(logsDir, 'pingounota.log');

const PORT = 3210;

// Ensure logs directory exists
if (!fs.existsSync(logsDir)) {
  fs.mkdirSync(logsDir, { recursive: true });
}

function formatEntry(entry) {
  if (typeof entry === 'string') {
    return `[${new Date().toISOString()}] ${entry}\n`;
  }
  const timestamp = entry.timestamp || new Date().toISOString();
  const level = (entry.level || 'INFO').toUpperCase();
  const message = entry.message || '';
  let ctxStr = '';
  if (entry.context !== undefined) {
    try {
      ctxStr = ` ${typeof entry.context === 'object' ? JSON.stringify(entry.context) : String(entry.context)}`;
    } catch {
      ctxStr = ' [Unserializable Context]';
    }
  }
  return `[${timestamp}] [${level}] ${message}${ctxStr}\n`;
}

const server = http.createServer((req, res) => {
  // CORS Headers
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const parsedUrl = new URL(req.url, `http://127.0.0.1:${PORT}`);

  if (parsedUrl.pathname === '/log' && req.method === 'POST') {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      // Cap at 10MB to prevent accidental memory blowup
      if (body.length > 10 * 1024 * 1024) {
        req.destroy();
      }
    });

    req.on('end', () => {
      try {
        let entry;
        try {
          entry = JSON.parse(body);
        } catch {
          entry = body;
        }

        const logLine = formatEntry(entry);
        fs.appendFileSync(logFilePath, logLine, 'utf8');

        // Also echo to server stdout
        process.stdout.write(logLine);

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, file: 'logs/pingounota.log' }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: err.message }));
      }
    });
    return;
  }

  if (parsedUrl.pathname === '/log' && req.method === 'GET') {
    if (fs.existsSync(logFilePath)) {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      fs.createReadStream(logFilePath).pipe(res);
    } else {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Nenhum log gravado ainda.\n');
    }
    return;
  }

  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'Not found' }));
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[PingouNota] Log server listening at http://127.0.0.1:${PORT}/log -> ${logFilePath}`);
});
