import type { IAdminRepository } from '../../core/abstractions/adminRepository';
import type { IClock } from '../../core/abstractions/IClock';
import type {
  FileReadRangeResult,
  IFileStorage,
} from '../../core/abstractions/fileStorage';
import type { ILogger } from '../../core/abstractions/ILogger';
import type {
  FileCategory,
  FileSaveRequest,
  StoredFileMetadata,
} from '../../core/domain/storage';
import {
  FileUploadService,
  type OpenPublicMediaResult,
} from '../../core/services/fileUploadService';
import {
  ApiHttpError,
  HttpApiClient,
  isAllowedHttpOrHttpsUrl,
} from './httpApiClient';
import { asRecord, asString } from './apiMappers';

interface CachedMediaEntry {
  bytes: Uint8Array;
  metadata: StoredFileMetadata;
}

function inferExtension(fileNameOrKey: string, mimeType: string): string {
  const clean = fileNameOrKey.split('?')[0].split('#')[0];
  const lastDot = clean.lastIndexOf('.');
  if (lastDot !== -1 && lastDot < clean.length - 1) {
    const ext = clean.slice(lastDot + 1).toLowerCase();
    if (/^[a-z0-9]{1,8}$/.test(ext)) {
      return ext;
    }
  }
  const lowerMime = (mimeType || '').toLowerCase();
  if (lowerMime.includes('jpeg')) return 'jpg';
  if (lowerMime.includes('png')) return 'png';
  if (lowerMime.includes('webp')) return 'webp';
  if (lowerMime.includes('pdf')) return 'pdf';
  if (lowerMime.includes('mp4')) return 'mp4';
  if (lowerMime.includes('webm')) return 'webm';
  if (lowerMime.includes('quicktime')) return 'mov';
  if (lowerMime.includes('matroska')) return 'mkv';
  if (lowerMime.includes('msvideo') || lowerMime.includes('avi')) return 'avi';
  if (lowerMime.includes('mpeg')) return 'mp3';
  return 'bin';
}

