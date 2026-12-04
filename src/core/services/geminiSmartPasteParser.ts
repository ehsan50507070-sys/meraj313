import type { ContentFormat } from '../domain/content';
import type { Topic } from '../domain/taxonomy';

export type SmartPasteAgeGroup = 'child' | 'teen' | 'adult';

export interface GeminiSmartPasteResult {
  ok: boolean;
  title: string | null;
  description: string | null;
  category: string | null;
  tags: string[];
  source: string | null;
  ageGroup: SmartPasteAgeGroup | null;
  format: ContentFormat | null;
  matchedFields: string[];
}

export interface CategoryMatchResult {
  topic: Topic;
  matchType: 'exact' | 'fuzzy';
}

export function normalizePersianComparable(value: string): string {
  return value
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/ة/g, 'ه')
    .replace(/\u200c/g, ' ')
    .replace(/[#*`"'«»()[\]{}:؛،,._\-/|\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function normalizeAgeGroupValue(raw: unknown): SmartPasteAgeGroup | null {
  if (typeof raw !== 'string') return null;
  const norm = normalizePersianComparable(raw);
  if (!norm) return null;
  if (
    norm === 'child' ||
    norm === 'children' ||
    norm === 'kids' ||
    norm === 'kid' ||
    norm.includes('کودک') ||
    norm.includes('بچه') ||
    norm.includes('خردسال')
  ) {
    return 'child';
  }
  if (
    norm === 'teen' ||
    norm === 'teens' ||
    norm === 'teenager' ||
    norm === 'youth' ||
    norm.includes('نوجوان')
  ) {
    return 'teen';
  }
  if (
    norm === 'adult' ||
    norm === 'adults' ||
    norm === 'general' ||
    norm.includes('بزرگسال') ||
    norm.includes('جوان') ||
    norm.includes('عمومی')
  ) {
    return 'adult';
  }
  return null;
}

export function normalizeContentFormatValue(raw: unknown): ContentFormat | null {
  if (typeof raw !== 'string') return null;
  const norm = normalizePersianComparable(raw);
  if (!norm) return null;
  if (norm === 'video' || norm.includes('ویدیو') || norm.includes('ویدئو') || norm.includes('کلیپ')) {
    return 'Video';
  }
  if (norm === 'audio' || norm.includes('صوت') || norm.includes('پادکست')) {
    return 'Audio';
  }
  if (norm === 'article' || norm.includes('مقاله') || norm.includes('یادداشت') || norm.includes('متن')) {
    return 'Article';
  }
  if (norm === 'image' || norm.includes('تصویر') || norm.includes('پوستر') || norm.includes('اینفوگرافی')) {
    return 'Image';
  }
  if (norm === 'pdf' || norm.includes('پی دی اف') || norm.includes('جزوه')) {
    return 'Pdf';
  }
  if (norm === 'presentation' || norm.includes('ارائه') || norm.includes('اسلاید') || norm.includes('پاورپوینت')) {
    return 'Presentation';
  }
  if (norm === 'book' || norm.includes('کتاب')) {
    return 'Book';
  }
  if (norm === 'film' || norm.includes('فیلم') || norm.includes('مستند') || norm.includes('انیمیشن')) {
    return 'Film';
  }
  return null;
}

export function normalizeTagsList(raw: unknown): string[] {
  const parts: string[] = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === 'string' && item.trim()) {
        parts.push(item.trim());
      }
    }
  } else if (typeof raw === 'string' && raw.trim()) {
    const cleaned = raw.trim();
    const split = cleaned.split(/[,،;\n|]+/);
    for (const token of split) {
      const trimmed = token.replace(/^#+/, '').trim();
      if (trimmed) {
        parts.push(trimmed);
      }
    }
  }

  const unique: string[] = [];
  const seen = new Set<string>();
  for (const tag of parts) {
    const clean = tag.replace(/^#+/, '').trim();
    const key = normalizePersianComparable(clean);
    if (clean && key && !seen.has(key)) {
      seen.add(key);
      unique.push(clean);
    }
  }
  return unique;
}

function cleanStringValue(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function stripMarkdownCodeFence(text: string): string {
  const trimmed = text.trim();
  const fenceMatch = trimmed.match(/```(?:json|JSON)?\s*([\s\S]*?)```/);
  if (fenceMatch && fenceMatch[1]) {
    return fenceMatch[1].trim();
  }
  return trimmed;
}

function tryExtractJsonObject(text: string): Record<string, unknown> | null {
  const stripped = stripMarkdownCodeFence(text);
  const candidates: string[] = [stripped];

  const firstBrace = stripped.indexOf('{');
  const lastBrace = stripped.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    const sliced = stripped.slice(firstBrace, lastBrace + 1);
    if (sliced !== stripped) {
      candidates.push(sliced);
    }
  }

  for (const candidate of candidates) {
    const sanitized = candidate.replace(/,\s*([}\]])/g, '$1');
    try {
      const parsed: unknown = JSON.parse(sanitized);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // Fall through to next candidate or key-value parser
    }
  }
  return null;
}

