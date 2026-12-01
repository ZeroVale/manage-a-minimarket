import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import handler from './api/data.js';
import { database } from './db.mjs';

const files = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/operations.js': ['operations.js', 'text/javascript; charset=utf-8']
};
const port = Number(process.env.PORT || 3000);
const host = '127.0.0.1';
await database();
createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  if (pathname === '/api/data') return handler(req, res);
  const file = Object.hasOwn(files, pathname) && files[pathname];
  if (!file || !['GET', 'HEAD'].includes(req.method)) {
    res.writeHead(404).end('Halaman tidak ditemukan.');
    return;
  }
  try {
    const body = await readFile(new URL(`./public/${file[0]}`, import.meta.url));
    res.writeHead(200, { 'Content-Type': file[1] }).end(req.method === 'HEAD' ? undefined : body);
  } catch {
    res.writeHead(500).end('Aset gagal dibuka.');
  }
}).listen(port, host, () => console.log(`Rak Minimarket berjalan di http://${host}:${port} | ${process.env.TURSO_DATABASE_URL ? 'Turso' : 'SQLite lokal'}`));
