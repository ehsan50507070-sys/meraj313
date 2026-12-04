import {
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileUp,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { useRef, useState, type ChangeEvent } from 'react';
import {
  ContentFileKind,
  FileStorageType,
  type ContentFormat,
} from '../../../core/domain/content';
import { CONTENT_SUMMARY_MAX_LENGTH } from '../../../core/services/contentPublishValidator';
import type {
  SaveContentFileInput,
  SaveContentSourceInput,
} from '../../../core/services/contentManagementService';
import {
  buildBackupFileName,
  buildFullBackupWorkbook,
  buildSampleTemplateWorkbook,
  downloadWorkbookAsXlsx,
  parseExcelBackupBuffer,
  SAMPLE_TEMPLATE_FILE_NAME,
  type ExcelBackupPreviewResult,
  type ExcelCategoryRow,
  type ExcelContentRow,
} from '../../../core/services/excelBackupEngine';
import {
  matchBestCategoryTopic,
  normalizePersianComparable,
} from '../../../core/services/geminiSmartPasteParser';
import { generateSlug } from '../../../core/services/slugService';
import { envConfig } from '../../../infrastructure/config/envConfig';
import { useAuth } from '../../auth/AuthContext';
import { Alert, Button } from '../../components/ui';
import { toPersianDigits } from '../../resources/formatters';
import { t } from '../../resources/i18n';
import { appContainer } from '../../services/appContainer';

interface AdminExcelBackupPanelProps {
  onImportCompleted?: () => Promise<void> | void;
}

function inferMimeTypeForFormat(format: ContentFormat): string {
  switch (format) {
    case 'Video':
    case 'Film':
      return 'video/mp4';
    case 'Audio':
      return 'audio/mpeg';
    case 'Image':
      return 'image/jpeg';
    case 'Pdf':
    case 'Book':
      return 'application/pdf';
    case 'Presentation':
      return 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
    case 'Article':
    default:
      return 'text/html';
  }
}

function extractFileName(fileUrl: string, storageKey: string, fallbackSlug: string): string {
  const candidate = storageKey || fileUrl;
  if (candidate) {
    const cleaned = candidate.split('?')[0].split('#')[0];
    const lastSeg = cleaned.split('/').filter(Boolean).pop();
    if (lastSeg && lastSeg.length <= 160) {
      return lastSeg;
    }
  }
  return `${fallbackSlug || 'rassam-media'}.bin`;
}

function resolvePublicFileUrl(
  externalUrl: string | null,
  storageKey: string | null,
  storageType: FileStorageType,
): string {
  if (externalUrl && externalUrl.trim()) {
    return externalUrl.trim();
  }
  if (storageType === FileStorageType.S3 && storageKey && envConfig.s3PublicBaseUrl) {
    const base = envConfig.s3PublicBaseUrl.replace(/\/+$/, '');
    const key = storageKey.replace(/^\/+/, '');
    return `${base}/${key}`;
  }
  return '';
}

export function AdminExcelBackupPanel({ onImportCompleted }: AdminExcelBackupPanelProps) {
  const { currentUser } = useAuth();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [isExporting, setIsExporting] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<{
    done: number;
    total: number;
    percent: number;
  } | null>(null);
  const [preview, setPreview] = useState<ExcelBackupPreviewResult | null>(null);
  const [selectedFileName, setSelectedFileName] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    variant: 'success' | 'error' | 'warning';
    message: string;
  } | null>(null);

  const handleExportFullExcel = async () => {
    setIsExporting(true);
    setFeedback(null);
    try {
      const [
        topics,
        tags,
        ageGroups,
        items,
        allSources,
        allFiles,
        contentTopics,
        contentTags,
        contentAgeGroups,
      ] = await Promise.all([
        appContainer.taxonomyRepository.getAllTopics(),
        appContainer.taxonomyRepository.getAllTags(),
        appContainer.taxonomyRepository.getAllAgeGroups(),
        appContainer.contentRepository.getAllContentItems(),
        appContainer.contentRepository.getAllSources(),
        appContainer.contentRepository.getAllFiles(),
        appContainer.contentRepository.getAllContentTopics(),
        appContainer.contentRepository.getAllContentTags(),
        appContainer.contentRepository.getAllContentAgeGroups(),
      ]);

      const topicById = new Map(topics.map((topic) => [topic.id, topic]));
      const tagById = new Map(tags.map((tag) => [tag.id, tag]));
      const ageById = new Map(ageGroups.map((age) => [age.id, age]));

      const sortedTopics = [...topics].sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
      const categoryRows: ExcelCategoryRow[] = sortedTopics.map((topic) => ({
        id: topic.id,
        name: topic.name,
        slug: topic.slug,
        description: '',
        order: topic.sortOrder,
      }));

      const sortedItems = [...items].sort((a, b) => a.id - b.id);
      const contentRows: ExcelContentRow[] = sortedItems.map((item) => {
        const linkedTopicIds = contentTopics
          .filter((ct) => ct.contentId === item.id)
          .map((ct) => ct.topicId);
        const primaryTopic =
          linkedTopicIds.length > 0 ? topicById.get(linkedTopicIds[0]) : undefined;

        const linkedAgeIds = contentAgeGroups
          .filter((ca) => ca.contentId === item.id)
          .map((ca) => ca.ageGroupId);
        const primaryAge = linkedAgeIds.length > 0 ? ageById.get(linkedAgeIds[0]) : undefined;

        const itemSources = allSources
          .filter((src) => src.contentId === item.id)
          .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
        const primarySource = itemSources[0]?.title ?? '';

        const itemTagNames = contentTags
          .filter((ct) => ct.contentId === item.id)
          .map((ct) => tagById.get(ct.tagId)?.name)
          .filter((name): name is string => Boolean(name));

        const itemFiles = allFiles
          .filter((f) => f.contentId === item.id)
          .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
        const mainFile =
          itemFiles.find((f) => f.kind === ContentFileKind.Main) ?? itemFiles[0];

        return {
          id: item.id,
          title: item.title,
          description: item.summary || item.body || '',
          category: primaryTopic?.name ?? '',
          ageGroup: primaryAge?.key ?? '',
          mediaType: item.format,
          source: primarySource,
          tags: itemTagNames.join('، '),
          fileUrl: mainFile
            ? resolvePublicFileUrl(
                mainFile.externalUrl,
                mainFile.storageKey,
                mainFile.storageType,
              )
            : '',
          storageKey: mainFile?.storageKey ?? '',
          createdAt: item.createdAt,
        };
      });

      const wb = buildFullBackupWorkbook(categoryRows, contentRows);
      const fileName = buildBackupFileName();
      downloadWorkbookAsXlsx(wb, fileName);

      setFeedback({
        variant: 'success',
        message: t('admin.backup.excel.exportSuccess', {
          fileName,
          contents: toPersianDigits(contentRows.length),
          categories: toPersianDigits(categoryRows.length),
        }),
      });
    } catch {
      setFeedback({
        variant: 'error',
        message: t('admin.backup.excel.parseError'),
      });
    } finally {
      setIsExporting(false);
    }
  };

  const handleDownloadSampleTemplate = () => {
    setFeedback(null);
    const wb = buildSampleTemplateWorkbook();
    downloadWorkbookAsXlsx(wb, SAMPLE_TEMPLATE_FILE_NAME);
    setFeedback({
      variant: 'success',
      message: t('admin.backup.excel.templateSuccess'),
    });
  };

  const handleSelectImportFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setFeedback(null);
    setPreview(null);
    setSelectedFileName(file.name);

    try {
      const [buffer, existingTopics, existingContents] = await Promise.all([
        file.arrayBuffer(),
        appContainer.taxonomyRepository.getAllTopics(),
        appContainer.contentRepository.getAllContentItems(),
      ]);

      const parsed = parseExcelBackupBuffer(buffer, existingTopics, existingContents);
      if (!parsed.ok) {
        setSelectedFileName(null);
        setFeedback({
          variant: 'error',
          message: t('admin.backup.excel.parseError'),
        });
        return;
      }

      setPreview(parsed);
    } catch {
      setSelectedFileName(null);
      setFeedback({
        variant: 'error',
        message: t('admin.backup.excel.parseError'),
      });
    }
  };

  const handleConfirmExcelImport = async () => {
    if (!preview || !currentUser) return;

    const validCategories = preview.categories.filter((c) => Boolean(c.name.trim()));
    const validContents = preview.contents.filter((c) => Boolean(c.title.trim()));
    const totalSteps = Math.max(1, validCategories.length + validContents.length);

    setIsImporting(true);
    setFeedback(null);
    setImportProgress({ done: 0, total: totalSteps, percent: 0 });

    let completedSteps = 0;
    let processedCategories = 0;
    let createdContents = 0;
    let updatedContents = 0;

    const advanceProgress = () => {
      completedSteps += 1;
      const percent = Math.min(100, Math.round((completedSteps / totalSteps) * 100));
      setImportProgress({ done: completedSteps, total: totalSteps, percent });
    };

    try {
      // Phase 1: Restore Categories first so all Content category references resolve cleanly
      for (const cat of validCategories) {
        const slugValue = cat.slug.trim() || generateSlug(cat.name);
        if (cat.matchedExistingId !== null) {
          const existingTopic = await appContainer.taxonomyRepository.getTopicById(
            cat.matchedExistingId,
          );
          if (existingTopic) {
            const res = await appContainer.taxonomyService.updateTopicAsync(
              currentUser,
              existingTopic.id,
              {
                parentId: existingTopic.parentId,
                name: cat.name.trim(),
                slug: slugValue || existingTopic.slug,
                icon: existingTopic.icon,
                sortOrder: cat.order,
                isActive: existingTopic.isActive,
              },
            );
            if (!res.ok) {
              await appContainer.taxonomyRepository.updateTopic({
                ...existingTopic,
                name: cat.name.trim(),
                slug: slugValue || existingTopic.slug,
                sortOrder: cat.order,
              });
            }
            processedCategories += 1;
          }
        } else {
          const res = await appContainer.taxonomyService.createTopicAsync(currentUser, {
            parentId: null,
            name: cat.name.trim(),
            slug: slugValue,
            icon: null,
            sortOrder: cat.order,
            isActive: true,
          });
          if (!res.ok) {
            await appContainer.taxonomyRepository.createTopic({
              parentId: null,
              name: cat.name.trim(),
              slug: slugValue || `topic-${Date.now()}-${processedCategories}`,
              icon: null,
              sortOrder: cat.order,
              isActive: true,
            });
          }
          processedCategories += 1;
        }
        advanceProgress();
      }

      // Reload taxonomy after Phase 1
      const [allTopics, initialTags, allAgeGroups] = await Promise.all([
        appContainer.taxonomyRepository.getAllTopics(),
        appContainer.taxonomyRepository.getAllTags(),
        appContainer.taxonomyRepository.getAllAgeGroups(),
      ]);
      const workingTags = [...initialTags];

      // Phase 2: Upsert Contents (matching by id or title, preserving existing attached files)
      for (const row of validContents) {
        const matchedTopic = row.category
          ? matchBestCategoryTopic(row.category, allTopics)?.topic ?? null
          : null;

        const resolvedTagIds: number[] = [];
        for (const tagName of row.tags) {
          const norm = normalizePersianComparable(tagName);
          if (!norm) continue;
          const existingTag = workingTags.find(
            (tg) =>
              normalizePersianComparable(tg.name) === norm ||
              normalizePersianComparable(tg.slug) === norm,
          );
          if (existingTag) {
            resolvedTagIds.push(existingTag.id);
          } else {
            const createTagRes = await appContainer.taxonomyService.createTagAsync(currentUser, {
              name: tagName,
            });
            if (createTagRes.ok && createTagRes.data) {
              workingTags.push(createTagRes.data);
              resolvedTagIds.push(createTagRes.data.id);
            }
          }
        }

        const matchedAge = row.ageGroup
          ? allAgeGroups.find((g) => g.key === row.ageGroup) ??
            (row.ageGroup === 'teen'
              ? allAgeGroups.find((g) => g.key === 'youth')
              : undefined)
          : undefined;

        const summaryText =
          row.description.length > CONTENT_SUMMARY_MAX_LENGTH
            ? `${row.description.slice(0, CONTENT_SUMMARY_MAX_LENGTH - 1).trimEnd()}…`
            : row.description || row.title;

        const existingItem =
          row.matchedExistingId !== null
            ? await appContainer.contentRepository.getContentItemById(row.matchedExistingId)
            : null;

        if (existingItem) {
          // Preserve existing files, extra sources, persons, and metadata cleanly
          const [
            existingFiles,
            existingSources,
            existingTopicIds,
            existingTagIds,
            existingPersonIds,
            existingAgeGroupIds,
          ] = await Promise.all([
            appContainer.contentRepository.getFilesByContentId(existingItem.id),
            appContainer.contentRepository.getSourcesByContentId(existingItem.id),
            appContainer.contentRepository.getTopicIdsByContentId(existingItem.id),
            appContainer.contentRepository.getTagIdsByContentId(existingItem.id),
            appContainer.contentRepository.getPersonIdsByContentId(existingItem.id),
            appContainer.contentRepository.getAgeGroupIdsByContentId(existingItem.id),
          ]);

          const preservedFiles: SaveContentFileInput[] = existingFiles.map((f) => ({
            kind: f.kind,
            storageType: f.storageType,
            storageKey: f.storageKey,
            externalUrl: f.externalUrl,
            originalFileName: f.originalFileName,
            mimeType: f.mimeType,
            sizeBytes: f.sizeBytes,
            isDownloadable: f.isDownloadable,
            sortOrder: f.sortOrder,
          }));

          // Only attach a file link if no files currently exist and row provides a valid URL
          if (preservedFiles.length === 0 && /^https?:\/\//i.test(row.fileUrl)) {
            preservedFiles.push({
              kind: ContentFileKind.Main,
              storageType: FileStorageType.External,
              storageKey: row.storageKey || null,
              externalUrl: row.fileUrl,
              originalFileName: extractFileName(row.fileUrl, row.storageKey, existingItem.slug),
              mimeType: inferMimeTypeForFormat(row.mediaType),
              sizeBytes: null,
              isDownloadable: true,
              sortOrder: 1,
            });
          }

          const mergedSources: SaveContentSourceInput[] = existingSources.map((s) => ({
            title: s.title,
            url: s.url ?? '',
            note: s.note ?? '',
            sortOrder: s.sortOrder,
          }));
          if (row.source.trim()) {
            if (mergedSources.length > 0) {
              mergedSources[0] = { ...mergedSources[0], title: row.source.trim() };
            } else {
              mergedSources.push({ title: row.source.trim(), url: '', note: '', sortOrder: 1 });
            }
          }

          const mergedTopicIds = matchedTopic
            ? [matchedTopic.id, ...existingTopicIds.filter((id) => id !== matchedTopic.id)]
            : existingTopicIds;
          const mergedTagIds =
            resolvedTagIds.length > 0
              ? Array.from(new Set([...existingTagIds, ...resolvedTagIds]))
              : existingTagIds;
          const mergedAgeGroupIds = matchedAge ? [matchedAge.id] : existingAgeGroupIds;

          const updateRes = await appContainer.contentManagementService.saveDraft(
            currentUser,
            {
              id: existingItem.id,
              title: row.title.trim(),
              slug: existingItem.slug,
              summary: summaryText,
              body: row.description || existingItem.body,
              format: row.mediaType,
              impactLevelId: existingItem.impactLevelId,
              readWatchMinutes: existingItem.readWatchMinutes,
              thumbnailKey: existingItem.thumbnailKey,
              isFeatured: existingItem.isFeatured,
              languageCode: existingItem.languageCode === 'en' ? 'en' : 'fa',
              sources: mergedSources,
              files: preservedFiles,
              topicIds: mergedTopicIds,
              tagIds: mergedTagIds,
              personIds: existingPersonIds,
              ageGroupIds: mergedAgeGroupIds,
            },
          );
          if (updateRes.ok) {
            updatedContents += 1;
          }
        } else {
          const slugValue = generateSlug(row.title);
          const initialFiles: SaveContentFileInput[] = [];
          if (/^https?:\/\//i.test(row.fileUrl)) {
            initialFiles.push({
              kind: ContentFileKind.Main,
              storageType: FileStorageType.External,
              storageKey: row.storageKey || null,
              externalUrl: row.fileUrl,
              originalFileName: extractFileName(row.fileUrl, row.storageKey, slugValue),
              mimeType: inferMimeTypeForFormat(row.mediaType),
              sizeBytes: null,
              isDownloadable: true,
              sortOrder: 1,
            });
          } else if (row.storageKey.trim()) {
            initialFiles.push({
              kind: ContentFileKind.Main,
              storageType: FileStorageType.S3,
              storageKey: row.storageKey.trim(),
              externalUrl: null,
              originalFileName: extractFileName('', row.storageKey.trim(), slugValue),
              mimeType: inferMimeTypeForFormat(row.mediaType),
              sizeBytes: null,
              isDownloadable: true,
              sortOrder: 1,
            });
          }

          const initialSources: SaveContentSourceInput[] = row.source.trim()
            ? [{ title: row.source.trim(), url: '', note: '', sortOrder: 1 }]
            : [];

          const createRes = await appContainer.contentManagementService.saveDraft(
            currentUser,
            {
              title: row.title.trim(),
              slug: slugValue,
              summary: summaryText,
              body: row.description || null,
              format: row.mediaType,
              impactLevelId: null,
              readWatchMinutes: null,
              thumbnailKey: null,
              isFeatured: false,
              languageCode: 'fa',
              sources: initialSources,
              files: initialFiles,
              topicIds: matchedTopic ? [matchedTopic.id] : [],
              tagIds: resolvedTagIds,
              personIds: [],
              ageGroupIds: matchedAge ? [matchedAge.id] : [],
            },
          );
          if (createRes.ok) {
            createdContents += 1;
          }
        }

        advanceProgress();
      }

      setPreview(null);
      setSelectedFileName(null);
      setFeedback({
        variant: 'success',
        message: t('admin.backup.excel.importSuccess', {
          categories: toPersianDigits(processedCategories),
          contents: toPersianDigits(createdContents + updatedContents),
          updated: toPersianDigits(updatedContents),
          created: toPersianDigits(createdContents),
        }),
      });
      await onImportCompleted?.();
    } catch {
      setFeedback({
        variant: 'error',
        message: t('admin.backup.excel.parseError'),
      });
    } finally {
      setIsImporting(false);
    }
  };

  return (
    <section className="bg-[var(--color-surface)] border border-[var(--color-border-strong)] rounded-[var(--radius-card)] shadow-[var(--shadow-card)] p-5 sm:p-6 space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-4 border-b border-[var(--color-border)]">
        <div className="space-y-1.5 min-w-0">
          <div className="flex items-center gap-2">
            <FileSpreadsheet
              className="w-5 h-5 text-[var(--color-primary)] shrink-0"
              aria-hidden="true"
            />
            <h2 className="text-base sm:text-lg font-bold text-[var(--color-text)]">
              {t('admin.backup.excel.sectionTitle')}
            </h2>
          </div>
          <p className="text-xs sm:text-sm text-[var(--color-muted)] leading-relaxed">
            {t('admin.backup.excel.sectionSubtitle')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <Button
            variant="primary"
            disabled={isExporting || isImporting}
            onClick={() => void handleExportFullExcel()}
            startIcon={<Download className="w-4 h-4" />}
          >
            {isExporting
              ? t('admin.backup.excel.exportingButton')
              : t('admin.backup.excel.exportButton')}
          </Button>
          <Button
            variant="outline"
            disabled={isExporting || isImporting}
            onClick={handleDownloadSampleTemplate}
            startIcon={<Sparkles className="w-4 h-4" />}
          >
            {t('admin.backup.excel.templateButton')}
          </Button>
        </div>
      </div>

      {feedback && (
        <Alert
          variant={feedback.variant}
          message={feedback.message}
          onDismiss={() => setFeedback(null)}
        />
      )}

      {/* Smart Excel Import Box */}
      <div className="rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-surface-alt)] p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <h3 className="text-sm sm:text-base font-semibold text-[var(--color-text)]">
              {t('admin.backup.excel.importTitle')}
            </h3>
            <p className="text-xs text-[var(--color-muted)] leading-relaxed">
              {t('admin.backup.excel.importDesc')}
            </p>
          </div>

          <div className="shrink-0">
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
              className="hidden"
              onChange={(e) => void handleSelectImportFile(e)}
            />
            <Button
              variant="secondary"
              disabled={isImporting}
              onClick={() => fileInputRef.current?.click()}
              startIcon={<FileUp className="w-4 h-4" />}
            >
              {t('admin.backup.excel.selectFileButton')}
            </Button>
          </div>
        </div>

        {/* Live Import Progress Bar */}
        {isImporting && importProgress && (
          <div className="space-y-1.5 pt-1" role="status" aria-live="polite">
            <div className="flex items-center justify-between text-xs font-semibold text-[var(--color-text)] tabular-nums-strict">
              <span>
                {t('admin.backup.excel.importingStatus', {
                  percent: toPersianDigits(importProgress.percent),
                  done: toPersianDigits(importProgress.done),
                  total: toPersianDigits(importProgress.total),
                })}
              </span>
              <span>{toPersianDigits(importProgress.percent)}٪</span>
            </div>
            <div className="h-2.5 w-full rounded-full bg-[var(--color-border)] overflow-hidden">
              <div
                className="h-full bg-[var(--color-primary)] transition-[width] duration-200"
                style={{ width: `${importProgress.percent}%` }}
              />
            </div>
          </div>
        )}

        {/* Validation Preview Table */}
        {preview && !isImporting && (
          <div className="rounded-[var(--radius-control)] border border-[var(--color-border-strong)] bg-[var(--color-surface)] p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[var(--color-border)]">
              <div className="space-y-1 min-w-0">
                <h4 className="text-sm font-bold text-[var(--color-text)]">
                  {t('admin.backup.excel.previewTitle')}
                  {selectedFileName && (
                    <span className="mr-2 text-xs font-mono text-[var(--color-muted)]" dir="ltr">
                      ({selectedFileName})
                    </span>
                  )}
                </h4>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--color-muted)] tabular-nums-strict">
                  <span>
                    {t('admin.backup.excel.categoriesCount', {
                      count: toPersianDigits(preview.summary.totalCategories),
                    })}
                  </span>
                  <span>
                    {t('admin.backup.excel.contentsCount', {
                      count: toPersianDigits(preview.summary.totalContents),
                    })}
                  </span>
                  <span className="text-[var(--color-success-text)] font-semibold">
                    {t('admin.backup.excel.newCount', {
                      count: toPersianDigits(
                        preview.summary.newCategories + preview.summary.newContents,
                      ),
                    })}
                  </span>
                  <span className="text-[var(--color-primary)] font-semibold">
                    {t('admin.backup.excel.updateCount', {
                      count: toPersianDigits(
                        preview.summary.updateCategories + preview.summary.updateContents,
                      ),
                    })}
                  </span>
                  {preview.summary.warningCount > 0 && (
                    <span className="text-[var(--color-warning-text)] font-semibold">
                      {t('admin.backup.excel.warningsCount', {
                        count: toPersianDigits(preview.summary.warningCount),
                      })}
                    </span>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => void handleConfirmExcelImport()}
                  startIcon={<Upload className="w-4 h-4" />}
                >
                  {t('admin.backup.excel.confirmImportButton')}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setPreview(null);
                    setSelectedFileName(null);
                  }}
                  startIcon={<X className="w-4 h-4" />}
                >
                  {t('admin.backup.excel.cancelPreviewButton')}
                </Button>
              </div>
            </div>

            <div className="overflow-x-auto max-h-80 overflow-y-auto">
              <table className="w-full text-right border-collapse text-xs sm:text-sm tabular-nums-strict">
                <thead>
                  <tr className="border-b border-[var(--color-border)] text-[var(--color-muted)]">
                    <th className="py-2 px-2.5 font-semibold whitespace-nowrap">
                      {t('admin.backup.excel.col.action')}
                    </th>
                    <th className="py-2 px-2.5 font-semibold">
                      {t('admin.backup.excel.col.title')}
                    </th>
                    <th className="py-2 px-2.5 font-semibold whitespace-nowrap">
                      {t('admin.backup.excel.col.category')}
                    </th>
                    <th className="py-2 px-2.5 font-semibold whitespace-nowrap">
                      {t('admin.backup.excel.col.ageGroup')}
                    </th>
                    <th className="py-2 px-2.5 font-semibold whitespace-nowrap">
                      {t('admin.backup.excel.col.source')}
                    </th>
                    <th className="py-2 px-2.5 font-semibold whitespace-nowrap">
                      {t('admin.backup.excel.col.status')}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-border)]">
                  {preview.categories.map((cat) => (
                    <tr key={`cat-${cat.rowNumber}`}>
                      <td className="py-2 px-2.5 whitespace-nowrap font-semibold text-[var(--color-primary)]">
                        {cat.action === 'update'
                          ? t('admin.backup.excel.actionUpdate')
                          : t('admin.backup.excel.actionCreate')}
                      </td>
                      <td className="py-2 px-2.5 font-medium text-[var(--color-text)]">
                        {cat.name || '—'}
                      </td>
                      <td className="py-2 px-2.5 text-[var(--color-muted)]">Categories</td>
                      <td className="py-2 px-2.5 text-[var(--color-muted)]">—</td>
                      <td className="py-2 px-2.5 text-[var(--color-muted)] font-mono" dir="ltr">
                        {cat.slug || '—'}
                      </td>
                      <td className="py-2 px-2.5">
                        {cat.warning ? (
                          <span className="text-[var(--color-warning-text)]">{cat.warning}</span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[var(--color-success-text)]">
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span>{t('admin.backup.excel.statusValid')}</span>
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}

                  {preview.contents.map((item) => (
                    <tr key={`cnt-${item.rowNumber}`}>
                      <td className="py-2 px-2.5 whitespace-nowrap font-semibold text-[var(--color-text)]">
                        {item.action === 'update'
                          ? t('admin.backup.excel.actionUpdate')
                          : t('admin.backup.excel.actionCreate')}
                      </td>
                      <td className="py-2 px-2.5 font-medium text-[var(--color-text)] max-w-[240px] truncate">
                        {item.title || '—'}
                      </td>
                      <td className="py-2 px-2.5 text-[var(--color-muted)]">
                        {item.category || '—'}
                      </td>
                      <td className="py-2 px-2.5 text-[var(--color-muted)] font-mono" dir="ltr">
                        {item.ageGroup ?? item.rawAgeGroup ?? '—'}
                      </td>
                      <td className="py-2 px-2.5 text-[var(--color-muted)] max-w-[180px] truncate">
                        {item.source || '—'}
                      </td>
                      <td className="py-2 px-2.5">
                        {item.warning ? (
                          <span className="text-[var(--color-warning-text)]">{item.warning}</span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[var(--color-success-text)]">
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span>{t('admin.backup.excel.statusValid')}</span>
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
