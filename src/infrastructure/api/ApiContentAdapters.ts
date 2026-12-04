import type { IAdminRepository } from '../../core/abstractions/adminRepository';
import type { IBookRepository } from '../../core/abstractions/bookRepository';
import type { IClock } from '../../core/abstractions/IClock';
import type {
  ContentAggregate,
  IContentRepository,
} from '../../core/abstractions/contentRepository';
import type { IDownloadEventRepository } from '../../core/abstractions/downloadRepository';
import type { IDownloadTokenProtector } from '../../core/abstractions/downloadTokenProtector';
import type { IFileStorage } from '../../core/abstractions/fileStorage';
import type { IFilmRepository } from '../../core/abstractions/filmRepository';
import type { ILogger } from '../../core/abstractions/ILogger';
import type { ISearchNormalizer } from '../../core/abstractions/searchNormalizer';
import type { ITaxonomyRepository } from '../../core/abstractions/taxonomyRepository';
import { DownloadKind, type DownloadTokenPayload } from '../../core/domain/analytics';
import type { AppUser } from '../../core/domain/auth';
import {
  CONTENT_FORMATS,
  ContentStatus,
  FileStorageType,
  type ContentFormat,
  type ContentSource,
} from '../../core/domain/content';
import type { AgeGroup, Person, Tag, Topic } from '../../core/domain/taxonomy';
import { type AgePriorityGroup } from '../../core/services/ageRuleService';
import {
  ContentCatalogService,
  DEFAULT_CATALOG_PAGE_SIZE,
  expandTopicIdsWithDescendants,
  type CatalogContentCardItem,
  type CatalogFacetsCounts,
  type CatalogTaxonomyLists,
  type PublicCatalogQuery,
  type PublicCatalogResult,
} from '../../core/services/contentCatalogService';
import {
  ContentDetailService,
  buildPrimaryTopicBreadcrumbChain,
  type PublicContentDetailResult,
  type RelatedContentSummary,
} from '../../core/services/contentDetailService';
import {
  CONTENT_PERMISSION_KEY,
  CONTENT_ROUTE_PATH,
  ContentManagementService,
  type AdminContentListFilter,
  type AdminContentListResult,
  type AdminContentSummary,
  type ContentServiceResult,
  type SaveContentDraftInput,
} from '../../core/services/contentManagementService';
import {
  DOWNLOAD_TOKEN_TTL_MS,
  DownloadService,
  type CreateSignedDownloadLinkResult,
  type DownloadServiceS3Options,
  type ExecuteSignedDownloadResult,
} from '../../core/services/downloadService';
import { validateExternalUrl } from '../../core/services/externalLinkService';
import { FileUploadService } from '../../core/services/fileUploadService';
import { sanitizeHtml } from '../../core/services/htmlSanitizer';
import { normalizeDigits } from '../../core/services/identifierService';
import { normalizeSupportedLanguage } from '../../core/services/localizationService';
import { sanitizeReturnHash } from '../../core/services/navigationGuardService';
import { PermissionPolicyService } from '../../core/services/permissionPolicyService';
import { generateSlug } from '../../core/services/slugService';
import {
  parseSmartImportText,
  type ParsedSmartSource,
  type SmartImportParseResult,
} from '../../core/services/smartImportParser';
import {
  SMART_IMPORT_PERMISSION_KEY,
  SMART_IMPORT_ROUTE_PATH,
  SmartImportService,
  type SmartImportServiceResult,
} from '../../core/services/smartImportService';
import { resolveRootTopicId } from '../../core/services/viewTrackerService';
import {
  asNullableNumber,
  asNumber,
  asRecord,
  asString,
  mapContentRecordFromApi,
  type MappedContentRecord,
} from './apiMappers';
import {
  ApiHttpError,
  HttpApiClient,
  isAllowedHttpOrHttpsUrl,
} from './httpApiClient';

export class ApiContentCache {
  private readonly byId = new Map<number, MappedContentRecord>();
  private readonly bySlug = new Map<string, MappedContentRecord>();

  public put(record: MappedContentRecord): void {
    if (record.item.id > 0) {
      this.byId.set(record.item.id, record);
    }
    if (record.item.slug) {
      this.bySlug.set(record.item.slug, record);
    }
  }

  public putMany(records: readonly MappedContentRecord[]): void {
    for (const rec of records) {
      this.put(rec);
    }
  }

  public getById(id: number): MappedContentRecord | undefined {
    return this.byId.get(id);
  }

  public getBySlug(slug: string): MappedContentRecord | undefined {
    return this.bySlug.get(slug);
  }

  public updateLikeCount(contentId: number, likeCount: number): void {
    const existing = this.byId.get(contentId);
    if (!existing) return;
    const updated: MappedContentRecord = {
      ...existing,
      item: {
        ...existing.item,
        likeCount: Math.max(0, likeCount),
      },
    };
    this.put(updated);
  }

  public listAll(): MappedContentRecord[] {
    return Array.from(this.byId.values());
  }

  public clear(): void {
    this.byId.clear();
    this.bySlug.clear();
  }
}

function createEmptyFormatsRecord(): Record<ContentFormat, number> {
  const rec = {} as Record<ContentFormat, number>;
  for (const format of CONTENT_FORMATS) {
    rec[format] = 0;
  }
  return rec;
}

function computePriorityGroup(
  itemAgeGroupIds: readonly number[],
  activeAgeGroup: AgeGroup | null,
): AgePriorityGroup {
  if (!activeAgeGroup) {
    return itemAgeGroupIds.length === 0 ? 2 : 3;
  }
  if (itemAgeGroupIds.includes(activeAgeGroup.id)) {
    return 1;
  }
  if (itemAgeGroupIds.length === 0) {
    return 2;
  }
  return 3;
}

function parseMinutesValue(raw: number | string | null | undefined): number | null {
  if (raw === null || raw === undefined || String(raw).trim() === '') {
    return null;
  }
  const normalized = normalizeDigits(String(raw)).trim();
  const num = Number(normalized);
  return Number.isSafeInteger(num) && num > 0 ? num : null;
}

function toContentAggregate(record: MappedContentRecord): ContentAggregate {
  return {
    item: record.item,
    sources: record.sources,
    files: record.files,
    topicIds: record.topicIds,
    tagIds: record.tagIds,
    personIds: record.personIds,
    ageGroupIds: record.ageGroupIds,
  };
}

