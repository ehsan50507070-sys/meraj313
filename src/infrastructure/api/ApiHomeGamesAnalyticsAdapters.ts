import type { IAnnouncementDismissStorage } from '../../core/abstractions/announcementDismissStorage';
import type { IClock } from '../../core/abstractions/IClock';
import type { ISearchNormalizer } from '../../core/abstractions/searchNormalizer';
import type { ITaxonomyRepository } from '../../core/abstractions/taxonomyRepository';
import type { DashboardFilter } from '../../core/domain/analytics';
import type { AppUser } from '../../core/domain/auth';
import type {
  GameItem,
  GameLeaderboardEntry,
  GamePortalDataResult,
  GamePortalItemSummary,
} from '../../core/domain/games';
import {
  DEFAULT_HOME_ITEMS_PER_SHELF,
  type AnnouncementItem,
  type HeroSlide,
  type HomeShelf,
} from '../../core/domain/layout';
import type { AgeGroup, Topic } from '../../core/domain/taxonomy';
import type { AgePriorityGroup } from '../../core/services/ageRuleService';
import {
  AnalyticsDashboardService,
  resolveDashboardDateRange,
  type AnalyticsDashboardServiceDependencies,
  type DashboardStatsResult,
} from '../../core/services/analyticsDashboardService';
import {
  AnnouncementService,
  validateAnnouncementLinkUrl,
  type AnnouncementServiceDependencies,
  type PublicAnnouncementsResult,
} from '../../core/services/announcementService';
import type { CatalogContentCardItem } from '../../core/services/contentCatalogService';
import {
  GamePortalService,
  type GamePortalServiceDependencies,
  type GamePortalServiceResult,
  type PublicGamePortalQuery,
  type SubmitGameScoreInput,
  type SubmitGameScoreResponse,
} from '../../core/services/gamePortalService';
import {
  HomePageService,
  type HomePageData,
  type HomePageOptions,
  type HomePageServiceDependencies,
  type HomeShelfViewModel,
} from '../../core/services/homePageService';
import type { PermissionPolicyService } from '../../core/services/permissionPolicyService';
import { defaultSearchNormalizer, matchesNormalizedQuery } from '../../core/services/searchNormalizer';
import type { ApiContentCache } from './ApiContentAdapters';
import {
  asIsoDate,
  asNullableNumber,
  asNullableString,
  asNumber,
  asRecord,
  mapAnalyticsSummaryFromApi,
  mapAnnouncementFromApi,
  mapContentRecordFromApi,
  mapGameItemFromApi,
  mapHeroSlideFromApi,
  mapLeaderboardEntryFromApi,
} from './apiMappers';
import { ApiHttpError, HttpApiClient } from './httpApiClient';

export class ApiHomeAnnouncementsCache {
  private announcements: AnnouncementItem[] = [];
  private loaded = false;

  public setAnnouncements(items: AnnouncementItem[]): void {
    this.announcements = [...items];
    this.loaded = true;
  }

  public getAnnouncements(): AnnouncementItem[] {
    return [...this.announcements];
  }

  public isLoaded(): boolean {
    return this.loaded;
  }

  public clear(): void {
    this.announcements = [];
    this.loaded = false;
  }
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

export class ApiHomePageServiceAdapter extends HomePageService {
  private readonly apiClient: HttpApiClient;
  private readonly contentCache: ApiContentCache;
  private readonly announcementsCache: ApiHomeAnnouncementsCache;
  private readonly taxonomyRepoRef: ITaxonomyRepository;

  constructor(
    deps: HomePageServiceDependencies & {
      apiClient: HttpApiClient;
      contentCache: ApiContentCache;
      announcementsCache: ApiHomeAnnouncementsCache;
    },
  ) {
    super(deps);
    this.apiClient = deps.apiClient;
    this.contentCache = deps.contentCache;
    this.announcementsCache = deps.announcementsCache;
    this.taxonomyRepoRef = deps.taxonomyRepository;
  }

