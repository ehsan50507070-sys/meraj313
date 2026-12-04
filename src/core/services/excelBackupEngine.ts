import * as XLSX from 'xlsx';
import type { ContentFormat, ContentItem } from '../domain/content';
import type { Topic } from '../domain/taxonomy';
import {
  normalizeAgeGroupValue,
  normalizeContentFormatValue,
  normalizePersianComparable,
  normalizeTagsList,
  type SmartPasteAgeGroup,
} from './geminiSmartPasteParser';

export const EXCEL_SHEET_NAMES = {
  CONTENTS: 'Contents',
  CATEGORIES: 'Categories',
  SCHEMA: 'System_Schema_Info',
} as const;

export const CONTENTS_HEADERS = [
  'id',
  'title',
  'description',
  'category',
  'ageGroup',
  'mediaType',
  'source',
  'tags',
  'fileUrl',
  'storageKey',
  'createdAt',
] as const;

export const CATEGORIES_HEADERS = [
  'id',
  'name',
  'slug',
  'description',
  'order',
] as const;

export const SCHEMA_HEADERS = [
  'sheet',
  'column',
  'dataType',
  'required',
  'allowedValues',
  'description',
  's3StorageConvention',
] as const;

export const SAMPLE_TEMPLATE_FILE_NAME = 'rassam313-sample-template.xlsx';

export interface ExcelContentRow {
  id: number | string;
  title: string;
  description: string;
  category: string;
  ageGroup: string;
  mediaType: ContentFormat | string;
  source: string;
  tags: string;
  fileUrl: string;
  storageKey: string;
  createdAt: string;
}

export interface ExcelCategoryRow {
  id: number | string;
  name: string;
  slug: string;
  description: string;
  order: number;
}

export interface ExcelSchemaInfoRow {
  sheet: string;
  column: string;
  dataType: string;
  required: string;
  allowedValues: string;
  description: string;
  s3StorageConvention: string;
}

export interface ParsedCategoryPreviewItem {
  rowNumber: number;
  id: number | null;
  name: string;
  slug: string;
  description: string;
  order: number;
  action: 'create' | 'update';
  matchedExistingId: number | null;
  warning: string | null;
}

export interface ParsedContentPreviewItem {
  rowNumber: number;
  id: number | null;
  title: string;
  description: string;
  category: string;
  ageGroup: SmartPasteAgeGroup | null;
  rawAgeGroup: string;
  mediaType: ContentFormat;
  source: string;
  tags: string[];
  fileUrl: string;
  storageKey: string;
  createdAt: string;
  action: 'create' | 'update';
  matchedExistingId: number | null;
  warning: string | null;
}

export interface ExcelBackupPreviewSummary {
  totalCategories: number;
  newCategories: number;
  updateCategories: number;
  totalContents: number;
  newContents: number;
  updateContents: number;
  warningCount: number;
}

export interface ExcelBackupPreviewResult {
  ok: boolean;
  categories: ParsedCategoryPreviewItem[];
  contents: ParsedContentPreviewItem[];
  summary: ExcelBackupPreviewSummary;
  warnings: string[];
}

export function buildBackupFileName(date: Date = new Date()): string {
  const yyyy = String(date.getFullYear());
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `rassam313-backup-${yyyy}-${mm}-${dd}.xlsx`;
}

