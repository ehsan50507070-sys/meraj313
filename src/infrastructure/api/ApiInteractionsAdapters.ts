import type { IAdminRepository } from '../../core/abstractions/adminRepository';
import type { IClock } from '../../core/abstractions/IClock';
import type { ICommentRepository } from '../../core/abstractions/commentRepository';
import type { IContentRepository } from '../../core/abstractions/contentRepository';
import type { IContentRequestRepository } from '../../core/abstractions/contentRequestRepository';
import type { IInteractionRepository } from '../../core/abstractions/interactionRepository';
import type { ILogger } from '../../core/abstractions/ILogger';
import type { ISearchNormalizer } from '../../core/abstractions/searchNormalizer';
import type { ITaxonomyRepository } from '../../core/abstractions/taxonomyRepository';
import type { AppUser } from '../../core/domain/auth';
import { CommentStatus } from '../../core/domain/comments';
import { ContentStatus } from '../../core/domain/content';
import { ContentRequestStatus } from '../../core/domain/requests';
import type { AgeGroup } from '../../core/domain/taxonomy';
import { isContentAllowedForAgeGroup } from '../../core/services/ageRuleService';
import {
  CommentService,
  DEFAULT_COMMENT_MAX_LENGTH,
  type AdminCommentActionResult,
  type AdminListCommentsResult,
  type CommentServiceDeps,
  type ListPublicCommentsResult,
  type SubmitCommentResult,
} from '../../core/services/commentService';
import {
  ContentRequestService,
  MAX_OPEN_CONTENT_REQUESTS,
  isOpenContentRequestStatus,
  validateOptionalRequestLink,
  type AdminListContentRequestsResult,
  type AdminPublishedContentsForLinkingResult,
  type AdminUpdateContentRequestResult,
  type ContentRequestServiceDeps,
  type ContentRequestStatusCounts,
  type LinkedContentSummary,
  type ListUserContentRequestsResult,
  type SubmitContentRequestResult,
} from '../../core/services/contentRequestService';
import {
  InteractionService,
  type BookmarkedContentEntry,
  type GetUserBookmarksResult,
  type ToggleBookmarkResult,
  type ToggleLikeResult,
  type UserContentInteractionState,
} from '../../core/services/interactionService';
import type { PermissionPolicyService } from '../../core/services/permissionPolicyService';
import type { ApiContentCache } from './ApiContentAdapters';
import {
  asBoolean,
  asIsoDate,
  asNullableNumber,
  asNumber,
  asRecord,
  asString,
  mapAdminCommentRowFromApi,
  mapAdminContentRequestRowFromApi,
  mapCommentItemFromApi,
  mapContentRecordFromApi,
  mapContentRequestItemFromApi,
  mapPublicCommentViewFromApi,
  mapUserContentRequestViewFromApi,
} from './apiMappers';
import { ApiHttpError, HttpApiClient } from './httpApiClient';
import { emitApiToast } from './toastBus';

function isActiveUser(user: AppUser | null): user is AppUser {
  return Boolean(user && user.isActive && !user.isDeleted);
}

export class ApiInteractionServiceAdapter extends InteractionService {
  private readonly apiClient: HttpApiClient;
  private readonly contentCache: ApiContentCache;
  private readonly taxonomyRepoRef: ITaxonomyRepository;
  private readonly likedByUser = new Map<number, Set<number>>();
  private readonly bookmarkedByUser = new Map<number, Set<number>>();
  private readonly bookmarksHydratedForUser = new Set<number>();

  constructor(params: {
    apiClient: HttpApiClient;
    contentCache: ApiContentCache;
    interactionRepository: IInteractionRepository;
    contentRepository: IContentRepository;
    taxonomyRepository: ITaxonomyRepository;
    clock: IClock;
    logger: ILogger;
  }) {
    super(
      params.interactionRepository,
      params.contentRepository,
      params.taxonomyRepository,
      params.clock,
      params.logger,
    );
    this.apiClient = params.apiClient;
    this.contentCache = params.contentCache;
    this.taxonomyRepoRef = params.taxonomyRepository;
  }

