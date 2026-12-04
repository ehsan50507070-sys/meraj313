import type { IAnnouncementDismissStorage } from '../core/abstractions/announcementDismissStorage';
import type { ISessionTokenStore } from '../core/abstractions/authRepository';
import type { IClock } from '../core/abstractions/IClock';
import type { AppUser } from '../core/domain/auth';
import { CommentStatus } from '../core/domain/comments';
import { ContentStatus } from '../core/domain/content';
import { ContentRequestStatus } from '../core/domain/requests';
import * as XLSX from 'xlsx';
import type { AgeGroup, Topic } from '../core/domain/taxonomy';
import { applyAgeGroupRulesWithMeta } from '../core/services/ageRuleService';
import {
  buildBackupFileName,
  buildFullBackupWorkbook,
  buildSampleTemplateWorkbook,
  EXCEL_SHEET_NAMES,
  parseExcelBackupBuffer,
} from '../core/services/excelBackupEngine';
import { FileUploadService } from '../core/services/fileUploadService';
import {
  MAX_UPLOAD_BYTES,
  validateUploadedFile,
} from '../core/services/fileValidationService';
import {
  matchBestCategoryTopic,
  parseGeminiSmartPaste,
} from '../core/services/geminiSmartPasteParser';
import { SearchNormalizer } from '../core/services/searchNormalizer';
import { validateCspPolicy } from '../core/services/securityAuditService';
import {
  ApiAuthServiceAdapter,
  ApiAuthStateCache,
  ApiOtpServiceAdapter,
  ApiPermissionPolicyAdapter,
} from '../infrastructure/api/ApiAuthAdapters';
import {
  ApiContentCache,
  ApiContentCatalogAdapter,
  ApiContentDetailAdapter,
  ApiContentManagementAdapter,
  ApiDownloadServiceAdapter,
  ApiSmartImportAdapter,
} from '../infrastructure/api/ApiContentAdapters';
import { ApiFileStorage } from '../infrastructure/api/ApiFileStorage';
import {
  ApiAnalyticsDashboardServiceAdapter,
  ApiAnnouncementServiceAdapter,
  ApiGamePortalServiceAdapter,
  ApiHomeAnnouncementsCache,
  ApiHomePageServiceAdapter,
} from '../infrastructure/api/ApiHomeGamesAnalyticsAdapters';
import {
  ApiCommentServiceAdapter,
  ApiContentRequestServiceAdapter,
  ApiInteractionServiceAdapter,
} from '../infrastructure/api/ApiInteractionsAdapters';
import {
  ApiStaffManagementAdapter,
  ApiTaxonomyRepository,
} from '../infrastructure/api/ApiStaffAndTaxonomyAdapters';
import {
  formatUploadHttpErrorMessage,
  HttpApiClient,
  type FetchLike,
} from '../infrastructure/api/httpApiClient';
import {
  resetApiToastDedupeState,
  subscribeApiToasts,
  type ApiToastPayload,
} from '../infrastructure/api/toastBus';
import { SystemClock } from '../infrastructure/clock/SystemClock';
import {
  DEFAULT_API_BASE_URL,
  envConfig,
  resolveApiBaseUrl,
} from '../infrastructure/config/envConfig';
import { IndexedDbAdminRepository } from '../infrastructure/data/IndexedDbAdminRepository';
import { IndexedDbAnnouncementRepository } from '../infrastructure/data/IndexedDbAnnouncementRepository';
import { IndexedDbAuthRepository } from '../infrastructure/data/IndexedDbAuthRepository';
import { IndexedDbCommentRepository } from '../infrastructure/data/IndexedDbCommentRepository';
import { IndexedDbContentRepository } from '../infrastructure/data/IndexedDbContentRepository';
import { IndexedDbContentRequestRepository } from '../infrastructure/data/IndexedDbContentRequestRepository';
import { IndexedDbDailyStatRepository } from '../infrastructure/data/IndexedDbDailyStatRepository';
import { IndexedDbDataStore } from '../infrastructure/data/IndexedDbDataStore';
import { IndexedDbDownloadEventRepository } from '../infrastructure/data/IndexedDbDownloadEventRepository';
import { IndexedDbGameRepository } from '../infrastructure/data/IndexedDbGameRepository';
import { IndexedDbInteractionRepository } from '../infrastructure/data/IndexedDbInteractionRepository';
import { IndexedDbLayoutRepository } from '../infrastructure/data/IndexedDbLayoutRepository';
import { IndexedDbTaxonomyRepository } from '../infrastructure/data/IndexedDbTaxonomyRepository';
import { IndexedDbViewEventRepository } from '../infrastructure/data/IndexedDbViewEventRepository';
import { STORE_NAMES } from '../infrastructure/data/migrations';
import { AppLogger } from '../infrastructure/logging/AppLogger';
import { DevEmailSender } from '../infrastructure/messaging/DevEmailSender';
import { DevSmsSender } from '../infrastructure/messaging/DevSmsSender';
import { BrowserPasswordHasher } from '../infrastructure/security/BrowserPasswordHasher';
import { HmacDownloadTokenProtector } from '../infrastructure/security/HmacDownloadTokenProtector';
import { Html5GamePackageService } from '../infrastructure/storage/html5GamePackageService';
import { installIteratorPolyfill } from '../polyfills/iteratorPolyfill';
import {
  ADMIN_ROUTES,
  canAccessAdminPanel,
  canAddAdminContent,
  canSeeAdminNavItem,
} from '../web/admin/adminNavConfig';
import { assert, assertEqual, type UnitTestCase } from './testRunner';

class Stage32MemoryTokenStore implements ISessionTokenStore {
  private token: string | null = null;

  public getRawToken(): string | null {
    return this.token;
  }

  public setRawToken(token: string): void {
    this.token = token;
  }

  public clearRawToken(): void {
    this.token = null;
  }
}

class Stage32MemoryDismissStorage implements IAnnouncementDismissStorage {
  private readonly dismissed = new Set<number>();

  public getDismissedIds(): number[] {
    return Array.from(this.dismissed);
  }

  public dismissAnnouncement(id: number): void {
    this.dismissed.add(id);
  }

  public isDismissed(id: number): boolean {
    return this.dismissed.has(id);
  }

  public clearDismissed(): void {
    this.dismissed.clear();
  }
}

class Stage32FakeClock implements IClock {
  private iso: string;
  private readonly inner = new SystemClock();

  constructor(initialIso = '2026-11-28T10:00:00.000Z') {
    this.iso = initialIso;
  }

  public now(): Date {
    return new Date(this.iso);
  }

  public nowUtcIso(): string {
    return this.iso;
  }

  public nowJalali(): string {
    return this.inner.toJalali(this.now());
  }

  public toJalali(date: Date): string {
    return this.inner.toJalali(date);
  }
}

interface RecordedFetchCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  bodyText: string | null;
  bodyBytesLength: number;
}

function normalizeHeaders(headersInit?: HeadersInit): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headersInit) return out;
  if (headersInit instanceof Headers) {
    headersInit.forEach((value, key) => {
      out[key.toLowerCase()] = value;
    });
    return out;
  }
  if (Array.isArray(headersInit)) {
    for (const [k, v] of headersInit) {
      out[k.toLowerCase()] = v;
    }
    return out;
  }
  for (const [k, v] of Object.entries(headersInit)) {
    out[k.toLowerCase()] = v;
  }
  return out;
}

function createJsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

function createMockFetchHarness(
  handler: (call: RecordedFetchCall) => Response | Promise<Response>,
): { calls: RecordedFetchCall[]; fetchFn: FetchLike } {
  const calls: RecordedFetchCall[] = [];
  const fetchFn: FetchLike = async (input, init) => {
    const url = typeof input === 'string' ? input : input.toString();
    const method = (init?.method ?? 'GET').toUpperCase();
    const headers = normalizeHeaders(init?.headers);
    let bodyText: string | null = null;
    let bodyBytesLength = 0;

    if (typeof init?.body === 'string') {
      bodyText = init.body;
      bodyBytesLength = init.body.length;
    } else if (init?.body instanceof Uint8Array) {
      bodyBytesLength = init.body.byteLength;
    } else if (init?.body instanceof ArrayBuffer) {
      bodyBytesLength = init.body.byteLength;
    }

    const call: RecordedFetchCall = {
      url,
      method,
      headers,
      bodyText,
      bodyBytesLength,
    };
    calls.push(call);
    return handler(call);
  };

  return { calls, fetchFn };
}

const SAMPLE_AGE_GROUPS: AgeGroup[] = [
  { id: 1, key: 'child', name: 'کودک', minAge: 6, maxAge: 11, themeKey: 'playful', sortOrder: 1, isActive: true },
  { id: 2, key: 'teen', name: 'نوجوان', minAge: 12, maxAge: 17, themeKey: 'modern', sortOrder: 2, isActive: true },
  { id: 3, key: 'youth', name: 'جوان', minAge: 18, maxAge: 29, themeKey: 'modern', sortOrder: 3, isActive: true },
  { id: 4, key: 'adult', name: 'بزرگسال', minAge: 30, maxAge: null, themeKey: 'editorial', sortOrder: 4, isActive: true },
];