function inferCategory(mimeType: string, extension: string): FileCategory {
  const mime = (mimeType || '').toLowerCase();
  const ext = extension.toLowerCase();
  if (mime.startsWith('image/') || ['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext)) {
    return 'image';
  }
  if (mime.startsWith('video/') || ['mp4', 'webm', 'mov', 'mkv', 'avi'].includes(ext)) {
    return 'video';
  }
  if (mime.startsWith('audio/') || ['mp3', 'ogg', 'wav', 'm4a'].includes(ext)) {
    return 'audio';
  }
  return 'document';
}

function resolveUploadFolder(request: FileSaveRequest): string {
  const ext = inferExtension(request.originalFileName, request.contentType);
  const category = inferCategory(request.contentType, ext);
  if (request.visibility === 'public' && category === 'image') {
    return 'thumbnails';
  }
  if (category === 'video' || category === 'audio') {
    return 'media';
  }
  return 'documents';
}

function isSafeRemoteOrKey(key: string): boolean {
  if (!key || key.includes('..') || key.includes('\\') || /[\x00-\x1f]/.test(key)) {
    return false;
  }
  return true;
}

export interface ApiFileStorageDependencies {
  apiClient: HttpApiClient;
  clock: IClock;
  fallbackLocalStorage?: IFileStorage;
  s3PublicBaseUrl?: string;
}

/**
 * Cloud S3 file storage adapter backed by:
 * 1) POST /api/contents/upload-url -> { storageKey, uploadUrl }
 * 2) Direct HTTP PUT to uploadUrl (without Authorization header)
 * Maintains a local in-memory preview cache for newly uploaded thumbnails/media.
 */
export class ApiFileStorage implements IFileStorage {
  private readonly apiClient: HttpApiClient;
  private readonly clock: IClock;
  private readonly fallbackLocalStorage?: IFileStorage;
  private readonly s3PublicBaseUrl?: string;
  private readonly memoryCache = new Map<string, CachedMediaEntry>();

  constructor(deps: ApiFileStorageDependencies) {
    this.apiClient = deps.apiClient;
    this.clock = deps.clock;
    this.fallbackLocalStorage = deps.fallbackLocalStorage;
    this.s3PublicBaseUrl = deps.s3PublicBaseUrl?.trim().replace(/\/+$/, '') || undefined;
  }

  public resolvePublicUrl(storageKey: string): string | null {
    const trimmed = (storageKey ?? '').trim();
    if (!trimmed) {
      return null;
    }
    if (isAllowedHttpOrHttpsUrl(trimmed)) {
      return trimmed;
    }
    if (this.s3PublicBaseUrl) {
      const cleanKey = trimmed.replace(/^\/+/, '');
      return `${this.s3PublicBaseUrl}/${cleanKey}`;
    }
    return null;
  }

  public async saveAsync(request: FileSaveRequest): Promise<StoredFileMetadata> {
    const folder = resolveUploadFolder(request);
    const mimeType = request.contentType || 'application/octet-stream';
    const fileName = (request.originalFileName || 'upload.bin').trim();

    const totalBytes = request.bytes.byteLength;
    request.onProgress?.(5, 0, totalBytes);

    const uploadTicket = await this.apiClient.post<unknown>('/contents/upload-url', {
      folder,
      fileName,
      mimeType,
    });

    const ticketObj = asRecord(uploadTicket);
    const storageKey = asString(ticketObj.storageKey ?? ticketObj.storage_key).trim();
    const uploadUrl = asString(ticketObj.uploadUrl ?? ticketObj.upload_url).trim();

    if (!storageKey || !uploadUrl) {
      throw new ApiHttpError(
        500,
        'پاسخ سرور برای دریافت لینک آپلود ابری ناقص است.',
        uploadTicket,
      );
    }

    request.onProgress?.(10, 0, totalBytes);

    await this.apiClient.uploadToPresignedUrl(uploadUrl, request.bytes, mimeType, {
      onProgress: (xhrPct, loaded, total) => {
        const mappedPct = Math.min(98, 10 + Math.round((xhrPct / 100) * 88));
        request.onProgress?.(mappedPct, loaded, total);
      },
    });

    request.onProgress?.(100, totalBytes, totalBytes);

    const extension = inferExtension(fileName, mimeType);
    const category = inferCategory(mimeType, extension);
    const metadata: StoredFileMetadata = {
      storageKey,
      visibility: request.visibility,
      category,
      originalFileName: fileName,
      mimeType,
      extension,
      sizeBytes: request.bytes.byteLength,
      createdAt: this.clock.nowUtcIso(),
      uploadedById: request.uploadedById ?? null,
    };

    const bytesCopy = new Uint8Array(request.bytes.byteLength);
    bytesCopy.set(request.bytes);
    this.memoryCache.set(storageKey, { bytes: bytesCopy, metadata });

    return metadata;
  }

  public async openReadAsync(
    storageKey: string,
  ): Promise<{ bytes: Uint8Array; metadata: StoredFileMetadata } | null> {
    const trimmed = (storageKey ?? '').trim();
    if (!trimmed) {
      return null;
    }

    const cached = this.memoryCache.get(trimmed);
    if (cached) {
      return {
        bytes: cached.bytes,
        metadata: cached.metadata,
      };
    }

    if (this.fallbackLocalStorage) {
      const local = await this.fallbackLocalStorage.openReadAsync(trimmed);
      if (local) {
        return local;
      }
    }

    const remoteUrl = this.resolvePublicUrl(trimmed);
    if (remoteUrl) {
      const fetched = await this.apiClient.fetchBinaryFromUrl(remoteUrl);
      if (fetched) {
        const extension = inferExtension(trimmed, fetched.mimeType);
        const category = inferCategory(fetched.mimeType, extension);
        const metadata: StoredFileMetadata = {
          storageKey: trimmed,
          visibility: trimmed.startsWith('private/') ? 'private' : 'public',
          category,
          originalFileName: trimmed.split('/').pop() || trimmed,
          mimeType: fetched.mimeType,
          extension,
          sizeBytes: fetched.bytes.byteLength,
          createdAt: this.clock.nowUtcIso(),
          uploadedById: null,
        };
        this.memoryCache.set(trimmed, { bytes: fetched.bytes, metadata });
        return { bytes: fetched.bytes, metadata };
      }
    }

    return null;
  }

  public async openReadRangeAsync(
    storageKey: string,
    startByte: number,
    endByte: number,
  ): Promise<FileReadRangeResult | null> {
    const opened = await this.openReadAsync(storageKey);
    if (!opened) {
      return null;
    }
    const totalBytes = opened.bytes.byteLength;
    const safeStart = Math.max(0, Math.min(startByte, Math.max(0, totalBytes - 1)));
    const safeEnd = Math.max(safeStart, Math.min(endByte, Math.max(0, totalBytes - 1)));
    const chunk =
      totalBytes === 0
        ? new Uint8Array(0)
        : opened.bytes.slice(safeStart, safeEnd + 1);

    return {
      chunk,
      totalBytes,
      startByte: safeStart,
      endByte: safeEnd,
      mimeType: opened.metadata.mimeType,
    };
  }

  public async getMetadataAsync(storageKey: string): Promise<StoredFileMetadata | null> {
    const cached = this.memoryCache.get(storageKey);
    if (cached) {
      return cached.metadata;
    }
    if (this.fallbackLocalStorage) {
      return this.fallbackLocalStorage.getMetadataAsync(storageKey);
    }
    return null;
  }

  public async deleteAsync(storageKey: string): Promise<void> {
    this.memoryCache.delete(storageKey);
    if (this.fallbackLocalStorage) {
      await this.fallbackLocalStorage.deleteAsync(storageKey);
    }
  }

  public async existsAsync(storageKey: string): Promise<boolean> {
    if (!storageKey || storageKey.trim().length === 0) {
      return false;
    }
    if (this.memoryCache.has(storageKey)) {
      return true;
    }
    if (this.fallbackLocalStorage) {
      const localExists = await this.fallbackLocalStorage.existsAsync(storageKey);
      if (localExists) {
        return true;
      }
    }
    // For cloud S3 keys saved on the backend, treat valid non-empty keys as existing remotely
    return isSafeRemoteOrKey(storageKey);
  }

  public async listAllMetadataAsync(): Promise<StoredFileMetadata[]> {
    const cached = Array.from(this.memoryCache.values()).map((entry) => entry.metadata);
    const local = this.fallbackLocalStorage
      ? await this.fallbackLocalStorage.listAllMetadataAsync()
      : [];
    const seen = new Set(cached.map((m) => m.storageKey));
    return [...cached, ...local.filter((m) => !seen.has(m.storageKey))];
  }
}

/**
 * Extends FileUploadService so public thumbnails/avatars with S3 keys (e.g. `thumbnails/...`
 * or full `https://` URLs returned by Liara) load smoothly while keeping `private/` blocked.
 */
export class ApiFileUploadServiceAdapter extends FileUploadService {
  private readonly apiStorage: ApiFileStorage;
  private readonly apiLogger: ILogger;

  constructor(
    fileStorage: ApiFileStorage,
    adminRepository: IAdminRepository,
    policyService: ConstructorParameters<typeof FileUploadService>[2],
    logger: ILogger,
  ) {
    super(fileStorage, adminRepository, policyService, logger);
    this.apiStorage = fileStorage;
    this.apiLogger = logger;
  }

  public override async openPublicMediaAsync(
    rawStorageKey: string,
  ): Promise<OpenPublicMediaResult> {
    const trimmed = (rawStorageKey ?? '').trim();
    if (!trimmed) {
      return {
        ok: false,
        statusCode: 404,
        errorCode: 'NOT_FOUND',
        messageKey: 'media.public.notFound',
      };
    }

    // Preserve standard local `public/` validation via super when prefixed with `public/`
    if (trimmed.startsWith('public/')) {
      return super.openPublicMediaAsync(trimmed);
    }

    // Strictly block private vault keys and unsafe path traversal
    if (
      trimmed.startsWith('private/') ||
      !isSafeRemoteOrKey(trimmed)
    ) {
      this.apiLogger.warn('PUBLIC_MEDIA_ACCESS_DENIED', {
        storageKey: trimmed,
        reason: 'PRIVATE_OR_UNSAFE_KEY',
      });
      return {
        ok: false,
        statusCode: 403,
        errorCode: 'ACCESS_DENIED',
        messageKey: 'media.public.denied',
      };
    }

    const fileResult = await this.apiStorage.openReadAsync(trimmed);
    if (!fileResult) {
      return {
        ok: false,
        statusCode: 404,
        errorCode: 'NOT_FOUND',
        messageKey: 'media.public.notFound',
      };
    }

    if (fileResult.metadata.category !== 'image') {
      return {
        ok: false,
        statusCode: 403,
        errorCode: 'ACCESS_DENIED',
        messageKey: 'media.public.denied',
      };
    }

    return {
      ok: true,
      statusCode: 200,
      bytes: fileResult.bytes,
      metadata: fileResult.metadata,
    };
  }
}
