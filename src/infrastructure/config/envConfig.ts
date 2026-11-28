export type RuntimeEnvironment = 'development' | 'production';

export interface EnvConfig {
  readonly environment: RuntimeEnvironment;
  readonly isDevelopment: boolean;
  readonly isProduction: boolean;
  readonly isDevPreview: boolean;
  readonly stageNumber: number;
  readonly totalStages: number;
  readonly databaseName: string;
  readonly databaseVersion: number;
  readonly metaStoreName: string;
  readonly logStorageKey: string;
  readonly maxStoredLogs: number;
  readonly defaultHashRoute: string;
  readonly themeStorageKey: string;
  readonly sessionStorageKey: string;
  readonly apiBaseUrl: string;
  readonly s3PublicBaseUrl?: string;
  readonly initialSuperAdminEmail?: string;
  readonly initialSuperAdminTempPassword?: string;
}

export const DEFAULT_API_BASE_URL = 'https://meraj313-5050.liara.run/api';

function resolveRuntimeEnvironment(): RuntimeEnvironment {
  if (typeof import.meta !== 'undefined' && import.meta.env) {
    return import.meta.env.PROD ? 'production' : 'development';
  }
  return 'development';
}

function readOptionalEnvString(key: string): string | undefined {
  if (typeof import.meta !== 'undefined' && import.meta.env) {
    const val = (import.meta.env as Record<string, string | boolean | undefined>)[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  }
  return undefined;
}

function normalizeBaseUrl(rawUrl: string): string {
  return rawUrl.trim().replace(/\/+$/, '');
}

export function resolveApiBaseUrl(options?: {
  configuredUrl?: string;
  isDev?: boolean;
  hasHttpWindow?: boolean;
}): string {
  const configured =
    options?.configuredUrl !== undefined
      ? options.configuredUrl
      : typeof import.meta !== 'undefined' && import.meta.env
        ? (import.meta.env as Record<string, string | undefined>).VITE_API_URL
        : undefined;
  if (typeof configured === 'string' && configured.trim().length > 0) {
    return normalizeBaseUrl(configured);
  }

  const isDev =
    options?.isDev !== undefined
      ? options.isDev
      : Boolean(typeof import.meta !== 'undefined' && import.meta.env?.DEV);
  const hasHttpWindow =
    options?.hasHttpWindow !== undefined
      ? options.hasHttpWindow
      : typeof window !== 'undefined' &&
        typeof window.location?.protocol === 'string' &&
        (window.location.protocol === 'http:' || window.location.protocol === 'https:');

  if (isDev && hasHttpWindow) {
    return '/api';
  }

  return DEFAULT_API_BASE_URL;
}

function resolveDevPreviewFlag(isDev: boolean): boolean {
  if (isDev) {
    return true;
  }
  const flag = readOptionalEnvString('VITE_ENABLE_DEV_PREVIEW');
  return flag === 'true';
}

const currentEnvironment = resolveRuntimeEnvironment();
const isDevelopment = currentEnvironment === 'development';
const rawS3PublicBaseUrl = readOptionalEnvString('VITE_S3_PUBLIC_BASE_URL');

export const envConfig: EnvConfig = Object.freeze({
  environment: currentEnvironment,
  isDevelopment,
  isProduction: currentEnvironment === 'production',
  isDevPreview: resolveDevPreviewFlag(isDevelopment),
  stageNumber: 31,
  totalStages: 31,
  databaseName: 'MerajAndishehDB',
  databaseVersion: 21,
  metaStoreName: '_meta',
  logStorageKey: 'meraj_andisheh_logs_v1',
  maxStoredLogs: 200,
  defaultHashRoute: '#/',
  themeStorageKey: 'meraj_andisheh_theme_v1',
  sessionStorageKey: 'meraj_andisheh_session_token_v1',
  apiBaseUrl: resolveApiBaseUrl(),
  s3PublicBaseUrl: rawS3PublicBaseUrl ? normalizeBaseUrl(rawS3PublicBaseUrl) : undefined,
  initialSuperAdminEmail: readOptionalEnvString('VITE_INITIAL_SUPERADMIN_EMAIL'),
  initialSuperAdminTempPassword: readOptionalEnvString('VITE_INITIAL_SUPERADMIN_TEMP_PASSWORD'),
});
