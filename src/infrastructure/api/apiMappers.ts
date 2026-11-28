import type {
  BasicDashboardStats,
  DashboardRangePreset,
  PeriodStatRow,
  RankedContentStat,
} from '../../core/domain/analytics';
import type { AppUser, UserRole } from '../../core/domain/auth';
import { CommentStatus, type CommentItem } from '../../core/domain/comments';
import {
  CONTENT_FORMATS,
  ContentFileKind,
  ContentStatus,
  FileStorageType,
  type ContentFile,
  type ContentFormat,
  type ContentItem,
  type ContentSource,
} from '../../core/domain/content';
import type { GameItem, GameLeaderboardEntry } from '../../core/domain/games';
import type { AnnouncementItem, HeroSlide } from '../../core/domain/layout';
import type { PermissionKey } from '../../core/domain/permissions';
import {
  ContentRequestStatus,
  type ContentRequestItem,
} from '../../core/domain/requests';
import type {
  AgeGroup,
  AgeGroupKey,
  ImpactLevel,
  Person,
  Tag,
  Topic,
} from '../../core/domain/taxonomy';
import type { ThemeKey } from '../../core/services/themeService';
import { filterValidPermissionKeys } from '../../core/services/permissionPolicyService';
import type { AdminCommentRow, PublicCommentView } from '../../core/services/commentService';
import type {
  AdminContentRequestRow,
  LinkedContentSummary,
  UserContentRequestView,
} from '../../core/services/contentRequestService';

type RawObj = Record<string, unknown>;

export function asRecord(value: unknown): RawObj {
  return value && typeof value === 'object' ? (value as RawObj) : {};
}

export function asNumber(value: unknown, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return fallback;
}

export function asNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  const n = asNumber(value, Number.NaN);
  return Number.isFinite(n) ? n : null;
}

export function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

export function asNullableString(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  return null;
}

export function asBoolean(value: unknown, fallback = false): boolean {
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'number') {
    return value !== 0;
  }
  if (typeof value === 'string') {
    const lower = value.trim().toLowerCase();
    if (lower === 'true' || lower === '1') return true;
    if (lower === 'false' || lower === '0') return false;
  }
  return fallback;
}

export function asIsoDate(value: unknown, fallback?: string): string {
  if (typeof value === 'string' && value.trim().length > 0) {
    return value.trim();
  }
  return fallback ?? new Date().toISOString();
}

export function normalizeUserRole(raw: unknown): UserRole {
  const s = asString(raw).trim().toLowerCase();
  if (
    s === 'superadmin' ||
    s === 'super_admin' ||
    s === 'super-admin' ||
    s === 'admin'
  ) {
    return 'SuperAdmin';
  }
  if (s === 'staff' || s === 'editor' || s === 'moderator') {
    return 'Staff';
  }
  return 'Member';
}

export function normalizeAgeGroupKey(raw: unknown): AgeGroupKey {
  const s = asString(raw).trim().toLowerCase();
  if (s === 'child' || s === 'teen' || s === 'youth' || s === 'adult') {
    return s;
  }
  return 'adult';
}

export function normalizeThemeKey(raw: unknown, fallbackAgeKey: AgeGroupKey): ThemeKey {
  const s = asString(raw).trim().toLowerCase();
  if (s === 'playful' || s === 'modern' || s === 'editorial') {
    return s;
  }
  if (fallbackAgeKey === 'child') return 'playful';
  if (fallbackAgeKey === 'teen' || fallbackAgeKey === 'youth') return 'modern';
  return 'editorial';
}

export function mapAgeGroupFromApi(raw: unknown): AgeGroup {
  const obj = asRecord(raw);
  const key = normalizeAgeGroupKey(obj.key ?? obj.themeKey ?? obj.slug);
  return {
    id: asNumber(obj.id, 1),
    key,
    name: asString(obj.name ?? obj.title, key),
    minAge: asNumber(obj.minAge ?? obj.min_age, 0),
    maxAge: asNullableNumber(obj.maxAge ?? obj.max_age),
    themeKey: normalizeThemeKey(obj.themeKey ?? obj.theme_key, key),
    sortOrder: asNumber(obj.sortOrder ?? obj.sort_order, 0),
    isActive: asBoolean(obj.isActive ?? obj.is_active, true),
  };
}