  private getLikedSet(userId: number): Set<number> {
    let set = this.likedByUser.get(userId);
    if (!set) {
      set = new Set<number>();
      this.likedByUser.set(userId, set);
    }
    return set;
  }

  private getBookmarkedSet(userId: number): Set<number> {
    let set = this.bookmarkedByUser.get(userId);
    if (!set) {
      set = new Set<number>();
      this.bookmarkedByUser.set(userId, set);
    }
    return set;
  }

  public override async toggleLikeAsync(
    currentUser: AppUser | null,
    contentId: number,
  ): Promise<ToggleLikeResult> {
    if (!isActiveUser(currentUser)) {
      return { ok: false, errorCode: 'AUTH_REQUIRED' };
    }

    try {
      const response = await this.apiClient.post<unknown>(`/contents/${contentId}/like`);
      const rec = asRecord(response);
      const liked = asBoolean(rec.liked, false);
      const likedSet = this.getLikedSet(currentUser.id);
      const wasLiked = likedSet.has(contentId);

      if (liked) {
        likedSet.add(contentId);
      } else {
        likedSet.delete(contentId);
      }

      const cached = this.contentCache.getById(contentId);
      const currentCount = cached?.item.likeCount ?? 0;
      const serverCount = asNullableNumber(rec.likeCount ?? rec.likesCount);
      const nextCount =
        serverCount !== null
          ? Math.max(0, serverCount)
          : Math.max(
              0,
              currentCount + (liked && !wasLiked ? 1 : !liked && wasLiked ? -1 : 0),
            );

      this.contentCache.updateLikeCount(contentId, nextCount);

      return {
        ok: true,
        liked,
        likeCount: nextCount,
      };
    } catch (error) {
      if (error instanceof ApiHttpError) {
        if (error.status === 401) return { ok: false, errorCode: 'AUTH_REQUIRED' };
        if (error.status === 403) return { ok: false, errorCode: 'FORBIDDEN' };
      }
      return { ok: false, errorCode: 'CONTENT_NOT_FOUND' };
    }
  }

  public override async toggleBookmarkAsync(
    currentUser: AppUser | null,
    contentId: number,
  ): Promise<ToggleBookmarkResult> {
    if (!isActiveUser(currentUser)) {
      return { ok: false, errorCode: 'AUTH_REQUIRED' };
    }

    try {
      const response = await this.apiClient.post<unknown>(
        `/contents/${contentId}/bookmark`,
      );
      const rec = asRecord(response);
      const bookmarked = asBoolean(rec.bookmarked, false);
      const set = this.getBookmarkedSet(currentUser.id);
      if (bookmarked) {
        set.add(contentId);
      } else {
        set.delete(contentId);
      }
      return { ok: true, bookmarked };
    } catch (error) {
      if (error instanceof ApiHttpError) {
        if (error.status === 401) return { ok: false, errorCode: 'AUTH_REQUIRED' };
        if (error.status === 403) return { ok: false, errorCode: 'FORBIDDEN' };
      }
      return { ok: false, errorCode: 'CONTENT_NOT_FOUND' };
    }
  }

