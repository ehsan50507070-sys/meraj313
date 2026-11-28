import type { IAdminRepository } from '../../core/abstractions/adminRepository';
import type { IAuthRepository, ISessionTokenStore } from '../../core/abstractions/authRepository';
import type { IClock } from '../../core/abstractions/IClock';
import type { IEmailSender } from '../../core/abstractions/emailSender';
import type { ILogger } from '../../core/abstractions/ILogger';
import type { IPasswordHasher } from '../../core/abstractions/passwordHasher';
import type { IPersonalizationService } from '../../core/abstractions/personalizationService';
import type { ISmsSender } from '../../core/abstractions/smsSender';
import type { ITaxonomyRepository } from '../../core/abstractions/taxonomyRepository';
import type { AppUser } from '../../core/domain/auth';
import { ALL_PERMISSION_KEYS, type PermissionKey } from '../../core/domain/permissions';
import type { AgeGroup } from '../../core/domain/taxonomy';
import {
  AuthService,
  type AuthEmailTemplates,
  type AuthResult,
  type ChangePasswordInput,
  type LoginWithEmailInput,
  type RegisterWithEmailInput,
} from '../../core/services/authService';
import { normalizeDigits, normalizeIranMobile } from '../../core/services/identifierService';
import { resolvePostLoginRedirect } from '../../core/services/navigationGuardService';
import {
  OtpService,
  type OtpResult,
  type VerifyOtpOutcome,
} from '../../core/services/otpService';
import { PermissionPolicyService } from '../../core/services/permissionPolicyService';
import type { RateLimiter } from '../../core/services/rateLimiter';
import {
  asBoolean,
  asNumber,
  asRecord,
  asString,
  extractPermissionsFromApiUser,
  mapUserFromApi,
} from './apiMappers';
import { ApiHttpError, HttpApiClient } from './httpApiClient';
import { emitApiToast } from './toastBus';

export class ApiAuthStateCache {
  private currentUser: AppUser | null = null;
  private readonly permissionsByUserId = new Map<number, PermissionKey[]>();

  public setAuthenticatedUser(user: AppUser, permissions?: readonly PermissionKey[]): void {
    this.currentUser = user;
    if (user.role === 'SuperAdmin') {
      this.permissionsByUserId.set(user.id, [...ALL_PERMISSION_KEYS]);
    } else if (permissions && permissions.length > 0) {
      this.permissionsByUserId.set(user.id, [...permissions]);
    } else if (user.role === 'Staff' && !this.permissionsByUserId.has(user.id)) {
      this.permissionsByUserId.set(user.id, []);
    }
  }

  public getAuthenticatedUser(): AppUser | null {
    return this.currentUser;
  }

  public getPermissionsForUser(userId: number): PermissionKey[] | undefined {
    return this.permissionsByUserId.get(userId);
  }

  public setPermissionsForUser(userId: number, permissions: readonly PermissionKey[]): void {
    this.permissionsByUserId.set(userId, [...permissions]);
  }

  public clear(): void {
    this.currentUser = null;
    this.permissionsByUserId.clear();
  }
}

export class ApiPermissionPolicyAdapter extends PermissionPolicyService {
  private readonly authCache: ApiAuthStateCache;

  constructor(
    repository: IAdminRepository,
    logger: ILogger,
    authCache: ApiAuthStateCache,
  ) {
    super(repository, logger);
    this.authCache = authCache;
  }

  public override async getUserPermissions(user: AppUser | null): Promise<PermissionKey[]> {
    if (!user || !user.isActive) {
      return [];
    }
    if (user.role === 'SuperAdmin') {
      return [...ALL_PERMISSION_KEYS];
    }
    if (user.role !== 'Staff') {
      return [];
    }
    const cached = this.authCache.getPermissionsForUser(user.id);
    if (cached !== undefined) {
      return [...cached];
    }
    return super.getUserPermissions(user);
  }
}