export function mapTopicFromApi(raw: unknown): Topic {
  const obj = asRecord(raw);
  return {
    id: asNumber(obj.id, 0),
    name: asString(obj.name ?? obj.title),
    slug: asString(obj.slug, String(obj.id ?? '')),
    parentId: asNullableNumber(obj.parentId ?? obj.parent_id),
    icon: asNullableString(obj.icon),
    sortOrder: asNumber(obj.sortOrder ?? obj.sort_order, 0),
    isActive: asBoolean(obj.isActive ?? obj.is_active, true),
  };
}

export function mapTagFromApi(raw: unknown): Tag {
  const obj = asRecord(raw);
  return {
    id: asNumber(obj.id, 0),
    name: asString(obj.name ?? obj.title),
    slug: asString(obj.slug, String(obj.id ?? '')),
  };
}

export function mapPersonFromApi(raw: unknown): Person {
  const obj = asRecord(raw);
  return {
    id: asNumber(obj.id, 0),
    name: asString(obj.name ?? obj.fullName),
    slug: asString(obj.slug, String(obj.id ?? '')),
    bio: asString(obj.bio, ''),
    photoKey: asNullableString(obj.photoKey ?? obj.photo_key),
  };
}

export function mapImpactLevelFromApi(raw: unknown): ImpactLevel {
  const obj = asRecord(raw);
  return {
    id: asNumber(obj.id, 0),
    name: asString(obj.name ?? obj.title),
    sortOrder: asNumber(obj.sortOrder ?? obj.sort_order, 0),
  };
}

export function extractPermissionsFromApiUser(raw: unknown): PermissionKey[] {
  const obj = asRecord(raw);
  const rawPerms = obj.permissions ?? obj.permissionKeys ?? obj.staffPermissions;
  if (!Array.isArray(rawPerms)) {
    return [];
  }
  const keys = rawPerms
    .map((entry) => {
      if (typeof entry === 'string') return entry;
      const rec = asRecord(entry);
      return asString(rec.key ?? rec.permissionKey ?? rec.code);
    })
    .filter(Boolean);
  return filterValidPermissionKeys(keys);
}

export function mapUserFromApi(
  raw: unknown,
  ageGroups: readonly AgeGroup[] = [],
  overrideMustChangePassword?: boolean,
): AppUser {
  const obj = asRecord(raw);
  const email = asNullableString(obj.email);
  const phone = asNullableString(obj.phoneNumber ?? obj.phone_number ?? obj.phone);
  const role = normalizeUserRole(obj.role);

  let ageGroupId = asNullableNumber(obj.ageGroupId ?? obj.age_group_id);
  const ageGroupKey = asNullableString(obj.ageGroupKey ?? obj.age_group_key);
  if (ageGroupId === null && ageGroupKey && ageGroups.length > 0) {
    const matched = ageGroups.find(
      (ag) => ag.key.toLowerCase() === ageGroupKey.toLowerCase(),
    );
    if (matched) {
      ageGroupId = matched.id;
    }
  } else if (ageGroupId === null && obj.ageGroup && typeof obj.ageGroup === 'object') {
    const agObj = asRecord(obj.ageGroup);
    ageGroupId = asNullableNumber(agObj.id);
    if (ageGroupId === null && typeof agObj.key === 'string') {
      const matched = ageGroups.find(
        (ag) => ag.key.toLowerCase() === String(agObj.key).toLowerCase(),
      );
      if (matched) {
        ageGroupId = matched.id;
      }
    }
  }

  return {
    id: asNumber(obj.id, 0),
    email,
    normalizedEmail: email ? email.toLowerCase() : null,
    emailConfirmed: asBoolean(obj.emailConfirmed ?? obj.email_confirmed, true),
    phoneNumber: phone,
    normalizedPhoneNumber: phone,
    phoneNumberConfirmed: asBoolean(
      obj.phoneNumberConfirmed ?? obj.phone_number_confirmed,
      Boolean(phone),
    ),
    passwordHash: null,
    passwordSalt: null,
    displayName: asString(obj.displayName ?? obj.display_name ?? obj.name, 'کاربر'),
    ageGroupId,
    personalizationEnabled: asBoolean(
      obj.personalizationEnabled ?? obj.personalization_enabled,
      true,
    ),
    mustChangePassword:
      overrideMustChangePassword !== undefined
        ? Boolean(overrideMustChangePassword)
        : asBoolean(obj.mustChangePassword ?? obj.must_change_password, false),
    isActive: asBoolean(obj.isActive ?? obj.is_active, true),
    isDeleted: asBoolean(obj.isDeleted ?? obj.is_deleted, false),
    role,
    failedLoginCount: asNumber(obj.failedLoginCount ?? obj.failed_login_count, 0),
    lockoutEnd: asNullableString(obj.lockoutEnd ?? obj.lockout_end),
    createdAt: asIsoDate(obj.createdAt ?? obj.created_at),
    lastLoginAt: asNullableString(obj.lastLoginAt ?? obj.last_login_at),
    deletedAt: asNullableString(obj.deletedAt ?? obj.deleted_at),
  };
}

