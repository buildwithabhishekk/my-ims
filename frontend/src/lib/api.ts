import axios, {
  AxiosError,
  type AxiosInstance,
  type AxiosResponse,
  type InternalAxiosRequestConfig,
} from "axios";
import { decodeAccessToken, isTokenExpired } from "../auth/jwt";
import { backendUrl } from "../config/config";

export interface BackendErrorEnvelope {
  error?: {
    code?: string;
    message?: string;
    details?: unknown[];
    requestId?: string;
  };
  message?: string;
  code?: string;
  errors?: unknown;
}

export class ApiClientError extends Error {
  status: number;
  code?: string;
  details?: unknown;
  requestId?: string;
  retryAfterSeconds?: number;

  constructor(
    message: string,
    status: number,
    code?: string,
    details?: unknown,
    requestId?: string,
    retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = "ApiClientError";
    this.status = status;
    this.code = code;
    this.details = details;
    this.requestId = requestId;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

let accessToken: string | null = null;
let sessionKnownAbsent = false;

export const authTokenStore = {
  get: () => accessToken,
  set: (token: string | null) => {
    accessToken = token;
    if (token) sessionKnownAbsent = false;
  },
  clear: (knownAbsent = false) => {
    accessToken = null;
    if (knownAbsent) sessionKnownAbsent = true;
  },
};

export const api: AxiosInstance = axios.create({
  baseURL: backendUrl,
  withCredentials: true,
  headers: {
    "Content-Type": "application/json",
    Accept: "application/json",
  },
  timeout: 15_000,
});

// Reads token whether backend sends it in Authorization header or JSON body
export function extractAccessToken(res: AxiosResponse): string | null {
  const authHeader = res.headers?.["authorization"];
  if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
    return authHeader.slice(7);
  }
  return res.data?.data?.accessToken ?? res.data?.accessToken ?? null;
}

// Single-flight refresh promise shared by both Axios 401 interceptor and React Router loaders
let refreshPromise: Promise<string> | null = null;

export async function refreshAccessToken(): Promise<string> {
  if (!refreshPromise) {
    refreshPromise = axios
      .post(
        `${api.defaults.baseURL}/auth/refresh`,
        {},
        { withCredentials: true },
      )
      .then((res) => {
        const token = extractAccessToken(res);
        if (!token) throw new Error("No access token returned from refresh");
        authTokenStore.set(token);
        return token;
      })
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
}

export async function getValidToken(
  options: { forceRefresh?: boolean } = {},
): Promise<string | null> {
  const current = authTokenStore.get();
  if (current && !isTokenExpired(current) && decodeAccessToken(current)) {
    return current;
  }
  if (sessionKnownAbsent && !options.forceRefresh) {
    return null;
  }
  try {
    return await refreshAccessToken();
  } catch {
    authTokenStore.clear(true);
    return null;
  }
}

api.interceptors.request.use(
  (config: InternalAxiosRequestConfig) => {
    const token = authTokenStore.get();
    if (token && config.headers) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error),
);

interface RetryableRequestConfig extends InternalAxiosRequestConfig {
  _retry?: boolean;
}

let onForceLogout: (() => void) | null = null;
export function registerLogoutHandler(handler: () => void) {
  onForceLogout = handler;
}

function parseRetryAfter(headers: unknown): number | undefined {
  if (!headers || typeof headers !== "object") return undefined;
  const raw = (headers as Record<string, unknown>)["retry-after"];
  if (raw === undefined || raw === null) return undefined;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? Math.ceil(parsed) : undefined;
}

api.interceptors.response.use(
  (response) => response,
  async (error: AxiosError<BackendErrorEnvelope>) => {
    const originalRequest = error.config as RetryableRequestConfig | undefined;
    const status = error.response?.status ?? 0;

    if (
      status === 401 &&
      originalRequest &&
      !originalRequest._retry &&
      !originalRequest.url?.includes("/auth/refresh") &&
      !originalRequest.url?.includes("/auth/login")
    ) {
      originalRequest._retry = true;

      try {
        const newToken = await refreshAccessToken();
        originalRequest.headers.Authorization = `Bearer ${newToken}`;
        return api(originalRequest);
      } catch {
        authTokenStore.clear(true);
        onForceLogout?.();

        return Promise.reject(
          new ApiClientError(
            "Session expired. Please log in again.",
            401,
            "REFRESH_FAILED",
          ),
        );
      }
    }

    const envelope = error.response?.data;
    const backendError = envelope?.error;
    const normalizedMessage =
      backendError?.message ||
      envelope?.message ||
      (error.code === "ECONNABORTED"
        ? "Request timed out. Please try again."
        : error.message) ||
      "An unexpected error occurred";

    const code = backendError?.code ?? envelope?.code;
    const details = backendError?.details ?? envelope?.errors;
    const requestId =
      backendError?.requestId ??
      (typeof error.response?.headers?.["x-request-id"] === "string"
        ? error.response.headers["x-request-id"]
        : undefined);
    const retryAfterSeconds = parseRetryAfter(error.response?.headers);

    return Promise.reject(
      new ApiClientError(
        normalizedMessage,
        status,
        code,
        details,
        requestId,
        retryAfterSeconds,
      ),
    );
  },
);