async function resolveAgeGroupKey(
  taxonomyRepository: ITaxonomyRepository,
  ageGroupId: number,
): Promise<{ ageGroups: AgeGroup[]; ageGroupKey: string }> {
  let ageGroups: AgeGroup[] = [];
  try {
    ageGroups = await taxonomyRepository.getAllAgeGroups();
  } catch {
    ageGroups = [];
  }
  const found = ageGroups.find((ag) => ag.id === ageGroupId);
  return {
    ageGroups,
    ageGroupKey: found?.key ?? 'adult',
  };
}

export class ApiAuthServiceAdapter extends AuthService {
  private readonly apiClient: HttpApiClient;
  private readonly taxonomyRepository: ITaxonomyRepository;
  private readonly authCache: ApiAuthStateCache;

  constructor(params: {
    apiClient: HttpApiClient;
    taxonomyRepository: ITaxonomyRepository;
    authCache: ApiAuthStateCache;
    repository: IAuthRepository;
    passwordHasher: IPasswordHasher;
    emailSender: IEmailSender;
    clock: IClock;
    logger: ILogger;
    sessionTokenStore: ISessionTokenStore;
    templates?: AuthEmailTemplates;
    rateLimiter?: RateLimiter;
    personalizationService?: IPersonalizationService;
  }) {
    super(
      params.repository,
      params.passwordHasher,
      params.emailSender,
      params.clock,
      params.logger,
      params.sessionTokenStore,
      params.templates,
      params.rateLimiter,
      params.personalizationService,
    );
    this.apiClient = params.apiClient;
    this.taxonomyRepository = params.taxonomyRepository;
    this.authCache = params.authCache;
  }

  public override async loginWithEmail(
    input: LoginWithEmailInput,
  ): Promise<AuthResult<{ user: AppUser }>> {
    try {
      const response = await this.apiClient.post<unknown>(
        '/auth/login-email',
        {
          email: (input.email ?? '').trim(),
          password: input.password ?? '',
        },
        { skipAuth: true },
      );

      const rec = asRecord(response);
      const token = asString(rec.token).trim();
      const mustChangePassword =
        rec.mustChangePassword !== undefined
          ? asBoolean(rec.mustChangePassword)
          : undefined;
      let ageGroups: AgeGroup[] = [];
      try {
        ageGroups = await this.taxonomyRepository.getAllAgeGroups();
      } catch {
        ageGroups = [];
      }

      const rawUser = rec.user ?? rec;
      const user = mapUserFromApi(rawUser, ageGroups, mustChangePassword);
      const permissions = extractPermissionsFromApiUser(rawUser);

      if (token) {
        this.apiClient.setAuthToken(token);
      }
      this.authCache.setAuthenticatedUser(user, permissions);

      return {
        ok: true,
        data: { user },
      };
    } catch (error) {
      if (error instanceof ApiHttpError) {
        return {
          ok: false,
          errorCode: error.status === 429 ? 'RATE_LIMITED' : 'INVALID_CREDENTIALS',
          messageKey: error.serverMessage,
        };
      }
      return {
        ok: false,
        errorCode: 'INVALID_CREDENTIALS',
        messageKey: 'auth.error.invalidCredentials',
      };
    }
  }

  public override async registerWithEmail(
    input: RegisterWithEmailInput,
  ): Promise<AuthResult<{ user: AppUser }>> {
    try {
      const { ageGroups, ageGroupKey } = await resolveAgeGroupKey(
        this.taxonomyRepository,
        input.ageGroupId,
      );

      const response = await this.apiClient.post<unknown>(
        '/auth/register-email',
        {
          email: (input.email ?? '').trim(),
          password: input.password ?? '',
          displayName: (input.displayName ?? '').trim(),
          ageGroupKey,
        },
        { skipAuth: true },
      );

      const rec = asRecord(response);
      const token = asString(rec.token).trim();
      const rawUser = rec.user ?? rec;
      const user = mapUserFromApi(rawUser, ageGroups);
      const permissions = extractPermissionsFromApiUser(rawUser);

      if (token) {
        this.apiClient.setAuthToken(token);
      }
      this.authCache.setAuthenticatedUser(user, permissions);

      return {
        ok: true,
        data: { user },
      };
    } catch (error) {
      if (error instanceof ApiHttpError) {
        return {
          ok: false,
          errorCode:
            error.status === 409 ? 'EMAIL_ALREADY_EXISTS' : 'INVALID_EMAIL',
          messageKey: error.serverMessage,
        };
      }
      return {
        ok: false,
        errorCode: 'INVALID_EMAIL',
        messageKey: 'auth.error.invalidEmail',
      };
    }
  }

