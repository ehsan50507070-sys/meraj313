import type { IAdminRepository } from '../../core/abstractions/adminRepository';
import type { IClock } from '../../core/abstractions/IClock';
import type { ILogger } from '../../core/abstractions/ILogger';
import type { IPasswordHasher } from '../../core/abstractions/passwordHasher';
import type { ITaxonomyRepository } from '../../core/abstractions/taxonomyRepository';
import type { AppUser } from '../../core/domain/auth';
import type { ContentItem, ContentTopic } from '../../core/domain/content';
import type { PermissionKey } from '../../core/domain/permissions';
import type {
  AgeGroup,
  ImpactLevel,
  Person,
  Tag,
  Topic,
} from '../../core/domain/taxonomy';
import {
  filterValidPermissionKeys,
  type PermissionPolicyService,
} from '../../core/services/permissionPolicyService';
import {
  StaffManagementService,
  type CreateStaffInput,
  type CreateStaffResult,
  type StaffAccountWithPermissions,
  type StaffListResult,
  type StaffMutationResult,
} from '../../core/services/staffManagementService';
import {
  asBoolean,
  asRecord,
  asString,
  extractPermissionsFromApiUser,
  mapAgeGroupFromApi,
  mapImpactLevelFromApi,
  mapPersonFromApi,
  mapTagFromApi,
  mapTopicFromApi,
  mapUserFromApi,
} from './apiMappers';
import type { ApiAuthStateCache } from './ApiAuthAdapters';
import { ApiHttpError, HttpApiClient } from './httpApiClient';

export interface StaffPermissionCatalogItem {
  key: string;
  label: string;
  description?: string;
}

function generateTempPassword(hasher: IPasswordHasher, length = 12): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%';
  const raw = hasher.generateSecureRandomToken(length * 2);
  let output = '';
  for (let i = 0; i < length; i += 1) {
    const code = raw.charCodeAt(i % raw.length) + i * 17;
    output += alphabet[code % alphabet.length];
  }
  return output;
}

export class ApiStaffManagementAdapter extends StaffManagementService {
  private readonly apiClient: HttpApiClient;
  private readonly passwordHasherRef: IPasswordHasher;
  private readonly policyServiceRef: PermissionPolicyService;
  private readonly authCache: ApiAuthStateCache;
  private readonly staffSnapshotById = new Map<number, StaffAccountWithPermissions>();

  constructor(params: {
    apiClient: HttpApiClient;
    repository: IAdminRepository;
    passwordHasher: IPasswordHasher;
    clock: IClock;
    logger: ILogger;
    policyService: PermissionPolicyService;
    authCache: ApiAuthStateCache;
  }) {
    super(
      params.repository,
      params.passwordHasher,
      params.clock,
      params.logger,
      params.policyService,
    );
    this.apiClient = params.apiClient;
    this.passwordHasherRef = params.passwordHasher;
    this.policyServiceRef = params.policyService;
    this.authCache = params.authCache;
  }

  public async getPermissionsCatalogAsync(): Promise<StaffPermissionCatalogItem[]> {
    const response = await this.apiClient.get<unknown>('/staff/permissions-catalog');
    const rec = asRecord(response);
    const list = Array.isArray(rec.permissions) ? rec.permissions : [];
    return list.map((entry) => {
      if (typeof entry === 'string') {
        return { key: entry, label: entry };
      }
      const item = asRecord(entry);
      const key = asString(item.key ?? item.permissionKey ?? item.code);
      return {
        key,
        label: asString(item.label ?? item.title ?? item.name, key),
        description: asString(item.description) || undefined,
      };
    });
  }