function pickField(obj: Record<string, unknown>, keys: readonly string[]): unknown {
  const normalizedMap = new Map<string, unknown>();
  for (const [k, v] of Object.entries(obj)) {
    normalizedMap.set(normalizePersianComparable(k), v);
  }
  for (const key of keys) {
    if (key in obj && obj[key] !== undefined && obj[key] !== null) {
      return obj[key];
    }
    const normKey = normalizePersianComparable(key);
    if (normalizedMap.has(normKey)) {
      const val = normalizedMap.get(normKey);
      if (val !== undefined && val !== null) {
        return val;
      }
    }
  }
  return undefined;
}

type CanonicalField =
  | 'title'
  | 'description'
  | 'category'
  | 'tags'
  | 'source'
  | 'ageGroup'
  | 'format';

const LABEL_TO_FIELD: ReadonlyArray<{ field: CanonicalField; aliases: readonly string[] }> = [
  {
    field: 'title',
    aliases: ['title', 'عنوان', 'عنوان محتوا', 'نام اثر', 'نام', 'تیتر'],
  },
  {
    field: 'description',
    aliases: [
      'description',
      'summary',
      'desc',
      'caption',
      'توضیحات',
      'توضیح',
      'توضیحات کلیپ',
      'توضیحات محتوا',
      'خلاصه',
      'کپشن',
      'متن',
    ],
  },
  {
    field: 'category',
    aliases: ['category', 'topic', 'subject', 'موضوع', 'دسته', 'دسته‌بندی', 'دسته بندی'],
  },
  {
    field: 'tags',
    aliases: ['tags', 'keywords', 'hashtags', 'برچسب', 'برچسب‌ها', 'برچسب ها', 'کلیدواژه', 'کلیدواژه‌ها', 'هشتگ', 'هشتگ‌ها'],
  },
  {
    field: 'source',
    aliases: ['source', 'reference', 'credit', 'منبع', 'مرجع', 'مأخذ', 'ماخذ'],
  },
  {
    field: 'ageGroup',
    aliases: ['agegroup', 'age_group', 'age', 'persona', 'audience', 'رده سنی', 'گروه سنی', 'مخاطب', 'سن'],
  },
  {
    field: 'format',
    aliases: ['format', 'mediatype', 'media_type', 'type', 'قالب', 'نوع محتوا', 'فرمت'],
  },
];

function matchLabelToField(rawLabel: string): CanonicalField | null {
  const norm = normalizePersianComparable(rawLabel);
  if (!norm) return null;
  for (const entry of LABEL_TO_FIELD) {
    for (const alias of entry.aliases) {
      if (normalizePersianComparable(alias) === norm) {
        return entry.field;
      }
    }
  }
  return null;
}

function parseLabeledKeyValueText(rawText: string): Record<CanonicalField, string> {
  const result: Record<CanonicalField, string> = {
    title: '',
    description: '',
    category: '',
    tags: '',
    source: '',
    ageGroup: '',
    format: '',
  };

  const lines = rawText.replace(/\r\n/g, '\n').split('\n');
  let activeField: CanonicalField | null = null;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      if (activeField === 'description' && result.description) {
        result.description += '\n';
      }
      continue;
    }

    // Match lines like "**عنوان**: متن" or "title: text" or "- موضوع: تاریخ"
    const cleanedLine = trimmed.replace(/^[-*•\d.)]+\s*/, '');
    const sepMatch = cleanedLine.match(/^([^:：]{1,40})\s*[:：]\s*(.*)$/);
    if (sepMatch) {
      const candidateLabel = sepMatch[1].replace(/\*\*/g, '').trim();
      const matched = matchLabelToField(candidateLabel);
      if (matched) {
        activeField = matched;
        const val = sepMatch[2].trim();
        if (val) {
          result[matched] = result[matched] ? `${result[matched]}\n${val}` : val;
        }
        continue;
      }
    }

    // Continuation line for multiline description or tags
    if (activeField === 'description' || activeField === 'tags') {
      result[activeField] = result[activeField]
        ? `${result[activeField]}\n${trimmed}`
        : trimmed;
    }
  }

  return result;
}