export function normalizeContentFormat(raw: unknown): ContentFormat {
  const s = asString(raw).trim();
  const exact = CONTENT_FORMATS.find((fmt) => fmt.toLowerCase() === s.toLowerCase());
  return exact ?? 'Article';
}

export function normalizeContentStatus(raw: unknown): ContentStatus {
  if (typeof raw === 'number') {
    if (raw === 1) return ContentStatus.Draft;
    if (raw === 2) return ContentStatus.Published;
    if (raw === 3) return ContentStatus.Archived;
  }
  const s = asString(raw).trim().toLowerCase();
  if (s === 'draft' || s === '1') return ContentStatus.Draft;
  if (s === 'archived' || s === '3') return ContentStatus.Archived;
  return ContentStatus.Published;
}

export function normalizeContentFileKind(raw: unknown): ContentFileKind {
  if (typeof raw === 'number') {
    if (raw === 1) return ContentFileKind.Main;
    if (raw === 2) return ContentFileKind.Preview;
    if (raw === 3) return ContentFileKind.Attachment;
  }
  const s = asString(raw).trim().toLowerCase();
  if (s === 'preview' || s === '2') return ContentFileKind.Preview;
  if (s === 'attachment' || s === '3') return ContentFileKind.Attachment;
  return ContentFileKind.Main;
}

export function normalizeFileStorageType(raw: unknown, externalUrl: string | null): FileStorageType {
  if (typeof raw === 'number') {
    if (raw === 1) return FileStorageType.Local;
    if (raw === 2) return FileStorageType.S3;
    if (raw === 3) return FileStorageType.External;
  }
  const s = asString(raw).trim().toLowerCase();
  if (s === 'external' || s === '3') return FileStorageType.External;
  if (s === 's3' || s === '2') return FileStorageType.S3;
  if (s === 'local' || s === '1') return FileStorageType.Local;
  return externalUrl ? FileStorageType.External : FileStorageType.S3;
}

export function mapContentSourceFromApi(
  raw: unknown,
  fallbackContentId = 0,
  index = 0,
): ContentSource {
  const obj = asRecord(raw);
  return {
    id: asNumber(obj.id, index + 1),
    contentId: asNumber(obj.contentId ?? obj.content_id, fallbackContentId),
    title: asString(obj.title ?? obj.name),
    url: asNullableString(obj.url),
    note: asNullableString(obj.note),
    sortOrder: asNumber(obj.sortOrder ?? obj.sort_order, index + 1),
  };
}

export function mapContentFileFromApi(
  raw: unknown,
  fallbackContentId = 0,
  index = 0,
): ContentFile {
  const obj = asRecord(raw);
  const externalUrl = asNullableString(obj.externalUrl ?? obj.external_url);
  const storageType = normalizeFileStorageType(
    obj.storageType ?? obj.storage_type,
    externalUrl,
  );
  const storageKey = asNullableString(obj.storageKey ?? obj.storage_key);

  return {
    id: asNumber(obj.id, index + 1),
    contentId: asNumber(obj.contentId ?? obj.content_id, fallbackContentId),
    kind: normalizeContentFileKind(obj.kind),
    storageType,
    storageKey,
    externalUrl,
    originalFileName: asString(
      obj.originalFileName ?? obj.original_file_name ?? obj.fileName ?? obj.name,
      storageKey ?? 'file',
    ),
    mimeType: asString(
      obj.mimeType ?? obj.mime_type ?? obj.contentType,
      'application/octet-stream',
    ),
    sizeBytes: asNullableNumber(obj.sizeBytes ?? obj.size_bytes ?? obj.size),
    isDownloadable:
      storageType === FileStorageType.External
        ? false
        : asBoolean(obj.isDownloadable ?? obj.is_downloadable, true),
    sortOrder: asNumber(obj.sortOrder ?? obj.sort_order, index + 1),
  };
}

