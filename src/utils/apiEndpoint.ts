const API_BASE_STORAGE_KEY = 'aura_api_base_url';

export function getApiBaseUrl(): string {
  const fromBuild = String(import.meta.env.VITE_API_BASE_URL || '').trim();
  let fromStorage = '';
  try {
    fromStorage = String(localStorage.getItem(API_BASE_STORAGE_KEY) || '').trim();
  } catch {
    // Storage may be unavailable in a restricted WebView.
  }
  return (fromStorage || fromBuild).replace(/\/+$/, '');
}

export function setApiBaseUrl(value: string): void {
  const normalized = value.trim().replace(/\/+$/, '');
  if (!normalized) {
    localStorage.removeItem(API_BASE_STORAGE_KEY);
    return;
  }
  localStorage.setItem(API_BASE_STORAGE_KEY, normalized);
}

export function apiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const base = getApiBaseUrl();
  if (!base) return path;
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
}

export function apiWebSocketUrl(path: string): string {
  const base = getApiBaseUrl();
  if (base) {
    const url = new URL(path, `${base}/`);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    return url.toString();
  }
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}${path}`;
}
