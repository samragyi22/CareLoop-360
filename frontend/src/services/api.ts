import axios, { AxiosError, type InternalAxiosRequestConfig } from 'axios';

const rawApiUrl = import.meta.env.VITE_API_URL;
const configuredApiUrl = (rawApiUrl && rawApiUrl.trim().length > 0
  ? rawApiUrl.trim()
  : 'http://localhost:4000/api/v1'
).replace(/\/+$/, '');

const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])$/;

// When the page is opened through a tunnel, an API address on "localhost" would mean the
// visitor's own computer. The dev server forwards /api to the real API, so use this page's address.
function resolveApiBaseUrl(): string {
  if (typeof window === 'undefined') return configuredApiUrl;
  try {
    const api = new URL(configuredApiUrl);
    if (LOCAL_HOST.test(api.hostname) && !LOCAL_HOST.test(window.location.hostname)) {
      return `${window.location.origin}${api.pathname}`.replace(/\/+$/, '');
    }
  } catch {
    // not an absolute address: use it as written
  }
  return configuredApiUrl;
}

export const API_BASE_URL = resolveApiBaseUrl();
const THROUGH_TUNNEL = API_BASE_URL !== configuredApiUrl;

let accessToken: string | null = null;

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

export function getAccessToken(): string | null {
  return accessToken;
}

export const api = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
    // ngrok's free plan puts a warning page in front of requests that do not carry this.
    ...(THROUGH_TUNNEL ? { 'ngrok-skip-browser-warning': '1' } : {}),
  },
  timeout: 15000,
});

api.interceptors.request.use((config: InternalAxiosRequestConfig) => {
  if (accessToken) {
    config.headers.Authorization = `Bearer ${accessToken}`;
  }
  return config;
});

type RefreshHandler = () => Promise<string | null>;
let refreshHandler: RefreshHandler | null = null;
let refreshInFlight: Promise<string | null> | null = null;

export function registerRefreshHandler(handler: RefreshHandler | null): void {
  refreshHandler = handler;
}

interface RetryableRequestConfig extends InternalAxiosRequestConfig {
  _retry?: boolean;
}

api.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    const original = error.config as RetryableRequestConfig | undefined;
    const status = error.response?.status;
    const isAuthEndpoint =
      original?.url?.includes('/auth/login') ||
      original?.url?.includes('/auth/register') ||
      original?.url?.includes('/auth/refresh') ||
      original?.url?.includes('/auth/logout');

    if (
      status === 401 &&
      original &&
      !original._retry &&
      !isAuthEndpoint &&
      refreshHandler
    ) {
      original._retry = true;
      if (!refreshInFlight) {
        refreshInFlight = refreshHandler().finally(() => {
          refreshInFlight = null;
        });
      }
      const newToken = await refreshInFlight;
      if (newToken) {
        original.headers.Authorization = `Bearer ${newToken}`;
        return api(original);
      }
    }

    return Promise.reject(error);
  }
);

// What to tell a person when a request fails. Field paths and status codes are for developers, so
// only the server's own sentence is passed through; otherwise the caller's plain fallback is used.
export function getApiErrorMessage(err: unknown, fallback = 'Something went wrong'): string {
  if (axios.isAxiosError(err)) {
    if (err.code === 'ECONNABORTED') return 'That took too long. Please try again.';
    if (!err.response) return 'CareLoop is not reachable right now. Check your connection and try again.';
    const data = err.response.data as
      | { error?: { code?: string; message?: string; details?: unknown } }
      | undefined;
    const details = Array.isArray(data?.error?.details)
      ? (data.error.details as Array<{ message?: string }>)
          .map((d) => d.message)
          .filter((m): m is string => Boolean(m))
      : [];
    if (details.length > 0) return [...new Set(details)].join('. ');
    if (err.response.status === 429) return 'Too many tries in a short time. Please wait a minute and try again.';
    if (err.response.status >= 500) return fallback;
    if (data?.error?.message) return data.error.message;
    return fallback;
  }
  return fallback;
}