  public override async getUserBookmarksAsync(
    actor: AppUser | null,
    targetUserId: number,
    activeAgeGroup: AgeGroup | null,
  ): Promise<GetUserBookmarksResult> {
    if (!isActiveUser(actor) || actor.id !== targetUserId) {
      return { ok: false, errorCode: 'FORBIDDEN' };
    }

    try {
      const [response, allAgeGroups] = await Promise.all([
        this.apiClient.get<unknown>('/my/bookmarks'),
        this.taxonomyRepoRef.getAllAgeGroups().catch(() => []),
      ]);
      const rec = asRecord(response);
      const rawList = Array.isArray(rec.bookmarks)
        ? rec.bookmarks
        : Array.isArray(rec.items)
          ? rec.items
          : Array.isArray(response)
            ? response
            : [];

      const bookmarkedSet = this.getBookmarkedSet(actor.id);
      bookmarkedSet.clear();

      const entries: BookmarkedContentEntry[] = [];
      for (let i = 0; i < rawList.length; i += 1) {
        const entryObj = asRecord(rawList[i]);
        const rawContent =
          entryObj.content && typeof entryObj.content === 'object'
            ? entryObj.content
            : entryObj;
        const mapped = mapContentRecordFromApi(rawContent, allAgeGroups);
        if (!mapped.item.id) continue;

        this.contentCache.put(mapped);
        bookmarkedSet.add(mapped.item.id);

        if (
          activeAgeGroup?.key === 'child' &&
          !isContentAllowedForAgeGroup(mapped.ageGroupIds, activeAgeGroup)
        ) {
          continue;
        }

        entries.push({
          bookmark: {
            userId: actor.id,
            contentId: mapped.item.id,
            createdAt: asIsoDate(
              entryObj.bookmarkedAt ?? entryObj.createdAt ?? mapped.item.createdAt,
            ),
          },
          item: mapped.item,
          primaryTopicName: mapped.primaryTopicName,
        });
      }

      this.bookmarksHydratedForUser.add(actor.id);
      return { ok: true, items: entries };
    } catch (error) {
      if (error instanceof ApiHttpError && (error.status === 401 || error.status === 403)) {
        return { ok: false, errorCode: 'FORBIDDEN' };
      }
      return { ok: true, items: [] };
    }
  }

  public override async getUserContentInteractionStateAsync(
    currentUser: AppUser | null,
    contentId: number,
  ): Promise<UserContentInteractionState> {
    const cached = this.contentCache.getById(contentId);
    const likeCount = cached ? Math.max(0, cached.item.likeCount) : 0;

    if (!isActiveUser(currentUser)) {
      return { liked: false, bookmarked: false, likeCount };
    }

    if (!this.bookmarksHydratedForUser.has(currentUser.id)) {
      await this.getUserBookmarksAsync(currentUser, currentUser.id, null).catch(() => {});
    }

    return {
      liked: this.getLikedSet(currentUser.id).has(contentId),
      bookmarked: this.getBookmarkedSet(currentUser.id).has(contentId),
      likeCount,
    };
  }
}

export class ApiCommentServiceAdapter extends CommentService {
  private readonly apiClient: HttpApiClient;
  private readonly policyServiceRef: PermissionPolicyService;
  private readonly searchNormalizerRef: ISearchNormalizer;
  private readonly deletedName: string;

  constructor(
    deps: CommentServiceDeps & {
      apiClient: HttpApiClient;
    },
  ) {
    super(deps);
    this.apiClient = deps.apiClient;
    this.policyServiceRef = deps.permissionPolicyService;
    this.searchNormalizerRef = deps.searchNormalizer;
    this.deletedName = deps.deletedDisplayName ?? 'کاربر حذف‌شده';
  }

  public override async listPublicCommentsForContentAsync(
    contentId: number,
    viewer: AppUser | null,
  ): Promise<ListPublicCommentsResult> {
    const maxLength = await this.getMaxCommentLengthAsync().catch(
      () => DEFAULT_COMMENT_MAX_LENGTH,
    );

    try {
      const response = await this.apiClient.get<unknown>(
        `/contents/${contentId}/comments`,
        undefined,
        { silentToast: true },
      );
      const rec = asRecord(response);
      const rawComments = Array.isArray(rec.comments)
        ? rec.comments
        : Array.isArray(response)
          ? response
          : [];
      const viewerId = isActiveUser(viewer) ? viewer.id : null;

      const comments = rawComments.map((entry) =>
        mapPublicCommentViewFromApi(entry, contentId, viewerId, this.deletedName),
      );

      return {
        enabled: true,
        maxLength,
        comments,
      };
    } catch {
      return {
        enabled: true,
        maxLength,
        comments: [],
      };
    }
  }