export function getSystemSchemaInfoRows(): ExcelSchemaInfoRow[] {
  return [
    {
      sheet: EXCEL_SHEET_NAMES.CONTENTS,
      column: 'id',
      dataType: 'integer (optional on create)',
      required: 'خیر (برای به‌روزرسانی توصیه می‌شود)',
      allowedValues: 'عدد صحیح مثبت',
      description: 'شناسه یکتای محتوا؛ در بازیابی ابتدا بر اساس id و سپس عنوان تطبیق داده می‌شود.',
      s3StorageConvention: 'در بازیابی، فایل‌های پیوست‌شده فعلی رکوردهای موجود حفظ می‌شوند.',
    },
    {
      sheet: EXCEL_SHEET_NAMES.CONTENTS,
      column: 'title',
      dataType: 'string (max 200)',
      required: 'بله',
      allowedValues: 'متن فارسی یا انگلیسی',
      description: 'عنوان اصلی محتوا در بانک محتوای استودیو رسام (Rassam313).',
      s3StorageConvention: 'برای تطبیق هوشمند و جلوگیری از ایجاد محتوای تکراری نیز استفاده می‌شود.',
    },
    {
      sheet: EXCEL_SHEET_NAMES.CONTENTS,
      column: 'description',
      dataType: 'string (max 600 summary / full body)',
      required: 'بله',
      allowedValues: 'متن توصیفی کامل',
      description: 'خلاصه و توضیحات محتوا یا کلیپ.',
      s3StorageConvention: '—',
    },
    {
      sheet: EXCEL_SHEET_NAMES.CONTENTS,
      column: 'category',
      dataType: 'string',
      required: 'توصیه می‌شود',
      allowedValues: 'نام یا اسلاگ یکی از ردیف‌های شیت Categories',
      description: 'دسته‌بندی (موضوع) اصلی محتوا.',
      s3StorageConvention: 'در بازیابی ابتدا شیت Categories وارد می‌شود تا ارجاع‌ها معتبر باشند.',
    },
    {
      sheet: EXCEL_SHEET_NAMES.CONTENTS,
      column: 'ageGroup',
      dataType: 'enum string',
      required: 'خیر (خالی = عمومی)',
      allowedValues: 'child | teen | adult (یا کودک | نوجوان | بزرگسال)',
      description: 'رده سنی هدف برای اولویت‌بندی هوشمند و نمایش برچسب پیشنهاد ویژه.',
      s3StorageConvention: '—',
    },
    {
      sheet: EXCEL_SHEET_NAMES.CONTENTS,
      column: 'mediaType',
      dataType: 'enum string',
      required: 'بله',
      allowedValues: 'Video | Audio | Article | Image | Pdf | Presentation | Book | Film',
      description: 'نوع رسانه یا قالب محتوا.',
      s3StorageConvention: 'پشتیبانی تا ۵۰۰ مگابایت برای ویدیوهای MP4/WebM/MOV/MKV.',
    },
    {
      sheet: EXCEL_SHEET_NAMES.CONTENTS,
      column: 'source',
      dataType: 'string (max 300)',
      required: 'توصیه می‌شود',
      allowedValues: 'نام منبع، کتاب، نویسنده یا استودیو',
      description: 'منبع یا مرجع اصلی محتوا (نمایش روی کارت و صفحه جزئیات).',
      s3StorageConvention: '—',
    },
    {
      sheet: EXCEL_SHEET_NAMES.CONTENTS,
      column: 'tags',
      dataType: 'comma-separated string',
      required: 'خیر',
      allowedValues: 'برچسب‌ها جداشده با ویرگول فارسی (،) یا انگلیسی (,)',
      description: 'برچسب‌ها و کلیدواژه‌های جستجو.',
      s3StorageConvention: 'برچسب‌های جدید هنگام بازیابی به‌صورت خودکار ایجاد یا متصل می‌شوند.',
    },
    {
      sheet: EXCEL_SHEET_NAMES.CONTENTS,
      column: 'fileUrl',
      dataType: 'URL string',
      required: 'خیر',
      allowedValues: 'https://... یا آدرس عمومی S3 / لیارا',
      description: 'نشانی دسترسی مستقیم به فایل رسانه‌ای (در صورت وجود).',
      s3StorageConvention: 'لینک S3/لیارا یا URL خارجی؛ در به‌روزرسانی، لینک‌های موجود بدون حذف حفظ می‌شوند.',
    },
    {
      sheet: EXCEL_SHEET_NAMES.CONTENTS,
      column: 'storageKey',
      dataType: 'string',
      required: 'خیر',
      allowedValues: 'مسیر شیء در فضای ذخیره‌سازی (مثال: media/2026/clip.mp4)',
      description: 'کلید ذخیره‌سازی فایل اصلی در S3 یا حافظه محلی سرور.',
      s3StorageConvention: 'الگوی استاندارد کلید آبجکت S3: media/<category>/<timestamp>-<filename>.',
    },
    {
      sheet: EXCEL_SHEET_NAMES.CONTENTS,
      column: 'createdAt',
      dataType: 'ISO-8601 UTC timestamp',
      required: 'خیر',
      allowedValues: 'YYYY-MM-DDTHH:mm:ss.sssZ',
      description: 'تاریخ و زمان ایجاد رکورد به فرمت استاندارد ISO.',
      s3StorageConvention: '—',
    },
    {
      sheet: EXCEL_SHEET_NAMES.CATEGORIES,
      column: 'id',
      dataType: 'integer (optional)',
      required: 'خیر',
      allowedValues: 'عدد صحیح مثبت',
      description: 'شناسه یکتای دسته‌بندی (موضوع).',
      s3StorageConvention: '—',
    },
    {
      sheet: EXCEL_SHEET_NAMES.CATEGORIES,
      column: 'name',
      dataType: 'string (max 120)',
      required: 'بله',
      allowedValues: 'نام فارسی یا انگلیسی دسته‌بندی',
      description: 'عنوان نمایشی دسته‌بندی در منو و فیلترها.',
      s3StorageConvention: '—',
    },
    {
      sheet: EXCEL_SHEET_NAMES.CATEGORIES,
      column: 'slug',
      dataType: 'string (URL slug)',
      required: 'خیر (تولید خودکار از نام)',
      allowedValues: 'حروف کوچک، اعداد و خط تیره',
      description: 'نامک یکتا برای آدرس‌دهی و تطبیق در بازیابی.',
      s3StorageConvention: '—',
    },
    {
      sheet: EXCEL_SHEET_NAMES.CATEGORIES,
      column: 'description',
      dataType: 'string',
      required: 'خیر',
      allowedValues: 'متن کوتاه توضیح دسته‌بندی',
      description: 'توضیح تکمیلی دسته‌بندی برای راهنمایی ویراستاران.',
      s3StorageConvention: '—',
    },
    {
      sheet: EXCEL_SHEET_NAMES.CATEGORIES,
      column: 'order',
      dataType: 'integer',
      required: 'خیر (پیش‌فرض ۱)',
      allowedValues: 'عدد صحیح نامنفی (۰، ۱، ۲، ...)',
      description: 'ترتیب نمایش دسته‌بندی در فهرست موضوعات.',
      s3StorageConvention: '—',
    },
  ];
}