const SUPER_ADMIN_USER: AppUser = {
  id: 1,
  displayName: 'مدیر کل سامانه',
  email: 'admin@meraj313.ir',
  normalizedEmail: 'admin@meraj313.ir',
  emailConfirmed: true,
  phoneNumber: null,
  normalizedPhoneNumber: null,
  phoneNumberConfirmed: false,
  passwordHash: null,
  passwordSalt: null,
  role: 'SuperAdmin',
  ageGroupId: 4,
  personalizationEnabled: true,
  isActive: true,
  isDeleted: false,
  mustChangePassword: false,
  failedLoginCount: 0,
  lockoutEnd: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  lastLoginAt: '2026-11-28T09:00:00.000Z',
};

const MEMBER_USER: AppUser = {
  id: 22,
  displayName: 'علی رضایی',
  email: 'ali@example.com',
  normalizedEmail: 'ali@example.com',
  emailConfirmed: true,
  phoneNumber: '09123456789',
  normalizedPhoneNumber: '09123456789',
  phoneNumberConfirmed: true,
  passwordHash: null,
  passwordSalt: null,
  role: 'Member',
  ageGroupId: 2,
  personalizationEnabled: true,
  isActive: true,
  isDeleted: false,
  mustChangePassword: false,
  failedLoginCount: 0,
  lockoutEnd: null,
  createdAt: '2026-06-01T00:00:00.000Z',
  lastLoginAt: '2026-11-28T09:30:00.000Z',
};

function createTestEnvironment(
  handler: (call: RecordedFetchCall) => Response | Promise<Response>,
) {
  const clock = new Stage32FakeClock();
  const logger = new AppLogger(clock, 'meraj_stage32_test_logs', 100);
  const store = new IndexedDbDataStore(
    'Stage32IsolatedMockDB',
    envConfig.databaseVersion,
    STORE_NAMES.META,
  );
  const tokenStore = new Stage32MemoryTokenStore();
  const { calls, fetchFn } = createMockFetchHarness(handler);
  const apiClient = new HttpApiClient({
    baseUrl: 'https://meraj313-5050.liara.run/api',
    sessionTokenStore: tokenStore,
    logger,
    fetchFn,
  });

  const authCache = new ApiAuthStateCache();
  const contentCache = new ApiContentCache();
  const announcementsCache = new ApiHomeAnnouncementsCache();

  const authRepo = new IndexedDbAuthRepository(store);
  const adminRepo = new IndexedDbAdminRepository(store);
  const localTaxRepo = new IndexedDbTaxonomyRepository(store);
  const contentRepo = new IndexedDbContentRepository(store);
  const interactionRepo = new IndexedDbInteractionRepository(store);
  const commentRepo = new IndexedDbCommentRepository(store);
  const requestRepo = new IndexedDbContentRequestRepository(store);
  const layoutRepo = new IndexedDbLayoutRepository(store);
  const announcementRepo = new IndexedDbAnnouncementRepository(store);
  const gameRepo = new IndexedDbGameRepository(store);
  const downloadRepo = new IndexedDbDownloadEventRepository(store);
  const viewRepo = new IndexedDbViewEventRepository(store);
  const dailyStatRepo = new IndexedDbDailyStatRepository(store);

  const taxonomyRepo = new ApiTaxonomyRepository(apiClient, localTaxRepo);
  const policyService = new ApiPermissionPolicyAdapter(adminRepo, logger, authCache);
  const passwordHasher = new BrowserPasswordHasher();
  const emailSender = new DevEmailSender(logger, '[TEST-EMAIL]');
  const smsSender = new DevSmsSender(logger, '[TEST-SMS]', true);
  const searchNormalizer = new SearchNormalizer();
  const tokenProtector = new HmacDownloadTokenProtector({
    secretKeyBytes: new TextEncoder().encode('stage32-test-hmac-secret-key-2026'),
  });
  const fileStorage = new ApiFileStorage({
    apiClient,
    clock,
    s3PublicBaseUrl: 'https://storage.meraj313.ir',
  });
  const fileUploadService = new FileUploadService(
    fileStorage,
    adminRepo,
    policyService,
    logger,
  );

  return {
    clock,
    logger,
    store,
    tokenStore,
    calls,
    apiClient,
    authCache,
    contentCache,
    announcementsCache,
    authRepo,
    adminRepo,
    localTaxRepo,
    taxonomyRepo,
    contentRepo,
    interactionRepo,
    commentRepo,
    requestRepo,
    layoutRepo,
    announcementRepo,
    gameRepo,
    downloadRepo,
    viewRepo,
    dailyStatRepo,
    policyService,
    passwordHasher,
    emailSender,
    smsSender,
    searchNormalizer,
    tokenProtector,
    fileStorage,
    fileUploadService,
  };
}