  public override async listStaffAccounts(actor: AppUser | null): Promise<StaffListResult> {
    const auth = this.policyServiceRef.authorizeSuperAdminOnly(actor, '#/admin/staff');
    if (!auth.allowed) {
      return {
        ok: false,
        statusCode: auth.statusCode,
        errorCode: auth.statusCode === 404 ? 'NOT_FOUND' : 'FORBIDDEN',
        messageKey: auth.statusCode === 404 ? 'notFound.title' : 'admin.forbidden.title',
      };
    }

    try {
      const response = await this.apiClient.get<unknown>('/staff');
      const rec = asRecord(response);
      const rawStaff = Array.isArray(rec.staff)
        ? rec.staff
        : Array.isArray(rec.items)
          ? rec.items
          : Array.isArray(response)
            ? response
            : [];

      const items: StaffAccountWithPermissions[] = rawStaff.map((entry) => {
        const entryObj = asRecord(entry);
        const userObj = entryObj.user && typeof entryObj.user === 'object' ? entryObj.user : entryObj;
        const user = mapUserFromApi(userObj);
        const permissions =
          extractPermissionsFromApiUser(entryObj).length > 0
            ? extractPermissionsFromApiUser(entryObj)
            : extractPermissionsFromApiUser(userObj);
        const result: StaffAccountWithPermissions = { user, permissions };
        this.staffSnapshotById.set(user.id, result);
        this.authCache.setPermissionsForUser(user.id, permissions);
        return result;
      });

      return {
        ok: true,
        statusCode: 200,
        items,
      };
    } catch (error) {
      if (error instanceof ApiHttpError) {
        const statusCode: 403 | 404 = error.status === 404 ? 404 : 403;
        return {
          ok: false,
          statusCode,
          errorCode: statusCode === 404 ? 'NOT_FOUND' : 'FORBIDDEN',
          messageKey: error.serverMessage,
        };
      }
      return {
        ok: false,
        statusCode: 403,
        errorCode: 'FORBIDDEN',
        messageKey: 'admin.forbidden.title',
      };
    }
  }

  public override async createStaffAccount(
    actor: AppUser | null,
    input: CreateStaffInput & { password?: string },
  ): Promise<CreateStaffResult> {
    const auth = this.policyServiceRef.authorizeSuperAdminOnly(actor, '#/admin/staff');
    if (!auth.allowed || !actor) {
      return {
        ok: false,
        statusCode: auth.statusCode,
        errorCode: auth.statusCode === 404 ? 'NOT_FOUND' : 'FORBIDDEN',
        messageKey: auth.statusCode === 404 ? 'notFound.title' : 'admin.forbidden.title',
      };
    }

    const tempPassword =
      input.password && input.password.trim().length >= 8
        ? input.password.trim()
        : generateTempPassword(this.passwordHasherRef, 12);
    const validPermissions = filterValidPermissionKeys(input.permissions ?? []);

    try {
      const response = await this.apiClient.post<unknown>('/staff', {
        displayName: (input.displayName ?? '').trim(),
        email: (input.email ?? '').trim(),
        password: tempPassword,
        permissions: validPermissions,
      });

      const rec = asRecord(response);
      const rawUser = rec.staff ?? rec.user ?? rec;
      const user = mapUserFromApi(rawUser, [], true);
      const permissions =
        extractPermissionsFromApiUser(rawUser).length > 0
          ? extractPermissionsFromApiUser(rawUser)
          : validPermissions;

      const item: StaffAccountWithPermissions = { user, permissions };
      this.staffSnapshotById.set(user.id, item);
      this.authCache.setPermissionsForUser(user.id, permissions);

      return {
        ok: true,
        statusCode: 200,
        item,
        tempPassword,
      };
    } catch (error) {
      if (error instanceof ApiHttpError) {
        return {
          ok: false,
          statusCode: error.status === 403 ? 403 : 400,
          errorCode: error.status === 409 ? 'EMAIL_ALREADY_EXISTS' : 'INVALID_EMAIL',
          messageKey: error.serverMessage,
        };
      }
      return {
        ok: false,
        statusCode: 400,
        errorCode: 'INVALID_EMAIL',
        messageKey: 'auth.error.invalidEmail',
      };
    }
  }