function applyRtlWorksheetFormatting(
  ws: XLSX.WorkSheet,
  colWidths: number[],
): XLSX.WorkSheet {
  ws['!views'] = [{ RTL: true }];
  ws['!cols'] = colWidths.map((wch) => ({ wch }));
  return ws;
}

export function buildFullBackupWorkbook(
  categories: readonly ExcelCategoryRow[],
  contents: readonly ExcelContentRow[],
): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };

  const contentObjects = contents.map((row) => ({
    id: row.id ?? '',
    title: row.title ?? '',
    description: row.description ?? '',
    category: row.category ?? '',
    ageGroup: row.ageGroup ?? '',
    mediaType: row.mediaType ?? 'Article',
    source: row.source ?? '',
    tags: row.tags ?? '',
    fileUrl: row.fileUrl ?? '',
    storageKey: row.storageKey ?? '',
    createdAt: row.createdAt ?? '',
  }));

  const contentsSheet = applyRtlWorksheetFormatting(
    XLSX.utils.json_to_sheet(contentObjects, {
      header: [...CONTENTS_HEADERS],
    }),
    [10, 34, 48, 22, 14, 14, 28, 28, 38, 30, 24],
  );
  XLSX.utils.book_append_sheet(wb, contentsSheet, EXCEL_SHEET_NAMES.CONTENTS);

  const categoryObjects = categories.map((row) => ({
    id: row.id ?? '',
    name: row.name ?? '',
    slug: row.slug ?? '',
    description: row.description ?? '',
    order: Number.isFinite(row.order) ? row.order : 1,
  }));

  const categoriesSheet = applyRtlWorksheetFormatting(
    XLSX.utils.json_to_sheet(categoryObjects, {
      header: [...CATEGORIES_HEADERS],
    }),
    [10, 28, 24, 42, 10],
  );
  XLSX.utils.book_append_sheet(wb, categoriesSheet, EXCEL_SHEET_NAMES.CATEGORIES);

  const schemaSheet = applyRtlWorksheetFormatting(
    XLSX.utils.json_to_sheet(getSystemSchemaInfoRows(), {
      header: [...SCHEMA_HEADERS],
    }),
    [16, 18, 24, 22, 34, 46, 44],
  );
  XLSX.utils.book_append_sheet(wb, schemaSheet, EXCEL_SHEET_NAMES.SCHEMA);

  return wb;
}