  public override async getHomePageDataAsync(
    activeAgeGroup: AgeGroup | null,
    options?: HomePageOptions,
  ): Promise<HomePageData> {
    let response: unknown;
    let allAgeGroups: AgeGroup[] = [];
    let allTopics: Topic[] = [];

    try {
      [response, allAgeGroups, allTopics] = await Promise.all([
        this.apiClient.get<unknown>(
          '/home',
          {
            ageGroup: activeAgeGroup?.key || undefined,
          },
          { silentToast: true },
        ),
        this.taxonomyRepoRef.getAllAgeGroups().catch(() => []),
        this.taxonomyRepoRef.getAllTopics().catch(() => []),
      ]);
    } catch {
      try {
        return await super.getHomePageDataAsync(activeAgeGroup, options);
      } catch {
        return {
          slides: [],
          shelves: [],
          itemsPerShelf: DEFAULT_HOME_ITEMS_PER_SHELF,
        };
      }
    }

    const rec = asRecord(response);
    const topicNameById = new Map(allTopics.map((t) => [t.id, t.name]));

    const slides: HeroSlide[] = Array.isArray(rec.slides)
      ? rec.slides.map((entry, idx) => mapHeroSlideFromApi(entry, idx))
      : [];

    const announcements: AnnouncementItem[] = Array.isArray(rec.announcements)
      ? rec.announcements.map((entry, idx) => mapAnnouncementFromApi(entry, idx))
      : [];
    this.announcementsCache.setAnnouncements(announcements);

    const mapCardList = (rawArr: unknown): CatalogContentCardItem[] => {
      if (!Array.isArray(rawArr)) return [];
      const mappedCards = rawArr.map((entry) => {
        const mapped = mapContentRecordFromApi(entry, allAgeGroups);
        this.contentCache.put(mapped);
        return {
          item: mapped.item,
          topicIds: mapped.topicIds,
          tagIds: mapped.tagIds,
          personIds: mapped.personIds,
          ageGroupIds: mapped.ageGroupIds,
          primaryTopicName:
            mapped.primaryTopicName ??
            (mapped.topicIds.length > 0
              ? (topicNameById.get(mapped.topicIds[0]) ?? null)
              : null),
          priorityGroup: computePriorityGroup(mapped.ageGroupIds, activeAgeGroup),
        };
      });
      return activeAgeGroup
        ? [...mappedCards].sort((a, b) => a.priorityGroup - b.priorityGroup)
        : mappedCards;
    };

    const personalizedItems = mapCardList(rec.personalized);
    const featuredItems = mapCardList(rec.featured);
    const trendingItems = mapCardList(rec.trending);
    const latestItems = mapCardList(rec.latest);

    const shelves: HomeShelfViewModel[] = [];
    const pushShelf = (
      id: number,
      title: string,
      type: HomeShelf['type'],
      viewAllHref: string,
      items: CatalogContentCardItem[],
      sortOrder: number,
    ) => {
      if (items.length === 0) return;
      shelves.push({
        shelf: {
          id,
          title,
          type,
          topicId: null,
          sortOrder,
          isVisible: true,
        },
        viewAllHref,
        items,
      });
    };

    pushShelf(1, 'پیشنهاد برای شما', 'Personalized', '#/content', personalizedItems, 1);
    pushShelf(2, 'محتواهای برگزیده', 'Featured', '#/content', featuredItems, 2);
    pushShelf(3, 'پربازدیدترین‌ها', 'Trending', '#/content?sort=most_viewed', trendingItems, 3);
    pushShelf(4, 'تازه‌ترین محتواها', 'Latest', '#/content?sort=latest', latestItems, 4);

    return {
      slides,
      shelves,
      itemsPerShelf: DEFAULT_HOME_ITEMS_PER_SHELF,
    };
  }
}

export class ApiAnnouncementServiceAdapter extends AnnouncementService {
  private readonly apiClient: HttpApiClient;
  private readonly announcementsCache: ApiHomeAnnouncementsCache;
  private readonly dismissStorageRef: IAnnouncementDismissStorage;