  public override async updateStaffPermissions(
    actor: AppUser | null,
    staffUserId: number,
    permissions: readonly string[],
  ): Promise<StaffMutationResult> {
    const auth = this.policyServiceRef.authorizeSuperAdminOnly(actor, '#/admin/staff');
    if (!auth.allowed || !actor) {
      return {
        ok: false,
        statusCode: auth.statusCode,
        errorCode: auth.statusCode === 404 ? 'NOT_FOUND' : 'FORBIDDEN',
        messageKey: auth.statusCode === 404 ? 'notFound.title' : 'admin.forbidden.title',
      };
    }

    const existing = this.staffSnapshotById.get(staffUserId);
    const validKeys = filterValidPermissionKeys(permissions);
    const currentIsActive = existing ? existing.user.isActive : true;

    try {
      const response = await this.apiClient.put<unknown>(
        `/staff/${staffUserId}/permissions`,
        {
          permissions: validKeys,
          isActive: currentIsActive,
        },
      );

      const rec = asRecord(response);
      const rawUser = rec.staff ?? rec.user;
      const updatedUser: AppUser =
        rawUser && typeof rawUser === 'object'
          ? mapUserFromApi(rawUser)
          : existing
            ? { ...existing.user, isActive: currentIsActive }
            : mapUserFromApi({ id: staffUserId, role: 'Staff', isActive: currentIsActive });

      const item: StaffAccountWithPermissions = {
        user: updatedUser,
        permissions: validKeys,
      };
      this.staffSnapshotById.set(staffUserId, item);
      this.authCache.setPermissionsForUser(staffUserId, validKeys);

      return {
        ok: true,
        statusCode: 200,
        item,
      };
    } catch (error) {
      if (error instanceof ApiHttpError) {
        return {
          ok: false,
          statusCode: error.status === 403 ? 403 : 400,
          errorCode: 'TARGET_NOT_FOUND',
          messageKey: error.serverMessage,
        };
      }
      return {
        ok: false,
        statusCode: 400,
        errorCode: 'TARGET_NOT_FOUND',
        messageKey: 'admin.staff.error.targetNotFound',
      };
    }
  }

  public override async toggleStaffActive(
    actor: AppUser | null,
    targetUserId: number,
    isActive: boolean,
  ): Promise<StaffMutationResult> {
    const auth = this.policyServiceRef.authorizeSuperAdminOnly(actor, '#/admin/staff');
    if (!auth.allowed || !actor) {
      return {
        ok: false,
        statusCode: auth.statusCode,
        errorCode: auth.statusCode === 404 ? 'NOT_FOUND' : 'FORBIDDEN',
        messageKey: auth.statusCode === 404 ? 'notFound.title' : 'admin.forbidden.title',
      };
    }

    const existing = this.staffSnapshotById.get(targetUserId);
    const currentPerms: PermissionKey[] = existing?.permissions ?? [];

    try {
      const response = await this.apiClient.put<unknown>(
        `/staff/${targetUserId}/permissions`,
        {
          permissions: currentPerms,
          isActive: Boolean(isActive),
        },
      );

      const rec = asRecord(response);
      const rawUser = rec.staff ?? rec.user;
      const updatedUser: AppUser =
        rawUser && typeof rawUser === 'object'
          ? mapUserFromApi(rawUser)
          : existing
            ? { ...existing.user, isActive: asBoolean(isActive) }
            : mapUserFromApi({ id: targetUserId, role: 'Staff', isActive });

      const item: StaffAccountWithPermissions = {
        user: updatedUser,
        permissions: currentPerms,
      };
      this.staffSnapshotById.set(targetUserId, item);

      return {
        ok: true,
        statusCode: 200,
        item,
      };
    } catch (error) {
      if (error instanceof ApiHttpError) {
        return {
          ok: false,
          statusCode: error.status === 403 ? 403 : 400,
          errorCode: 'TARGET_NOT_FOUND',
          messageKey: error.serverMessage,
        };
      }
      return {
        ok: false,
        statusCode: 400,
        errorCode: 'TARGET_NOT_FOUND',
        messageKey: 'admin.staff.error.targetNotFound',
      };
    }
  }
}

interface TaxonomySnapshot {
  ageGroups: AgeGroup[];
  topics: Topic[];
  tags: Tag[];
  persons: Person[];
  impactLevels: ImpactLevel[];
  fetchedAtMs: number;
}

const TAXONOMY_CACHE_TTL_MS = 15_000;