function triggerDirectUrlDownload(url: string, fileName: string): void {
  if (typeof document === 'undefined' || !isAllowedHttpOrHttpsUrl(url)) {
    return;
  }
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName || 'download';
  link.rel = 'noopener noreferrer';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export class ApiContentManagementAdapter extends ContentManagementService {
  private readonly apiClient: HttpApiClient;
  private readonly contentCache: ApiContentCache;
  private readonly taxonomyRepoRef: ITaxonomyRepository;
  private readonly policyServiceRef: PermissionPolicyService;
  private readonly filmRepository?: IFilmRepository;
  private readonly bookRepository?: IBookRepository;

  constructor(params: {
    apiClient: HttpApiClient;
    contentCache: ApiContentCache;
    contentRepository: IContentRepository;
    taxonomyRepository: ITaxonomyRepository;
    policyService: PermissionPolicyService;
    fileUploadService: FileUploadService;
    searchNormalizer: ISearchNormalizer;
    clock: IClock;
    logger: ILogger;
    filmRepository?: IFilmRepository;
    bookRepository?: IBookRepository;
  }) {
    super(
      params.contentRepository,
      params.taxonomyRepository,
      params.policyService,
      params.fileUploadService,
      params.searchNormalizer,
      params.clock,
      params.logger,
    );
    this.apiClient = params.apiClient;
    this.contentCache = params.contentCache;
    this.taxonomyRepoRef = params.taxonomyRepository;
    this.policyServiceRef = params.policyService;
    this.filmRepository = params.filmRepository;
    this.bookRepository = params.bookRepository;
  }

  private async authorizeContentApi<T>(
    actor: AppUser | null,
    routePath: string = CONTENT_ROUTE_PATH,
  ): Promise<ContentServiceResult<T> | null> {
    const auth = await this.policyServiceRef.authorizePermission(
      actor,
      CONTENT_PERMISSION_KEY,
      routePath,
    );
    if (auth.allowed) {
      return null;
    }
    return {
      ok: false,
      statusCode: auth.statusCode,
      errorCode: auth.statusCode === 404 ? 'NOT_FOUND' : 'FORBIDDEN',
      messageKey: auth.statusCode === 404 ? 'notFound.title' : 'admin.forbidden.title',
    };
  }

  private async mapAgeGroupIdsToKeys(ageGroupIds: readonly number[]): Promise<{
    allAgeGroups: AgeGroup[];
    ageGroupKeys: string[];
  }> {
    const allAgeGroups = await this.taxonomyRepoRef.getAllAgeGroups().catch(() => []);
    const keyById = new Map(allAgeGroups.map((ag) => [ag.id, ag.key]));
    const keys: string[] = [];
    for (const id of ageGroupIds) {
      const k = keyById.get(id);
      if (k && !keys.includes(k)) {
        keys.push(k);
      }
    }
    return { allAgeGroups, ageGroupKeys: keys };
  }

  private async loadPortalMetaForContent(
    contentId: number | null | undefined,
    format: ContentFormat,
  ): Promise<{ filmInfo?: Record<string, unknown>; bookInfo?: Record<string, unknown> }> {
    if (!contentId || contentId <= 0) {
      return {};
    }
    if (format === 'Film' && this.filmRepository) {
      const film = await this.filmRepository
        .getFilmInfoByContentIdAsync(contentId)
        .catch(() => null);
      if (film) {
        return {
          filmInfo: {
            kind: film.kind,
            releaseYear: film.releaseYear,
            runtimeMinutes: film.runtimeMinutes,
            ageRatingNote: film.ageRatingNote,
            isWeeklyPick: film.isWeeklyPick,
          },
        };
      }
    }
    if (format === 'Book' && this.bookRepository) {
      const book = await this.bookRepository
        .getBookInfoByContentIdAsync(contentId)
        .catch(() => null);
      if (book) {
        return {
          bookInfo: {
            author: book.author,
            publisher: book.publisher,
            publishYear: book.publishYear,
            pages: book.pages,
            keyExcerpts: book.keyExcerpts,
            studioNote: book.studioNote,
          },
        };
      }
    }
    return {};
  }

  public override async listAdminContents(
    actor: AppUser | null,
    filter: AdminContentListFilter = {},
  ): Promise<ContentServiceResult<AdminContentListResult>> {
    const denied = await this.authorizeContentApi<AdminContentListResult>(actor);
    if (denied) return denied;

    const page = Math.max(1, filter.page ?? 1);
    const pageSize = Math.max(1, filter.pageSize ?? 12);

    try {
      const [response, allAgeGroups] = await Promise.all([
        this.apiClient.get<unknown>('/contents', {
          page,
          pageSize,
          q: filter.search?.trim() || undefined,
          format: filter.format && filter.format !== 'all' ? filter.format : undefined,
          topicId:
            typeof filter.topicId === 'number' && filter.topicId > 0
              ? filter.topicId
              : undefined,
          status:
            filter.status && filter.status !== 'all' ? filter.status : undefined,
        }),
        this.taxonomyRepoRef.getAllAgeGroups().catch(() => []),
      ]);

      const rec = asRecord(response);
      const rawItems = Array.isArray(rec.items)
        ? rec.items
        : Array.isArray(response)
          ? response
          : [];
      const mappedRecords = rawItems.map((entry) =>
        mapContentRecordFromApi(entry, allAgeGroups),
      );
      this.contentCache.putMany(mappedRecords);

      const filteredRecords =
        filter.status && filter.status !== 'all'
          ? mappedRecords.filter((r) => r.item.status === filter.status)
          : mappedRecords;

      const pagination = asRecord(rec.pagination);
      const totalCount = asNumber(
        pagination.total ?? pagination.totalCount ?? rec.totalCount,
        filteredRecords.length,
      );
      const resolvedPageSize = Math.max(
        1,
        asNumber(pagination.pageSize, pageSize),
      );
      const totalPages = Math.max(
        1,
        asNumber(pagination.totalPages, Math.ceil(totalCount / resolvedPageSize)),
      );
      const resolvedPage = Math.min(
        Math.max(1, asNumber(pagination.page, page)),
        totalPages,
      );

      const items: AdminContentSummary[] = filteredRecords.map((r) => ({
        item: r.item,
        sourcesCount: r.sources.length,
        filesCount: r.files.length,
        topicIds: r.topicIds,
        ageGroupIds: r.ageGroupIds,
      }));

      return {
        ok: true,
        statusCode: 200,
        data: {
          items,
          totalCount,
          page: resolvedPage,
          pageSize: resolvedPageSize,
          totalPages,
        },
      };
    } catch (error) {
      if (error instanceof ApiHttpError) {
        return {
          ok: false,
          statusCode: error.status === 403 ? 403 : 400,
          errorCode: error.status === 403 ? 'FORBIDDEN' : 'VALIDATION_ERROR',
          messageKey: error.serverMessage,
        };
      }
      return super.listAdminContents(actor, filter);
    }
  }

  public override async getContentAggregate(
    actor: AppUser | null,
    contentId: number,
  ): Promise<ContentServiceResult<ContentAggregate>> {
    const denied = await this.authorizeContentApi<ContentAggregate>(
      actor,
      `${CONTENT_ROUTE_PATH}/edit/${contentId}`,
    );
    if (denied) return denied;

    const cached = this.contentCache.getById(contentId);
    if (cached) {
      // Refresh full details from /contents/:slug if available to ensure sources/files/body are complete
      if (cached.item.slug) {
        try {
          const [response, allAgeGroups] = await Promise.all([
            this.apiClient.get<unknown>(
              `/contents/${encodeURIComponent(cached.item.slug)}`,
              undefined,
              { silentToast: true },
            ),
            this.taxonomyRepoRef.getAllAgeGroups().catch(() => []),
          ]);
          const rec = asRecord(response);
          const mapped = mapContentRecordFromApi(rec.content ?? rec, allAgeGroups);
          if (mapped.item.id > 0) {
            this.contentCache.put(mapped);
            return {
              ok: true,
              statusCode: 200,
              data: toContentAggregate(mapped),
            };
          }
        } catch {
          // Fall back to cached aggregate below
        }
      }
      return {
        ok: true,
        statusCode: 200,
        data: toContentAggregate(cached),
      };
    }

    return super.getContentAggregate(actor, contentId);
  }

  public override async saveDraft(
    actor: AppUser | null,
    input: SaveContentDraftInput,
  ): Promise<ContentServiceResult<ContentAggregate>> {
    const isEdit = typeof input.id === 'number' && input.id > 0;
    const denied = await this.authorizeContentApi<ContentAggregate>(
      actor,
      isEdit ? `${CONTENT_ROUTE_PATH}/edit/${input.id}` : `${CONTENT_ROUTE_PATH}/new`,
    );
    if (denied || !actor) return denied!;

    const existingCached = isEdit ? this.contentCache.getById(input.id!) : undefined;
    const targetStatus =
      existingCached?.item.status === ContentStatus.Published
        ? ContentStatus.Published
        : ContentStatus.Draft;

    const { allAgeGroups, ageGroupKeys } = await this.mapAgeGroupIdsToKeys(
      input.ageGroupIds ?? [],
    );
    const portalMeta = await this.loadPortalMetaForContent(input.id, input.format);

    const sanitizedBody = sanitizeHtml(input.body);
    const payload = {
      id: isEdit ? input.id : undefined,
      title: (input.title ?? '').trim(),
      slug: (input.slug ?? '').trim() || undefined,
      summary: (input.summary ?? '').trim(),
      body: sanitizedBody.length > 0 ? sanitizedBody : null,
      format: input.format,
      impactLevelId: input.impactLevelId ?? null,
      status: targetStatus,
      readWatchMinutes: parseMinutesValue(input.readWatchMinutes),
      thumbnailKey: input.thumbnailKey?.trim() || null,
      isFeatured: Boolean(input.isFeatured),
      languageCode: normalizeSupportedLanguage(input.languageCode),
      sources: (input.sources ?? []).map((s, idx) => ({
        title: (s.title ?? '').trim(),
        url: s.url?.trim() || null,
        note: s.note?.trim() || null,
        sortOrder: s.sortOrder ?? idx + 1,
      })),
      files: (input.files ?? []).map((f, idx) => ({
        kind: f.kind,
        storageType:
          f.storageType === FileStorageType.External
            ? FileStorageType.External
            : FileStorageType.S3,
        storageKey:
          f.storageType === FileStorageType.External
            ? null
            : (f.storageKey?.trim() || null),
        externalUrl:
          f.storageType === FileStorageType.External
            ? (f.externalUrl?.trim() || null)
            : null,
        originalFileName: (f.originalFileName ?? '').trim(),
        mimeType: f.mimeType || 'application/octet-stream',
        sizeBytes: f.sizeBytes ?? null,
        isDownloadable:
          f.storageType === FileStorageType.External ? false : Boolean(f.isDownloadable),
        sortOrder: f.sortOrder ?? idx + 1,
      })),
      topicIds: Array.from(new Set(input.topicIds ?? [])),
      tagIds: Array.from(new Set(input.tagIds ?? [])),
      personIds: Array.from(new Set(input.personIds ?? [])),
      ageGroupKeys,
      ...portalMeta,
    };

    try {
      const response = await this.apiClient.post<unknown>('/contents', payload);
      const rec = asRecord(response);
      const rawContent = rec.content ?? rec;
      const mapped = mapContentRecordFromApi(rawContent, allAgeGroups);

      // Preserve form relations if backend omits them in create response
      const mergedRecord: MappedContentRecord = {
        ...mapped,
        sources:
          mapped.sources.length > 0
            ? mapped.sources
            : payload.sources.map((s, i) => ({
                id: i + 1,
                contentId: mapped.item.id,
                title: s.title,
                url: s.url,
                note: s.note,
                sortOrder: s.sortOrder,
              })),
        files:
          mapped.files.length > 0
            ? mapped.files
            : payload.files.map((f, i) => ({
                id: i + 1,
                contentId: mapped.item.id,
                kind: f.kind,
                storageType: f.storageType,
                storageKey: f.storageKey,
                externalUrl: f.externalUrl,
                originalFileName: f.originalFileName,
                mimeType: f.mimeType,
                sizeBytes: f.sizeBytes,
                isDownloadable: f.isDownloadable,
                sortOrder: f.sortOrder,
              })),
        topicIds: mapped.topicIds.length > 0 ? mapped.topicIds : payload.topicIds,
        tagIds: mapped.tagIds.length > 0 ? mapped.tagIds : payload.tagIds,
        personIds: mapped.personIds.length > 0 ? mapped.personIds : payload.personIds,
        ageGroupIds:
          mapped.ageGroupIds.length > 0
            ? mapped.ageGroupIds
            : Array.from(new Set(input.ageGroupIds ?? [])),
      };

      this.contentCache.put(mergedRecord);

      return {
        ok: true,
        statusCode: 200,
        data: toContentAggregate(mergedRecord),
      };
    } catch (error) {
      if (error instanceof ApiHttpError) {
        return {
          ok: false,
          statusCode: error.status === 403 ? 403 : 400,
          errorCode:
            error.status === 403 ? 'FORBIDDEN' : 'VALIDATION_ERROR',
          messageKey: error.serverMessage,
        };
      }
      return {
        ok: false,
        statusCode: 400,
        errorCode: 'VALIDATION_ERROR',
        messageKey: 'admin.content.error.notFound',
      };
    }
  }

  public override async publishContent(
    actor: AppUser | null,
    contentId: number,
  ): Promise<ContentServiceResult<ContentAggregate>> {
    const denied = await this.authorizeContentApi<ContentAggregate>(actor);
    if (denied || !actor) return denied!;

    const cached = this.contentCache.getById(contentId);
    let aggregate: ContentAggregate | null = cached ? toContentAggregate(cached) : null;
    if (!aggregate) {
      const loaded = await super.getContentAggregate(actor, contentId);
      if (loaded.ok && loaded.data) {
        aggregate = loaded.data;
      }
    }

    if (!aggregate) {
      return {
        ok: false,
        statusCode: 400,
        errorCode: 'ENTITY_NOT_FOUND',
        messageKey: 'admin.content.error.notFound',
      };
    }

    const { allAgeGroups, ageGroupKeys } = await this.mapAgeGroupIdsToKeys(
      aggregate.ageGroupIds,
    );
    const portalMeta = await this.loadPortalMetaForContent(
      aggregate.item.id,
      aggregate.item.format,
    );

    const payload = {
      id: aggregate.item.id,
      title: aggregate.item.title,
      slug: aggregate.item.slug,
      summary: aggregate.item.summary,
      body: sanitizeHtml(aggregate.item.body) || null,
      format: aggregate.item.format,
      impactLevelId: aggregate.item.impactLevelId,
      status: ContentStatus.Published,
      readWatchMinutes: aggregate.item.readWatchMinutes,
      thumbnailKey: aggregate.item.thumbnailKey,
      isFeatured: aggregate.item.isFeatured,
      languageCode: aggregate.item.languageCode,
      sources: aggregate.sources.map((s) => ({
        title: s.title,
        url: s.url,
        note: s.note,
        sortOrder: s.sortOrder,
      })),
      files: aggregate.files.map((f) => ({
        kind: f.kind,
        storageType: f.storageType,
        storageKey: f.storageKey,
        externalUrl: f.externalUrl,
        originalFileName: f.originalFileName,
        mimeType: f.mimeType,
        sizeBytes: f.sizeBytes,
        isDownloadable: f.isDownloadable,
        sortOrder: f.sortOrder,
      })),
      topicIds: aggregate.topicIds,
      tagIds: aggregate.tagIds,
      personIds: aggregate.personIds,
      ageGroupKeys,
      ...portalMeta,
    };

    try {
      const response = await this.apiClient.post<unknown>('/contents', payload);
      const rec = asRecord(response);
      const mapped = mapContentRecordFromApi(rec.content ?? rec, allAgeGroups);

      const mergedRecord: MappedContentRecord = {
        ...mapped,
        item: {
          ...mapped.item,
          status: ContentStatus.Published,
        },
        sources: mapped.sources.length > 0 ? mapped.sources : aggregate.sources,
        files: mapped.files.length > 0 ? mapped.files : aggregate.files,
        topicIds: mapped.topicIds.length > 0 ? mapped.topicIds : aggregate.topicIds,
        tagIds: mapped.tagIds.length > 0 ? mapped.tagIds : aggregate.tagIds,
        personIds: mapped.personIds.length > 0 ? mapped.personIds : aggregate.personIds,
        ageGroupIds:
          mapped.ageGroupIds.length > 0 ? mapped.ageGroupIds : aggregate.ageGroupIds,
      };
      this.contentCache.put(mergedRecord);

      return {
        ok: true,
        statusCode: 200,
        data: toContentAggregate(mergedRecord),
      };
    } catch (error) {
      if (error instanceof ApiHttpError) {
        return {
          ok: false,
          statusCode: error.status === 403 ? 403 : 400,
          errorCode:
            error.status === 403 ? 'FORBIDDEN' : 'PUBLISH_VALIDATION_FAILED',
          messageKey: error.serverMessage,
          validationErrors:
            error.status === 400
              ? [
                  {
                    field: 'sources',
                    code: 'SOURCES_REQUIRED',
                    messageKey: error.serverMessage,
                  },
                ]
              : undefined,
        };
      }
      return {
        ok: false,
        statusCode: 400,
        errorCode: 'PUBLISH_VALIDATION_FAILED',
        messageKey: 'publish.error.sourcesRequired',
      };
    }
  }
}

export class ApiContentCatalogAdapter extends ContentCatalogService {
  private readonly apiClient: HttpApiClient;
  private readonly contentCache: ApiContentCache;
  private readonly taxonomyRepoRef: ITaxonomyRepository;

  constructor(params: {
    apiClient: HttpApiClient;
    contentCache: ApiContentCache;
    contentRepository: IContentRepository;
    taxonomyRepository: ITaxonomyRepository;
    adminRepository: IAdminRepository;
    searchNormalizer: ISearchNormalizer;
  }) {
    super(
      params.contentRepository,
      params.taxonomyRepository,
      params.adminRepository,
      params.searchNormalizer,
    );
    this.apiClient = params.apiClient;
    this.contentCache = params.contentCache;
    this.taxonomyRepoRef = params.taxonomyRepository;
  }

  private async loadSortedTaxonomy(): Promise<CatalogTaxonomyLists> {
    const [topics, tags, persons, impactLevels, ageGroups] = await Promise.all([
      this.taxonomyRepoRef.getAllTopics(),
      this.taxonomyRepoRef.getAllTags(),
      this.taxonomyRepoRef.getAllPersons(),
      this.taxonomyRepoRef.getAllImpactLevels(),
      this.taxonomyRepoRef.getAllAgeGroups(),
    ]);

    return {
      topics: [...topics].sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id),
      tags: [...tags].sort((a, b) => a.name.localeCompare(b.name, 'fa')),
      persons: [...persons].sort((a, b) => a.name.localeCompare(b.name, 'fa')),
      impactLevels: [...impactLevels].sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id),
      ageGroups: [...ageGroups].sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id),
    };
  }

  public override async queryCatalogAsync(query: PublicCatalogQuery): Promise<{
    result: PublicCatalogResult;
    taxonomy: CatalogTaxonomyLists;
  }> {
    const taxonomy = await this.loadSortedTaxonomy();
    const page = Math.max(1, query.page ?? 1);
    const pageSize = Math.max(1, query.pageSize ?? DEFAULT_CATALOG_PAGE_SIZE);

    // Only restrict the backend query by ageGroup when the user explicitly selects an age filter pill
    // or enables "Only show content matching my age" (strictAgeOnly). Otherwise fetch all content
    // and soft-prioritize matching items to the top.
    let ageGroupKeyParam: string | undefined = undefined;
    if (query.filterAgeGroupIds && query.filterAgeGroupIds.length > 0) {
      const matchedAg = taxonomy.ageGroups.find(
        (ag) => ag.id === query.filterAgeGroupIds![0],
      );
      ageGroupKeyParam = matchedAg?.key;
    } else if (query.strictAgeOnly && query.activeAgeGroup) {
      ageGroupKeyParam = query.activeAgeGroup.key;
    }

    let response: unknown;
    try {
      response = await this.apiClient.get<unknown>(
        '/contents',
        {
          page,
          pageSize,
          q: query.query?.trim() || undefined,
          format: query.formats && query.formats.length > 0 ? query.formats[0] : undefined,
          ageGroup: ageGroupKeyParam,
          topicId: query.topicIds && query.topicIds.length > 0 ? query.topicIds[0] : undefined,
          tagId: query.tagIds && query.tagIds.length > 0 ? query.tagIds[0] : undefined,
          personId: query.personIds && query.personIds.length > 0 ? query.personIds[0] : undefined,
          impactLevelId:
            query.impactLevelIds && query.impactLevelIds.length > 0
              ? query.impactLevelIds[0]
              : undefined,
          sort: query.sort || undefined,
        },
        { silentToast: true },
      );
    } catch {
      return super.queryCatalogAsync(query);
    }

    const rec = asRecord(response);
    const rawItems = Array.isArray(rec.items)
      ? rec.items
      : Array.isArray(response)
        ? response
        : [];
    const mappedRecords = rawItems.map((entry) =>
      mapContentRecordFromApi(entry, taxonomy.ageGroups),
    );
    this.contentCache.putMany(mappedRecords);

    const topicNameById = new Map(taxonomy.topics.map((t) => [t.id, t.name]));
    const topicParentById = new Map(taxonomy.topics.map((t) => [t.id, t.parentId]));
    const facetsCounts: CatalogFacetsCounts = {
      topics: {},
      tags: {},
      persons: {},
      formats: createEmptyFormatsRecord(),
      impactLevels: {},
      ageGroups: {},
    };

    const rawCards: CatalogContentCardItem[] = mappedRecords.map((record) => {
      facetsCounts.formats[record.item.format] =
        (facetsCounts.formats[record.item.format] ?? 0) + 1;
      if (record.item.impactLevelId !== null) {
        facetsCounts.impactLevels[record.item.impactLevelId] =
          (facetsCounts.impactLevels[record.item.impactLevelId] ?? 0) + 1;
      }

      const countedTopics = new Set<number>();
      for (const tid of record.topicIds) {
        let cursor: number | null = tid;
        let guard = 0;
        while (cursor !== null && !countedTopics.has(cursor) && guard < 16) {
          countedTopics.add(cursor);
          facetsCounts.topics[cursor] = (facetsCounts.topics[cursor] ?? 0) + 1;
          cursor = topicParentById.get(cursor) ?? null;
          guard += 1;
        }
      }
      for (const tgId of record.tagIds) {
        facetsCounts.tags[tgId] = (facetsCounts.tags[tgId] ?? 0) + 1;
      }
      for (const pId of record.personIds) {
        facetsCounts.persons[pId] = (facetsCounts.persons[pId] ?? 0) + 1;
      }
      for (const agId of record.ageGroupIds) {
        facetsCounts.ageGroups[agId] = (facetsCounts.ageGroups[agId] ?? 0) + 1;
      }

      const primaryTopicName =
        record.primaryTopicName ??
        (record.topicIds.length > 0
          ? (topicNameById.get(record.topicIds[0]) ?? null)
          : null);

      return {
        item: record.item,
        topicIds: record.topicIds,
        tagIds: record.tagIds,
        personIds: record.personIds,
        ageGroupIds: record.ageGroupIds,
        primaryTopicName,
        priorityGroup: computePriorityGroup(record.ageGroupIds, query.activeAgeGroup),
      };
    });

    // Apply client-side soft ranking so matching persona items (priorityGroup === 1) appear first
    const sortMode = query.sort ?? 'latest';
    const cards =
      sortMode === 'latest' && query.activeAgeGroup
        ? [...rawCards].sort((a, b) => a.priorityGroup - b.priorityGroup)
        : rawCards;

    const pagination = asRecord(rec.pagination);
    const totalCount = asNumber(
      pagination.total ?? pagination.totalCount ?? rec.totalCount,
      cards.length,
    );
    const resolvedPageSize = Math.max(1, asNumber(pagination.pageSize, pageSize));
    const totalPages = Math.max(
      1,
      asNumber(pagination.totalPages, Math.ceil(totalCount / resolvedPageSize)),
    );
    const resolvedPage = Math.min(
      Math.max(1, asNumber(pagination.page, page)),
      totalPages,
    );

    return {
      result: {
        items: cards,
        totalCount,
        page: resolvedPage,
        pageSize: resolvedPageSize,
        totalPages,
        facetsCounts,
        expandedTopicIds: expandTopicIdsWithDescendants(query.topicIds, taxonomy.topics),
      },
      taxonomy,
    };
  }
}