export interface MappedContentRecord {
  item: ContentItem;
  sources: ContentSource[];
  files: ContentFile[];
  topicIds: number[];
  tagIds: number[];
  personIds: number[];
  ageGroupIds: number[];
  topics: Topic[];
  tags: Tag[];
  persons: Person[];
  ageGroups: AgeGroup[];
  impactLevel: ImpactLevel | null;
  primaryTopicName: string | null;
}

function extractIdList(
  directIds: unknown,
  nestedArray: unknown,
): number[] {
  if (Array.isArray(directIds)) {
    return directIds
      .map((val) => asNumber(val, 0))
      .filter((n) => Number.isInteger(n) && n > 0);
  }
  if (Array.isArray(nestedArray)) {
    return nestedArray
      .map((entry) => {
        if (typeof entry === 'number') return entry;
        const rec = asRecord(entry);
        return asNumber(
          rec.id ?? rec.topicId ?? rec.tagId ?? rec.personId ?? rec.ageGroupId,
          0,
        );
      })
      .filter((n) => Number.isInteger(n) && n > 0);
  }
  return [];
}

export function mapContentRecordFromApi(
  raw: unknown,
  allAgeGroups: readonly AgeGroup[] = [],
): MappedContentRecord {
  const obj = asRecord(raw);
  const id = asNumber(obj.id, 0);
  const title = asString(obj.title);
  const summary = asString(obj.summary);
  const body = typeof obj.body === 'string' ? obj.body : null;

  const impactObj =
    obj.impactLevel && typeof obj.impactLevel === 'object'
      ? mapImpactLevelFromApi(obj.impactLevel)
      : null;

  const item: ContentItem = {
    id,
    title,
    slug: asString(obj.slug, String(id)),
    summary,
    body,
    format: normalizeContentFormat(obj.format),
    impactLevelId:
      asNullableNumber(obj.impactLevelId ?? obj.impact_level_id) ??
      impactObj?.id ??
      null,
    status: normalizeContentStatus(obj.status),
    publishedAt: asNullableString(obj.publishedAt ?? obj.published_at),
    readWatchMinutes: asNullableNumber(
      obj.readWatchMinutes ?? obj.read_watch_minutes ?? obj.estimatedMinutes,
    ),
    thumbnailKey: asNullableString(
      obj.thumbnailKey ?? obj.thumbnail_key ?? obj.thumbnailUrl,
    ),
    isFeatured: asBoolean(obj.isFeatured ?? obj.is_featured, false),
    languageCode: asString(obj.languageCode ?? obj.language_code, 'fa'),
    searchText: asString(obj.searchText ?? obj.search_text, `${title} ${summary}`),
    viewCount: asNumber(obj.viewCount ?? obj.view_count, 0),
    downloadCount: asNumber(obj.downloadCount ?? obj.download_count, 0),
    likeCount: asNumber(obj.likeCount ?? obj.like_count, 0),
    createdById: asNumber(obj.createdById ?? obj.created_by_id, 1),
    createdAt: asIsoDate(obj.createdAt ?? obj.created_at),
    updatedAt: asIsoDate(obj.updatedAt ?? obj.updated_at ?? obj.createdAt),
  };

  const sources = Array.isArray(obj.sources)
    ? obj.sources.map((s, idx) => mapContentSourceFromApi(s, id, idx))
    : [];
  const files = Array.isArray(obj.files)
    ? obj.files.map((f, idx) => mapContentFileFromApi(f, id, idx))
    : [];

  const topics = Array.isArray(obj.topics)
    ? obj.topics
        .filter((t) => t && typeof t === 'object')
        .map((t) => mapTopicFromApi(t))
    : [];
  const tags = Array.isArray(obj.tags)
    ? obj.tags
        .filter((tg) => tg && typeof tg === 'object')
        .map((tg) => mapTagFromApi(tg))
    : [];
  const persons = Array.isArray(obj.persons)
    ? obj.persons
        .filter((p) => p && typeof p === 'object')
        .map((p) => mapPersonFromApi(p))
    : [];
  const mappedAges = Array.isArray(obj.ageGroups)
    ? obj.ageGroups
        .filter((a) => a && typeof a === 'object')
        .map((a) => mapAgeGroupFromApi(a))
    : [];

  const topicIds = extractIdList(obj.topicIds ?? obj.topic_ids, obj.topics);
  const tagIds = extractIdList(obj.tagIds ?? obj.tag_ids, obj.tags);
  const personIds = extractIdList(obj.personIds ?? obj.person_ids, obj.persons);

  let ageGroupIds = extractIdList(obj.ageGroupIds ?? obj.age_group_ids, obj.ageGroups);
  if (ageGroupIds.length === 0 && Array.isArray(obj.ageGroupKeys) && allAgeGroups.length > 0) {
    const keySet = new Set(
      obj.ageGroupKeys.map((k) => String(k).trim().toLowerCase()),
    );
    ageGroupIds = allAgeGroups
      .filter((ag) => keySet.has(ag.key.toLowerCase()))
      .map((ag) => ag.id);
  }

  const primaryTopicName =
    asNullableString(obj.primaryTopicName ?? obj.primary_topic_name) ??
    topics[0]?.name ??
    null;

  return {
    item,
    sources,
    files,
    topicIds,
    tagIds,
    personIds,
    ageGroupIds,
    topics,
    tags,
    persons,
    ageGroups: mappedAges,
    impactLevel: impactObj,
    primaryTopicName,
  };
}