export class ApiTaxonomyRepository implements ITaxonomyRepository {
  private readonly apiClient: HttpApiClient;
  private readonly fallbackRepository: ITaxonomyRepository;
  private cache: TaxonomySnapshot | null = null;
  private inflightPromise: Promise<TaxonomySnapshot> | null = null;

  constructor(apiClient: HttpApiClient, fallbackRepository: ITaxonomyRepository) {
    this.apiClient = apiClient;
    this.fallbackRepository = fallbackRepository;
  }

  public invalidateCache(): void {
    this.cache = null;
  }

  private async loadSnapshotAsync(forceRefresh = false): Promise<TaxonomySnapshot> {
    const nowMs = Date.now();
    if (
      !forceRefresh &&
      this.cache &&
      nowMs - this.cache.fetchedAtMs < TAXONOMY_CACHE_TTL_MS
    ) {
      return this.cache;
    }

    if (this.inflightPromise && !forceRefresh) {
      return this.inflightPromise;
    }

    this.inflightPromise = (async () => {
      try {
        const response = await this.apiClient.get<unknown>('/taxonomies/all', undefined, {
          silentToast: true,
        });
        const rec = asRecord(response);
        const snapshot: TaxonomySnapshot = {
          ageGroups: Array.isArray(rec.ageGroups)
            ? rec.ageGroups.map((a) => mapAgeGroupFromApi(a))
            : [],
          topics: Array.isArray(rec.topics)
            ? rec.topics.map((t) => mapTopicFromApi(t))
            : [],
          tags: Array.isArray(rec.tags) ? rec.tags.map((tg) => mapTagFromApi(tg)) : [],
          persons: Array.isArray(rec.persons)
            ? rec.persons.map((p) => mapPersonFromApi(p))
            : [],
          impactLevels: Array.isArray(rec.impactLevels)
            ? rec.impactLevels.map((im) => mapImpactLevelFromApi(im))
            : [],
          fetchedAtMs: Date.now(),
        };

        // If backend returned empty ageGroups, preserve local seeded age groups so AgeGate always works
        if (snapshot.ageGroups.length === 0) {
          snapshot.ageGroups = await this.fallbackRepository.getAllAgeGroups();
        }

        this.cache = snapshot;
        return snapshot;
      } catch {
        const [ageGroups, topics, tags, persons, impactLevels] = await Promise.all([
          this.fallbackRepository.getAllAgeGroups(),
          this.fallbackRepository.getAllTopics(),
          this.fallbackRepository.getAllTags(),
          this.fallbackRepository.getAllPersons(),
          this.fallbackRepository.getAllImpactLevels(),
        ]);
        const fallbackSnapshot: TaxonomySnapshot = {
          ageGroups,
          topics,
          tags,
          persons,
          impactLevels,
          fetchedAtMs: Date.now(),
        };
        this.cache = fallbackSnapshot;
        return fallbackSnapshot;
      } finally {
        this.inflightPromise = null;
      }
    })();

    return this.inflightPromise;
  }

  public async getAllTopics(): Promise<Topic[]> {
    const snap = await this.loadSnapshotAsync();
    return [...snap.topics];
  }

  public async getTopicById(id: number): Promise<Topic | null> {
    const topics = await this.getAllTopics();
    return topics.find((t) => t.id === id) ?? null;
  }

  public async createTopic(topic: Omit<Topic, 'id'>): Promise<Topic> {
    const response = await this.apiClient.post<unknown>('/taxonomies/topics', {
      name: topic.name,
      parentId: topic.parentId,
      icon: topic.icon,
      sortOrder: topic.sortOrder,
    });
    const rec = asRecord(response);
    const created = mapTopicFromApi(rec.topic ?? rec);
    this.invalidateCache();
    return created;
  }

  public async updateTopic(topic: Topic): Promise<void> {
    await this.fallbackRepository.updateTopic(topic);
    this.invalidateCache();
  }

  public async deleteTopic(id: number): Promise<void> {
    await this.fallbackRepository.deleteTopic(id);
    this.invalidateCache();
  }

  public async getAllTags(): Promise<Tag[]> {
    const snap = await this.loadSnapshotAsync();
    return [...snap.tags];
  }

