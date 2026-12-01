import type { AppState, FileParentKind } from "./types";

/**
 * Per-user cloud storage allowance for uploaded images, counted in actual image bytes (the decoded
 * file size, the number a user sees for an image file), not the length of its base64 text.
 * 5 MiB = 5,242,880 bytes. The UI shows it as "5 MB" (1 MB = 1,048,576 bytes, as Windows does).
 */
export const MAX_USER_STORAGE_BYTES = 5 * 1024 * 1024; // 5,242,880 bytes

/** Largest single image, in actual (decoded) bytes. */
export const MAX_SINGLE_FILE_BYTES = 750_000;

/**
 * Largest base64 payload stored in one Firestore file document. 1,000,000 characters is exactly
 * a 750,000-byte image, and keeps the document well under Firestore's 1 MiB (1,048,576 B) limit
 * with room for its other fields.
 */
export const MAX_ENCODED_PAYLOAD_CHARS = 1_000_000;

/**
 * Files that nothing references are removed automatically only after this long, so an image that
 * another device has just uploaded (whose record hasn't synced here yet) is never removed.
 */
export const ORPHAN_GRACE_MS = 24 * 60 * 60 * 1000;
/** The same safety margin when the user asks to clean up unlinked images from Settings. */
export const MANUAL_CLEANUP_GRACE_MS = 10 * 60 * 1000;

export const FILE_REF_PREFIX = "file:";

