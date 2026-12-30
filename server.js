const express = require('express');
const fs = require('fs');
const path = require('path');

const app = express();
const port = Number(process.env.PORT || 8080);
const host = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';

const FAVICON_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#214E3A"/><text x="50%" y="54%" dominant-baseline="middle" text-anchor="middle" font-size="34" font-weight="700" fill="#FFFFFF" font-family="sans-serif">史</text></svg>';

const PUBLIC_DIR = path.join(__dirname, 'public');
const FIREBASE_BUNDLE_PATH = path.join(PUBLIC_DIR, 'firebase-client.js');

app.disable('x-powered-by');

app.use((req, res, next) => {
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

app.get('/healthz', (req, res) => {
  res.status(200).json({ ok: true });
});

app.get('/favicon.ico', (req, res) => {
  res.setHeader('Content-Type', 'image/svg+xml');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.status(200).send(FAVICON_SVG);
});

// Graceful local-mode fallback when user runs without configuring Firebase cloud sync
app.get('/firebase-client.js', (req, res, next) => {
  if (fs.existsSync(FIREBASE_BUNDLE_PATH)) {
    return next();
  }
  res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.status(200).send('window.FinCloudSync = null;');
});

app.use(express.static(PUBLIC_DIR, {
  etag: true,
  maxAge: '1h',
  setHeaders(res, filePath) {
    if (filePath.endsWith('.html') || filePath.endsWith('manifest.json') || filePath.endsWith('sw.js')) {
      res.setHeader('Cache-Control', 'no-cache');
    }
  }
}));

app.get('*', (req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

app.listen(port, host, () => {
  console.log(`Server listening at http://localhost:${port}`);
});
