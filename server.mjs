import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';

const root = resolve(process.cwd());
const port = Number(process.env.PORT) || 3000;
const dataDir = resolve(root, 'data');
const submissionsFile = join(dataDir, 'test-drive-requests.ndjson');

const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.ico': 'image/x-icon'
};

const ALLOWED_MODELS = new Set(['BMW M4 Competition', 'BMW M5 Competition']);
const ALLOWED_DEALERSHIPS = new Set(['BMW M Munich', 'BMW M Berlin', 'BMW M London', 'BMW M New York']);
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const NAME_PATTERN = /^[\p{L}\p{M}][\p{L}\p{M}'’ .-]*$/u;
const PHONE_PATTERN = /^[+\d\s().-]+$/;
const RATE_WINDOW_MS = 10 * 60 * 1000;
const RATE_MAX = 12;
const rateBuckets = new Map();

function pad(value) {
  return String(value).padStart(2, '0');
}

function todayISO() {
  const now = new Date();
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function parseISODate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return date;
}

function cleanText(value, maxLength) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, maxLength);
}

function validateSubmission(body) {
  const errors = {};

  const name = cleanText(body.name, 120).replace(/\s+/g, ' ');
  if (!name) errors.name = 'Enter your full name.';
  else if (name.length < 2) errors.name = 'Enter at least 2 characters.';
  else if (name.length > 80) errors.name = 'Use 80 characters or fewer.';
  else if (!NAME_PATTERN.test(name)) errors.name = 'Use letters, spaces, hyphens or apostrophes only.';

  const email = cleanText(body.email, 254);
  if (!email) errors.email = 'Enter your email address.';
  else if (!EMAIL_PATTERN.test(email)) errors.email = 'Enter a valid email address, like alex@example.com.';

  const phone = typeof body.phone === 'string' ? body.phone.trim().slice(0, 24) : '';
  if (!phone) errors.phone = 'Enter your phone number.';
  else if (!PHONE_PATTERN.test(phone)) errors.phone = 'Use digits, spaces, brackets, + or - only.';
  else {
    const digits = phone.replace(/\D/g, '');
    if (digits.length < 7 || digits.length > 15) errors.phone = 'Enter a phone number with 7 to 15 digits.';
  }

  const country = cleanText(body.country, 80);
  if (!country) errors.country = 'Enter your country.';
  else if (country.length < 2) errors.country = 'Enter at least 2 characters.';
  else if (country.length > 60) errors.country = 'Use 60 characters or fewer.';

  const city = cleanText(body.city, 80);
  if (!city) errors.city = 'Enter your city.';
  else if (city.length < 2) errors.city = 'Enter at least 2 characters.';
  else if (city.length > 60) errors.city = 'Use 60 characters or fewer.';

  const model = cleanText(body.model, 60);
  if (!ALLOWED_MODELS.has(model)) errors.model = 'Choose a model.';

  const dealership = cleanText(body.dealership, 80);
  if (!ALLOWED_DEALERSHIPS.has(dealership)) errors.dealership = 'Choose a dealership.';

  const date = cleanText(body.date, 10);
  const parsedDate = parseISODate(date);
  if (!date) errors.date = 'Choose a preferred date.';
  else if (!parsedDate) errors.date = 'Enter a valid date.';
  else {
    const today = new Date(`${todayISO()}T00:00:00`);
    if (parsedDate < today) errors.date = 'Choose today or a later date.';
  }

  return { errors, data: { name, email, phone, country, city, model, dealership, date } };
}

function sendJson(res, status, payload, extraHeaders = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders
  });
  res.end(JSON.stringify(payload));
}

function readJsonBody(req, limit = 16384) {
  return new Promise((resolvePromise, reject) => {
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        tooLarge = true;
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (tooLarge) {
        reject(Object.assign(new Error('Request too large'), { code: 'too_large' }));
        return;
      }
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        const parsed = raw ? JSON.parse(raw) : {};
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          reject(Object.assign(new Error('Invalid body'), { code: 'bad_json' }));
          return;
        }
        resolvePromise(parsed);
      } catch {
        reject(Object.assign(new Error('Invalid JSON'), { code: 'bad_json' }));
      }
    });
    req.on('error', reject);
  });
}

function isRateLimited(req) {
  const ip = req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  const recent = (rateBuckets.get(ip) || []).filter((time) => now - time < RATE_WINDOW_MS);
  if (recent.length >= RATE_MAX) {
    rateBuckets.set(ip, recent);
    return true;
  }
  recent.push(now);
  rateBuckets.set(ip, recent);
  if (rateBuckets.size > 2000) {
    for (const [key, times] of rateBuckets) {
      if (!times.some((time) => now - time < RATE_WINDOW_MS)) rateBuckets.delete(key);
    }
  }
  return false;
}

async function handleTestDriveRequest(req, res) {
  if (req.method !== 'POST') {
    sendJson(res, 405, { ok: false, message: 'Method not allowed.' }, { Allow: 'POST' });
    return;
  }

  const contentType = String(req.headers['content-type'] || '').toLowerCase();
  if (!contentType.startsWith('application/json')) {
    sendJson(res, 415, { ok: false, message: 'Send the request as JSON.' });
    return;
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch (error) {
    if (error && error.code === 'too_large') sendJson(res, 413, { ok: false, message: 'Request is too large.' });
    else sendJson(res, 400, { ok: false, message: 'Invalid request. Please try again.' });
    return;
  }

  // Hidden honeypot field: pretend success for simple bots, but store nothing.
  if (typeof body.company === 'string' && body.company.trim()) {
    sendJson(res, 201, { ok: true });
    return;
  }

  const { errors, data } = validateSubmission(body);
  if (Object.keys(errors).length) {
    sendJson(res, 400, { ok: false, message: 'Check the highlighted fields.', errors });
    return;
  }

  if (isRateLimited(req)) {
    sendJson(res, 429, { ok: false, message: 'Too many requests. Please try again in a few minutes.' }, { 'Retry-After': '600' });
    return;
  }

  const record = {
    id: randomUUID(),
    createdAt: new Date().toISOString(),
    ...data
  };

  try {
    await mkdir(dataDir, { recursive: true });
    await appendFile(submissionsFile, `${JSON.stringify(record)}\n`, { encoding: 'utf8', mode: 0o600 });
  } catch (error) {
    console.error('Test-drive request could not be saved:', error.message);
    sendJson(res, 500, { ok: false, message: 'The request could not be saved. Please try again.' });
    return;
  }

  sendJson(res, 201, { ok: true });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    let pathname = decodeURIComponent(url.pathname);

    if (pathname === '/api/test-drive') {
      await handleTestDriveRequest(req, res);
      return;
    }

    // Stored form requests are private and never served as static files.
    if (pathname === '/data' || pathname.startsWith('/data/')) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8', Allow: 'GET, HEAD' });
      res.end('Method not allowed');
      return;
    }

    if (pathname.endsWith('/')) pathname += 'index.html';
    const filePath = normalize(join(root, pathname));
    if (filePath !== root && !filePath.startsWith(root + sep)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }
    const data = await readFile(filePath);
    res.writeHead(200, {
      'Content-Type': types[extname(filePath).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff'
    });
    res.end(req.method === 'HEAD' ? undefined : data);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  }
});

server.listen(port, '0.0.0.0', () => {
  console.log(`BMW landing page running at http://localhost:${port}`);
});