  constructor(
    deps: AnnouncementServiceDependencies & {
      apiClient: HttpApiClient;
      announcementsCache: ApiHomeAnnouncementsCache;
    },
  ) {
    super(deps);
    this.apiClient = deps.apiClient;
    this.announcementsCache = deps.announcementsCache;
    this.dismissStorageRef = deps.dismissStorage;
  }

  public override async getActivePublicAnnouncementsAsync(): Promise<PublicAnnouncementsResult> {
    if (!this.announcementsCache.isLoaded()) {
      try {
        const response = await this.apiClient.get<unknown>('/home', undefined, {
          silentToast: true,
        });
        const rec = asRecord(response);
        const announcements = Array.isArray(rec.announcements)
          ? rec.announcements.map((entry, idx) => mapAnnouncementFromApi(entry, idx))
          : [];
        this.announcementsCache.setAnnouncements(announcements);
      } catch {
        // Keep empty list silently if server unavailable
      }
    }

    const activeAnnouncements = this.announcementsCache
      .getAnnouncements()
      .filter((item) => item.isActive && validateAnnouncementLinkUrl(item.linkUrl).valid)
      .sort((a, b) => b.priority - a.priority || b.id - a.id);

    const currentAnnouncement =
      activeAnnouncements.find((item) => !this.dismissStorageRef.isDismissed(item.id)) ??
      null;

    return {
      enabled: true,
      activeAnnouncements,
      currentAnnouncement,
    };
  }
}

export class ApiGamePortalServiceAdapter extends GamePortalService {
  private readonly apiClient: HttpApiClient;
  private readonly taxonomyRepoRef: ITaxonomyRepository;
  private readonly clockRef: IClock;
  private readonly deletedName: string;
  private readonly searchNormalizerRef: ISearchNormalizer;
  private readonly gameCacheById = new Map<number, GameItem>();

  constructor(
    deps: GamePortalServiceDependencies & {
      apiClient: HttpApiClient;
    },
  ) {
    super(deps);
    this.apiClient = deps.apiClient;
    this.taxonomyRepoRef = deps.taxonomyRepository;
    this.clockRef = deps.clock;
    this.deletedName = deps.deletedDisplayName;
    this.searchNormalizerRef = deps.searchNormalizer ?? defaultSearchNormalizer;
  }