  public override async getCurrentUser(): Promise<AppUser | null> {
    const token = this.apiClient.getAuthToken();
    if (!token) {
      this.authCache.clear();
      return null;
    }

    try {
      const response = await this.apiClient.get<unknown>('/auth/me', undefined, {
        silentToast: true,
      });
      const rec = asRecord(response);
      const rawUser = rec.user ?? rec;
      let ageGroups: AgeGroup[] = [];
      try {
        ageGroups = await this.taxonomyRepository.getAllAgeGroups();
      } catch {
        ageGroups = [];
      }

      const user = mapUserFromApi(rawUser, ageGroups);
      if (!user.id || !user.isActive || user.isDeleted) {
        this.apiClient.clearAuthToken();
        this.authCache.clear();
        return null;
      }

      const permissions = extractPermissionsFromApiUser(rawUser);
      this.authCache.setAuthenticatedUser(user, permissions);
      return user;
    } catch (error) {
      if (error instanceof ApiHttpError && (error.status === 401 || error.status === 403)) {
        this.apiClient.clearAuthToken();
        this.authCache.clear();
        return null;
      }
      return this.authCache.getAuthenticatedUser();
    }
  }

  public override async changePassword(
    input: ChangePasswordInput,
  ): Promise<AuthResult<{ user: AppUser }>> {
    try {
      const response = await this.apiClient.post<unknown>('/auth/change-password', {
        newPassword: input.newPassword ?? '',
      });
      const rec = asRecord(response);
      const cached = this.authCache.getAuthenticatedUser();
      let updatedUser: AppUser;

      if (rec.user && typeof rec.user === 'object') {
        const ageGroups = await this.taxonomyRepository.getAllAgeGroups().catch(() => []);
        updatedUser = mapUserFromApi(rec.user, ageGroups, false);
      } else if (cached) {
        updatedUser = { ...cached, mustChangePassword: false };
      } else {
        const refreshed = await this.getCurrentUser();
        if (!refreshed) {
          return {
            ok: false,
            errorCode: 'USER_NOT_FOUND',
            messageKey: 'auth.error.userNotFound',
          };
        }
        updatedUser = { ...refreshed, mustChangePassword: false };
      }

      this.authCache.setAuthenticatedUser(updatedUser);
      emitApiToast({
        variant: 'success',
        message: 'رمز عبور با موفقیت تغییر یافت.',
      });

      return {
        ok: true,
        data: { user: updatedUser },
      };
    } catch (error) {
      if (error instanceof ApiHttpError) {
        return {
          ok: false,
          errorCode: 'INVALID_CREDENTIALS',
          messageKey: error.serverMessage,
        };
      }
      return {
        ok: false,
        errorCode: 'INVALID_CREDENTIALS',
        messageKey: 'auth.error.currentPasswordInvalid',
      };
    }
  }

  public override async logout(): Promise<void> {
    const token = this.apiClient.getAuthToken();
    if (token) {
      try {
        await this.apiClient.post<unknown>('/auth/logout', undefined, {
          silentToast: true,
        });
      } catch {
        // Always clear client session token even if remote logout fails
      }
    }
    this.apiClient.clearAuthToken();
    this.authCache.clear();
  }
}

interface PendingOtpRegistration {
  phoneNumber: string;
  code: string;
  createdAtMs: number;
}

export class ApiOtpServiceAdapter extends OtpService {
  private readonly apiClient: HttpApiClient;
  private readonly taxonomyRepository: ITaxonomyRepository;
  private readonly authCache: ApiAuthStateCache;
  private readonly smsSenderRef: ISmsSender;
  private readonly pendingRegistrations = new Map<string, PendingOtpRegistration>();