  public override async submitCommentAsync(
    actor: AppUser | null,
    contentId: number,
    rawBody: string,
  ): Promise<SubmitCommentResult> {
    if (!isActiveUser(actor)) {
      return {
        ok: false,
        statusCode: 401,
        errorCode: 'AUTH_REQUIRED',
        messageKey: 'comments.error.authRequired',
      };
    }

    const trimmedBody = (rawBody ?? '').trim();
    if (!trimmedBody) {
      return {
        ok: false,
        statusCode: 400,
        errorCode: 'COMMENT_EMPTY',
        messageKey: 'comments.error.empty',
      };
    }

    try {
      const response = await this.apiClient.post<unknown>(
        `/contents/${contentId}/comments`,
        { body: trimmedBody },
      );
      const rec = asRecord(response);
      const requiresApproval = asBoolean(rec.requiresApproval, false);
      const serverMessage = asString(rec.message).trim();
      const rawComment = rec.comment ?? rec;
      const mapped = mapCommentItemFromApi(rawComment, contentId);

      const finalComment = {
        ...mapped,
        contentId: mapped.contentId || contentId,
        userId: mapped.userId || actor.id,
        body: mapped.body || trimmedBody,
        status: requiresApproval ? CommentStatus.Pending : mapped.status,
      };

      if (serverMessage) {
        emitApiToast({
          variant: requiresApproval ? 'info' : 'success',
          message: serverMessage,
        });
      }

      return {
        ok: true,
        statusCode: 201,
        comment: finalComment,
        messageKey: serverMessage || undefined,
      };
    } catch (error) {
      if (error instanceof ApiHttpError) {
        const statusCode: 400 | 401 | 404 | 429 =
          error.status === 401
            ? 401
            : error.status === 404
              ? 404
              : error.status === 429
                ? 429
                : 400;
        return {
          ok: false,
          statusCode,
          errorCode:
            statusCode === 401
              ? 'AUTH_REQUIRED'
              : statusCode === 429
                ? 'COMMENT_RATE_LIMIT'
                : statusCode === 404
                  ? 'CONTENT_NOT_FOUND'
                  : 'COMMENT_LINKS_NOT_ALLOWED',
          messageKey: error.serverMessage,
        };
      }
      return {
        ok: false,
        statusCode: 400,
        errorCode: 'COMMENT_EMPTY',
        messageKey: 'comments.error.empty',
      };
    }
  }