export class ApiContentDetailAdapter extends ContentDetailService {
  private readonly apiClient: HttpApiClient;
  private readonly contentCache: ApiContentCache;
  private readonly taxonomyRepoRef: ITaxonomyRepository;
  private readonly fileStorageRef?: IFileStorage;

  constructor(params: {
    apiClient: HttpApiClient;
    contentCache: ApiContentCache;
    contentRepository: IContentRepository;
    taxonomyRepository: ITaxonomyRepository;
    fileStorage?: IFileStorage;
  }) {
    super(params.contentRepository, params.taxonomyRepository, params.fileStorage);
    this.apiClient = params.apiClient;
    this.contentCache = params.contentCache;
    this.taxonomyRepoRef = params.taxonomyRepository;
    this.fileStorageRef = params.fileStorage;
  }

  public override async getPublicContentDetailAsync(
    rawSlug: string,
    activeAgeGroup: AgeGroup | null,
  ): Promise<PublicContentDetailResult> {
    const trimmedRaw = (rawSlug ?? '').trim();
    if (!trimmedRaw) {
      return { status: 'not_found' };
    }

    let decodedSlug = trimmedRaw;
    try {
      decodedSlug = decodeURIComponent(trimmedRaw).trim();
    } catch {
      decodedSlug = trimmedRaw;
    }

    try {
      const [response, allTopics, allTags, allPersons, allImpactLevels, allAgeGroups] =
        await Promise.all([
          this.apiClient.get<unknown>(
            `/contents/${encodeURIComponent(decodedSlug)}`,
            undefined,
            { silentToast: true },
          ),
          this.taxonomyRepoRef.getAllTopics().catch(() => []),
          this.taxonomyRepoRef.getAllTags().catch(() => []),
          this.taxonomyRepoRef.getAllPersons().catch(() => []),
          this.taxonomyRepoRef.getAllImpactLevels().catch(() => []),
          this.taxonomyRepoRef.getAllAgeGroups().catch(() => []),
        ]);

      const rec = asRecord(response);
      const rawContent = rec.content ?? rec;
      const mapped = mapContentRecordFromApi(rawContent, allAgeGroups);

      if (!mapped.item.id) {
        return { status: 'not_found' };
      }

      this.contentCache.put(mapped);

      const topicById = new Map(allTopics.map((t) => [t.id, t]));
      const tagById = new Map(allTags.map((tg) => [tg.id, tg]));
      const personById = new Map(allPersons.map((p) => [p.id, p]));
      const impactById = new Map(allImpactLevels.map((im) => [im.id, im]));
      const ageById = new Map(allAgeGroups.map((ag) => [ag.id, ag]));

      const resolvedTopics: Topic[] =
        mapped.topics.length > 0
          ? mapped.topics
          : mapped.topicIds
              .map((id) => topicById.get(id))
              .filter((t): t is Topic => Boolean(t));
      const resolvedTags: Tag[] =
        mapped.tags.length > 0
          ? mapped.tags
          : mapped.tagIds
              .map((id) => tagById.get(id))
              .filter((tg): tg is Tag => Boolean(tg));
      const resolvedPersons: Person[] =
        mapped.persons.length > 0
          ? mapped.persons
          : mapped.personIds
              .map((id) => personById.get(id))
              .filter((p): p is Person => Boolean(p));
      const resolvedAges: AgeGroup[] =
        mapped.ageGroups.length > 0
          ? mapped.ageGroups
          : mapped.ageGroupIds
              .map((id) => ageById.get(id))
              .filter((ag): ag is AgeGroup => Boolean(ag));

      const safeSources: ContentSource[] = [...mapped.sources]
        .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id)
        .map((src) => {
          if (!src.url) return src;
          const validation = validateExternalUrl(src.url);
          return {
            ...src,
            url: validation.isValid ? validation.normalizedUrl : null,
          };
        });

      const sortedFiles = [...mapped.files].sort(
        (a, b) => a.sortOrder - b.sortOrder || a.id - b.id,
      );

      // Build related contents from backend response if provided, otherwise from cache
      const rawRelated = asRecord(rawContent).relatedContents ?? rec.relatedContents;
      let relatedContents: RelatedContentSummary[] = [];
      if (Array.isArray(rawRelated)) {
        relatedContents = rawRelated.map((relEntry) => {
          const relMapped = mapContentRecordFromApi(relEntry, allAgeGroups);
          this.contentCache.put(relMapped);
          return {
            item: relMapped.item,
            primaryTopicName: relMapped.primaryTopicName,
            sharedTopicCount: 1,
            priorityGroup: computePriorityGroup(relMapped.ageGroupIds, activeAgeGroup),
          };
        });
      } else if (mapped.topicIds.length > 0) {
        const currentTopicSet = new Set(mapped.topicIds);
        relatedContents = this.contentCache
          .listAll()
          .filter(
            (cand) =>
              cand.item.id !== mapped.item.id &&
              cand.item.status === ContentStatus.Published &&
              cand.topicIds.some((tid) => currentTopicSet.has(tid)),
          )
          .slice(0, 6)
          .map((cand) => ({
            item: cand.item,
            primaryTopicName: cand.primaryTopicName,
            sharedTopicCount: cand.topicIds.filter((tid) => currentTopicSet.has(tid))
              .length,
            priorityGroup: computePriorityGroup(cand.ageGroupIds, activeAgeGroup),
          }));
      }

      const topicBreadcrumbChain = buildPrimaryTopicBreadcrumbChain(
        mapped.topicIds,
        allTopics.length > 0 ? allTopics : resolvedTopics,
      );
      const primaryRootTopicId = resolveRootTopicId(
        mapped.topicIds,
        allTopics.length > 0 ? allTopics : resolvedTopics,
      );

      return {
        status: 'ok',
        data: {
          item: mapped.item,
          sanitizedBodyHtml: sanitizeHtml(mapped.item.body),
          sources: safeSources,
          files: sortedFiles,
          topics: resolvedTopics,
          topicBreadcrumbChain,
          primaryRootTopicId,
          tags: resolvedTags,
          persons: resolvedPersons,
          impactLevel:
            mapped.impactLevel ??
            (mapped.item.impactLevelId !== null
              ? (impactById.get(mapped.item.impactLevelId) ?? null)
              : null),
          targetAgeGroups: resolvedAges,
          relatedContents,
        },
      };
    } catch (error) {
      if (error instanceof ApiHttpError && error.status === 404) {
        return { status: 'not_found' };
      }
      return { status: 'not_found' };
    }
  }

  public override async openPlaybackMediaAsync(
    contentId: number,
    storageKey: string,
    activeAgeGroup: AgeGroup | null,
  ): Promise<{ bytes: Uint8Array; mimeType: string } | null> {
    if (!this.fileStorageRef || !storageKey) {
      return null;
    }
    const cached = this.contentCache.getById(contentId);
    if (cached) {
      const isThumbnail = cached.item.thumbnailKey === storageKey;
      const isLinkedFile = cached.files.some((f) => f.storageKey === storageKey);
      if (isThumbnail || isLinkedFile) {
        const opened = await this.fileStorageRef.openReadAsync(storageKey);
        if (opened) {
          return {
            bytes: opened.bytes,
            mimeType: opened.metadata.mimeType,
          };
        }
      }
    }
    return super.openPlaybackMediaAsync(contentId, storageKey, activeAgeGroup);
  }
}

