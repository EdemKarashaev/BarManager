export const READER_BUCKET = 'encyclopedia-book-pages';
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
export type LocalBook = { book: LibraryBook; page: number; savedAt: number };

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
  if (!Number.isSafeInteger(file.size) || file.size < 1 || file.size > 50 * 1024 * 1024) throw new Error('Размер PDF — до 50 МБ.');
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