export function normalizeCommentStatus(raw: unknown): CommentStatus {
  if (typeof raw === 'number') {
    if (raw === 1) return CommentStatus.Pending;
    if (raw === 2) return CommentStatus.Published;
    if (raw === 3) return CommentStatus.Hidden;
  }
  const s = asString(raw).trim().toLowerCase();
  if (s === 'pending' || s === '1') return CommentStatus.Pending;
  if (s === 'hidden' || s === 'rejected' || s === '3') return CommentStatus.Hidden;
  return CommentStatus.Published;
}

export function mapCommentItemFromApi(raw: unknown, fallbackContentId = 0): CommentItem {
  const obj = asRecord(raw);
  const userObj = asRecord(obj.user ?? obj.author);
  return {
    id: asNumber(obj.id, 0),
    contentId: asNumber(obj.contentId ?? obj.content_id, fallbackContentId),
    userId: asNumber(obj.userId ?? obj.user_id ?? userObj.id, 0),
    body: asString(obj.body ?? obj.text),
    status: normalizeCommentStatus(obj.status),
    authorAgeGroupId: asNullableNumber(obj.authorAgeGroupId ?? obj.author_age_group_id),
    moderationReason:
      obj.moderationReason === 'child_author' || obj.moderationReason === 'blocked_word'
        ? obj.moderationReason
        : null,
    createdAt: asIsoDate(obj.createdAt ?? obj.created_at),
    moderatedById: asNullableNumber(obj.moderatedById ?? obj.moderated_by_id),
    moderatedAt: asNullableString(obj.moderatedAt ?? obj.moderated_at),
  };
}

export function mapPublicCommentViewFromApi(
  raw: unknown,
  fallbackContentId: number,
  viewerId: number | null,
  deletedDisplayName: string,
): PublicCommentView {
  const obj = asRecord(raw);
  const item = mapCommentItemFromApi(obj, fallbackContentId);
  const authorObj = asRecord(obj.user ?? obj.author);
  const isAuthorDeleted = asBoolean(
    obj.isAuthorDeleted ?? authorObj.isDeleted,
    false,
  );
  const authorDisplayName = isAuthorDeleted
    ? deletedDisplayName
    : asString(
        obj.authorDisplayName ??
          obj.author_display_name ??
          authorObj.displayName ??
          authorObj.name,
        deletedDisplayName,
      );

  return {
    id: item.id,
    contentId: item.contentId,
    userId: item.userId,
    authorDisplayName,
    isAuthorDeleted,
    body: item.body,
    status: item.status,
    isOwnPending:
      item.status === CommentStatus.Pending &&
      viewerId !== null &&
      item.userId === viewerId,
    createdAt: item.createdAt,
  };
}