interface CachedSignedDownloadTicket {
  contentId: number;
  fileId: number;
  userId: number;
  downloadUrl: string;
  fileName: string;
  contentSlug: string;
  contentTitle: string;
  mimeType: string;
  expiresAtEpochMs: number;
}

export class ApiDownloadServiceAdapter extends DownloadService {
  private readonly apiClient: HttpApiClient;
  private readonly contentCache: ApiContentCache;
  private readonly tokenProtectorRef: IDownloadTokenProtector;
  private readonly clockRef: IClock;
  private readonly ticketByToken = new Map<string, CachedSignedDownloadTicket>();

  constructor(params: {
    apiClient: HttpApiClient;
    contentCache: ApiContentCache;
    contentRepository: IContentRepository;
    downloadEventRepository: IDownloadEventRepository;
    fileStorage: IFileStorage;
    tokenProtector: IDownloadTokenProtector;
    clock: IClock;
    logger?: ILogger;
    s3Options?: DownloadServiceS3Options;
  }) {
    super(
      params.contentRepository,
      params.downloadEventRepository,
      params.fileStorage,
      params.tokenProtector,
      params.clock,
      params.logger,
      params.s3Options,
    );
    this.apiClient = params.apiClient;
    this.contentCache = params.contentCache;
    this.tokenProtectorRef = params.tokenProtector;
    this.clockRef = params.clock;
  }