export const BASE64_IMAGE_RE = /^data:image\/(jpeg|jpg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/;
const PAYLOAD_RE = /^[A-Za-z0-9+/]+={0,2}$/;

export const FILE_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export type StorageQuotaErrorCode = "quota-exceeded" | "file-too-large" | "invalid-file";

export class StorageQuotaError extends Error {
  code: StorageQuotaErrorCode;
  requiredBytes?: number;
  availableBytes?: number;

  constructor(code: StorageQuotaErrorCode, message: string, requiredBytes?: number, availableBytes?: number) {
    super(message);
    this.name = "StorageQuotaError";
    this.code = code;
    this.requiredBytes = requiredBytes;
    this.availableBytes = availableBytes;
  }
}

export function byteLengthOfString(s: string): number {
  return new TextEncoder().encode(s).length;
}

export function isFileRef(v?: string): v is string {
  return typeof v === "string" && v.startsWith(FILE_REF_PREFIX) && FILE_ID_RE.test(v.slice(FILE_REF_PREFIX.length));
}

export function fileIdFromRef(v?: string): string | null {
  return isFileRef(v) ? v.slice(FILE_REF_PREFIX.length) : null;
}

export function toFileRef(fileId: string): string {
  return `${FILE_REF_PREFIX}${fileId}`;
}

export function isBase64Image(v?: string): v is string {
  return typeof v === "string" && BASE64_IMAGE_RE.test(v);
}

export function extractMimeType(dataUrl: string): string {
  const match = /^data:(image\/(?:jpeg|jpg|png|webp|gif));base64,/i.exec(dataUrl);
  const raw = match?.[1]?.toLowerCase() ?? "image/jpeg";
  return raw === "image/jpg" ? "image/jpeg" : raw;
}

/** Splits a `data:image/...;base64,` URL into its normalised MIME type and base64 payload. */
export function splitDataUrl(dataUrl: string): { mimeType: string; payload: string } {
  const comma = dataUrl.indexOf(",");
  return { mimeType: extractMimeType(dataUrl), payload: comma >= 0 ? dataUrl.slice(comma + 1) : "" };
}

export function joinDataUrl(mimeType: string, payload: string): string {
  return `data:${mimeType};base64,${payload}`;
}

/** Actual bytes encoded by a base64 payload (3 bytes per 4 characters, minus `=` padding). */
export function decodedLengthOfPayload(payload: string): number {
  const len = payload.length;
  if (len === 0) return 0;
  const pad = payload.endsWith("==") ? 2 : payload.endsWith("=") ? 1 : 0;
  return Math.floor((len * 3) / 4) - pad;
}

/** Actual image bytes of a `data:image/...;base64,` URL. */
export function imageBytes(dataUrl: string): number {
  return decodedLengthOfPayload(splitDataUrl(dataUrl).payload);
}

/** Whether a data URL can be stored as a file: a supported type and well-formed, padded base64. */
export function isStorableImage(dataUrl?: string): dataUrl is string {
  if (!isBase64Image(dataUrl)) return false;
  const { payload } = splitDataUrl(dataUrl);
  return payload.length > 0 && payload.length % 4 === 0 && PAYLOAD_RE.test(payload);
}

/**
 * File id used when an existing inline image of a record is moved into cloud storage. It's derived
 * from the record, so repeating an interrupted migration reuses the file instead of duplicating it.
 */
export function migrationFileId(kind: FileParentKind, recordId: string): string {
  const safe = recordId.replace(/[^A-Za-z0-9_-]/g, "_");
  let hash = 0;
  for (let i = 0; i < recordId.length; i++) hash = (Math.imul(hash, 31) + recordId.charCodeAt(i)) | 0;
  return `mig_${kind}_${safe.slice(0, 32)}_${(hash >>> 0).toString(36)}`.slice(0, 64);
}

export function canFitUpload(
  usedBytes: number,
  incomingBytes: number,
  replacedBytes = 0,
  limitBytes = MAX_USER_STORAGE_BYTES,
): {
  ok: boolean;
  nextUsedBytes: number;
  remainingBytes: number;
  overflowBytes: number;
} {
  const effectiveBase = Math.max(0, usedBytes - Math.max(0, replacedBytes));
  const nextUsedBytes = effectiveBase + Math.max(0, incomingBytes);
  const ok = incomingBytes > 0 && incomingBytes <= MAX_SINGLE_FILE_BYTES && nextUsedBytes <= limitBytes;
  const remainingBytes = Math.max(0, limitBytes - nextUsedBytes);
  const overflowBytes = Math.max(0, nextUsedBytes - limitBytes);
  return { ok, nextUsedBytes, remainingBytes, overflowBytes };
}

export function formatQuotaMB(bytes: number): string {
  if (bytes <= 0) return "0 MB";
  const mb = bytes / (1024 * 1024);
  if (mb < 0.1) return `${mb.toFixed(2)} MB`;
  const rounded = Math.round(mb);
  if (Math.abs(mb - rounded) < 0.05) return `${rounded} MB`;
  return `${mb.toFixed(1)} MB`;
}

export function formatQuotaSummary(usedBytes: number, limitBytes = MAX_USER_STORAGE_BYTES): string {
  return `${formatQuotaMB(usedBytes)} / ${formatQuotaMB(limitBytes)}`;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${Math.max(0, Math.round(bytes))} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/** Checks the images inside a backup (actual image bytes) before anything is changed. */
export function validateBackupImages(
  state: Pick<AppState, "savings" | "wishlist" | "goals">,
  limitBytes = MAX_USER_STORAGE_BYTES,
): { ok: boolean; totalBytes: number; count: number; error: string | null } {
  let totalBytes = 0;
  let count = 0;
  for (const list of [state.savings, state.wishlist, state.goals]) {
    for (const item of list) {
      if (!isBase64Image(item.image)) continue;
      if (!isStorableImage(item.image)) {
        return { ok: false, totalBytes, count, error: "One of the images in this backup is damaged and can't be restored. No existing data was changed." };
      }
      const bytes = imageBytes(item.image);
      if (bytes > MAX_SINGLE_FILE_BYTES) {
        return {
          ok: false,
          totalBytes: totalBytes + bytes,
          count: count + 1,
          error: `One of the images in this backup is larger than the ${formatFileSize(MAX_SINGLE_FILE_BYTES)} per-image limit. No existing data was changed.`,
        };
      }
      totalBytes += bytes;
      count += 1;
    }
  }
  if (totalBytes > limitBytes) {
    return {
      ok: false,
      totalBytes,
      count,
      error: `This backup contains ${formatQuotaMB(totalBytes)} of images, which exceeds your ${formatQuotaMB(limitBytes)} cloud storage limit. No existing data was changed.`,
    };
  }
  return { ok: true, totalBytes, count, error: null };
}