export function mapAdminCommentRowFromApi(
  raw: unknown,
  deletedDisplayName: string,
): AdminCommentRow {
  const obj = asRecord(raw);
  const comment = mapCommentItemFromApi(obj.comment ?? obj);
  const authorObj = asRecord(obj.user ?? obj.author);
  const contentObj = asRecord(obj.content);
  const moderatorObj = asRecord(obj.moderatedBy ?? obj.moderator);
  const isAuthorDeleted = asBoolean(
    obj.isAuthorDeleted ?? authorObj.isDeleted,
    false,
  );

  return {
    comment,
    authorDisplayName: isAuthorDeleted
      ? deletedDisplayName
      : asString(
          obj.authorDisplayName ?? authorObj.displayName ?? authorObj.name,
          deletedDisplayName,
        ),
    isAuthorDeleted,
    authorAgeGroupName: asNullableString(
      obj.authorAgeGroupName ?? asRecord(obj.authorAgeGroup).name,
    ),
    contentTitle: asNullableString(obj.contentTitle ?? contentObj.title),
    contentSlug: asNullableString(obj.contentSlug ?? contentObj.slug),
    reportCount: asNumber(obj.reportCount ?? obj.reportsCount, 0),
    moderatedByDisplayName: asNullableString(
      obj.moderatedByDisplayName ?? moderatorObj.displayName,
    ),
  };
}

export function normalizeContentRequestStatus(raw: unknown): ContentRequestStatus {
  if (typeof raw === 'number') {
    if (raw === 1) return ContentRequestStatus.Submitted;
    if (raw === 2) return ContentRequestStatus.InProgress;
    if (raw === 3) return ContentRequestStatus.Done;
    if (raw === 4) return ContentRequestStatus.Rejected;
  }
  const s = asString(raw).trim().toLowerCase();
  if (s === 'inprogress' || s === 'in_progress' || s === '2') {
    return ContentRequestStatus.InProgress;
  }
  if (s === 'done' || s === 'completed' || s === '3') {
    return ContentRequestStatus.Done;
  }
  if (s === 'rejected' || s === '4') {
    return ContentRequestStatus.Rejected;
  }
  return ContentRequestStatus.Submitted;
}

export function mapContentRequestItemFromApi(raw: unknown): ContentRequestItem {
  const obj = asRecord(raw);
  const userObj = asRecord(obj.user ?? obj.requester);
  return {
    id: asNumber(obj.id, 0),
    userId: asNumber(obj.userId ?? obj.user_id ?? userObj.id, 0),
    title: asString(obj.title),
    description: asString(obj.description),
    link: asNullableString(obj.link),
    status: normalizeContentRequestStatus(obj.status),
    adminNote: asNullableString(obj.adminNote ?? obj.admin_note),
    linkedContentId: asNullableNumber(obj.linkedContentId ?? obj.linked_content_id),
    createdAt: asIsoDate(obj.createdAt ?? obj.created_at),
    updatedAt: asIsoDate(obj.updatedAt ?? obj.updated_at ?? obj.createdAt),
  };
}

function mapLinkedContentSummary(raw: unknown): LinkedContentSummary | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const obj = asRecord(raw);
  const id = asNumber(obj.id, 0);
  if (id <= 0) return null;
  return {
    id,
    title: asString(obj.title),
    slug: asString(obj.slug, String(id)),
    format: normalizeContentFormat(obj.format),
  };
}

export function mapUserContentRequestViewFromApi(raw: unknown): UserContentRequestView {
  const obj = asRecord(raw);
  const request = mapContentRequestItemFromApi(obj.request ?? obj);
  const linkedContent = mapLinkedContentSummary(obj.linkedContent ?? obj.linked_content);
  return { request, linkedContent };
}