  constructor(params: {
    apiClient: HttpApiClient;
    taxonomyRepository: ITaxonomyRepository;
    authCache: ApiAuthStateCache;
    repository: IAuthRepository;
    passwordHasher: IPasswordHasher;
    smsSender: ISmsSender;
    clock: IClock;
    logger: ILogger;
    sessionTokenStore: ISessionTokenStore;
    rateLimiter?: RateLimiter;
    smsMessageTemplate?: string;
    personalizationService?: IPersonalizationService;
  }) {
    super(
      params.repository,
      params.passwordHasher,
      params.smsSender,
      params.clock,
      params.logger,
      params.sessionTokenStore,
      params.rateLimiter,
      params.smsMessageTemplate,
      params.personalizationService,
    );
    this.apiClient = params.apiClient;
    this.taxonomyRepository = params.taxonomyRepository;
    this.authCache = params.authCache;
    this.smsSenderRef = params.smsSender;
  }

  public override async requestOtp(
    rawPhone: string,
  ): Promise<
    OtpResult<{ phoneNumber: string; cooldownSeconds: number; expiresInSeconds: number }>
  > {
    const normalizedPhone = normalizeIranMobile(rawPhone);
    if (!normalizedPhone) {
      return {
        ok: false,
        errorCode: 'INVALID_PHONE',
        messageKey: 'auth.error.invalidPhone',
      };
    }

    try {
      const response = await this.apiClient.post<unknown>(
        '/auth/otp/request',
        { phoneNumber: normalizedPhone },
        { skipAuth: true },
      );

      const rec = asRecord(response);
      const expiresInSeconds = asNumber(rec.expiresInSeconds, 120);
      const devCode = asString(rec.devCode).trim();
      const message = asString(rec.message).trim();

      if (devCode) {
        await this.smsSenderRef.sendOtpAsync(
          normalizedPhone,
          devCode,
          `کد تایید (توسعه): ${devCode}`,
        );
        emitApiToast({
          variant: 'info',
          title: 'کد تایید آزمایشی',
          message: `کد ورود شما: ${devCode}`,
          durationMs: 8000,
        });
      } else if (message) {
        emitApiToast({ variant: 'success', message });
      }

      return {
        ok: true,
        data: {
          phoneNumber: normalizedPhone,
          cooldownSeconds: Math.min(60, expiresInSeconds),
          expiresInSeconds,
        },
      };
    } catch (error) {
      if (error instanceof ApiHttpError) {
        return {
          ok: false,
          errorCode: error.status === 429 ? 'OTP_COOLDOWN' : 'INVALID_PHONE',
          messageKey: error.serverMessage,
        };
      }
      return {
        ok: false,
        errorCode: 'INVALID_PHONE',
        messageKey: 'auth.error.invalidPhone',
      };
    }
  }

