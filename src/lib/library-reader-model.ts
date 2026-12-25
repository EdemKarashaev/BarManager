export const READER_BUCKET = 'encyclopedia-book-pages';
export const ORIGINAL_PARTS_BUCKET = 'encyclopedia-original-parts';
export const SINGLE_PDF_BYTES = 50 * 1024 * 1024;
export const MAX_ORIGINAL_BYTES = 200 * 1024 * 1024;
export const ORIGINAL_PART_BYTES = 4 * 1024 * 1024;
export const STREAM_CACHE_BYTES = 64 * 1024 * 1024;
export const MAX_PART_BYTES = 2 * 1024 * 1024;
export const MAX_READER_BYTES = 250 * 1024 * 1024;
export const MAX_PAGES = 1000;
export const MAX_PAGE_BYTES = 1_000_000;
export type ReaderPart = { pages: number; bytes: number };
export type ReaderManifest = { pages: number; bytes: number; parts: ReaderPart[] };
export type LibraryScope = { userId: string; roleId: number };
export type LibraryBook = {
  id: string; title: string; author: string; description: string;
  storage_path: string; file_name: string; size_bytes: number; mime_type: string;
  is_archived: boolean; delete_pending?: boolean; reader_manifest: ReaderManifest | null;
};
// Legacy records (without downloaded) are fully downloaded.
export type LocalBook = { book: LibraryBook; page: number; savedAt: number; downloaded?: boolean; cachedParts?: number[] };
export const isFullyDownloaded = (record: LocalBook) => record.downloaded !== false;
export function cachedIndices(record: LocalBook) {
  const parts = record.book.reader_manifest?.parts ?? [];
  if (isFullyDownloaded(record)) return parts.map((_, index) => index);
  return [...new Set((Array.isArray(record.cachedParts) ? record.cachedParts : []).filter(index => Number.isInteger(index) && index >= 0 && index < parts.length))];
}
export function cachedBookBytes(record: LocalBook) {
  return cachedIndices(record).reduce((sum, index) => sum + (record.book.reader_manifest?.parts[index]?.bytes ?? 0), 0);
}
export function originalPartSizes(size: number) {
  if (!Number.isSafeInteger(size) || size < 1 || size > MAX_ORIGINAL_BYTES) throw new Error('Некорректный размер PDF.');
  return Array.from({ length: Math.ceil(size / ORIGINAL_PART_BYTES) }, (_, index) => Math.min(ORIGINAL_PART_BYTES, size - index * ORIGINAL_PART_BYTES));
}
export function originalPartPath(bookId: string, index: number) {
  if (!isBookId(bookId) || !Number.isInteger(index) || index < 0 || index >= MAX_ORIGINAL_BYTES / ORIGINAL_PART_BYTES) throw new Error('Некорректная часть PDF.');
  return bookId + '/' + String(index + 1).padStart(6, '0') + '.bin';
}
export function firstPageOfPart(manifest: ReaderManifest, index: number) {
  if (!validManifest(manifest) || !Number.isInteger(index) || index < 0 || index >= manifest.parts.length) throw new Error('Некорректная часть книги.');
  return 1 + manifest.parts.slice(0, index).reduce((sum, part) => sum + part.pages, 0);
}


export function isBookId(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);
}
export function validManifest(value: unknown): value is ReaderManifest {
  if (!value || typeof value !== 'object') return false;
  const m = value as ReaderManifest;
  return Number.isInteger(m.pages) && m.pages >= 1 && m.pages <= MAX_PAGES
    && Number.isInteger(m.bytes) && m.bytes >= 1 && m.bytes <= MAX_READER_BYTES
    && Array.isArray(m.parts) && m.parts.length >= 1 && m.parts.length <= m.pages
    && m.parts.every(p => p && Number.isInteger(p.pages) && p.pages > 0
      && Number.isInteger(p.bytes) && p.bytes > 0 && p.bytes <= MAX_PART_BYTES)
    && m.parts.reduce((n, p) => n + p.pages, 0) === m.pages
    && m.parts.reduce((n, p) => n + p.bytes, 0) === m.bytes;
}
export function clampPage(page: number, total: number) {
  return Number.isFinite(page) ? Math.min(total, Math.max(1, Math.trunc(page))) : 1;
}
export function partPath(bookId: string, index: number) {
  if (!isBookId(bookId) || !Number.isInteger(index) || index < 0 || index >= MAX_PAGES) throw new Error('Некорректный файл книги.');
  return bookId + '/' + String(index + 1).padStart(6, '0') + '.zip';
}
export function pagePart(manifest: ReaderManifest, page: number) {
  if (!validManifest(manifest) || page !== clampPage(page, manifest.pages)) throw new Error('Некорректный номер страницы.');
  let end = 0;
  for (let i = 0; i < manifest.parts.length; i++) {
    end += manifest.parts[i].pages;
    if (page <= end) return i;
  }
  throw new Error('Страница не найдена.');
}
export function validatePdfFile(file: { name: string; size: number }) {
  if (!/\.pdf$/i.test(file.name) || file.name.length > 255) throw new Error('Выберите книгу в формате PDF.');
  if (!Number.isSafeInteger(file.size) || file.size < 1 || file.size > MAX_ORIGINAL_BYTES) throw new Error('Размер PDF — до 200 МБ.');
}


// Page edges are invisible tap targets; the centre toggles the reader chrome.
export function readerTap(x: number, width: number, zoom: number): 'previous' | 'next' | 'toggle' {
  if (!Number.isFinite(x) || !Number.isFinite(width) || width <= 0 || zoom > 1) return 'toggle';
  if (x <= width * 0.22) return 'previous';
  if (x >= width * 0.78) return 'next';
  return 'toggle';
}

export function pdfDownloadName(fileName: string) {
  const base = fileName.replace(/\.pdf$/i, '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim().replace(/^[.]+|[.]+$/g, '').slice(0, 150);
  return (base || 'book') + '.pdf';
}