export function mapAdminContentRequestRowFromApi(
  raw: unknown,
  deletedDisplayName: string,
): AdminContentRequestRow {
  const obj = asRecord(raw);
  const request = mapContentRequestItemFromApi(obj.request ?? obj);
  const requesterObj = asRecord(obj.user ?? obj.requester);
  const isRequesterDeleted = asBoolean(
    obj.isRequesterDeleted ?? requesterObj.isDeleted,
    false,
  );
  return {
    request,
    requesterDisplayName: isRequesterDeleted
      ? deletedDisplayName
      : asString(
          obj.requesterDisplayName ?? requesterObj.displayName ?? requesterObj.name,
          deletedDisplayName,
        ),
    isRequesterDeleted,
    linkedContent: mapLinkedContentSummary(obj.linkedContent ?? obj.linked_content),
  };
}

export function mapHeroSlideFromApi(raw: unknown, index = 0): HeroSlide {
  const obj = asRecord(raw);
  return {
    id: asNumber(obj.id, index + 1),
    title: asString(obj.title),
    subtitle: asString(obj.subtitle ?? obj.description),
    imageKey: asNullableString(obj.imageKey ?? obj.image_key ?? obj.imageUrl),
    linkUrl: asString(obj.linkUrl ?? obj.link_url, '#/content'),
    sortOrder: asNumber(obj.sortOrder ?? obj.sort_order, index + 1),
    isActive: asBoolean(obj.isActive ?? obj.is_active, true),
    ageGroupId: asNullableNumber(obj.ageGroupId ?? obj.age_group_id),
  };
}

export function mapAnnouncementFromApi(raw: unknown, index = 0): AnnouncementItem {
  const obj = asRecord(raw);
  const nowIso = new Date().toISOString();
  const futureIso = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();
  return {
    id: asNumber(obj.id, index + 1),
    text: asString(obj.text ?? obj.message ?? obj.title),
    linkUrl: asNullableString(obj.linkUrl ?? obj.link_url),
    startsAt: asIsoDate(obj.startsAt ?? obj.starts_at, nowIso),
    endsAt: asIsoDate(obj.endsAt ?? obj.ends_at, futureIso),
    isActive: asBoolean(obj.isActive ?? obj.is_active, true),
    priority: asNumber(obj.priority, 0),
    createdAt: asIsoDate(obj.createdAt ?? obj.created_at, nowIso),
    updatedAt: asIsoDate(obj.updatedAt ?? obj.updated_at, nowIso),
  };
}

export function mapGameItemFromApi(raw: unknown): GameItem {
  const obj = asRecord(raw);
  const id = asNumber(obj.id, 0);
  return {
    id,
    title: asString(obj.title),
    slug: asString(obj.slug, String(id)),
    description: asString(obj.description),
    endMessage: asNullableString(obj.endMessage ?? obj.end_message),
    thumbnailKey: asNullableString(obj.thumbnailKey ?? obj.thumbnail_key),
    packageFolder: asString(obj.packageFolder ?? obj.package_folder, `game-${id}`),
    topicId: asNullableNumber(obj.topicId ?? obj.topic_id),
    maxScore: asNumber(obj.maxScore ?? obj.max_score, 100),
    isPublished: asBoolean(obj.isPublished ?? obj.is_published, true),
    isStudioExclusive: asBoolean(obj.isStudioExclusive ?? obj.is_studio_exclusive, false),
    exclusiveCode: asNullableString(obj.exclusiveCode ?? obj.exclusive_code),
    createdById: asNumber(obj.createdById ?? obj.created_by_id, 1),
    createdAt: asIsoDate(obj.createdAt ?? obj.created_at),
    updatedAt: asIsoDate(obj.updatedAt ?? obj.updated_at ?? obj.createdAt),
  };
}

export function mapLeaderboardEntryFromApi(
  raw: unknown,
  index: number,
  currentUserId: number | null,
  deletedDisplayName: string,
): GameLeaderboardEntry {
  const obj = asRecord(raw);
  const userObj = asRecord(obj.user);
  const userId = asNumber(obj.userId ?? obj.user_id ?? userObj.id, 0);
  return {
    rank: asNumber(obj.rank, index + 1),
    userId,
    displayName: asString(
      obj.displayName ?? obj.display_name ?? userObj.displayName ?? userObj.name,
      deletedDisplayName,
    ),
    score: asNumber(obj.score ?? obj.bestScore, 0),
    achievedAt: asIsoDate(obj.achievedAt ?? obj.createdAt ?? obj.created_at),
    isCurrentUser:
      asBoolean(obj.isCurrentUser, false) ||
      (currentUserId !== null && userId === currentUserId),
  };
}

