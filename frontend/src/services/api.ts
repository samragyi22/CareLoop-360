import axios, { AxiosError, type InternalAxiosRequestConfig } from 'axios';

const rawApiUrl = import.meta.env.VITE_API_URL;
export const API_BASE_URL = (rawApiUrl && rawApiUrl.trim().length > 0
  ? rawApiUrl.trim()
  : 'http://localhost:4000/api/v1'
).replace(/\/+$/, '');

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

export function getApiErrorMessage(err: unknown, fallback = 'Something went wrong'): string {
  if (axios.isAxiosError(err)) {
    const data = err.response?.data as
      | {
          error?: {
            message?: string;
            details?: Array<{ path?: string; message?: string }>;
          };
        }
      | undefined;
    const detailMsg = data?.error?.details
      ?.map((d) => (d.path ? `${d.path}: ${d.message}` : d.message))
      .filter(Boolean)
      .join('; ');
    if (detailMsg) return detailMsg;
    if (data?.error?.message) return data.error.message;
    if (err.code === 'ECONNABORTED') return 'Request timed out. Please try again.';
    if (!err.response) return 'Unable to reach the CareLoop API server.';
  }
  if (err instanceof Error) return err.message;
  return fallback;
}
