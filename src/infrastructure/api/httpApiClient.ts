import type { ISessionTokenStore } from '../../core/abstractions/authRepository';
import type { ILogger } from '../../core/abstractions/ILogger';
import { emitApiToast } from './toastBus';

export const DEFAULT_NETWORK_ERROR_MESSAGE =
  'خطا در برقراری ارتباط با سرور. لطفاً اتصال اینترنت خود را بررسی کنید.';
export const DEFAULT_CORS_OR_NETWORK_ERROR_MESSAGE =
  'خطا در برقراری ارتباط با سرور. اتصال اینترنت یا مجاز بودن دامنه سایت در تنظیمات CORS سرور را بررسی کنید.';
export const DEFAULT_SERVER_ERROR_MESSAGE =
  'خطای غیرمنتظره در پردازش درخواست سرور رخ داد.';

export class ApiHttpError extends Error {
  public readonly status: number;
  public readonly serverMessage: string;
  public readonly payload: unknown;

  constructor(status: number, serverMessage: string, payload?: unknown) {
    super(serverMessage);
    this.name = 'ApiHttpError';
    this.status = status;
    this.serverMessage = serverMessage;
    this.payload = payload;
  }
}

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  query?: Record<string, string | number | boolean | null | undefined>;
  headers?: Record<string, string>;
  /** When true, skips attaching Authorization Bearer token */
  skipAuth?: boolean;
  /** When true, suppresses automatic error toast emission */
  silentToast?: boolean;
  /** Optional AbortSignal */
  signal?: AbortSignal;
}

export type FetchLike = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

export interface HttpApiClientOptions {
  baseUrl: string;
  sessionTokenStore: ISessionTokenStore;
  logger?: ILogger;
  fetchFn?: FetchLike;
}

export function isAllowedHttpOrHttpsUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function extractErrorMessage(payload: unknown, fallbackStatus: number): string {
  if (payload && typeof payload === 'object') {
    const rec = payload as Record<string, unknown>;
    if (typeof rec.error === 'string' && rec.error.trim().length > 0) {
      return rec.error.trim();
    }
    if (typeof rec.message === 'string' && rec.message.trim().length > 0) {
      return rec.message.trim();
    }
    if (Array.isArray(rec.errors) && rec.errors.length > 0) {
      const first = rec.errors[0];
      if (typeof first === 'string' && first.trim().length > 0) {
        return first.trim();
      }
      if (
        first &&
        typeof first === 'object' &&
        typeof (first as Record<string, unknown>).message === 'string'
      ) {
        return String((first as Record<string, unknown>).message).trim();
      }
    }
  }
  if (typeof payload === 'string' && payload.trim().length > 0 && payload.trim().length < 300) {
    return payload.trim();
  }
  if (fallbackStatus === 401) {
    return 'نشست کاربری معتبر نیست. لطفاً دوباره وارد شوید.';
  }
  if (fallbackStatus === 403) {
    return 'شما دسترسی لازم برای انجام این عملیات را ندارید.';
  }
  if (fallbackStatus === 404) {
    return 'مورد درخواستی در سرور یافت نشد.';
  }
  return DEFAULT_SERVER_ERROR_MESSAGE;
}

export class HttpApiClient {
  public readonly baseUrl: string;
  public readonly sessionTokenStore: ISessionTokenStore;
  private readonly logger?: ILogger;
  private readonly fetchFn: FetchLike;

  constructor(options: HttpApiClientOptions) {
    this.baseUrl = options.baseUrl.trim().replace(/\/+$/, '');
    this.sessionTokenStore = options.sessionTokenStore;
    this.logger = options.logger;
    this.fetchFn =
      options.fetchFn ??
      ((input, init) => {
        if (typeof globalThis.fetch !== 'function') {
          throw new Error('Global fetch is not available in this runtime.');
        }
        return globalThis.fetch(input, init);
      });
  }