export function mapAnalyticsSummaryFromApi(
  raw: unknown,
  preset: DashboardRangePreset,
  fromIso: string | null,
  toIso: string | null,
): BasicDashboardStats {
  const root = asRecord(raw);
  const summaryObj = asRecord(root.summary ?? root);

  const uniqueVisitors = asNumber(
    summaryObj.uniqueVisitors ?? summaryObj.unique_visitors ?? summaryObj.totalUsers,
    0,
  );
  const totalCountedViews = asNumber(
    summaryObj.totalCountedViews ??
      summaryObj.totalViews ??
      summaryObj.views ??
      summaryObj.total_views,
    0,
  );
  const totalRawViews = asNumber(
    summaryObj.totalRawViews ?? summaryObj.rawViews,
    totalCountedViews,
  );
  const totalDownloads = asNumber(
    summaryObj.totalDownloads ?? summaryObj.downloads ?? summaryObj.total_downloads,
    0,
  );
  const uniqueDownloaders = asNumber(
    summaryObj.uniqueDownloaders ?? summaryObj.unique_downloaders,
    0,
  );
  const averageViewsPerVisitor = asNumber(
    summaryObj.averageViewsPerVisitor,
    uniqueVisitors > 0 ? Math.round((totalCountedViews / uniqueVisitors) * 10) / 10 : 0,
  );

  const mapRanked = (arr: unknown): RankedContentStat[] => {
    if (!Array.isArray(arr)) return [];
    return arr.map((entry, idx) => {
      const rec = asRecord(entry);
      return {
        contentId: asNumber(rec.contentId ?? rec.id, idx + 1),
        title: asString(rec.title),
        slug: asString(rec.slug, String(rec.contentId ?? rec.id ?? idx + 1)),
        format: normalizeContentFormat(rec.format),
        status: normalizeContentStatus(rec.status ?? ContentStatus.Published),
        count: asNumber(rec.count ?? rec.viewCount ?? rec.downloadCount ?? rec.views ?? rec.downloads, 0),
        uniqueUsers: asNumber(rec.uniqueUsers ?? rec.unique_users, 0),
      };
    });
  };

  const mapPeriodRows = (arr: unknown): PeriodStatRow[] => {
    if (!Array.isArray(arr)) return [];
    return arr.map((entry) => {
      const rec = asRecord(entry);
      const key = asString(rec.periodKey ?? rec.date ?? rec.day);
      return {
        periodKey: key,
        periodStartIso: asIsoDate(rec.periodStartIso ?? rec.date, `${key}T00:00:00.000Z`),
        periodEndIso: asIsoDate(rec.periodEndIso ?? rec.date, `${key}T23:59:59.999Z`),
        countedViews: asNumber(rec.countedViews ?? rec.views, 0),
        uniqueVisitors: asNumber(rec.uniqueVisitors ?? rec.visitors, 0),
        downloads: asNumber(rec.downloads, 0),
      };
    });
  };

  const integrityObj = asRecord(root.integrity);

  return {
    appliedPreset: preset,
    fromIso,
    toIso,
    summary: {
      uniqueVisitors,
      totalCountedViews,
      totalRawViews,
      averageViewsPerVisitor,
      totalDownloads,
      uniqueDownloaders,
    },
    topViewedContents: mapRanked(root.topViewedContents ?? root.topViewed ?? root.topContents),
    topDownloadedContents: mapRanked(root.topDownloadedContents ?? root.topDownloaded),
    dailyStats: mapPeriodRows(root.dailyStats ?? root.daily),
    weeklyStats: mapPeriodRows(root.weeklyStats ?? root.weekly),
    integrity: {
      totalViewEvents: asNumber(integrityObj.totalViewEvents, totalRawViews),
      viewEventsWithAgeGroup: asNumber(integrityObj.viewEventsWithAgeGroup, totalRawViews),
      viewEventsWithPrimaryTopic: asNumber(integrityObj.viewEventsWithPrimaryTopic, totalRawViews),
      totalDownloadEvents: asNumber(integrityObj.totalDownloadEvents, totalDownloads),
      downloadEventsWithAgeGroup: asNumber(integrityObj.downloadEventsWithAgeGroup, totalDownloads),
    },
  };
}