export function parseGeminiSmartPaste(rawText: string): GeminiSmartPasteResult {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return {
      ok: false,
      title: null,
      description: null,
      category: null,
      tags: [],
      source: null,
      ageGroup: null,
      format: null,
      matchedFields: [],
    };
  }

  let title: string | null = null;
  let description: string | null = null;
  let category: string | null = null;
  let tags: string[] = [];
  let source: string | null = null;
  let ageGroup: SmartPasteAgeGroup | null = null;
  let format: ContentFormat | null = null;

  const jsonObj = tryExtractJsonObject(trimmed);
  if (jsonObj) {
    title = cleanStringValue(
      pickField(jsonObj, ['title', 'عنوان', 'عنوان محتوا', 'name', 'نام']),
    );
    description = cleanStringValue(
      pickField(jsonObj, [
        'description',
        'summary',
        'desc',
        'caption',
        'توضیحات',
        'توضیحات کلیپ',
        'توضیحات محتوا',
        'خلاصه',
        'کپشن',
      ]),
    );
    category = cleanStringValue(
      pickField(jsonObj, ['category', 'topic', 'subject', 'موضوع', 'دسته‌بندی', 'دسته بندی']),
    );
    tags = normalizeTagsList(
      pickField(jsonObj, ['tags', 'keywords', 'hashtags', 'برچسب‌ها', 'برچسب ها', 'برچسب', 'کلیدواژه‌ها']),
    );
    source = cleanStringValue(
      pickField(jsonObj, ['source', 'reference', 'credit', 'منبع', 'مرجع', 'مأخذ']),
    );
    ageGroup = normalizeAgeGroupValue(
      pickField(jsonObj, ['ageGroup', 'age_group', 'age', 'persona', 'audience', 'رده سنی', 'گروه سنی', 'مخاطب']),
    );
    format = normalizeContentFormatValue(
      pickField(jsonObj, ['format', 'mediaType', 'media_type', 'type', 'قالب', 'نوع محتوا', 'فرمت']),
    );
  } else {
    const kv = parseLabeledKeyValueText(trimmed);
    title = cleanStringValue(kv.title);
    description = cleanStringValue(kv.description);
    category = cleanStringValue(kv.category);
    tags = normalizeTagsList(kv.tags);
    source = cleanStringValue(kv.source);
    ageGroup = normalizeAgeGroupValue(kv.ageGroup);
    format = normalizeContentFormatValue(kv.format);
  }

  const matchedFields: string[] = [];
  if (title) matchedFields.push('title');
  if (description) matchedFields.push('description');
  if (category) matchedFields.push('category');
  if (tags.length > 0) matchedFields.push('tags');
  if (source) matchedFields.push('source');
  if (ageGroup) matchedFields.push('ageGroup');
  if (format) matchedFields.push('format');

  return {
    ok: matchedFields.length > 0,
    title,
    description,
    category,
    tags,
    source,
    ageGroup,
    format,
    matchedFields,
  };
}

export function matchBestCategoryTopic(
  categoryName: string,
  topics: readonly Topic[],
): CategoryMatchResult | null {
  const target = normalizePersianComparable(categoryName);
  if (!target || topics.length === 0) {
    return null;
  }

  // 1. Exact normalized match on name or slug
  for (const topic of topics) {
    if (
      normalizePersianComparable(topic.name) === target ||
      normalizePersianComparable(topic.slug) === target
    ) {
      return { topic, matchType: 'exact' };
    }
  }

  // 2. Substring match
  for (const topic of topics) {
    const normName = normalizePersianComparable(topic.name);
    if (normName && (normName.includes(target) || target.includes(normName))) {
      return { topic, matchType: 'fuzzy' };
    }
  }

  // 3. Token overlap scoring
  const targetTokens = new Set(target.split(' ').filter((w) => w.length >= 2));
  if (targetTokens.size === 0) return null;

  let bestTopic: Topic | null = null;
  let bestScore = 0;
  for (const topic of topics) {
    const topicTokens = normalizePersianComparable(topic.name)
      .split(' ')
      .filter((w) => w.length >= 2);
    let overlap = 0;
    for (const token of topicTokens) {
      if (targetTokens.has(token)) {
        overlap += 1;
      }
    }
    if (overlap > bestScore) {
      bestScore = overlap;
      bestTopic = topic;
    }
  }

  return bestTopic ? { topic: bestTopic, matchType: 'fuzzy' } : null;
}