  public override async getGamesPortalDataAsync(
    activeAgeGroup: AgeGroup | null,
    filter?: PublicGamePortalQuery,
  ): Promise<GamePortalDataResult> {
    try {
      const [response, allTopics, allAgeGroups] = await Promise.all([
        this.apiClient.get<unknown>('/games', {
          ageGroup: activeAgeGroup?.key || undefined,
        }),
        this.taxonomyRepoRef.getAllTopics().catch(() => []),
        this.taxonomyRepoRef.getAllAgeGroups().catch(() => []),
      ]);

      const rec = asRecord(response);
      const rawGames = Array.isArray(rec.games)
        ? rec.games
        : Array.isArray(rec.items)
          ? rec.items
          : Array.isArray(response)
            ? response
            : [];

      const topicById = new Map(allTopics.map((t) => [t.id, t]));
      const ageIdByKey = new Map(allAgeGroups.map((ag) => [ag.key.toLowerCase(), ag.id]));
      const availableTopicsMap = new Map<number, Topic>();

      const allSummaries: GamePortalItemSummary[] = rawGames.map((entry) => {
        const entryObj = asRecord(entry);
        const game = mapGameItemFromApi(entryObj);
        if (game.id > 0) {
          this.gameCacheById.set(game.id, game);
        }

        const topic =
          game.topicId !== null ? (topicById.get(game.topicId) ?? null) : null;
        if (topic) {
          availableTopicsMap.set(topic.id, topic);
        }

        let ageGroupIds: number[] = [];
        if (Array.isArray(entryObj.ageGroupIds)) {
          ageGroupIds = entryObj.ageGroupIds
            .map((v) => asNumber(v, 0))
            .filter((n) => n > 0);
        } else if (Array.isArray(entryObj.ageGroupKeys)) {
          ageGroupIds = entryObj.ageGroupKeys
            .map((k) => ageIdByKey.get(String(k).trim().toLowerCase()) ?? 0)
            .filter((n) => n > 0);
        }

        return {
          game,
          topicName:
            asNullableString(entryObj.topicName) ?? topic?.name ?? null,
          ageGroupIds,
          priorityGroup: computePriorityGroup(ageGroupIds, activeAgeGroup),
          playersCount: asNumber(entryObj.playersCount ?? entryObj.players, 0),
          topScore: asNullableNumber(entryObj.topScore ?? entryObj.highScore),
        };
      });

      const topicFilter =
        filter?.topicId !== undefined && filter.topicId !== 'all'
          ? filter.topicId
          : null;
      const ageFilter =
        filter?.ageGroupId !== undefined && filter.ageGroupId !== 'all'
          ? filter.ageGroupId
          : null;
      const rawQuery = (filter?.query ?? '').trim();

      const filteredItems = allSummaries.filter((summary) => {
        if (topicFilter !== null && summary.game.topicId !== topicFilter) {
          return false;
        }
        if (ageFilter !== null) {
          const matchesAge =
            summary.ageGroupIds.length === 0 ||
            summary.ageGroupIds.includes(ageFilter);
          if (!matchesAge) {
            return false;
          }
        }
        if (rawQuery.length > 0) {
          return matchesNormalizedQuery(
            this.searchNormalizerRef,
            [summary.game.title, summary.game.description, summary.topicName],
            rawQuery,
          );
        }
        return true;
      });

      const availableTopics = Array.from(availableTopicsMap.values()).sort(
        (a, b) => a.sortOrder - b.sortOrder || a.id - b.id,
      );

      return {
        enabled: true,
        data: {
          items: filteredItems,
          allAllowedGamesCount: allSummaries.length,
          availableTopics,
        },
      };
    } catch {
      return super.getGamesPortalDataAsync(activeAgeGroup, filter);
    }
  }

  public override async submitGameScoreAsync(
    actor: AppUser | null,
    input: SubmitGameScoreInput,
  ): Promise<GamePortalServiceResult<SubmitGameScoreResponse>> {
    if (!actor || !actor.isActive || actor.isDeleted) {
      return {
        ok: false,
        statusCode: 401,
        errorCode: 'AUTH_REQUIRED',
        messageKey: 'games.score.error.authRequired',
      };
    }

    try {
      const response = await this.apiClient.post<unknown>(
        `/games/${input.gameId}/score`,
        { score: input.score },
      );
      const rec = asRecord(response);
      const scoreObj = asRecord(rec.recordedScore ?? rec.scoreRecord ?? rec);

      const recordedScore = {
        id: asNumber(scoreObj.id, Date.now()),
        gameId: input.gameId,
        userId: actor.id,
        score: asNumber(scoreObj.score, input.score),
        createdAt: asIsoDate(scoreObj.createdAt, this.clockRef.nowUtcIso()),
      };

      const leaderboard: GameLeaderboardEntry[] = Array.isArray(rec.leaderboard)
        ? rec.leaderboard.map((entry, idx) =>
            mapLeaderboardEntryFromApi(entry, idx, actor.id, this.deletedName),
          )
        : [
            {
              rank: 1,
              userId: actor.id,
              displayName: actor.displayName,
              score: recordedScore.score,
              achievedAt: recordedScore.createdAt,
              isCurrentUser: true,
            },
          ];

      const cachedGame = this.gameCacheById.get(input.gameId);
      const currentUserBestScore = asNumber(
        rec.currentUserBestScore ?? rec.bestScore,
        recordedScore.score,
      );
      const currentUserRank = asNullableNumber(rec.currentUserRank ?? rec.rank);

      return {
        ok: true,
        statusCode: 200,
        data: {
          recordedScore,
          leaderboard,
          currentUserBestScore,
          currentUserRank,
          endMessage:
            asNullableString(rec.endMessage) ?? cachedGame?.endMessage ?? null,
        },
      };
    } catch (error) {
      if (error instanceof ApiHttpError) {
        const statusCode: 400 | 401 | 403 | 404 =
          error.status === 401
            ? 401
            : error.status === 403
              ? 403
              : error.status === 404
                ? 404
                : 400;
        return {
          ok: false,
          statusCode,
          errorCode:
            statusCode === 401
              ? 'AUTH_REQUIRED'
              : statusCode === 404
                ? 'NOT_FOUND'
                : 'INVALID_GAME_SCORE',
          messageKey: error.serverMessage,
        };
      }
      return {
        ok: false,
        statusCode: 400,
        errorCode: 'INVALID_GAME_SCORE',
        messageKey: 'games.score.error.invalidScore',
      };
    }
  }
}

export class ApiAnalyticsDashboardServiceAdapter extends AnalyticsDashboardService {
  private readonly apiClient: HttpApiClient;
  private readonly policyServiceRef: PermissionPolicyService;
  private readonly clockRef: IClock;