  public override async createSignedDownloadLinkAsync(input: {
    currentUser: AppUser | null;
    contentId: number;
    fileId: number;
    activeAgeGroup: AgeGroup | null;
    returnUrl?: string | null;
  }): Promise<CreateSignedDownloadLinkResult> {
    const cachedContent = this.contentCache.getById(input.contentId);
    const defaultReturnHash = cachedContent?.item.slug
      ? `#/content/${encodeURIComponent(cachedContent.item.slug)}`
      : '#/';
    const safeReturn = sanitizeReturnHash(input.returnUrl) ?? defaultReturnHash;

    if (!input.currentUser || !input.currentUser.isActive) {
      return {
        ok: false,
        errorCode: 'AUTH_REQUIRED',
        redirectUrl: `#/account/login?returnUrl=${encodeURIComponent(safeReturn)}`,
      };
    }

    try {
      const response = await this.apiClient.get<unknown>(
        `/contents/${input.contentId}/files/${input.fileId}/download`,
      );
      const rec = asRecord(response);
      const downloadUrl = asString(rec.downloadUrl ?? rec.download_url ?? rec.url).trim();
      const fileName = asString(
        rec.fileName ?? rec.file_name ?? rec.originalFileName,
        cachedContent?.files.find((f) => f.id === input.fileId)?.originalFileName ??
          `file-${input.fileId}`,
      );

      if (!downloadUrl || !isAllowedHttpOrHttpsUrl(downloadUrl)) {
        return {
          ok: false,
          errorCode: 'FILE_NOT_FOUND',
        };
      }

      const nowMs = this.clockRef.now().getTime();
      const expiresAtEpochMs = nowMs + DOWNLOAD_TOKEN_TTL_MS;
      const payload: DownloadTokenPayload = {
        userId: input.currentUser.id,
        contentId: input.contentId,
        fileId: input.fileId,
        issuedAtEpochMs: nowMs,
        expiresAtEpochMs,
      };
      const token = await this.tokenProtectorRef.protectAsync(payload);

      const fileMeta = cachedContent?.files.find((f) => f.id === input.fileId);
      this.ticketByToken.set(token, {
        contentId: input.contentId,
        fileId: input.fileId,
        userId: input.currentUser.id,
        downloadUrl,
        fileName,
        contentSlug: cachedContent?.item.slug ?? '',
        contentTitle: cachedContent?.item.title ?? fileName,
        mimeType: fileMeta?.mimeType ?? 'application/octet-stream',
        expiresAtEpochMs,
      });

      return {
        ok: true,
        token,
        downloadUrl: `#/download/${token}`,
        expiresAt: new Date(expiresAtEpochMs).toISOString(),
        expiresAtEpochMs,
        storageProvider: 's3',
        presignedS3Url: downloadUrl,
        s3SignedExpiresInSeconds: Math.floor(DOWNLOAD_TOKEN_TTL_MS / 1000),
      };
    } catch (error) {
      if (error instanceof ApiHttpError) {
        if (error.status === 401) {
          return {
            ok: false,
            errorCode: 'AUTH_REQUIRED',
            redirectUrl: `#/account/login?returnUrl=${encodeURIComponent(safeReturn)}`,
          };
        }
        if (error.status === 403) {
          return {
            ok: false,
            errorCode: 'FILE_NOT_DOWNLOADABLE',
          };
        }
      }
      return {
        ok: false,
        errorCode: 'FILE_NOT_FOUND',
      };
    }
  }