  public async getTagById(id: number): Promise<Tag | null> {
    const tags = await this.getAllTags();
    return tags.find((tg) => tg.id === id) ?? null;
  }

  public async createTag(tag: Omit<Tag, 'id'>): Promise<Tag> {
    const response = await this.apiClient.post<unknown>('/taxonomies/tags', {
      name: tag.name,
    });
    const rec = asRecord(response);
    const created = mapTagFromApi(rec.tag ?? rec);
    this.invalidateCache();
    return created;
  }

  public async updateTag(tag: Tag): Promise<void> {
    await this.fallbackRepository.updateTag(tag);
    this.invalidateCache();
  }

  public async deleteTag(id: number): Promise<void> {
    await this.fallbackRepository.deleteTag(id);
    this.invalidateCache();
  }

  public async getAllPersons(): Promise<Person[]> {
    const snap = await this.loadSnapshotAsync();
    return [...snap.persons];
  }

  public async getPersonById(id: number): Promise<Person | null> {
    const persons = await this.getAllPersons();
    return persons.find((p) => p.id === id) ?? null;
  }

  public async createPerson(person: Omit<Person, 'id'>): Promise<Person> {
    const response = await this.apiClient.post<unknown>('/taxonomies/persons', {
      name: person.name,
      bio: person.bio,
      photoKey: person.photoKey,
    });
    const rec = asRecord(response);
    const created = mapPersonFromApi(rec.person ?? rec);
    this.invalidateCache();
    return created;
  }

  public async updatePerson(person: Person): Promise<void> {
    await this.fallbackRepository.updatePerson(person);
    this.invalidateCache();
  }

  public async deletePerson(id: number): Promise<void> {
    await this.fallbackRepository.deletePerson(id);
    this.invalidateCache();
  }

  public async getAllImpactLevels(): Promise<ImpactLevel[]> {
    const snap = await this.loadSnapshotAsync();
    return [...snap.impactLevels];
  }

  public async getImpactLevelById(id: number): Promise<ImpactLevel | null> {
    const levels = await this.getAllImpactLevels();
    return levels.find((l) => l.id === id) ?? null;
  }

  public async createImpactLevel(level: Omit<ImpactLevel, 'id'>): Promise<ImpactLevel> {
    const created = await this.fallbackRepository.createImpactLevel(level);
    this.invalidateCache();
    return created;
  }

  public async updateImpactLevel(level: ImpactLevel): Promise<void> {
    await this.fallbackRepository.updateImpactLevel(level);
    this.invalidateCache();
  }

  public async deleteImpactLevel(id: number): Promise<void> {
    await this.fallbackRepository.deleteImpactLevel(id);
    this.invalidateCache();
  }

  public async getAllAgeGroups(): Promise<AgeGroup[]> {
    const snap = await this.loadSnapshotAsync();
    return [...snap.ageGroups];
  }

  public async getAgeGroupById(id: number): Promise<AgeGroup | null> {
    const groups = await this.getAllAgeGroups();
    return groups.find((g) => g.id === id) ?? null;
  }

  public async updateAgeGroup(group: AgeGroup): Promise<void> {
    await this.fallbackRepository.updateAgeGroup(group);
    this.invalidateCache();
  }

  public getContentTopicLinks(): Promise<ContentTopic[]> {
    return this.fallbackRepository.getContentTopicLinks();
  }

  public countContentTagsByTagId(tagId: number): Promise<number> {
    return this.fallbackRepository.countContentTagsByTagId(tagId);
  }

  public countContentPersonsByPersonId(personId: number): Promise<number> {
    return this.fallbackRepository.countContentPersonsByPersonId(personId);
  }

  public countContentItemsByImpactLevelId(impactLevelId: number): Promise<number> {
    return this.fallbackRepository.countContentItemsByImpactLevelId(impactLevelId);
  }

  public createContentItem(item: Omit<ContentItem, 'id'>): Promise<ContentItem> {
    return this.fallbackRepository.createContentItem(item);
  }

  public linkContentTopic(contentId: number, topicId: number): Promise<void> {
    return this.fallbackRepository.linkContentTopic(contentId, topicId);
  }
}