  constructor(
    deps: AnalyticsDashboardServiceDependencies & {
      apiClient: HttpApiClient;
    },
  ) {
    super(deps);
    this.apiClient = deps.apiClient;
    this.policyServiceRef = deps.permissionPolicyService;
    this.clockRef = deps.clock;
  }

  public override async getBasicDashboardStatsAsync(
    actor: AppUser | null,
    filter?: Partial<DashboardFilter>,
  ): Promise<DashboardStatsResult> {
    const auth = await this.policyServiceRef.authorizePermission(
      actor,
      'dashboard.view',
      '#/admin/dashboard',
    );
    if (!auth.allowed) {
      return {
        ok: false,
        statusCode: auth.statusCode === 403 ? 403 : 404,
        errorCode: auth.statusCode === 403 ? 'FORBIDDEN' : 'NOT_FOUND',
      };
    }

    const normalizedFilter: DashboardFilter = {
      preset: filter?.preset ?? '30d',
      fromIso: filter?.fromIso ?? null,
      toIso: filter?.toIso ?? null,
      topLimit: filter?.topLimit,
    };

    const resolvedRange = resolveDashboardDateRange(this.clockRef, normalizedFilter);
    if (!resolvedRange.ok) {
      return {
        ok: false,
        statusCode: 400,
        errorCode: 'INVALID_DATE_RANGE',
      };
    }

    const fromIso =
      resolvedRange.fromMs !== null ? new Date(resolvedRange.fromMs).toISOString() : null;
    const toIso =
      resolvedRange.toMs !== null ? new Date(resolvedRange.toMs).toISOString() : null;

    try {
      const response = await this.apiClient.get<unknown>('/admin/analytics/summary', {
        preset: resolvedRange.preset,
        from: fromIso ?? undefined,
        to: toIso ?? undefined,
      });

      const data = mapAnalyticsSummaryFromApi(
        response,
        resolvedRange.preset,
        fromIso,
        toIso,
      );

      return {
        ok: true,
        statusCode: 200,
        data,
      };
    } catch (error) {
      if (error instanceof ApiHttpError) {
        if (error.status === 403 || error.status === 401) {
          return { ok: false, statusCode: 403, errorCode: 'FORBIDDEN' };
        }
        if (error.status === 404) {
          return { ok: false, statusCode: 404, errorCode: 'NOT_FOUND' };
        }
      }
      return super.getBasicDashboardStatsAsync(actor, filter);
    }
  }
}