export function buildSampleTemplateWorkbook(): XLSX.WorkBook {
  const nowIso = new Date().toISOString();
  const sampleCategories: ExcelCategoryRow[] = [
    {
      id: '',
      name: 'سواد رسانه‌ای و تحلیل',
      slug: 'media-literacy',
      description: 'مجموعه آثار آموزشی برای شناخت جریان‌های خبری، هوش مصنوعی و تفکر نقادانه',
      order: 1,
    },
    {
      id: '',
      name: 'قصه و روایت کودک',
      slug: 'kids-stories',
      description: 'داستان‌های صوتی، تصویری و انیمیشن‌های کوتاه ویژه رده سنی کودک',
      order: 2,
    },
  ];

  const sampleContents: ExcelContentRow[] = [
    {
      id: '',
      title: 'چگونه خبر جعلی را در سه گام تشخیص دهیم؟',
      description:
        'در این کلیپ آموزشی کوتاه، سه نشانه کلیدی برای بررسی اعتبار منابع خبری و تصاویر تولیدشده با هوش مصنوعی به زبان ساده برای نوجوانان آموزش داده می‌شود.',
      category: 'سواد رسانه‌ای و تحلیل',
      ageGroup: 'teen',
      mediaType: 'Video',
      source: 'استودیو رسام | Rassam313',
      tags: 'سواد رسانه‌ای، تفکر نقادانه، نوجوان، رسام',
      fileUrl: 'https://example.com/media/rassam-media-literacy-demo.mp4',
      storageKey: 'media/videos/rassam-media-literacy-demo.mp4',
      createdAt: nowIso,
    },
    {
      id: '',
      title: 'قصه شب: گنجشک دانا و کتابخانه جنگل',
      description:
        'داستانی لطیف و شنیدنی درباره کنجکاوی، دوستی و لذت کشف کتاب‌های تازه ویژه کودکان پیش‌دبستانی و دبستانی.',
      category: 'قصه و روایت کودک',
      ageGroup: 'child',
      mediaType: 'Audio',
      source: 'واحد کودک استودیو رسام',
      tags: 'داستان کودک، کتابخوانی، قصه شب، کودک',
      fileUrl: 'https://example.com/media/rassam-kids-story-demo.mp3',
      storageKey: 'media/audio/rassam-kids-story-demo.mp3',
      createdAt: nowIso,
    },
  ];

  return buildFullBackupWorkbook(sampleCategories, sampleContents);
}

function readCellString(row: Record<string, unknown>, keys: readonly string[]): string {
  for (const key of keys) {
    if (key in row && row[key] !== undefined && row[key] !== null) {
      const str = String(row[key]).trim();
      if (str.length > 0) return str;
    }
  }
  const normalized = new Map<string, unknown>();
  for (const [k, v] of Object.entries(row)) {
    normalized.set(normalizePersianComparable(k), v);
  }
  for (const key of keys) {
    const val = normalized.get(normalizePersianComparable(key));
    if (val !== undefined && val !== null) {
      const str = String(val).trim();
      if (str.length > 0) return str;
    }
  }
  return '';
}