  public override async listAdminCommentsAsync(
    actor: AppUser | null,
    filter?: {
      status?: CommentStatus | 'all';
      search?: string;
    },
  ): Promise<AdminListCommentsResult> {
    const auth = await this.policyServiceRef.authorizePermission(
      actor,
      'comments.moderate',
      '#/admin/comments',
    );
    if (!auth.allowed) {
      return {
        ok: false,
        statusCode: auth.statusCode,
        errorCode: auth.statusCode === 404 ? 'NOT_FOUND' : 'FORBIDDEN',
        messageKey: auth.statusCode === 404 ? 'notFound.title' : 'admin.forbidden.title',
      };
    }

    try {
      const statusParam =
        filter?.status !== undefined && filter.status !== 'all'
          ? filter.status
          : undefined;
      const response = await this.apiClient.get<unknown>('/admin/comments', {
        status: statusParam,
      });
      const rec = asRecord(response);
      const rawList = Array.isArray(rec.comments)
        ? rec.comments
        : Array.isArray(rec.items)
          ? rec.items
          : Array.isArray(response)
            ? response
            : [];

      let rows = rawList.map((entry) =>
        mapAdminCommentRowFromApi(entry, this.deletedName),
      );
      const pendingCount = asNumber(
        rec.pendingCount,
        rows.filter((r) => r.comment.status === CommentStatus.Pending).length,
      );

      const normalizedSearch = filter?.search
        ? this.searchNormalizerRef.normalize(filter.search)
        : '';
      if (normalizedSearch) {
        rows = rows.filter((row) =>
          this.searchNormalizerRef
            .normalize(
              `${row.comment.body} ${row.authorDisplayName} ${row.contentTitle ?? ''}`,
            )
            .includes(normalizedSearch),
        );
      }

      return {
        ok: true,
        statusCode: 200,
        items: rows,
        pendingCount,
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

  public override async approveCommentAsync(
    actor: AppUser | null,
    commentId: number,
  ): Promise<AdminCommentActionResult> {
    return this.moderateCommentStatusAsync(actor, commentId, CommentStatus.Published);
  }

  public override async hideCommentAsync(
    actor: AppUser | null,
    commentId: number,
  ): Promise<AdminCommentActionResult> {
    return this.moderateCommentStatusAsync(actor, commentId, CommentStatus.Hidden);
  }

  private async moderateCommentStatusAsync(
    actor: AppUser | null,
    commentId: number,
    nextStatus: CommentStatus.Published | CommentStatus.Hidden,
  ): Promise<AdminCommentActionResult> {
    const auth = await this.policyServiceRef.authorizePermission(
      actor,
      'comments.moderate',
      '#/admin/comments',
    );
    if (!auth.allowed || !actor) {
      return {
        ok: false,
        statusCode: auth.statusCode,
        errorCode: auth.statusCode === 404 ? 'NOT_FOUND' : 'FORBIDDEN',
        messageKey: auth.statusCode === 404 ? 'notFound.title' : 'admin.forbidden.title',
      };
    }

    try {
      const response = await this.apiClient.patch<unknown>(
        `/admin/comments/${commentId}`,
        { status: nextStatus },
      );
      const rec = asRecord(response);
      const comment = mapCommentItemFromApi(rec.comment ?? rec);
      return {
        ok: true,
        statusCode: 200,
        comment: {
          ...comment,
          id: comment.id || commentId,
          status: nextStatus,
        },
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
        statusCode: 404,
        errorCode: 'NOT_FOUND',
        messageKey: 'comments.report.error.notFound',
      };
    }
  }
}

export class ApiContentRequestServiceAdapter extends ContentRequestService {
  private readonly apiClient: HttpApiClient;
  private readonly policyServiceRef: PermissionPolicyService;
  private readonly searchNormalizerRef: ISearchNormalizer;
  private readonly deletedName: string;

  constructor(
    deps: ContentRequestServiceDeps & {
      apiClient: HttpApiClient;
    },
  ) {
    super(deps);
    this.apiClient = deps.apiClient;
    this.policyServiceRef = deps.permissionPolicyService;
    this.searchNormalizerRef = deps.searchNormalizer;
    this.deletedName = deps.deletedDisplayName ?? 'کاربر حذف‌شده';
  }

  public override async submitContentRequestAsync(
    actor: AppUser | null,
    input: {
      title: string;
      description: string;
      link?: string | null;
    },
  ): Promise<SubmitContentRequestResult> {
    if (!isActiveUser(actor)) {
      return {
        ok: false,
        statusCode: 401,
        errorCode: 'AUTH_REQUIRED',
        messageKey: 'requests.error.authRequired',
      };
    }

    const linkCheck = validateOptionalRequestLink(input.link);
    if (!linkCheck.ok) {
      return {
        ok: false,
        statusCode: 400,
        errorCode: 'REQUEST_LINK_INVALID',
        messageKey: 'requests.error.linkInvalid',
      };
    }

    try {
      const response = await this.apiClient.post<unknown>('/content-requests', {
        title: (input.title ?? '').trim(),
        description: (input.description ?? '').trim(),
        link: linkCheck.normalized,
      });
      const rec = asRecord(response);
      const created = mapContentRequestItemFromApi(rec.request ?? rec.contentRequest ?? rec);

      return {
        ok: true,
        statusCode: 201,
        request: {
          ...created,
          userId: created.userId || actor.id,
        },
        maxOpen: MAX_OPEN_CONTENT_REQUESTS,
      };
    } catch (error) {
      if (error instanceof ApiHttpError) {
        const statusCode: 400 | 401 | 404 | 429 =
          error.status === 401
            ? 401
            : error.status === 404
              ? 404
              : error.status === 429
                ? 429
                : 400;
        return {
          ok: false,
          statusCode,
          errorCode:
            statusCode === 401
              ? 'AUTH_REQUIRED'
              : statusCode === 429
                ? 'MAX_OPEN_REQUESTS_REACHED'
                : 'REQUEST_TITLE_INVALID',
          messageKey: error.serverMessage,
        };
      }
      return {
        ok: false,
        statusCode: 400,
        errorCode: 'REQUEST_TITLE_INVALID',
        messageKey: 'requests.error.titleInvalid',
      };
    }
  }

  public override async listUserContentRequestsAsync(
    actor: AppUser | null,
    targetUserId: number,
  ): Promise<ListUserContentRequestsResult> {
    if (!isActiveUser(actor) || actor.id !== targetUserId) {
      return {
        ok: false,
        statusCode: 403,
        errorCode: 'FORBIDDEN',
        messageKey: 'requests.error.forbidden',
      };
    }

    try {
      const response = await this.apiClient.get<unknown>('/my/content-requests');
      const rec = asRecord(response);
      const rawList = Array.isArray(rec.requests)
        ? rec.requests
        : Array.isArray(rec.contentRequests)
          ? rec.contentRequests
          : Array.isArray(rec.items)
            ? rec.items
            : Array.isArray(response)
              ? response
              : [];

      const items = rawList.map((entry) => mapUserContentRequestViewFromApi(entry));
      const openCount = items.filter((item) =>
        isOpenContentRequestStatus(item.request.status),
      ).length;

      return {
        ok: true,
        statusCode: 200,
        items,
        openCount,
        maxOpen: MAX_OPEN_CONTENT_REQUESTS,
      };
    } catch (error) {
      if (error instanceof ApiHttpError && (error.status === 401 || error.status === 403)) {
        return {
          ok: false,
          statusCode: 403,
          errorCode: 'FORBIDDEN',
          messageKey: error.serverMessage,
        };
      }
      return {
        ok: true,
        statusCode: 200,
        items: [],
        openCount: 0,
        maxOpen: MAX_OPEN_CONTENT_REQUESTS,
      };
    }
  }

  public override async listAdminContentRequestsAsync(
    actor: AppUser | null,
    filter?: {
      status?: ContentRequestStatus | 'all';
      search?: string;
    },
  ): Promise<AdminListContentRequestsResult> {
    const auth = await this.policyServiceRef.authorizePermission(
      actor,
      'requests.manage',
      '#/admin/requests',
    );
    if (!auth.allowed) {
      return {
        ok: false,
        statusCode: auth.statusCode,
        errorCode: auth.statusCode === 404 ? 'NOT_FOUND' : 'FORBIDDEN',
        messageKey: auth.statusCode === 404 ? 'notFound.title' : 'admin.forbidden.title',
      };
    }

    try {
      const response = await this.apiClient.get<unknown>('/admin/content-requests');
      const rec = asRecord(response);
      const rawList = Array.isArray(rec.requests)
        ? rec.requests
        : Array.isArray(rec.contentRequests)
          ? rec.contentRequests
          : Array.isArray(rec.items)
            ? rec.items
            : Array.isArray(response)
              ? response
              : [];

      const allRows = rawList.map((entry) =>
        mapAdminContentRequestRowFromApi(entry, this.deletedName),
      );

      const counts: ContentRequestStatusCounts = {
        total: allRows.length,
        submitted: allRows.filter(
          (r) => r.request.status === ContentRequestStatus.Submitted,
        ).length,
        inProgress: allRows.filter(
          (r) => r.request.status === ContentRequestStatus.InProgress,
        ).length,
        done: allRows.filter((r) => r.request.status === ContentRequestStatus.Done).length,
        rejected: allRows.filter(
          (r) => r.request.status === ContentRequestStatus.Rejected,
        ).length,
      };

      let filteredRows = allRows;
      if (filter?.status !== undefined && filter.status !== 'all') {
        filteredRows = filteredRows.filter((r) => r.request.status === filter.status);
      }

      const normalizedSearch = filter?.search
        ? this.searchNormalizerRef.normalize(filter.search)
        : '';
      if (normalizedSearch) {
        filteredRows = filteredRows.filter((row) =>
          this.searchNormalizerRef
            .normalize(
              `${row.request.title} ${row.request.description} ${row.requesterDisplayName} ${row.request.adminNote ?? ''}`,
            )
            .includes(normalizedSearch),
        );
      }

      return {
        ok: true,
        statusCode: 200,
        items: filteredRows,
        counts,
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

  public override async updateContentRequestByAdminAsync(
    actor: AppUser | null,
    requestId: number,
    input: {
      status: ContentRequestStatus;
      adminNote?: string | null;
      linkedContentId?: number | null;
    },
  ): Promise<AdminUpdateContentRequestResult> {
    const auth = await this.policyServiceRef.authorizePermission(
      actor,
      'requests.manage',
      '#/admin/requests',
    );
    if (!auth.allowed || !actor) {
      return {
        ok: false,
        statusCode: auth.statusCode,
        errorCode: auth.statusCode === 404 ? 'NOT_FOUND' : 'FORBIDDEN',
        messageKey: auth.statusCode === 404 ? 'notFound.title' : 'admin.forbidden.title',
      };
    }

    try {
      const response = await this.apiClient.patch<unknown>(
        `/admin/content-requests/${requestId}`,
        {
          status: input.status,
          adminNote: input.adminNote?.trim() || null,
          linkedContentId: input.linkedContentId ?? null,
        },
      );
      const rec = asRecord(response);
      const view = mapUserContentRequestViewFromApi(
        rec.request ?? rec.contentRequest ?? rec,
      );

      return {
        ok: true,
        statusCode: 200,
        request: {
          ...view.request,
          id: view.request.id || requestId,
          status: input.status,
        },
        linkedContent: view.linkedContent,
      };
    } catch (error) {
      if (error instanceof ApiHttpError) {
        const statusCode: 400 | 403 | 404 =
          error.status === 403 ? 403 : error.status === 404 ? 404 : 400;
        return {
          ok: false,
          statusCode,
          errorCode:
            statusCode === 403
              ? 'FORBIDDEN'
              : statusCode === 404
                ? 'NOT_FOUND'
                : 'INVALID_STATUS',
          messageKey: error.serverMessage,
        };
      }
      return {
        ok: false,
        statusCode: 400,
        errorCode: 'INVALID_STATUS',
        messageKey: 'requests.admin.error.invalidStatus',
      };
    }
  }

  public override async listPublishedContentsForLinkingAsync(
    actor: AppUser | null,
    searchQuery?: string,
  ): Promise<AdminPublishedContentsForLinkingResult> {
    const auth = await this.policyServiceRef.authorizePermission(
      actor,
      'requests.manage',
      '#/admin/requests',
    );
    if (!auth.allowed) {
      return {
        ok: false,
        statusCode: auth.statusCode,
        errorCode: auth.statusCode === 404 ? 'NOT_FOUND' : 'FORBIDDEN',
        messageKey: auth.statusCode === 404 ? 'notFound.title' : 'admin.forbidden.title',
      };
    }

    try {
      const response = await this.apiClient.get<unknown>('/contents', {
        page: 1,
        pageSize: 50,
        q: searchQuery?.trim() || undefined,
      });
      const rec = asRecord(response);
      const rawItems = Array.isArray(rec.items) ? rec.items : [];
      const items: LinkedContentSummary[] = rawItems
        .map((entry) => mapContentRecordFromApi(entry).item)
        .filter((item) => item.id > 0 && item.status === ContentStatus.Published)
        .map((item) => ({
          id: item.id,
          title: item.title,
          slug: item.slug,
          format: item.format,
        }));

      return {
        ok: true,
        statusCode: 200,
        items,
      };
    } catch {
      return super.listPublishedContentsForLinkingAsync(actor, searchQuery);
    }
  }
}
