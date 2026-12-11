import { decodeAccessToken, isTokenExpired } from "../auth/jwt";
import { backendUrl } from "../config/config";
import axios, {
  AxiosError,
  type AxiosInstance,
  type AxiosResponse,
  type InternalAxiosRequestConfig,
} from "axios";

// Customer Error Class
export class ApiClientError extends Error {
  status: number;
  code?: string;
  details?: unknown;
  constructor(
    message: string,
    status: number,
    code?: string,
    details?: unknown,
    // public readonly requestId: string,
  ) {
    super(message);
    this.name = "ApiClientError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

// Token storage - In Memory
let accessToken: string | null = null;

export const authTokenStore = {
  get: () => accessToken,
  set: (token: string | null) => {
    accessToken = token;
  },
  clear: () => {
    accessToken = null;
  },
};

// Axios Instance
export const api: AxiosInstance = axios.create({
  baseURL: backendUrl,
  withCredentials: true, // Required for cross-origin HttpOnly cookies
  headers: {
    "Content-Type": "application/json",
    Accept: "application/json",
  },
  timeout: 10_000, // 10 seconds
});

// Reads token whether backend send it in Authorization Header ior JSON body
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

// Helper for React Router loaders: returns valid token (refreshing silently on F5) or null
export async function getValidToken(): Promise<string | null> {
  const current = authTokenStore.get();
  if (current && !isTokenExpired(current) && decodeAccessToken(current))
    return current;
  try {
    return await refreshAccessToken();
  } catch {
    authTokenStore.clear();
    return null;
  }
}

// Request Interceptor: Attach In-Memory Access Token to AuthZ Header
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

// Response Interceptor: Single-Flight 401 Refresh via HttpOnly Cookie
interface RetryableRequestConfig extends InternalAxiosRequestConfig {
  _retry?: boolean;
}

let onForceLogout: (() => void) | null = null;
export function registerLogoutHandler(handler: () => void) {
  onForceLogout = handler;
}

api.interceptors.response.use(
  (response) => response,
  async (
    error: AxiosError<{ message?: string; code?: string; errors?: unknown }>,
  ) => {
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
        // Reuse the same single-flight refreshPromise automatically
        const newToken = await refreshAccessToken();
        originalRequest.headers.Authorization = `Bearer ${newToken}`;
        return api(originalRequest); // retry the failed request
      } catch {
        authTokenStore.clear();
        onForceLogout?.();

        return Promise.reject(
          new ApiClientError(
            "Session expired. Please log in again",
            401,
            "REFRESH_FAILED",
          ),
        );
      }
    }

    const normalizedMessage =
      error.response?.data?.message ||
      (error.code === "ECONNABORTED"
        ? "Request timed out. Please try again"
        : error.message) ||
      "An unexpected error occurred";

    return Promise.reject(
      new ApiClientError(
        normalizedMessage,
        status,
        error.response?.data?.code,
        error.response?.data?.errors,
      ),
    );
  },
);

// export interface FetchJsonOptions extends Omit<RequestInit, "body"> {
//     body?: unknown;
//     idempotencyKey?: string;
// }

// export async function fetchJson<T>(
//     path: string,
//     options: FetchJsonOptions = {},
//     accessToken?: string | null,
// ) {
//     const { body, idempotencyKey, headers: customHeaders, ...rest } = options;
//     const headers = new Headers(customHeaders);
//     headers.set("Accept", "application/json");

//     if (accessToken) {
//         headers.set("Authorization", `Bearer ${accessToken}`);
//     }
//     if (idempotencyKey) {
//         headers.set("Idempotency-Key", idempotencyKey);
//     }

//     let serializedBody: BodyInit | undefined;
//     if (body instanceof FormData) {
//         serializedBody = body;
//     } else if (body !== undefined) {
//         headers.set("Content-Type", "application/json");
//         serializedBody = JSON.stringify(body);
//     }

//     const response = await fetch(`${backendUrl}${path}`, {
//         ...rest,
//         headers,
//         body: serializedBody,
//         signal: options.signal, // Enables request cancellation
//     });

//     // Handle empty responses (e.g. 204 No-Content on DELETE)
//     if (response.status === 204) return undefined as T;

//     const parsed = await response.json().catch(() => null);

//     if (!response.ok) {
//         const err = parsed?.error;
//         throw new ApiClientError(
//             response.status,
//             err?.code ?? "UNKNOWN_ERROR",
//             err?.message ?? `HTTP ${response.status}`,
//             err?.requestId ?? "unknown",
//             err?.details ?? [],
//         );
//     }

//     return parsed as T;
// }

/**
 * How to call it:
 *
 * const controller = new AbortController();
 *
 * 1. GET
 *  await fetchJson<ApiCursorList<IncidentListItem>>(
 *   `/incidents?status=OPEN&severity=P0`,
 *  {
 *   signal: controller.signal
 *  },
 *  accessToken
 *  )
 *
 *
 * 2. POST
 *
 *  await fetchJson<{data: InvestigationResponse}> (
 *   `/incidents/${id}/investigations`,
 *  {
 *   method: 'POST',
 *   idempotencyKey: crypto.randomUUID(),
 *   signal
 *  },
 *  token
 *  );
 *
 *
 * 3. PATCH
 *
 *  await fetchJson<{data: IncidentDetail}> (
 *   `/incidents/${id}`,
 *  {
 *   method: 'PATCh',
 *   body: {
 *      status: 'RESOLVED',
 *      resolutionSummary,
 *      serviceConfirmedWorking: true
 *   }
 *  },
 *  token
 *  );
 *
 *
 * 4. DELETE
 *
 * await fetchJSon<void>(`/services/${serviceId}`, method: {'DELETE'}, token);
 */
