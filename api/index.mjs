import { createApp } from '../server/dist/app.js';
import { loadConfig } from '../server/dist/config.js';

let cachedApp;

function getApp() {
  if (!cachedApp) {
    const config = loadConfig();
    const instance = createApp(config);
    cachedApp = instance.app;
  }
  return cachedApp;
}

export default function handler(req, res) {
  const rawUrl = req.url || '/';
  const parsed = new URL(rawUrl, 'http://localhost');
  const routeParam = parsed.searchParams.get('__route');
  if (routeParam !== null) {
    parsed.searchParams.delete('__route');
    const cleanPath = routeParam.replace(/^\/+/, '');
    const qs = parsed.searchParams.toString();
    req.url = `/api/${cleanPath}${qs ? `?${qs}` : ''}`;
  }
  const app = getApp();
  return app(req, res);
}