function parseOptionalPositiveInt(raw: string): number | null {
  if (!raw.trim()) return null;
  const num = Number.parseInt(raw.trim(), 10);
  return Number.isSafeInteger(num) && num > 0 ? num : null;
}

function findSheetByNames(
  wb: XLSX.WorkBook,
  candidates: readonly string[],
): XLSX.WorkSheet | null {
  for (const name of candidates) {
    if (wb.Sheets[name]) return wb.Sheets[name];
  }
  const lowerMap = new Map<string, string>();
  for (const sheetName of wb.SheetNames) {
    lowerMap.set(sheetName.trim().toLowerCase(), sheetName);
  }
  for (const name of candidates) {
    const matched = lowerMap.get(name.trim().toLowerCase());
    if (matched && wb.Sheets[matched]) {
      return wb.Sheets[matched];
    }
  }
  return null;
}

export function parseExcelBackupBuffer(
  buffer: ArrayBuffer,
  existingCategories: readonly Topic[],
  existingContents: readonly ContentItem[],
): ExcelBackupPreviewResult {
  let wb: XLSX.WorkBook;
  try {
    wb = XLSX.read(buffer, { type: 'array' });
  } catch {
    return {
      ok: false,
      categories: [],
      contents: [],
      summary: {
        totalCategories: 0,
        newCategories: 0,
        updateCategories: 0,
        totalContents: 0,
        newContents: 0,
        updateContents: 0,
        warningCount: 0,
      },
      warnings: [],
    };
  }

  const categoriesSheet = findSheetByNames(wb, [
    EXCEL_SHEET_NAMES.CATEGORIES,
    'Category',
    'Topics',
    'دسته‌بندی‌ها',
  ]);
  const contentsSheet = findSheetByNames(wb, [
    EXCEL_SHEET_NAMES.CONTENTS,
    'Content',
    'محتواها',
  ]);

  if (!categoriesSheet && !contentsSheet) {
    return {
      ok: false,
      categories: [],
      contents: [],
      summary: {
        totalCategories: 0,
        newCategories: 0,
        updateCategories: 0,
        totalContents: 0,
        newContents: 0,
        updateContents: 0,
        warningCount: 0,
      },
      warnings: [],
    };
  }

  const existingCatById = new Map<number, Topic>();
  const existingCatBySlug = new Map<string, Topic>();
  const existingCatByName = new Map<string, Topic>();
  for (const topic of existingCategories) {
    existingCatById.set(topic.id, topic);
    existingCatBySlug.set(normalizePersianComparable(topic.slug), topic);
    existingCatByName.set(normalizePersianComparable(topic.name), topic);
  }

  const existingContentById = new Map<number, ContentItem>();
  const existingContentByTitle = new Map<string, ContentItem>();
  for (const item of existingContents) {
    existingContentById.set(item.id, item);
    existingContentByTitle.set(normalizePersianComparable(item.title), item);
  }

  const warnings: string[] = [];
  const categories: ParsedCategoryPreviewItem[] = [];
  const contents: ParsedContentPreviewItem[] = [];

  if (categoriesSheet) {
    const rawCatRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(categoriesSheet, {
      defval: '',
    });
    rawCatRows.forEach((rawRow, idx) => {
      const rowNumber = idx + 2;
      const name = readCellString(rawRow, ['name', 'نام', 'عنوان']);
      const slug = readCellString(rawRow, ['slug', 'نامک']);
      const description = readCellString(rawRow, ['description', 'توضیحات']);
      const id = parseOptionalPositiveInt(readCellString(rawRow, ['id', 'شناسه']));
      const orderParsed = Number.parseInt(
        readCellString(rawRow, ['order', 'sortOrder', 'ترتیب']) || '1',
        10,
      );
      const order = Number.isFinite(orderParsed) && orderParsed >= 0 ? orderParsed : idx + 1;

      if (!name && !slug) {
        return; // skip blank trailing rows
      }

      const matchedExisting =
        (id !== null ? existingCatById.get(id) : undefined) ??
        (slug ? existingCatBySlug.get(normalizePersianComparable(slug)) : undefined) ??
        (name ? existingCatByName.get(normalizePersianComparable(name)) : undefined) ??
        null;

      let warning: string | null = null;
      if (!name) {
        warning = `ردیف ${rowNumber} در شیت Categories فاقد نام است و نادیده گرفته می‌شود.`;
        warnings.push(warning);
      }

      categories.push({
        rowNumber,
        id,
        name,
        slug,
        description,
        order,
        action: matchedExisting ? 'update' : 'create',
        matchedExistingId: matchedExisting?.id ?? null,
        warning,
      });
    });
  }

  if (contentsSheet) {
    const rawContentRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(contentsSheet, {
      defval: '',
    });
    rawContentRows.forEach((rawRow, idx) => {
      const rowNumber = idx + 2;
      const title = readCellString(rawRow, ['title', 'عنوان']);
      const description = readCellString(rawRow, ['description', 'summary', 'توضیحات', 'خلاصه']);
      const category = readCellString(rawRow, ['category', 'topic', 'دسته‌بندی', 'موضوع']);
      const rawAgeGroup = readCellString(rawRow, ['ageGroup', 'age_group', 'رده سنی']);
      const rawMediaType = readCellString(rawRow, ['mediaType', 'format', 'نوع محتوا', 'قالب']);
      const source = readCellString(rawRow, ['source', 'منبع', 'مرجع']);
      const rawTags = readCellString(rawRow, ['tags', 'برچسب‌ها', 'برچسب']);
      const fileUrl = readCellString(rawRow, ['fileUrl', 'externalUrl', 'لینک فایل']);
      const storageKey = readCellString(rawRow, ['storageKey', 'کلید فایل']);
      const createdAt = readCellString(rawRow, ['createdAt', 'تاریخ ایجاد']);
      const id = parseOptionalPositiveInt(readCellString(rawRow, ['id', 'شناسه']));

      if (!title && !description && !category && !fileUrl) {
        return; // skip completely blank rows
      }

      const ageGroup = normalizeAgeGroupValue(rawAgeGroup);
      const mediaType: ContentFormat = normalizeContentFormatValue(rawMediaType) ?? 'Article';
      const tags = normalizeTagsList(rawTags);

      const matchedExisting =
        (id !== null ? existingContentById.get(id) : undefined) ??
        (title ? existingContentByTitle.get(normalizePersianComparable(title)) : undefined) ??
        null;

      let warning: string | null = null;
      if (!title) {
        warning = `ردیف ${rowNumber} در شیت Contents بدون عنوان است و نادیده گرفته می‌شود.`;
        warnings.push(warning);
      } else if (rawAgeGroup && !ageGroup) {
        warning = `مقدار رده سنی «${rawAgeGroup}» در ردیف ${rowNumber} نامعتبر است (عمومی در نظر گرفته می‌شود).`;
        warnings.push(warning);
      }

      contents.push({
        rowNumber,
        id,
        title,
        description,
        category,
        ageGroup,
        rawAgeGroup,
        mediaType,
        source,
        tags,
        fileUrl,
        storageKey,
        createdAt,
        action: matchedExisting ? 'update' : 'create',
        matchedExistingId: matchedExisting?.id ?? null,
        warning,
      });
    });
  }

  const newCategories = categories.filter((c) => !c.warning && c.action === 'create').length;
  const updateCategories = categories.filter((c) => !c.warning && c.action === 'update').length;
  const newContents = contents.filter((c) => c.title && c.action === 'create').length;
  const updateContents = contents.filter((c) => c.title && c.action === 'update').length;

  return {
    ok: categories.length > 0 || contents.length > 0,
    categories,
    contents,
    summary: {
      totalCategories: categories.length,
      newCategories,
      updateCategories,
      totalContents: contents.length,
      newContents,
      updateContents,
      warningCount: warnings.length,
    },
    warnings,
  };
}

export function downloadWorkbookAsXlsx(wb: XLSX.WorkBook, fileName: string): void {
  const arrayBuffer = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
  const blob = new Blob([arrayBuffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}