  public override async executeSignedDownloadAsync(input: {
    token: string;
    currentUser: AppUser | null;
    activeAgeGroup: AgeGroup | null;
    range?: { startByte: number; endByte: number };
  }): Promise<ExecuteSignedDownloadResult> {
    const rawToken = (input.token ?? '').trim();
    const loginRedirect = `#/account/login?returnUrl=${encodeURIComponent(`#/download/${rawToken}`)}`;

    if (!input.currentUser || !input.currentUser.isActive) {
      return {
        ok: false,
        errorCode: 'AUTH_REQUIRED',
        redirectUrl: loginRedirect,
      };
    }

    let ticket = this.ticketByToken.get(rawToken);
    if (!ticket) {
      const unprotect = await this.tokenProtectorRef.unprotectAsync(rawToken);
      if (!unprotect.isValid || !unprotect.payload) {
        return { ok: false, errorCode: 'TOKEN_INVALID' };
      }
      const payload = unprotect.payload;
      if (payload.userId !== input.currentUser.id) {
        return { ok: false, errorCode: 'TOKEN_USER_MISMATCH' };
      }
      if (this.clockRef.now().getTime() > payload.expiresAtEpochMs) {
        return { ok: false, errorCode: 'TOKEN_EXPIRED' };
      }

      try {
        const refreshed = await this.apiClient.get<unknown>(
          `/contents/${payload.contentId}/files/${payload.fileId}/download`,
        );
        const rec = asRecord(refreshed);
        const downloadUrl = asString(rec.downloadUrl ?? rec.download_url ?? rec.url).trim();
        const fileName = asString(
          rec.fileName ?? rec.file_name ?? rec.originalFileName,
          `file-${payload.fileId}`,
        );
        if (!downloadUrl || !isAllowedHttpOrHttpsUrl(downloadUrl)) {
          return { ok: false, errorCode: 'FILE_NOT_FOUND' };
        }
        const cached = this.contentCache.getById(payload.contentId);
        ticket = {
          contentId: payload.contentId,
          fileId: payload.fileId,
          userId: input.currentUser.id,
          downloadUrl,
          fileName,
          contentSlug: cached?.item.slug ?? '',
          contentTitle: cached?.item.title ?? fileName,
          mimeType:
            cached?.files.find((f) => f.id === payload.fileId)?.mimeType ??
            'application/octet-stream',
          expiresAtEpochMs: payload.expiresAtEpochMs,
        };
      } catch {
        return { ok: false, errorCode: 'FILE_NOT_FOUND' };
      }
    }

    if (ticket.userId !== input.currentUser.id) {
      return { ok: false, errorCode: 'TOKEN_USER_MISMATCH' };
    }

    if (this.clockRef.now().getTime() > ticket.expiresAtEpochMs) {
      return {
        ok: false,
        errorCode: 'TOKEN_EXPIRED',
        contentSlug: ticket.contentSlug || null,
      };
    }

    const binary = await this.apiClient.fetchBinaryFromUrl(ticket.downloadUrl);
    if (!binary) {
      // If remote S3 bucket blocks XHR/fetch via CORS, trigger a direct browser download anchor safely
      triggerDirectUrlDownload(ticket.downloadUrl, ticket.fileName);
    }

    const bytes = binary?.bytes ?? new Uint8Array(0);
    const mimeType = binary?.mimeType ?? ticket.mimeType;

    return {
      ok: true,
      bytes,
      originalFileName: ticket.fileName,
      mimeType,
      sizeBytes: bytes.byteLength,
      contentId: ticket.contentId,
      contentSlug: ticket.contentSlug,
      contentTitle: ticket.contentTitle,
      expiresAtEpochMs: ticket.expiresAtEpochMs,
      event: {
        id: Date.now(),
        kind: DownloadKind.File,
        contentId: ticket.contentId,
        fileId: ticket.fileId,
        userId: input.currentUser.id,
        ageGroupId: input.activeAgeGroup?.id ?? input.currentUser.ageGroupId ?? null,
        occurredAt: this.clockRef.nowUtcIso(),
      },
      storageProvider: 's3',
      presignedS3Url: ticket.downloadUrl,
    };
  }
}

