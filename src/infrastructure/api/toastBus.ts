export type ApiToastVariant = 'error' | 'success' | 'info' | 'warning';

export interface ApiToastPayload {
  id: string;
  variant: ApiToastVariant;
  message: string;
  title?: string;
  durationMs: number;
  createdAtMs: number;
}

export interface EmitApiToastInput {
  variant: ApiToastVariant;
  message: string;
  title?: string;
  durationMs?: number;
}

type ApiToastListener = (toast: ApiToastPayload) => void;

const listeners = new Set<ApiToastListener>();
let toastSeq = 0;
let lastKey = '';
let lastEmittedAtMs = 0;
const DEDUPE_WINDOW_MS = 1200;

export function emitApiToast(input: EmitApiToastInput): ApiToastPayload | null {
  const message = (input.message ?? '').trim();
  if (!message) {
    return null;
  }

  const nowMs = Date.now();
  const dedupeKey = `${input.variant}:${input.title ?? ''}:${message}`;
  if (dedupeKey === lastKey && nowMs - lastEmittedAtMs < DEDUPE_WINDOW_MS) {
    return null;
  }
  lastKey = dedupeKey;
  lastEmittedAtMs = nowMs;

  toastSeq += 1;
  const payload: ApiToastPayload = {
    id: `api-toast-${nowMs}-${toastSeq}`,
    variant: input.variant,
    message,
    title: input.title?.trim() || undefined,
    durationMs:
      typeof input.durationMs === 'number' && input.durationMs > 0
        ? input.durationMs
        : input.variant === 'error'
          ? 6000
          : 4500,
    createdAtMs: nowMs,
  };

  for (const listener of listeners) {
    try {
      listener(payload);
    } catch {
      // Ignore subscriber failures to avoid cascading UI errors
    }
  }

  return payload;
}

export function subscribeApiToasts(listener: ApiToastListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function resetApiToastDedupeState(): void {
  lastKey = '';
  lastEmittedAtMs = 0;
}