  public buildUrl(
    path: string,
    query?: Record<string, string | number | boolean | null | undefined>,
  ): string {
    const normalizedPath = path.startsWith('/') ? path : `/${path}`;
    const fullBase = `${this.baseUrl}${normalizedPath}`;
    if (!query) {
      return fullBase;
    }

    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined || value === null) {
        continue;
      }
      const strVal = String(value);
      if (strVal.length === 0) {
        continue;
      }
      params.set(key, strVal);
    }

    const qs = params.toString();
    return qs ? `${fullBase}?${qs}` : fullBase;
  }

  public getAuthToken(): string | null {
    return this.sessionTokenStore.getRawToken();
  }

  public setAuthToken(token: string | null): void {
    if (token && token.trim().length > 0) {
      this.sessionTokenStore.setRawToken(token.trim());
    } else {
      this.sessionTokenStore.clearRawToken();
    }
  }

  public clearAuthToken(): void {
    this.sessionTokenStore.clearRawToken();
  }

  public async requestJson<T>(
    path: string,
    options: ApiRequestOptions = {},
  ): Promise<T> {
    const method = options.method ?? 'GET';
    const url = this.buildUrl(path, options.query);

    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...(options.headers ?? {}),
    };

    if (!options.skipAuth) {
      const token = this.sessionTokenStore.getRawToken();
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
    }

    let bodyPayload: BodyInit | undefined;
    if (options.body !== undefined) {
      headers['Content-Type'] = headers['Content-Type'] ?? 'application/json';
      bodyPayload = JSON.stringify(options.body);
    }

    let response: Response;
    try {
      response = await this.fetchFn(url, {
        method,
        headers,
        body: bodyPayload,
        signal: options.signal,
      });
    } catch (networkErr) {
      const isCrossOriginBrowserRequest = (() => {
        if (typeof window === 'undefined' || !window.location?.origin) {
          return false;
        }
        if (!isAllowedHttpOrHttpsUrl(url)) {
          return false;
        }
        try {
          return new URL(url).origin !== window.location.origin;
        } catch {
          return false;
        }
      })();
      const message = isCrossOriginBrowserRequest
        ? DEFAULT_CORS_OR_NETWORK_ERROR_MESSAGE
        : DEFAULT_NETWORK_ERROR_MESSAGE;
      this.logger?.error('API_NETWORK_ERROR', {
        method,
        path,
        url,
        crossOrigin: isCrossOriginBrowserRequest,
        error: networkErr instanceof Error ? networkErr.message : String(networkErr),
      });
      if (!options.silentToast) {
        emitApiToast({ variant: 'error', message });
      }
      throw new ApiHttpError(0, message, networkErr);
    }

    let parsedBody: unknown = null;
    const contentType = response.headers?.get?.('content-type') ?? '';
    try {
      if (response.status !== 204) {
        if (contentType.includes('application/json')) {
          parsedBody = await response.json();
        } else {
          const text = await response.text();
          if (text) {
            try {
              parsedBody = JSON.parse(text);
            } catch {
              parsedBody = text;
            }
          }
        }
      }
    } catch {
      parsedBody = null;
    }

    if (!response.ok) {
      const serverMessage = extractErrorMessage(parsedBody, response.status);
      this.logger?.warn('API_HTTP_ERROR', {
        method,
        path,
        status: response.status,
        error: serverMessage,
      });
      if (!options.silentToast) {
        emitApiToast({ variant: 'error', message: serverMessage });
      }
      throw new ApiHttpError(response.status, serverMessage, parsedBody);
    }

    return parsedBody as T;
  }

  public get<T>(
    path: string,
    query?: ApiRequestOptions['query'],
    options?: Omit<ApiRequestOptions, 'method' | 'query'>,
  ): Promise<T> {
    return this.requestJson<T>(path, { ...options, method: 'GET', query });
  }

  public post<T>(
    path: string,
    body?: unknown,
    options?: Omit<ApiRequestOptions, 'method' | 'body'>,
  ): Promise<T> {
    return this.requestJson<T>(path, { ...options, method: 'POST', body });
  }

  public put<T>(
    path: string,
    body?: unknown,
    options?: Omit<ApiRequestOptions, 'method' | 'body'>,
  ): Promise<T> {
    return this.requestJson<T>(path, { ...options, method: 'PUT', body });
  }

  public patch<T>(
    path: string,
    body?: unknown,
    options?: Omit<ApiRequestOptions, 'method' | 'body'>,
  ): Promise<T> {
    return this.requestJson<T>(path, { ...options, method: 'PATCH', body });
  }

  public delete<T>(
    path: string,
    options?: Omit<ApiRequestOptions, 'method'>,
  ): Promise<T> {
    return this.requestJson<T>(path, { ...options, method: 'DELETE' });
  }

  /**
   * Uploads raw bytes directly to a backend-issued S3 presigned URL via HTTP PUT.
   * Deliberately omits the API Authorization header to avoid leaking JWT tokens to S3.
   */
  public async uploadToPresignedUrl(
    uploadUrl: string,
    bytes: Uint8Array,
    mimeType: string,
    options?: { silentToast?: boolean },
  ): Promise<void> {
    if (!isAllowedHttpOrHttpsUrl(uploadUrl)) {
      const msg = 'آدرس آپلود ابری نامعتبر است.';
      if (!options?.silentToast) {
        emitApiToast({ variant: 'error', message: msg });
      }
      throw new ApiHttpError(400, msg);
    }

    const bodyCopy = new Uint8Array(bytes.byteLength);
    bodyCopy.set(bytes);

    let response: Response;
    try {
      response = await this.fetchFn(uploadUrl, {
        method: 'PUT',
        headers: {
          'Content-Type': mimeType || 'application/octet-stream',
        },
        body: bodyCopy,
      });
    } catch (networkErr) {
      const msg = 'آپلود فایل روی فضای ابری ناموفق بود. لطفاً دوباره تلاش کنید.';
      this.logger?.error('S3_PRESIGNED_UPLOAD_NETWORK_ERROR', {
        error: networkErr instanceof Error ? networkErr.message : String(networkErr),
      });
      if (!options?.silentToast) {
        emitApiToast({ variant: 'error', message: msg });
      }
      throw new ApiHttpError(0, msg, networkErr);
    }

    if (!response.ok) {
      const msg = `آپلود فایل روی فضای ابری با خطا مواجه شد (کد ${response.status}).`;
      this.logger?.error('S3_PRESIGNED_UPLOAD_HTTP_ERROR', {
        status: response.status,
      });
      if (!options?.silentToast) {
        emitApiToast({ variant: 'error', message: msg });
      }
      throw new ApiHttpError(response.status, msg);
    }
  }

  /**
   * Downloads raw bytes from an explicit HTTP(S) URL (e.g., S3 presigned download or public media URL).
   */
  public async fetchBinaryFromUrl(
    url: string,
  ): Promise<{ bytes: Uint8Array; mimeType: string } | null> {
    if (!isAllowedHttpOrHttpsUrl(url)) {
      return null;
    }
    try {
      const response = await this.fetchFn(url, { method: 'GET' });
      if (!response.ok) {
        return null;
      }
      const buffer = await response.arrayBuffer();
      const mimeType =
        response.headers?.get?.('content-type') || 'application/octet-stream';
      return {
        bytes: new Uint8Array(buffer),
        mimeType,
      };
    } catch {
      return null;
    }
  }
}