  public override async verifyOtp(
    rawPhone: string,
    rawCode: string,
    returnUrl?: string | null,
  ): Promise<OtpResult<VerifyOtpOutcome>> {
    const normalizedPhone = normalizeIranMobile(rawPhone);
    if (!normalizedPhone) {
      return {
        ok: false,
        errorCode: 'INVALID_PHONE',
        messageKey: 'auth.error.invalidPhone',
      };
    }

    const normalizedCode = normalizeDigits(rawCode ?? '').trim();
    if (!/^\d{4,8}$/.test(normalizedCode)) {
      return {
        ok: false,
        errorCode: 'OTP_INVALID',
        messageKey: 'auth.otp.error.invalidFormat',
      };
    }

    try {
      const response = await this.apiClient.post<unknown>(
        '/auth/otp/verify',
        {
          phoneNumber: normalizedPhone,
          code: normalizedCode,
        },
        { skipAuth: true, silentToast: true },
      );

      const rec = asRecord(response);
      const token = asString(rec.token).trim();

      if (rec.needsRegistration === true || (!token && !rec.user)) {
        const regToken = `otp-reg-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
        this.pendingRegistrations.set(regToken, {
          phoneNumber: normalizedPhone,
          code: normalizedCode,
          createdAtMs: Date.now(),
        });
        return {
          ok: true,
          data: {
            status: 'needs_registration',
            verifiedPhone: normalizedPhone,
            registrationToken: regToken,
          },
        };
      }

      const ageGroups = await this.taxonomyRepository.getAllAgeGroups().catch(() => []);
      const rawUser = rec.user ?? rec;
      const user = mapUserFromApi(rawUser, ageGroups);
      const permissions = extractPermissionsFromApiUser(rawUser);

      if (token) {
        this.apiClient.setAuthToken(token);
      }
      this.authCache.setAuthenticatedUser(user, permissions);

      return {
        ok: true,
        data: {
          status: 'logged_in',
          user,
          redirectTo: resolvePostLoginRedirect(user, returnUrl),
        },
      };
    } catch (error) {
      if (error instanceof ApiHttpError) {
        const payloadObj = asRecord(error.payload);
        if (payloadObj.needsRegistration === true || payloadObj.requiresRegistration === true) {
          const regToken = `otp-reg-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
          this.pendingRegistrations.set(regToken, {
            phoneNumber: normalizedPhone,
            code: normalizedCode,
            createdAtMs: Date.now(),
          });
          return {
            ok: true,
            data: {
              status: 'needs_registration',
              verifiedPhone: normalizedPhone,
              registrationToken: regToken,
            },
          };
        }

        emitApiToast({ variant: 'error', message: error.serverMessage });
        return {
          ok: false,
          errorCode: 'OTP_INVALID',
          messageKey: error.serverMessage,
        };
      }
      return {
        ok: false,
        errorCode: 'OTP_INVALID',
        messageKey: 'auth.otp.error.invalid',
      };
    }
  }

  public override async completeMobileRegistration(input: {
    verifiedPhone: string;
    registrationToken: string;
    displayName: string;
    ageGroupId: number;
    returnUrl?: string | null;
  }): Promise<OtpResult<{ user: AppUser; redirectTo: string }>> {
    const normalizedPhone = normalizeIranMobile(input.verifiedPhone);
    if (!normalizedPhone) {
      return {
        ok: false,
        errorCode: 'INVALID_PHONE',
        messageKey: 'auth.error.invalidPhone',
      };
    }

    const pending = this.pendingRegistrations.get(input.registrationToken);
    if (!pending || pending.phoneNumber !== normalizedPhone) {
      return {
        ok: false,
        errorCode: 'INVALID_REGISTRATION_TOKEN',
        messageKey: 'auth.error.invalidOrExpiredToken',
      };
    }

    try {
      const { ageGroups, ageGroupKey } = await resolveAgeGroupKey(
        this.taxonomyRepository,
        input.ageGroupId,
      );

      const response = await this.apiClient.post<unknown>(
        '/auth/otp/verify',
        {
          phoneNumber: normalizedPhone,
          code: pending.code,
          displayName: (input.displayName ?? '').trim(),
          ageGroupKey,
        },
        { skipAuth: true },
      );

      this.pendingRegistrations.delete(input.registrationToken);

      const rec = asRecord(response);
      const token = asString(rec.token).trim();
      const rawUser = rec.user ?? rec;
      const user = mapUserFromApi(rawUser, ageGroups);
      const permissions = extractPermissionsFromApiUser(rawUser);

      if (token) {
        this.apiClient.setAuthToken(token);
      }
      this.authCache.setAuthenticatedUser(user, permissions);

      return {
        ok: true,
        data: {
          user,
          redirectTo: resolvePostLoginRedirect(user, input.returnUrl),
        },
      };
    } catch (error) {
      if (error instanceof ApiHttpError) {
        return {
          ok: false,
          errorCode: 'INVALID_REGISTRATION_TOKEN',
          messageKey: error.serverMessage,
        };
      }
      return {
        ok: false,
        errorCode: 'INVALID_REGISTRATION_TOKEN',
        messageKey: 'auth.error.invalidOrExpiredToken',
      };
    }
  }
}