export class ApiSmartImportAdapter extends SmartImportService {
  private readonly apiClient: HttpApiClient;
  private readonly taxonomyRepoRef: ITaxonomyRepository;
  private readonly policyServiceRef: PermissionPolicyService;
  private readonly searchNormalizerRef: ISearchNormalizer;

  constructor(params: {
    apiClient: HttpApiClient;
    taxonomyRepository: ITaxonomyRepository;
    policyService: PermissionPolicyService;
    searchNormalizer: ISearchNormalizer;
    logger: ILogger;
  }) {
    super(
      params.taxonomyRepository,
      params.policyService,
      params.searchNormalizer,
      params.logger,
    );
    this.apiClient = params.apiClient;
    this.taxonomyRepoRef = params.taxonomyRepository;
    this.policyServiceRef = params.policyService;
    this.searchNormalizerRef = params.searchNormalizer;
  }

  public override async parseInputAsync(
    actor: AppUser | null,
    rawText: string,
  ): Promise<SmartImportServiceResult<SmartImportParseResult>> {
    const auth = await this.policyServiceRef.authorizePermission(
      actor,
      SMART_IMPORT_PERMISSION_KEY,
      SMART_IMPORT_ROUTE_PATH,
    );
    if (!auth.allowed) {
      return {
        ok: false,
        statusCode: auth.statusCode,
        errorCode: auth.statusCode === 404 ? 'NOT_FOUND' : 'FORBIDDEN',
        messageKey: auth.statusCode === 404 ? 'notFound.title' : 'admin.forbidden.title',
      };
    }

    const [topics, tags, persons, impactLevels, ageGroups] = await Promise.all([
      this.taxonomyRepoRef.getAllTopics(),
      this.taxonomyRepoRef.getAllTags(),
      this.taxonomyRepoRef.getAllPersons(),
      this.taxonomyRepoRef.getAllImpactLevels(),
      this.taxonomyRepoRef.getAllAgeGroups(),
    ]);
    const dataset = { topics, tags, persons, impactLevels, ageGroups };
    const localBase = parseSmartImportText(rawText, dataset, this.searchNormalizerRef);

    try {
      const response = await this.apiClient.post<unknown>('/contents/smart-parse', {
        rawText,
      });
      const rec = asRecord(response);
      const parsedObj = asRecord(rec.parsed ?? rec);

      const serverTitle = asString(parsedObj.title).trim();
      const serverSummary = asString(parsedObj.summary).trim();
      const serverBody = asString(parsedObj.body).trim();
      const serverMinutes = asNullableNumber(
        parsedObj.estimatedMinutes ?? parsedObj.readWatchMinutes,
      );

      let serverSources: ParsedSmartSource[] = [];
      if (Array.isArray(parsedObj.sources)) {
        serverSources = parsedObj.sources
          .map((entry, idx) => {
            if (typeof entry === 'string') {
              return {
                title: entry.trim(),
                url: null,
                note: null,
                sortOrder: idx + 1,
              };
            }
            const srcObj = asRecord(entry);
            const rawUrl = asString(srcObj.url).trim();
            const safeUrl =
              rawUrl && validateExternalUrl(rawUrl).isValid
                ? validateExternalUrl(rawUrl).normalizedUrl
                : null;
            return {
              title: asString(srcObj.title ?? srcObj.name).trim(),
              url: safeUrl,
              note: asString(srcObj.note).trim() || null,
              sortOrder: asNumber(srcObj.sortOrder, idx + 1),
            };
          })
          .filter((s) => s.title.length > 0);
      }

      const resolvedTitle = serverTitle || localBase.draft.title;
      const resolvedSummary = serverSummary || localBase.draft.summary;
      const resolvedBody = serverBody
        ? sanitizeHtml(serverBody)
        : localBase.draft.bodyHtml;
      const resolvedSources =
        serverSources.length > 0 ? serverSources : localBase.draft.sources;
      const resolvedMinutes = serverMinutes ?? localBase.draft.readWatchMinutes;

      const mergedResult: SmartImportParseResult = {
        ...localBase,
        isValid: resolvedTitle.length > 0,
        recognizedTagsCount: Math.max(
          localBase.recognizedTagsCount,
          [serverTitle, serverSummary, serverBody, serverSources.length > 0 ? '1' : ''].filter(
            Boolean,
          ).length,
        ),
        errors: resolvedTitle.length > 0 ? [] : localBase.errors,
        draft: {
          ...localBase.draft,
          status: ContentStatus.Draft,
          title: resolvedTitle,
          slug: generateSlug(resolvedTitle) || localBase.draft.slug,
          summary: resolvedSummary,
          bodyHtml: resolvedBody,
          sources: resolvedSources,
          readWatchMinutes: resolvedMinutes,
        },
      };

      return {
        ok: true,
        statusCode: 200,
        data: mergedResult,
      };
    } catch {
      return {
        ok: true,
        statusCode: 200,
        data: localBase,
      };
    }
  }
}
