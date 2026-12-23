import * as Crypto from 'expo-crypto';
import { Platform } from 'react-native';
import { supabase } from './supabase';
import { LIBRARY_BUCKET, validateBookMetadata, type BookMetadata } from './encyclopedia-library-model';
import { READER_BUCKET, partPath, validManifest, validatePdfFile, type LibraryBook, type LibraryScope } from './library-reader-model';
import { prepareLibraryPdf } from './library-pdf';
import { localBooks, recordDownload, removeLocalBook, savePack, validatePackedPages } from './library-cache';
import { cacheGeneration, withCacheLock } from './cache-lock';

export type { LibraryBook } from './library-reader-model';
const fields = 'id,title,author,description,storage_path,file_name,size_bytes,mime_type,is_archived,reader_manifest';

export async function fetchLibrary(signal?: AbortSignal): Promise<LibraryBook[]> {
  const results: LibraryBook[] = [];
  for (let start = 0; ; start += 100) {
    const query = supabase.from('encyclopedia_books').select(fields).order('title').order('id').range(start, start + 99);
    const { data, error } = await (signal ? query.abortSignal(signal) : query);
    if (error) throw error;
    const rows = (data ?? []) as LibraryBook[];
    results.push(...rows);
    if (rows.length < 100) return results;
  }
}

export async function addBook(metadata: BookMetadata, file: File, progress: (label: string) => void, signal?: AbortSignal) {
  const values = validateBookMetadata(metadata);
  validatePdfFile(file);
  const id = Crypto.randomUUID();
  const storage_path = id + '.pdf';
  const bucket = supabase.storage.from(LIBRARY_BUCKET);
  const pages = supabase.storage.from(READER_BUCKET);
  const parts: string[] = [];
  try {
    progress('Проверка PDF…');
    const bytes = await file.arrayBuffer();
    if (signal?.aborted) throw new Error('Операция отменена.');
    if (bytes.byteLength !== file.size || !new TextDecoder().decode(bytes.slice(0, 1024)).includes('%PDF-')) throw new Error('Файл не является PDF.');
    const reader_manifest = await prepareLibraryPdf(bytes, async (index, _part, data) => {
      if (signal?.aborted) throw new Error('Операция отменена.');
      const path = partPath(id, index);
      parts.push(path);
      const { error } = await pages.upload(path, data, { upsert: false, contentType: 'application/zip', cacheControl: '0' });
      if (error) throw error;
    }, progress, signal);
    if (!validManifest(reader_manifest)) throw new Error('Не удалось подготовить книгу.');
    if (signal?.aborted) throw new Error('Операция отменена.');
    progress('Сохранение оригинала PDF…');
    const { error: uploadError } = await bucket.upload(storage_path, bytes, { upsert: false, contentType: 'application/pdf', cacheControl: '0' });
    if (uploadError) throw uploadError;
    if (signal?.aborted) throw new Error('Операция отменена.');
    progress('Публикация книги…');
    const { error } = await supabase.from('encyclopedia_books').insert({
      ...values, id, storage_path, file_name: file.name, size_bytes: file.size, mime_type: 'application/pdf', reader_manifest,
    });
    if (error) throw error;
  } catch (error) {
    // Cleanup can remove unlinked objects only. An ambiguous successful publication remains intact.
    if (parts.length) await pages.remove(parts).catch(() => {});
    await bucket.remove([storage_path]).catch(() => {});
    throw error;
  }
}

export async function updateBook(id: string, metadata: BookMetadata) {
  const { error } = await supabase.from('encyclopedia_books').update(validateBookMetadata(metadata)).eq('id', id).select('id').single();
  if (error) throw error;
}

export async function archiveBook(id: string, archived: boolean) {
  const { error } = await supabase.from('encyclopedia_books').update({ is_archived: archived }).eq('id', id).select('id').single();
  if (error) throw error;
}

async function blobBytes(blob: Blob): Promise<ArrayBuffer> {
  if (Platform.OS === 'web') return blob.arrayBuffer();
  if (typeof blob.arrayBuffer === 'function') {
    try { return await blob.arrayBuffer(); } catch { /* RN Blob fallback. */ }
  }
  const data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Ошибка чтения файла.'));
    reader.onerror = () => reject(new Error('Ошибка чтения файла.'));
    reader.readAsDataURL(blob);
  });
  const binary = atob(data.slice(data.indexOf(',') + 1));
  const result = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) result[i] = binary.charCodeAt(i);
  return result.buffer;
}

export async function downloadLibraryBook(scope: LibraryScope, book: LibraryBook, progress: (done: number, total: number) => void, signal: AbortSignal) {
  const manifest = book.reader_manifest;
  if (book.is_archived || !validManifest(manifest)) throw new Error('Книга ещё не подготовлена для чтения.');
  const generation = cacheGeneration(scope.userId);
  const assertCurrent = () => {
    if (signal.aborted) throw new Error('Скачивание отменено.');
    if (generation !== cacheGeneration(scope.userId)) throw new Error('Сеанс завершён.');
  };
  let savedPage = 1;
  try {
    await withCacheLock(scope.userId, async () => {
      assertCurrent();
      savedPage = (await localBooks(scope)).find(item => item.book.id === book.id)?.page ?? 1;
      await removeLocalBook(scope, book.id);
    });
    let done = 0;
    let nextPage = 1;
    for (let index = 0; index < manifest.parts.length; index++) {
      assertCurrent();
      const expected = manifest.parts[index];
      const { data, error } = await supabase.storage.from(READER_BUCKET).download(partPath(book.id, index), {}, { signal, cache: 'no-store' });
      if (error || !data) throw error ?? new Error('Не удалось скачать книгу.');
      const bytes = await blobBytes(data);
      if (bytes.byteLength !== expected.bytes) throw new Error('Скачанная часть книги повреждена.');
      await validatePackedPages(bytes, nextPage, expected.pages);
      nextPage += expected.pages;
      await withCacheLock(scope.userId, async () => {
        assertCurrent();
        await savePack(scope, book.id, index, bytes);
      });
      done += expected.bytes;
      progress(done, manifest.bytes);
    }
    return await withCacheLock(scope.userId, async () => {
      assertCurrent();
      return recordDownload(scope, book, savedPage);
    });
  } catch (error) {
    await withCacheLock(scope.userId, async () => {
      if (generation === cacheGeneration(scope.userId)) await removeLocalBook(scope, book.id).catch(() => {});
    });
    throw error;
  }
}
