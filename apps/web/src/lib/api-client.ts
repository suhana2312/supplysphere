const API_BASE = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api/v1';
const PLANNING_BASE = process.env.NEXT_PUBLIC_PLANNING_URL || 'http://localhost:8001/api/v1';
const ANALYTICS_BASE = process.env.NEXT_PUBLIC_ANALYTICS_URL || 'http://localhost:8002/api/v1';

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public requestId?: string | null
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface ApiEnvelope<T> {
  success: boolean;
  data: T;
  error?: { code: string; message: string; details?: unknown };
  meta?: { requestId?: string | null; timestamp?: string };
}

function getToken(): string | null {
  if (typeof window === 'undefined') return null;
  return window.sessionStorage.getItem('ss_access_token');
}

export async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers = new Headers(options.headers);
  headers.set('Content-Type', 'application/json');
  if (token) headers.set('Authorization', `Bearer ${token}`);

  const res = await fetch(`${API_BASE}${path}`, { ...options, headers });
  const body = (await res.json().catch(() => ({}))) as ApiEnvelope<T>;

  if (!res.ok || body.success === false) {
    throw new ApiError(
      res.status,
      body.error?.code || 'REQUEST_FAILED',
      body.error?.message || `Request failed with status ${res.status}`,
      body.meta?.requestId
    );
  }
  return body.data;
}

export async function planningFetch<T>(path: string, payload: unknown): Promise<T> {
  const res = await fetch(`${PLANNING_BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: 'Planning service error' }));
    throw new ApiError(res.status, 'PLANNING_ERROR', err.detail || 'Planning request failed');
  }
  return (await res.json()) as T;
}

export async function analyticsFetch<T>(path: string, payload: unknown): Promise<T> {
  const res = await fetch(`${ANALYTICS_BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: 'Analytics service error' }));
    throw new ApiError(res.status, 'ANALYTICS_ERROR', err.detail || 'Analytics request failed');
  }
  return (await res.json()) as T;
}