export const stage32Tests: UnitTestCase[] = [
  {
    id: 'stage32-bearer-token-header',
    nameKey: 'tests.stage32.bearerTokenHeader.name',
    descriptionKey: 'tests.stage32.bearerTokenHeader.desc',
    run: async () => {
      resetApiToastDedupeState();
      let meReturnsUnauthorized = false;

      const env = createTestEnvironment((call) => {
        if (call.url.endsWith('/auth/me')) {
          if (meReturnsUnauthorized) {
            return createJsonResponse({ error: 'نشست منقضی شده است.' }, 401);
          }
          return createJsonResponse({
            user: {
              id: 22,
              displayName: 'علی رضایی',
              email: 'ali@example.com',
              role: 'Member',
              ageGroupKey: 'teen',
              isActive: true,
            },
          });
        }
        if (call.url.endsWith('/taxonomies/all')) {
          return createJsonResponse({
            ageGroups: SAMPLE_AGE_GROUPS,
            topics: [],
            tags: [],
            persons: [],
            impactLevels: [],
          });
        }
        return createJsonResponse({ ok: true });
      });

      const authService = new ApiAuthServiceAdapter({
        apiClient: env.apiClient,
        taxonomyRepository: env.taxonomyRepo,
        authCache: env.authCache,
        repository: env.authRepo,
        passwordHasher: env.passwordHasher,
        emailSender: env.emailSender,
        clock: env.clock,
        logger: env.logger,
        sessionTokenStore: env.tokenStore,
      });

      env.apiClient.setAuthToken('jwt-stage32-token-abc');
      assertEqual(
        env.tokenStore.getRawToken(),
        'jwt-stage32-token-abc',
        'توکن JWT باید در SessionTokenStore ذخیره شود.',
      );

      const user = await authService.getCurrentUser();
      assert(user !== null, 'فراخوانی GET /auth/me باید کاربر جاری را برگرداند.');
      assertEqual(user.id, 22, 'شناسه کاربر دریافتی از /auth/me باید برابر ۲۲ باشد.');

      const meCall = env.calls.find((c) => c.url.endsWith('/auth/me'));
      assert(Boolean(meCall), 'درخواست به /auth/me باید ثبت شده باشد.');
      assertEqual(
        meCall!.headers['authorization'],
        'Bearer jwt-stage32-token-abc',
        'هدر Authorization: Bearer <token> باید به /auth/me ارسال شود.',
      );

      meReturnsUnauthorized = true;
      const expiredUser = await authService.getCurrentUser();
      assertEqual(expiredUser, null, 'در صورت خطای ۴۰۱ باید کاربر جاری null شود.');
      assertEqual(
        env.apiClient.getAuthToken(),
        null,
        'پس از دریافت ۴۰۱ از /auth/me توکن باید پاک‌سازی شود.',
      );
    },
  },
  {
    id: 'stage32-auth-email-and-password',
    nameKey: 'tests.stage32.authEmailAndPassword.name',
    descriptionKey: 'tests.stage32.authEmailAndPassword.desc',
    run: async () => {
      resetApiToastDedupeState();
      const env = createTestEnvironment((call) => {
        if (call.url.endsWith('/taxonomies/all')) {
          return createJsonResponse({
            ageGroups: SAMPLE_AGE_GROUPS,
            topics: [],
            tags: [],
            persons: [],
            impactLevels: [],
          });
        }
        if (call.url.endsWith('/auth/login-email') && call.method === 'POST') {
          return createJsonResponse({
            token: 'jwt-login-001',
            mustChangePassword: true,
            user: {
              id: 5,
              displayName: 'همکار تست',
              email: 'staff@meraj313.ir',
              role: 'Staff',
              ageGroupKey: 'adult',
              isActive: true,
              permissions: ['content.manage'],
            },
          });
        }
        if (call.url.endsWith('/auth/register-email') && call.method === 'POST') {
          return createJsonResponse({
            token: 'jwt-reg-002',
            user: {
              id: 30,
              displayName: 'مریم کاظمی',
              email: 'maryam@example.com',
              role: 'Member',
              ageGroupKey: 'youth',
              isActive: true,
            },
          });
        }
        if (call.url.endsWith('/auth/change-password') && call.method === 'POST') {
          return createJsonResponse({ ok: true });
        }
        if (call.url.endsWith('/auth/logout') && call.method === 'POST') {
          return createJsonResponse({ ok: true });
        }
        return createJsonResponse({}, 404);
      });

      const authService = new ApiAuthServiceAdapter({
        apiClient: env.apiClient,
        taxonomyRepository: env.taxonomyRepo,
        authCache: env.authCache,
        repository: env.authRepo,
        passwordHasher: env.passwordHasher,
        emailSender: env.emailSender,
        clock: env.clock,
        logger: env.logger,
        sessionTokenStore: env.tokenStore,
      });

      const loginRes = await authService.loginWithEmail({
        email: 'staff@meraj313.ir',
        password: 'TempPassword123!',
      });
      assert(loginRes.ok && loginRes.data, 'ورود ایمیلی باید موفق باشد.');
      assertEqual(
        loginRes.data.user.mustChangePassword,
        true,
        'پرچم mustChangePassword باید از پاسخ سرور خوانده شود.',
      );
      assertEqual(
        env.apiClient.getAuthToken(),
        'jwt-login-001',
        'توکن پس از ورود باید ذخیره شود.',
      );

      const perms = await env.policyService.getUserPermissions(loginRes.data.user);
      assert(
        perms.includes('content.manage'),
        'مجوزهای همکار برگشتی از API باید در کش سیاست دسترسی ثبت شوند.',
      );

      const changeRes = await authService.changePassword({
        userId: 5,
        currentPassword: 'TempPassword123!',
        newPassword: 'NewStrongPassword!99',
      });
      assert(changeRes.ok && changeRes.data, 'تغییر رمز عبور باید موفق باشد.');
      assertEqual(
        changeRes.data.user.mustChangePassword,
        false,
        'پس از تغییر رمز عبور، mustChangePassword باید false شود.',
      );

      const changeCall = env.calls.find((c) => c.url.endsWith('/auth/change-password'));
      assert(Boolean(changeCall), 'درخواست POST /auth/change-password باید ارسال شود.');
      assertEqual(
        changeCall!.headers['authorization'],
        'Bearer jwt-login-001',
        'درخواست تغییر رمز باید هدر Bearer داشته باشد.',
      );

      await authService.logout();
      assertEqual(
        env.apiClient.getAuthToken(),
        null,
        'پس از خروج، توکن باید از کلاینت پاک شود.',
      );
      assert(
        env.calls.some((c) => c.url.endsWith('/auth/logout') && c.method === 'POST'),
        'درخواست POST /auth/logout باید ارسال شود.',
      );

      const regRes = await authService.registerWithEmail({
        email: 'maryam@example.com',
        password: 'StrongPassword123!',
        displayName: 'مریم کاظمی',
        ageGroupId: 3,
      });
      assert(regRes.ok && regRes.data, 'ثبت‌نام ایمیلی باید موفق باشد.');
      const regCall = env.calls.find((c) => c.url.endsWith('/auth/register-email'));
      assert(Boolean(regCall?.bodyText), 'بدنه درخواست ثبت‌نام باید وجود داشته باشد.');
      const regBody = JSON.parse(regCall!.bodyText!) as Record<string, unknown>;
      assertEqual(
        regBody.ageGroupKey,
        'youth',
        'ageGroupId=3 باید به ageGroupKey=youth نگاشت و ارسال شود.',
      );
    },
  },
  {
    id: 'stage32-otp-request-and-verify',
    nameKey: 'tests.stage32.otpRequestAndVerify.name',
    descriptionKey: 'tests.stage32.otpRequestAndVerify.desc',
    run: async () => {
      resetApiToastDedupeState();
      const capturedToasts: ApiToastPayload[] = [];
      const unsubscribe = subscribeApiToasts((t) => capturedToasts.push(t));

      try {
        const env = createTestEnvironment((call) => {
          if (call.url.endsWith('/taxonomies/all')) {
            return createJsonResponse({
              ageGroups: SAMPLE_AGE_GROUPS,
              topics: [],
              tags: [],
              persons: [],
              impactLevels: [],
            });
          }
          if (call.url.endsWith('/auth/otp/request') && call.method === 'POST') {
            return createJsonResponse({
              message: 'کد تایید ارسال شد.',
              expiresInSeconds: 120,
              devCode: '482910',
            });
          }
          if (call.url.endsWith('/auth/otp/verify') && call.method === 'POST') {
            const body = JSON.parse(call.bodyText || '{}') as Record<string, unknown>;
            if (!body.displayName) {
              return createJsonResponse({ needsRegistration: true });
            }
            return createJsonResponse({
              token: 'jwt-otp-777',
              user: {
                id: 41,
                displayName: body.displayName,
                phoneNumber: body.phoneNumber,
                role: 'Member',
                ageGroupKey: body.ageGroupKey,
                isActive: true,
              },
            });
          }
          return createJsonResponse({}, 404);
        });

        const otpService = new ApiOtpServiceAdapter({
          apiClient: env.apiClient,
          taxonomyRepository: env.taxonomyRepo,
          authCache: env.authCache,
          repository: env.authRepo,
          passwordHasher: env.passwordHasher,
          smsSender: env.smsSender,
          clock: env.clock,
          logger: env.logger,
          sessionTokenStore: env.tokenStore,
        });

        const reqRes = await otpService.requestOtp('09123456789');
        assert(reqRes.ok && reqRes.data, 'ارسال OTP باید موفق باشد.');
        assertEqual(reqRes.data.expiresInSeconds, 120, 'مدت انقضای OTP باید ۱۲۰ ثانیه باشد.');
        assert(
          capturedToasts.some((toast) => toast.message.includes('482910')),
          'کد devCode برگشتی از سرور باید در Toast اطلاع‌رسانی نمایش داده شود.',
        );

        const verifyRes = await otpService.verifyOtp('09123456789', '482910');
        assert(
          verifyRes.ok && verifyRes.data?.status === 'needs_registration',
          'کاربر جدید موبایل باید به مرحله تکمیل ثبت‌نام هدایت شود.',
        );

        const completeRes = await otpService.completeMobileRegistration({
          verifiedPhone: '09123456789',
          registrationToken: verifyRes.data.registrationToken,
          displayName: 'زهرا محمدی',
          ageGroupId: 2,
        });
        assert(completeRes.ok && completeRes.data, 'تکمیل ثبت‌نام موبایلی باید موفق باشد.');
        assertEqual(completeRes.data.user.displayName, 'زهرا محمدی', 'نام کاربر ثبت‌شده باید منطبق باشد.');
        assertEqual(
          env.apiClient.getAuthToken(),
          'jwt-otp-777',
          'توکن پس از تایید نهایی OTP باید ذخیره شود.',
        );
      } finally {
        unsubscribe();
      }
    },
  },
  {
    id: 'stage32-staff-and-taxonomies',
    nameKey: 'tests.stage32.staffAndTaxonomies.name',
    descriptionKey: 'tests.stage32.staffAndTaxonomies.desc',
    run: async () => {
      resetApiToastDedupeState();
      const env = createTestEnvironment((call) => {
        if (call.url.endsWith('/staff/permissions-catalog') && call.method === 'GET') {
          return createJsonResponse({
            permissions: [
              { key: 'content.manage', label: 'مدیریت محتوا' },
              { key: 'comments.moderate', label: 'مدیریت دیدگاه‌ها' },
            ],
          });
        }
        if (call.url.endsWith('/staff') && call.method === 'GET') {
          return createJsonResponse({
            staff: [
              {
                id: 10,
                displayName: 'سارا همکار',
                email: 'sara@meraj313.ir',
                role: 'Staff',
                isActive: true,
                permissions: ['content.manage'],
              },
            ],
          });
        }
        if (call.url.endsWith('/staff') && call.method === 'POST') {
          const body = JSON.parse(call.bodyText || '{}') as Record<string, unknown>;
          return createJsonResponse({
            staff: {
              id: 11,
              displayName: body.displayName,
              email: body.email,
              role: 'Staff',
              isActive: true,
              permissions: body.permissions,
            },
          });
        }
        if (call.url.endsWith('/staff/11/permissions') && call.method === 'PUT') {
          const body = JSON.parse(call.bodyText || '{}') as Record<string, unknown>;
          return createJsonResponse({
            staff: {
              id: 11,
              displayName: 'رضا همکار',
              email: 'reza@meraj313.ir',
              role: 'Staff',
              isActive: body.isActive,
              permissions: body.permissions,
            },
          });
        }
        if (call.url.endsWith('/taxonomies/all') && call.method === 'GET') {
          return createJsonResponse({
            ageGroups: SAMPLE_AGE_GROUPS,
            topics: [{ id: 1, name: 'علم و فناوری', slug: 'science', parentId: null, icon: 'cpu', sortOrder: 1, isActive: true }],
            tags: [{ id: 1, name: 'نجوم', slug: 'astronomy' }],
            persons: [{ id: 1, name: 'ابن‌سینا', slug: 'ibn-sina', bio: 'حکیم و پزشک', photoKey: null }],
            impactLevels: [{ id: 1, name: 'تخصصی', sortOrder: 1 }],
          });
        }
        if (call.url.endsWith('/taxonomies/topics') && call.method === 'POST') {
          const body = JSON.parse(call.bodyText || '{}') as Record<string, unknown>;
          return createJsonResponse({
            topic: {
              id: 2,
              name: body.name,
              slug: 'islamic-history',
              parentId: body.parentId ?? null,
              icon: body.icon ?? null,
              sortOrder: body.sortOrder ?? 2,
              isActive: true,
            },
          });
        }
        if (call.url.endsWith('/taxonomies/tags') && call.method === 'POST') {
          const body = JSON.parse(call.bodyText || '{}') as Record<string, unknown>;
          return createJsonResponse({ tag: { id: 2, name: body.name, slug: 'research' } });
        }
        if (call.url.endsWith('/taxonomies/persons') && call.method === 'POST') {
          const body = JSON.parse(call.bodyText || '{}') as Record<string, unknown>;
          return createJsonResponse({
            person: {
              id: 2,
              name: body.name,
              slug: 'biruni',
              bio: body.bio ?? '',
              photoKey: body.photoKey ?? null,
            },
          });
        }
        return createJsonResponse({}, 404);
      });

      const staffService = new ApiStaffManagementAdapter({
        apiClient: env.apiClient,
        repository: env.adminRepo,
        passwordHasher: env.passwordHasher,
        clock: env.clock,
        logger: env.logger,
        policyService: env.policyService,
        authCache: env.authCache,
      });

      const catalog = await staffService.getPermissionsCatalogAsync();
      assertEqual(catalog.length, 2, 'کاتالوگ مجوزها باید ۲ مورد برگرداند.');

      const listRes = await staffService.listStaffAccounts(SUPER_ADMIN_USER);
      assert(listRes.ok && listRes.items?.length === 1, 'فهرست همکاران باید ۱ همکار برگرداند.');

      const createRes = await staffService.createStaffAccount(SUPER_ADMIN_USER, {
        displayName: 'رضا همکار',
        email: 'reza@meraj313.ir',
        permissions: ['content.manage', 'comments.moderate'],
      });
      assert(createRes.ok && createRes.item?.user.id === 11, 'ایجاد همکار جدید باید موفق باشد.');

      const updateRes = await staffService.updateStaffPermissions(SUPER_ADMIN_USER, 11, [
        'comments.moderate',
      ]);
      assert(updateRes.ok && updateRes.item?.permissions.length === 1, 'به‌روزرسانی مجوز همکار باید موفق باشد.');

      const topics = await env.taxonomyRepo.getAllTopics();
      assertEqual(topics.length, 1, 'دریافت طبقه‌بندی‌ها از GET /taxonomies/all باید موضوع را برگرداند.');

      const createdTopic = await env.taxonomyRepo.createTopic({
        name: 'تاریخ اسلام',
        slug: 'islamic-history',
        parentId: null,
        icon: 'book',
        sortOrder: 2,
        isActive: true,
      });
      assertEqual(createdTopic.id, 2, 'ایجاد موضوع جدید باید از POST /taxonomies/topics عبور کند.');

      const createdTag = await env.taxonomyRepo.createTag({
        name: 'پژوهش',
        slug: 'research',
      });
      assertEqual(createdTag.id, 2, 'ایجاد برچسب جدید باید از POST /taxonomies/tags عبور کند.');

      const createdPerson = await env.taxonomyRepo.createPerson({
        name: 'ابوریحان بیرونی',
        slug: 'biruni',
        bio: 'ریاضی‌دان و منجم',
        photoKey: 'thumbnails/biruni.jpg',
      });
      assertEqual(createdPerson.id, 2, 'ایجاد شخصیت جدید باید از POST /taxonomies/persons عبور کند.');
    },
  },
  {
    id: 'stage32-s3-upload-and-smart-parse',
    nameKey: 'tests.stage32.s3UploadAndSmartParse.name',
    descriptionKey: 'tests.stage32.s3UploadAndSmartParse.desc',
    run: async () => {
      resetApiToastDedupeState();
      const env = createTestEnvironment((call) => {
        if (call.url.endsWith('/taxonomies/all')) {
          return createJsonResponse({
            ageGroups: SAMPLE_AGE_GROUPS,
            topics: [],
            tags: [],
            persons: [],
            impactLevels: [],
          });
        }
        if (call.url.endsWith('/contents/upload-url') && call.method === 'POST') {
          return createJsonResponse({
            storageKey: 'thumbnails/2026/cover-astronomy.jpg',
            uploadUrl: 'https://s3.liara.ir/meraj-bucket/thumbnails/2026/cover-astronomy.jpg?X-Amz-Signature=ok',
          });
        }
        if (call.url.startsWith('https://s3.liara.ir/') && call.method === 'PUT') {
          return new Response(null, { status: 200 });
        }
        if (call.url.endsWith('/contents/smart-parse') && call.method === 'POST') {
          return createJsonResponse({
            parsed: {
              title: 'نجوم در تمدن اسلامی',
              summary: 'مروری بر رصدخانه‌های تاریخی و ابزارهای نجومی.',
              body: '<p>اسطرلاب از مهم‌ترین ابزارهای علمی بود.</p><script>alert(1)</script>',
              sources: [{ title: 'تاریخ نجوم ایران', url: 'https://example.org/astronomy' }],
              estimatedMinutes: 7,
            },
          });
        }
        return createJsonResponse({}, 404);
      });

      env.apiClient.setAuthToken('jwt-secret-should-not-leak-to-s3');

      const sampleBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
      const storedMeta = await env.fileStorage.saveAsync({
        visibility: 'public',
        originalFileName: 'cover-astronomy.jpg',
        contentType: 'image/jpeg',
        bytes: sampleBytes,
        uploadedById: SUPER_ADMIN_USER.id,
      });

      assertEqual(
        storedMeta.storageKey,
        'thumbnails/2026/cover-astronomy.jpg',
        'storageKey برگشتی از سرور باید ذخیره شود.',
      );

      const ticketCall = env.calls.find((c) => c.url.endsWith('/contents/upload-url'));
      assert(Boolean(ticketCall), 'درخواست دریافت لینک آپلود ابری باید ثبت شود.');
      assertEqual(
        ticketCall!.headers['authorization'],
        'Bearer jwt-secret-should-not-leak-to-s3',
        'درخواست POST /contents/upload-url باید توکن احراز هویت داشته باشد.',
      );

      const s3PutCall = env.calls.find((c) => c.url.startsWith('https://s3.liara.ir/'));
      assert(Boolean(s3PutCall), 'آپلود مستقیم PUT به آدرس S3 باید اجرا شود.');
      assertEqual(s3PutCall!.method, 'PUT', 'متد آپلود ابری باید PUT باشد.');
      assertEqual(
        s3PutCall!.headers['authorization'],
        undefined,
        'هدر Authorization هرگز نباید در درخواست PUT مستقیم به S3 ارسال شود.',
      );
      assertEqual(
        s3PutCall!.bodyBytesLength,
        sampleBytes.byteLength,
        'حجم بایت ارسالی به S3 باید دقیقاً با فایل برابر باشد.',
      );

      const smartImport = new ApiSmartImportAdapter({
        apiClient: env.apiClient,
        taxonomyRepository: env.taxonomyRepo,
        policyService: env.policyService,
        searchNormalizer: env.searchNormalizer,
        logger: env.logger,
      });

      const parseRes = await smartImport.parseInputAsync(
        SUPER_ADMIN_USER,
        'متن خام درباره نجوم در تمدن اسلامی',
      );
      assert(parseRes.ok && parseRes.data, 'ورود هوشمند باید موفق باشد.');
      assertEqual(parseRes.data.draft.title, 'نجوم در تمدن اسلامی', 'عنوان استخراج‌شده باید از سرور خوانده شود.');
      assertEqual(parseRes.data.draft.readWatchMinutes, 7, 'زمان مطالعه تخمینی باید ۷ دقیقه باشد.');
      assert(
        !parseRes.data.draft.bodyHtml.includes('<script'),
        'متن HTML برگشتی از smart-parse باید پاک‌سازی (sanitize) شود.',
      );
    },
  },
  {
    id: 'stage32-content-publish-400-toast-and-download',
    nameKey: 'tests.stage32.contentPublish400AndDownload.name',
    descriptionKey: 'tests.stage32.contentPublish400AndDownload.desc',
    run: async () => {
      resetApiToastDedupeState();
      const toasts: ApiToastPayload[] = [];
      const unsubscribe = subscribeApiToasts((t) => toasts.push(t));

      try {
        const persianPublishError = 'برای انتشار محتوا، ثبت حداقل یک منبع معتبر الزامی است.';
        const env = createTestEnvironment((call) => {
          if (call.url.endsWith('/taxonomies/all')) {
            return createJsonResponse({
              ageGroups: SAMPLE_AGE_GROUPS,
              topics: [{ id: 1, name: 'تاریخ علم', slug: 'science-history', parentId: null, icon: null, sortOrder: 1, isActive: true }],
              tags: [{ id: 1, name: 'مقاله', slug: 'article' }],
              persons: [],
              impactLevels: [{ id: 1, name: 'مقدماتی', sortOrder: 1 }],
            });
          }
          if (call.url.endsWith('/contents') && call.method === 'POST') {
            const body = JSON.parse(call.bodyText || '{}') as Record<string, unknown>;
            if (body.status === ContentStatus.Published && Array.isArray(body.sources) && body.sources.length === 0) {
              return createJsonResponse({ error: persianPublishError }, 400);
            }
            return createJsonResponse({
              content: {
                id: 101,
                title: body.title,
                slug: 'science-history-intro',
                summary: body.summary,
                body: body.body,
                format: body.format,
                status: body.status,
                sources: body.sources,
                files: [
                  {
                    id: 501,
                    contentId: 101,
                    kind: 'Download',
                    storageType: 2,
                    storageKey: 'documents/science.pdf',
                    originalFileName: 'science.pdf',
                    mimeType: 'application/pdf',
                    sizeBytes: 2048,
                    isDownloadable: true,
                    sortOrder: 1,
                  },
                ],
                topicIds: [1],
                ageGroupKeys: ['teen'],
              },
            });
          }
          if (call.url.includes('/contents?') && call.method === 'GET') {
            return createJsonResponse({
              items: [
                {
                  id: 101,
                  title: 'مقدمه تاریخ علم',
                  slug: 'science-history-intro',
                  summary: 'آشنایی با دانشمندان',
                  format: 'Article',
                  status: ContentStatus.Published,
                  topicIds: [1],
                  ageGroupKeys: ['teen'],
                },
              ],
              pagination: { page: 1, pageSize: 12, total: 1, totalPages: 1 },
            });
          }
          if (call.url.endsWith('/contents/science-history-intro') && call.method === 'GET') {
            return createJsonResponse({
              content: {
                id: 101,
                title: 'مقدمه تاریخ علم',
                slug: 'science-history-intro',
                summary: 'آشنایی با دانشمندان',
                body: '<p>متن علمی معتبر</p>',
                format: 'Article',
                status: ContentStatus.Published,
                sources: [{ id: 1, title: 'منبع اول', url: 'https://example.org/ref' }],
                files: [
                  {
                    id: 501,
                    contentId: 101,
                    kind: 'Download',
                    storageType: 2,
                    storageKey: 'documents/science.pdf',
                    originalFileName: 'science.pdf',
                    mimeType: 'application/pdf',
                    sizeBytes: 12,
                    isDownloadable: true,
                    sortOrder: 1,
                  },
                ],
                topicIds: [1],
                ageGroupKeys: ['teen'],
              },
            });
          }
          if (call.url.endsWith('/contents/101/files/501/download') && call.method === 'GET') {
            return createJsonResponse({
              downloadUrl: 'https://s3.liara.ir/meraj-bucket/documents/science.pdf?signed=1',
              fileName: 'science.pdf',
            });
          }
          if (call.url.startsWith('https://s3.liara.ir/meraj-bucket/documents/science.pdf')) {
            return new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46]), {
              status: 200,
              headers: { 'content-type': 'application/pdf' },
            });
          }
          return createJsonResponse({}, 404);
        });

        const mgmt = new ApiContentManagementAdapter({
          apiClient: env.apiClient,
          contentCache: env.contentCache,
          contentRepository: env.contentRepo,
          taxonomyRepository: env.taxonomyRepo,
          policyService: env.policyService,
          fileUploadService: env.fileUploadService,
          searchNormalizer: env.searchNormalizer,
          clock: env.clock,
          logger: env.logger,
        });

        const draftRes = await mgmt.saveDraft(SUPER_ADMIN_USER, {
          title: 'مقدمه تاریخ علم',
          summary: 'آشنایی با دانشمندان',
          body: '<p>متن علمی معتبر</p>',
          format: 'Article',
          isFeatured: false,
          sources: [],
          files: [],
          topicIds: [1],
          tagIds: [],
          personIds: [],
          ageGroupIds: [2],
        });
        assert(draftRes.ok && draftRes.data?.item.id === 101, 'ذخیره پیش‌نویس باید موفق باشد.');

        const publishFail = await mgmt.publishContent(SUPER_ADMIN_USER, 101);
        assert(!publishFail.ok, 'انتشار بدون منبع باید خطای ۴۰۰ سرور را برگرداند.');
        assertEqual(
          publishFail.messageKey,
          persianPublishError,
          'پیام خطای فارسی ۴۰۰ سرور باید دقیقاً منتقل شود.',
        );
        assert(
          toasts.some((t) => t.variant === 'error' && t.message === persianPublishError),
          'پیام خطای ۴۰۰ سرور باید در Toast سراسری نمایش داده شود.',
        );

        const catalog = new ApiContentCatalogAdapter({
          apiClient: env.apiClient,
          contentCache: env.contentCache,
          contentRepository: env.contentRepo,
          taxonomyRepository: env.taxonomyRepo,
          adminRepository: env.adminRepo,
          searchNormalizer: env.searchNormalizer,
        });
        const catalogRes = await catalog.queryCatalogAsync({
          query: 'تاریخ',
          activeAgeGroup: SAMPLE_AGE_GROUPS[1],
          page: 1,
          pageSize: 12,
        });
        assertEqual(catalogRes.result.items.length, 1, 'فهرست محتوا از GET /contents باید ۱ مورد برگرداند.');

        const detail = new ApiContentDetailAdapter({
          apiClient: env.apiClient,
          contentCache: env.contentCache,
          contentRepository: env.contentRepo,
          taxonomyRepository: env.taxonomyRepo,
          fileStorage: env.fileStorage,
        });
        const detailRes = await detail.getPublicContentDetailAsync(
          'science-history-intro',
          SAMPLE_AGE_GROUPS[1],
        );
        assertEqual(detailRes.status, 'ok', 'جزئیات محتوا از GET /contents/:slug باید دریافت شود.');

        const downloads = new ApiDownloadServiceAdapter({
          apiClient: env.apiClient,
          contentCache: env.contentCache,
          contentRepository: env.contentRepo,
          downloadEventRepository: env.downloadRepo,
          fileStorage: env.fileStorage,
          tokenProtector: env.tokenProtector,
          clock: env.clock,
          logger: env.logger,
        });

        const guestLink = await downloads.createSignedDownloadLinkAsync({
          currentUser: null,
          contentId: 101,
          fileId: 501,
          activeAgeGroup: SAMPLE_AGE_GROUPS[1],
        });
        assert(!guestLink.ok && guestLink.errorCode === 'AUTH_REQUIRED', 'کاربر مهمان نباید مجاز به دانلود باشد.');

        const memberLink = await downloads.createSignedDownloadLinkAsync({
          currentUser: MEMBER_USER,
          contentId: 101,
          fileId: 501,
          activeAgeGroup: SAMPLE_AGE_GROUPS[1],
        });
        assert(memberLink.ok, 'کاربر واردشده باید لینک دانلود امضاشده دریافت کند.');
        assert(
          Boolean(memberLink.presignedS3Url?.startsWith('https://s3.liara.ir/')),
          'آدرس presigned S3 باید از بک‌اند دریافت شود.',
        );

        const execRes = await downloads.executeSignedDownloadAsync({
          token: memberLink.token,
          currentUser: MEMBER_USER,
          activeAgeGroup: SAMPLE_AGE_GROUPS[1],
        });
        assert(execRes.ok, 'اجرای دانلود امضاشده باید موفق باشد.');
        assertEqual(execRes.originalFileName, 'science.pdf', 'نام فایل دانلودی باید science.pdf باشد.');
        assertEqual(execRes.sizeBytes, 4, 'بایت‌های فایل PDF دانلودی باید دریافت شوند.');
      } finally {
        unsubscribe();
      }
    },
  },
  {
    id: 'stage32-interactions-comments-requests',
    nameKey: 'tests.stage32.interactionsCommentsRequests.name',
    descriptionKey: 'tests.stage32.interactionsCommentsRequests.desc',
    run: async () => {
      resetApiToastDedupeState();
      const toasts: ApiToastPayload[] = [];
      const unsubscribe = subscribeApiToasts((t) => toasts.push(t));

      try {
        const env = createTestEnvironment((call) => {
          if (call.url.endsWith('/taxonomies/all')) {
            return createJsonResponse({
              ageGroups: SAMPLE_AGE_GROUPS,
              topics: [],
              tags: [],
              persons: [],
              impactLevels: [],
            });
          }
          if (call.url.endsWith('/contents/101/like') && call.method === 'POST') {
            return createJsonResponse({ liked: true, likeCount: 15 });
          }
          if (call.url.endsWith('/contents/101/bookmark') && call.method === 'POST') {
            return createJsonResponse({ bookmarked: true });
          }
          if (call.url.endsWith('/my/bookmarks') && call.method === 'GET') {
            return createJsonResponse({
              bookmarks: [
                {
                  id: 1,
                  content: {
                    id: 101,
                    title: 'مقدمه تاریخ علم',
                    slug: 'science-history-intro',
                    summary: 'آشنایی با دانشمندان',
                    format: 'Article',
                    status: ContentStatus.Published,
                    ageGroupKeys: ['teen'],
                  },
                },
              ],
            });
          }
          if (call.url.endsWith('/contents/101/comments') && call.method === 'GET') {
            return createJsonResponse({
              comments: [
                {
                  id: 9,
                  contentId: 101,
                  userId: 22,
                  authorDisplayName: 'علی رضایی',
                  body: 'مطلب بسیار مفیدی بود.',
                  status: CommentStatus.Published,
                },
              ],
            });
          }
          if (call.url.endsWith('/contents/101/comments') && call.method === 'POST') {
            return createJsonResponse({
              comment: { id: 10, contentId: 101, userId: 22, body: 'دیدگاه جدید من', status: 1 },
              requiresApproval: true,
              message: 'دیدگاه شما ثبت شد و پس از تایید نمایش داده می‌شود.',
            });
          }
          if (call.url.includes('/admin/comments') && call.method === 'GET') {
            return createJsonResponse({
              comments: [
                {
                  id: 10,
                  contentId: 101,
                  userId: 22,
                  authorDisplayName: 'علی رضایی',
                  body: 'دیدگاه جدید من',
                  status: CommentStatus.Pending,
                },
              ],
            });
          }
          if (call.url.endsWith('/admin/comments/10') && call.method === 'PATCH') {
            const body = JSON.parse(call.bodyText || '{}') as Record<string, unknown>;
            return createJsonResponse({
              comment: { id: 10, contentId: 101, userId: 22, body: 'دیدگاه جدید من', status: body.status },
            });
          }
          if (call.url.endsWith('/content-requests') && call.method === 'POST') {
            const body = JSON.parse(call.bodyText || '{}') as Record<string, unknown>;
            return createJsonResponse({
              request: {
                id: 80,
                userId: 22,
                title: body.title,
                description: body.description,
                link: body.link,
                status: ContentRequestStatus.Submitted,
              },
            });
          }
          if (call.url.endsWith('/my/content-requests') && call.method === 'GET') {
            return createJsonResponse({
              requests: [
                {
                  id: 80,
                  userId: 22,
                  title: 'درخواست مستند نجوم',
                  description: 'لطفاً مستند نجوم اضافه کنید',
                  status: ContentRequestStatus.Submitted,
                },
              ],
            });
          }
          if (call.url.endsWith('/admin/content-requests') && call.method === 'GET') {
            return createJsonResponse({
              requests: [
                {
                  id: 80,
                  userId: 22,
                  requesterDisplayName: 'علی رضایی',
                  title: 'درخواست مستند نجوم',
                  description: 'لطفاً مستند نجوم اضافه کنید',
                  status: ContentRequestStatus.Submitted,
                },
              ],
            });
          }
          if (call.url.endsWith('/admin/content-requests/80') && call.method === 'PATCH') {
            const body = JSON.parse(call.bodyText || '{}') as Record<string, unknown>;
            return createJsonResponse({
              request: {
                id: 80,
                userId: 22,
                title: 'درخواست مستند نجوم',
                description: 'لطفاً مستند نجوم اضافه کنید',
                status: body.status,
                adminNote: body.adminNote,
                linkedContentId: body.linkedContentId,
              },
            });
          }
          return createJsonResponse({}, 404);
        });

        const interactions = new ApiInteractionServiceAdapter({
          apiClient: env.apiClient,
          contentCache: env.contentCache,
          interactionRepository: env.interactionRepo,
          contentRepository: env.contentRepo,
          taxonomyRepository: env.taxonomyRepo,
          clock: env.clock,
          logger: env.logger,
        });

        const likeRes = await interactions.toggleLikeAsync(MEMBER_USER, 101);
        assert(likeRes.ok && likeRes.liked && likeRes.likeCount === 15, 'پسند محتوا باید به API ارسال شود.');

        const bmRes = await interactions.toggleBookmarkAsync(MEMBER_USER, 101);
        assert(bmRes.ok && bmRes.bookmarked, 'نشان‌کردن محتوا باید موفق باشد.');

        const myBm = await interactions.getUserBookmarksAsync(
          MEMBER_USER,
          MEMBER_USER.id,
          SAMPLE_AGE_GROUPS[1],
        );
        assert(myBm.ok && myBm.items.length === 1, 'فهرست نشان‌شده‌ها از GET /my/bookmarks باید ۱ مورد باشد.');

        const comments = new ApiCommentServiceAdapter({
          apiClient: env.apiClient,
          commentRepository: env.commentRepo,
          contentRepository: env.contentRepo,
          adminRepository: env.adminRepo,
          taxonomyRepository: env.taxonomyRepo,
          permissionPolicyService: env.policyService,
          searchNormalizer: env.searchNormalizer,
          clock: env.clock,
          logger: env.logger,
        });

        const pubComments = await comments.listPublicCommentsForContentAsync(101, MEMBER_USER);
        assertEqual(pubComments.comments.length, 1, 'دیدگاه‌های عمومی باید از سرور خوانده شوند.');

        const submitComment = await comments.submitCommentAsync(MEMBER_USER, 101, 'دیدگاه جدید من');
        assert(
          submitComment.ok && submitComment.comment?.status === CommentStatus.Pending,
          'دیدگاه با requiresApproval باید در حالت در انتظار تایید باشد.',
        );
        assert(
          toasts.some((t) => t.message.includes('تایید')),
          'پیام سرور پس از ثبت دیدگاه باید در Toast نمایش داده شود.',
        );

        const adminPending = await comments.listAdminCommentsAsync(SUPER_ADMIN_USER, {
          status: CommentStatus.Pending,
        });
        assert(
          adminPending.ok && (adminPending.items?.length ?? 0) === 1,
          'صفحه مدیریت دیدگاه‌ها باید دیدگاه در انتظار را برگرداند.',
        );

        const approveRes = await comments.approveCommentAsync(SUPER_ADMIN_USER, 10);
        assert(
          approveRes.ok && approveRes.comment?.status === CommentStatus.Published,
          'تایید دیدگاه باید status=2 ارسال کند.',
        );

        const hideRes = await comments.hideCommentAsync(SUPER_ADMIN_USER, 10);
        assert(
          hideRes.ok && hideRes.comment?.status === CommentStatus.Hidden,
          'مخفی‌سازی دیدگاه باید status=3 ارسال کند.',
        );

        const requests = new ApiContentRequestServiceAdapter({
          apiClient: env.apiClient,
          contentRequestRepository: env.requestRepo,
          contentRepository: env.contentRepo,
          adminRepository: env.adminRepo,
          taxonomyRepository: env.taxonomyRepo,
          permissionPolicyService: env.policyService,
          searchNormalizer: env.searchNormalizer,
          clock: env.clock,
          logger: env.logger,
        });

        const createReq = await requests.submitContentRequestAsync(MEMBER_USER, {
          title: 'درخواست مستند نجوم',
          description: 'لطفاً مستند نجوم اضافه کنید',
          link: 'https://example.org/doc',
        });
        assert(
          createReq.ok && createReq.request?.id === 80,
          'ثبت درخواست محتوا باید موفق باشد.',
        );

        const myReqs = await requests.listUserContentRequestsAsync(MEMBER_USER, MEMBER_USER.id);
        assert(
          myReqs.ok && (myReqs.items?.length ?? 0) === 1,
          'لیست درخواست‌های کاربر باید از GET /my/content-requests خوانده شود.',
        );

        const adminReqs = await requests.listAdminContentRequestsAsync(SUPER_ADMIN_USER);
        assert(
          adminReqs.ok && (adminReqs.items?.length ?? 0) === 1,
          'لیست درخواست‌های مدیریت باید از GET /admin/content-requests خوانده شود.',
        );

        const patchReq = await requests.updateContentRequestByAdminAsync(SUPER_ADMIN_USER, 80, {
          status: ContentRequestStatus.Done,
          adminNote: 'منتشر شد',
          linkedContentId: 101,
        });
        assert(
          patchReq.ok && patchReq.request?.status === ContentRequestStatus.Done,
          'به‌روزرسانی درخواست با PATCH /admin/content-requests/:id باید موفق باشد.',
        );
      } finally {
        unsubscribe();
      }
    },
  },
  {
    id: 'stage32-home-games-analytics-csp',
    nameKey: 'tests.stage32.homeGamesAnalyticsCsp.name',
    descriptionKey: 'tests.stage32.homeGamesAnalyticsCsp.desc',
    run: async () => {
      resetApiToastDedupeState();
      const env = createTestEnvironment((call) => {
        if (call.url.endsWith('/taxonomies/all')) {
          return createJsonResponse({
            ageGroups: SAMPLE_AGE_GROUPS,
            topics: [{ id: 1, name: 'هوش و منطق', slug: 'logic', parentId: null, icon: null, sortOrder: 1, isActive: true }],
            tags: [],
            persons: [],
            impactLevels: [],
          });
        }
        if (call.url.includes('/home') && call.method === 'GET') {
          return createJsonResponse({
            slides: [
              {
                id: 1,
                title: 'اسلاید ویژه معراج',
                subtitle: 'محتوای علمی و آموزشی',
                imageKey: 'thumbnails/hero.jpg',
                linkUrl: '#/content',
                sortOrder: 1,
                isActive: true,
              },
            ],
            announcements: [
              {
                id: 5,
                text: 'نسخه ابری سامانه فعال شد.',
                linkUrl: '#/content',
                priority: 10,
                isActive: true,
              },
            ],
            featured: [
              {
                id: 201,
                title: 'محتوای برگزیده',
                slug: 'featured-item',
                summary: 'خلاصه برگزیده',
                format: 'Article',
                status: ContentStatus.Published,
                ageGroupKeys: ['teen'],
              },
            ],
            latest: [],
            trending: [],
            personalized: [],
          });
        }
        if (call.url.includes('/games') && call.method === 'GET') {
          return createJsonResponse({
            games: [
              {
                id: 31,
                title: 'کارآگاه خبر',
                slug: 'news-detective',
                description: 'بازی تفکر انتقادی',
                topicId: 1,
                maxScore: 100,
                ageGroupKeys: ['teen'],
                isPublished: true,
                playersCount: 12,
                topScore: 95,
              },
            ],
          });
        }
        if (call.url.endsWith('/games/31/score') && call.method === 'POST') {
          return createJsonResponse({
            recordedScore: { id: 901, gameId: 31, userId: 22, score: 88 },
            currentUserBestScore: 88,
            currentUserRank: 2,
            leaderboard: [
              { rank: 1, userId: 5, displayName: 'سارا', score: 95 },
              { rank: 2, userId: 22, displayName: 'علی رضایی', score: 88 },
            ],
          });
        }
        if (call.url.includes('/admin/analytics/summary') && call.method === 'GET') {
          return createJsonResponse({
            totalViews: 420,
            uniqueVisitors: 185,
            totalDownloads: 64,
            totalPublishedContents: 28,
            topViewed: [{ contentId: 201, title: 'محتوای برگزیده', slug: 'featured-item', count: 140 }],
          });
        }
        return createJsonResponse({}, 404);
      });

      const homeService = new ApiHomePageServiceAdapter({
        apiClient: env.apiClient,
        contentCache: env.contentCache,
        announcementsCache: env.announcementsCache,
        layoutRepository: env.layoutRepo,
        contentRepository: env.contentRepo,
        taxonomyRepository: env.taxonomyRepo,
        adminRepository: env.adminRepo,
        viewEventRepository: env.viewRepo,
        clock: env.clock,
      });

      const homeData = await homeService.getHomePageDataAsync(SAMPLE_AGE_GROUPS[1]);
      assertEqual(homeData.slides.length, 1, 'اسلایدر صفحه خانه باید از GET /home بارگذاری شود.');
      assertEqual(homeData.shelves.length, 1, 'قفسه برگزیده‌های خانه باید ساخته شود.');
      assert(
        env.calls.some((c) => c.url.includes('/home?ageGroup=teen')),
        'پارامتر ageGroup=teen باید به GET /home ارسال شود.',
      );

      const annService = new ApiAnnouncementServiceAdapter({
        apiClient: env.apiClient,
        announcementsCache: env.announcementsCache,
        announcementRepository: env.announcementRepo,
        adminRepository: env.adminRepo,
        permissionPolicyService: env.policyService,
        dismissStorage: new Stage32MemoryDismissStorage(),
        clock: env.clock,
        logger: env.logger,
      });
      const annRes = await annService.getActivePublicAnnouncementsAsync();
      assertEqual(annRes.activeAnnouncements.length, 1, 'اطلاعیه‌های برگشتی از GET /home باید در سرویس اعلان‌ها در دسترس باشد.');

      const gameService = new ApiGamePortalServiceAdapter({
        apiClient: env.apiClient,
        gameRepository: env.gameRepo,
        packageStorage: new Html5GamePackageService(env.store),
        taxonomyRepository: env.taxonomyRepo,
        adminRepository: env.adminRepo,
        policyService: env.policyService,
        clock: env.clock,
        logger: env.logger,
        deletedDisplayName: 'کاربر حذف‌شده',
        searchNormalizer: env.searchNormalizer,
      });
      const gamesData = await gameService.getGamesPortalDataAsync(SAMPLE_AGE_GROUPS[1]);
      assert(gamesData.enabled && gamesData.data.items.length === 1, 'فهرست بازی‌ها باید از GET /games بارگذاری شود.');

      const scoreRes = await gameService.submitGameScoreAsync(MEMBER_USER, {
        gameId: 31,
        score: 88,
        activeAgeGroup: SAMPLE_AGE_GROUPS[1],
      });
      assert(scoreRes.ok && scoreRes.data?.currentUserBestScore === 88, 'ثبت امتیاز بازی باید به POST /games/:id/score ارسال شود.');

      const analyticsService = new ApiAnalyticsDashboardServiceAdapter({
        apiClient: env.apiClient,
        viewEventRepository: env.viewRepo,
        downloadEventRepository: env.downloadRepo,
        contentRepository: env.contentRepo,
        permissionPolicyService: env.policyService,
        clock: env.clock,
      });
      const statsRes = await analyticsService.getBasicDashboardStatsAsync(SUPER_ADMIN_USER);
      assert(statsRes.ok && statsRes.data, 'آمار داشبورد باید از GET /admin/analytics/summary خوانده شود.');
      assertEqual(statsRes.data.summary.totalCountedViews, 420, 'مجموع بازدیدهای برگشتی باید ۴۲۰ باشد.');
      assertEqual(statsRes.data.summary.totalDownloads, 64, 'مجموع دانلودهای برگشتی باید ۶۴ باشد.');

      const liaraCsp =
        "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data: https://meraj313-5050.liara.run https:; media-src 'self' blob: data: https://meraj313-5050.liara.run https:; font-src 'self' data:; connect-src 'self' blob: data: https://meraj313-5050.liara.run https:; frame-src 'self' blob: https://www.aparat.com https://aparat.com; object-src 'self' blob:; base-uri 'self'";
      const cspResult = validateCspPolicy(liaraCsp);
      assert(
        cspResult.isValid,
        `سیاست CSP متصل به بک‌اند لیارا باید معتبر باشد: ${cspResult.issues.join(', ')}`,
      );

      assertEqual(
        DEFAULT_API_BASE_URL,
        'https://meraj313-5050.liara.run/api',
        'آدرس پیش‌فرض بک‌اند لیارا باید دقیقاً https://meraj313-5050.liara.run/api باشد.',
      );
      assertEqual(
        resolveApiBaseUrl({ isDev: false, hasHttpWindow: true }),
        'https://meraj313-5050.liara.run/api',
        'در نسخه نهایی باید آدرس مستقیم لیارا استفاده شود.',
      );
      assertEqual(
        resolveApiBaseUrl({ isDev: true, hasHttpWindow: true }),
        '/api',
        'در پیش‌نمایش توسعه مرورگر باید مسیر هم‌دامنه /api برای عبور از CORS استفاده شود.',
      );
      assertEqual(
        resolveApiBaseUrl({
          configuredUrl: 'https://custom.example.com/api/',
          isDev: true,
          hasHttpWindow: true,
        }),
        'https://custom.example.com/api',
        'در صورت تنظیم VITE_API_URL سفارشی باید همان آدرس با حذف اسلش انتهایی برگردانده شود.',
      );

      // Verify SuperAdmin full UI access even when backend returns empty permissions []
      assert(
        canAccessAdminPanel(SUPER_ADMIN_USER),
        'دکمه پنل مدیریت در هدر باید همیشه برای SuperAdmin فعال باشد.',
      );
      assert(
        canAddAdminContent(SUPER_ADMIN_USER, []),
        'دکمه افزودن محتوا باید برای SuperAdmin حتی با permissions خالی فعال باشد.',
      );
      for (const route of ADMIN_ROUTES) {
        assert(
          canSeeAdminNavItem(SUPER_ADMIN_USER, [], route.requirement),
          `مدیر کل باید حتی با permissions خالی به بخش ${route.id} دسترسی کامل داشته باشد.`,
        );
      }

      // Verify Member remains blocked from Admin Panel and Staff with [] cannot add content
      assertEqual(
        canAccessAdminPanel(MEMBER_USER),
        false,
        'عضو عادی نباید دکمه پنل مدیریت را ببیند.',
      );
      const staffWithoutPerms: AppUser = {
        ...MEMBER_USER,
        id: 77,
        role: 'Staff',
      };
      assertEqual(
        canAddAdminContent(staffWithoutPerms, []),
        false,
        'همکار بدون مجوز content.manage نباید دکمه افزودن محتوا را ببیند.',
      );
      assertEqual(
        canSeeAdminNavItem(staffWithoutPerms, [], 'superadmin'),
        false,
        'همکار نباید به بخش انحصاری مدیر کل دسترسی داشته باشد.',
      );

      // Verify Iterator polyfill works cleanly when global Iterator is absent (legacy mobile browsers)
      const legacyGlobal: Record<string, unknown> = {};
      installIteratorPolyfill(legacyGlobal);
      interface PolyfillIteratorChain {
        join: (sep?: string) => string;
        map: (fn: (v: unknown) => unknown) => PolyfillIteratorChain;
        filter: (fn: (v: unknown) => boolean) => PolyfillIteratorChain;
        toArray: () => unknown[];
      }
      interface PolyfillIteratorCtor {
        new (): unknown;
        prototype?: {
          join?: (sep?: string) => string;
        };
        from?: (value: unknown) => PolyfillIteratorChain;
      }
      const polyfillCtor = legacyGlobal.Iterator as PolyfillIteratorCtor;
      assert(
        typeof polyfillCtor === 'function' && typeof polyfillCtor.from === 'function',
        'Polyfill باید Iterator و Iterator.from را در مرورگرهای قدیمی تعریف کند.',
      );
      assert(
        typeof polyfillCtor.prototype?.join === 'function',
        'Iterator.prototype.join باید برای سازگاری با نمایشگر PDF تعریف شده باشد.',
      );
      const joined = polyfillCtor.from!(new Set(['الف', 'ب', 'پ'])).join('-');
      assertEqual(
        joined,
        'الف-ب-پ',
        'Iterator.from و join باید مقادیر iterable را بدون خطا تبدیل کنند.',
      );
      const filtered = polyfillCtor
        .from!([1, 2, 3, 4])
        .map((n: unknown) => Number(n) * 2)
        .filter((n: unknown) => Number(n) > 4)
        .toArray();
      assertEqual(
        filtered.join(','),
        '6,8',
        'متدهای map، filter و toArray روی Iterator Polyfill باید دقیق کار کنند.',
      );

      // Verify 500MB video/media validation, Persian HTTP error mapping, and soft/strict age prioritization
      assertEqual(
        MAX_UPLOAD_BYTES,
        500 * 1024 * 1024,
        'حداکثر حجم مجاز آپلود باید دقیقاً ۵۰۰ مگابایت باشد.',
      );

      const mp4Bytes = new Uint8Array([
        0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d,
      ]);
      const mkvBytes = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x01, 0x00, 0x00, 0x00]);
      const aviBytes = new Uint8Array([
        0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x41, 0x56, 0x49, 0x20,
      ]);

      const mp420Mb = validateUploadedFile({
        originalFileName: 'lecture-16mb.mp4',
        bytes: mp4Bytes,
        visibility: 'private',
        overrideSizeBytes: 20 * 1024 * 1024,
      });
      assertEqual(mp420Mb.isValid, true, 'ویدیوی ۲۰ مگابایتی MP4 باید بدون خطا پذیرفته شود.');

      const mov499Mb = validateUploadedFile({
        originalFileName: 'archive-499mb.mov',
        bytes: mp4Bytes,
        visibility: 'private',
        overrideSizeBytes: 499 * 1024 * 1024,
      });
      assertEqual(mov499Mb.isValid, true, 'ویدیوی ۴۹۹ مگابایتی MOV باید پذیرفته شود.');

      const mkvValid = validateUploadedFile({
        originalFileName: 'documentary.mkv',
        bytes: mkvBytes,
        visibility: 'private',
        overrideSizeBytes: 50 * 1024 * 1024,
      });
      assertEqual(mkvValid.isValid, true, 'فرمت MKV باید پذیرفته شود.');

      const aviValid = validateUploadedFile({
        originalFileName: 'clip.avi',
        bytes: aviBytes,
        visibility: 'private',
        overrideSizeBytes: 30 * 1024 * 1024,
      });
      assertEqual(aviValid.isValid, true, 'فرمت AVI باید پذیرفته شود.');

      const mp4Over500Mb = validateUploadedFile({
        originalFileName: 'too-big.mp4',
        bytes: mp4Bytes,
        visibility: 'private',
        overrideSizeBytes: 501 * 1024 * 1024,
      });
      assertEqual(mp4Over500Mb.isValid, false, 'فایل بالای ۵۰۰ مگابایت باید رد شود.');
      assertEqual(
        mp4Over500Mb.errorCode,
        'FILE_TOO_LARGE',
        'کد خطای فایل بالای ۵۰۰ مگابایت باید FILE_TOO_LARGE باشد.',
      );

      const disguisedExe = validateUploadedFile({
        originalFileName: 'fake-video.mp4',
        bytes: new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x66, 0x74, 0x79, 0x70]),
        visibility: 'private',
      });
      assertEqual(
        disguisedExe.isValid,
        false,
        'فایل اجرایی مخفی‌شده با پسوند MP4 همچنان باید مسدود شود.',
      );

      assertEqual(
        formatUploadHttpErrorMessage(413, null),
        'حجم فایل بیش از حد مجاز سرور است.',
        'کد خطای 413 باید پیام فارسی دقیق حجم فایل را برگرداند.',
      );
      assertEqual(
        formatUploadHttpErrorMessage(415, null),
        'فرمت فایل پشتیبانی نمی‌شود.',
        'کد خطای 415 باید پیام فارسی دقیق فرمت فایل را برگرداند.',
      );

      const childAge: AgeGroup = SAMPLE_AGE_GROUPS[0];
      const rankingInput = [
        {
          item: { code: 'adult-item' },
          ageGroupIds: [3],
          publishedAt: '2026-01-03T00:00:00Z',
          id: 3,
        },
        {
          item: { code: 'universal-item' },
          ageGroupIds: [],
          publishedAt: '2026-01-02T00:00:00Z',
          id: 2,
        },
        {
          item: { code: 'child-item' },
          ageGroupIds: [childAge.id],
          publishedAt: '2026-01-01T00:00:00Z',
          id: 1,
        },
      ];

      const rankedSoft = applyAgeGroupRulesWithMeta(rankingInput, childAge);
      assertEqual(
        rankedSoft.map((x) => x.item.code).join(','),
        'child-item,universal-item,adult-item',
        'در حالت اولویت‌بندی هوشمند، محتوای هم‌سن ابتدا و سپس عمومی و سایر رده‌ها بدون مسدودسازی نمایش داده شوند.',
      );
      assertEqual(
        rankedSoft[0].priorityGroup,
        1,
        'محتوای هم‌سن کاربر باید priorityGroup برابر ۱ (پیشنهاد ویژه) دریافت کند.',
      );

      const rankedStrict = applyAgeGroupRulesWithMeta(rankingInput, childAge, {
        strictFilter: true,
      });
      assertEqual(
        rankedStrict.map((x) => x.item.code).join(','),
        'child-item,universal-item',
        'با فعال‌سازی فیلتر اختصاصی سن، فقط محتوای هم‌سن و عمومی نمایش داده شود.',
      );

      // 1. Gemini Smart Paste (JSON fenced + Persian key-value + fuzzy category matching)
      const jsonPaste = parseGeminiSmartPaste(
        '```json\n{"title": "مستند رسام", "description": "توضیح کامل کلیپ", "category": "سواد رسانه‌ای", "tags": ["رسام", "تبیین"], "source": "استودیو رسام", "ageGroup": "نوجوان"}\n```',
      );
      assertEqual(jsonPaste.ok, true, 'پردازش خروجی JSON جمینای باید موفق باشد.');
      assertEqual(jsonPaste.title, 'مستند رسام', 'عنوان باید از JSON استخراج شود.');
      assertEqual(jsonPaste.source, 'استودیو رسام', 'منبع باید از JSON استخراج شود.');
      assertEqual(jsonPaste.ageGroup, 'teen', 'رده سنی نوجوان باید به teen نگاشت شود.');
      assertEqual(jsonPaste.tags.length, 2, 'دو برچسب باید استخراج شوند.');

      const kvPaste = parseGeminiSmartPaste(
        'عنوان: قصه گنجشک\nتوضیحات: داستانی برای کودکان\nموضوع: قصه کودک\nبرچسب‌ها: قصه، کودک\nمنبع: واحد کودک رسام\nرده سنی: کودک',
      );
      assertEqual(kvPaste.ok, true, 'پردازش متن کلید-مقدار فارسی باید موفق باشد.');
      assertEqual(kvPaste.ageGroup, 'child', 'رده سنی کودک باید به child نگاشت شود.');

      const mockTopics: Topic[] = [
        { id: 10, parentId: null, name: 'سواد رسانه‌ای و تحلیل', slug: 'media-literacy', icon: null, sortOrder: 1, isActive: true },
      ];
      const catMatch = matchBestCategoryTopic('سواد رسانه‌ای', mockTopics);
      assertEqual(catMatch?.topic.id, 10, 'تطبیق هوشمند موضوع باید نزدیک‌ترین دسته را انتخاب کند.');

      // 2. Multi-Sheet RTL Excel Backup & Restore Engine (rassam313-backup)
      const backupFileName = buildBackupFileName(new Date('2026-12-04T12:00:00Z'));
      assertEqual(
        backupFileName,
        'rassam313-backup-2026-12-04.xlsx',
        'نام فایل بکاپ اکسل باید با الگوی rassam313-backup-YYYY-MM-DD.xlsx تولید شود.',
      );

      const sampleWb = buildSampleTemplateWorkbook();
      assertEqual(
        sampleWb.SheetNames.join(','),
        `${EXCEL_SHEET_NAMES.CONTENTS},${EXCEL_SHEET_NAMES.CATEGORIES},${EXCEL_SHEET_NAMES.SCHEMA}`,
        'فایل اکسل باید دقیقاً ۳ شیت Contents، Categories و System_Schema_Info داشته باشد.',
      );
      assertEqual(
        sampleWb.Workbook?.Views?.[0]?.RTL,
        true,
        'جهت ورک‌بوک اکسل باید راست‌به‌چپ (RTL) باشد.',
      );

      const exportedBuffer = XLSX.write(
        buildFullBackupWorkbook(
          [{ id: 10, name: 'سواد رسانه‌ای و تحلیل', slug: 'media-literacy', description: 'توضیح', order: 1 }],
          [
            {
              id: 101,
              title: 'کلیپ نمونه رسام',
              description: 'خلاصه نمونه',
              category: 'سواد رسانه‌ای و تحلیل',
              ageGroup: 'teen',
              mediaType: 'Video',
              source: 'استودیو رسام',
              tags: 'رسام، سواد رسانه‌ای',
              fileUrl: 'https://example.com/demo.mp4',
              storageKey: 'media/demo.mp4',
              createdAt: '2026-12-04T00:00:00Z',
            },
          ],
        ),
        { bookType: 'xlsx', type: 'array' },
      ) as ArrayBuffer;

      const parsedPreview = parseExcelBackupBuffer(exportedBuffer, mockTopics, []);
      assertEqual(parsedPreview.ok, true, 'خواندن و اعتبارسنجی فایل بکاپ اکسل باید موفق باشد.');
      assertEqual(parsedPreview.summary.updateCategories, 1, 'دسته موجود باید به صورت update شناسایی شود.');
      assertEqual(parsedPreview.summary.newContents, 1, 'محتوای جدید باید به صورت create شناسایی شود.');
      assertEqual(parsedPreview.contents[0].source, 'استودیو رسام', 'ستون source باید دقیق بازیابی شود.');

      // 3. API 404 fallback resilience on HomePageService
      const env404 = createTestEnvironment(() => createJsonResponse({ error: 'Not Found' }, 404));
      const resilientHome = new ApiHomePageServiceAdapter({
        apiClient: env404.apiClient,
        contentCache: env404.contentCache,
        announcementsCache: new ApiHomeAnnouncementsCache(),
        layoutRepository: env404.layoutRepo,
        contentRepository: env404.contentRepo,
        taxonomyRepository: env404.taxonomyRepo,
        adminRepository: env404.adminRepo,
        viewEventRepository: env404.viewRepo,
        clock: env404.clock,
      });
      const fallbackData = await resilientHome.getHomePageDataAsync(null);
      assert(
        Array.isArray(fallbackData.shelves),
        'در صورت خطای 404 سرور در /home، سامانه باید بدون کرش به داده‌های محلی بازگردد.',
      );
    },
  },
];
