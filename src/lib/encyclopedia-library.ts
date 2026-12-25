import * as Crypto from 'expo-crypto';
import { Platform } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import { File as ExpoFile, FileMode } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { supabase } from './supabase';
import { LIBRARY_BUCKET, validateBookMetadata, type BookMetadata } from './encyclopedia-library-model';
import { READER_BUCKET, ORIGINAL_PARTS_BUCKET, SINGLE_PDF_BYTES, originalPartSizes, originalPartPath, partPath, pdfDownloadName, validManifest, validatePdfFile, type LibraryBook, type LibraryScope } from './library-reader-model';
import { prepareLibraryPdf } from './library-pdf';
import { recordDownload, ensureLibraryPack, trimStreamingCache, blobArrayBuffer } from './library-cache';
import { cacheGeneration, withCacheLock } from './cache-lock';

export type { LibraryBook } from './library-reader-model';
const fields = 'id,title,author,description,storage_path,file_name,size_bytes,mime_type,is_archived,delete_pending,reader_manifest';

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
  const originals: string[] = [];
  const chunks = supabase.storage.from(ORIGINAL_PARTS_BUCKET);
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
    if (file.size <= SINGLE_PDF_BYTES) {
      const { error } = await bucket.upload(storage_path, file, { upsert: false, contentType: 'application/pdf', cacheControl: '0' });
      if (error) throw error;
    } else {
      const sizes = originalPartSizes(file.size);
      let offset = 0;
      for (let index = 0; index < sizes.length; index++) {
        if (signal?.aborted) throw new Error('Операция отменена.');
        const path = originalPartPath(id, index);
        originals.push(path);
        progress('Сохранение оригинала PDF: ' + Math.round(100 * offset / file.size) + '%');
        const { error } = await chunks.upload(path, file.slice(offset, offset + sizes[index]), { upsert: false, contentType: 'application/octet-stream', cacheControl: '0' });
        if (error) throw error;
        offset += sizes[index];
      }
    }
    if (signal?.aborted) throw new Error('Операция отменена.');
    progress('Публикация книги…');
    const { error } = await supabase.from('encyclopedia_books').insert({
      ...values, id, storage_path, file_name: file.name, size_bytes: file.size, mime_type: 'application/pdf', reader_manifest,
    });
    if (error) throw error;
  } catch (error) {
    // Cleanup can remove unlinked objects only. An ambiguous successful publication remains intact.
    if (parts.length) await pages.remove(parts).catch(() => {});
    if (originals.length) await chunks.remove(originals).catch(() => {});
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

export async function downloadLibraryBook(scope: LibraryScope, book: LibraryBook, progress: (done: number, total: number) => void, signal: AbortSignal) {
  const manifest = book.reader_manifest;
  if (book.is_archived || !validManifest(manifest)) throw new Error('Книга ещё не подготовлена для чтения.');
  const generation = cacheGeneration(scope.userId);
  const check = () => {
    if (signal.aborted || generation !== cacheGeneration(scope.userId)) throw new Error('Скачивание отменено.');
  };
  try {
    let done = 0;
    for (let index = 0; index < manifest.parts.length; index++) {
      check();
      await ensureLibraryPack(scope, book, index, signal, true, false, generation);
      done += manifest.parts[index].bytes;
      progress(done, manifest.bytes);
    }
    return await withCacheLock(scope.userId, async () => {
      check();
      return recordDownload(scope, book);
    });
  } catch (error) {
    await withCacheLock(scope.userId, async () => {
      if (generation === cacheGeneration(scope.userId)) await trimStreamingCache(scope).catch(() => {});
    });
    throw error;
  }
}

// Hide first, remove files via Storage API, then delete metadata. If interrupted,
// the database guard keeps the book archived and the administrator can retry.
export async function deleteBook(book: LibraryBook): Promise<void> {
  const marked = await supabase.from('encyclopedia_books').update({ is_archived: true, delete_pending: true }).eq('id', book.id).select('id').single();
  if (marked.error) throw marked.error;
  const original = await supabase.storage.from(LIBRARY_BUCKET).remove([book.storage_path]);
  if (original.error) throw original.error;
  if (book.size_bytes > SINGLE_PDF_BYTES) {
    const chunks = await supabase.storage.from(ORIGINAL_PARTS_BUCKET).remove(originalPartSizes(book.size_bytes).map((_, index) => originalPartPath(book.id, index)));
    if (chunks.error) throw chunks.error;
  }
  const pages = supabase.storage.from(READER_BUCKET);
  for (let batch = 0; batch <= 10; batch++) {
    const listed = await pages.list(book.id, { limit: 100 });
    if (listed.error) throw listed.error;
    if (!listed.data.length) break;
    if (batch === 10) throw new Error('Не все страницы удалось удалить. Повторите операцию.');
    const removed = await pages.remove(listed.data.map(item => `${book.id}/${item.name}`));
    if (removed.error) throw removed.error;
  }
  const result = await supabase.from('encyclopedia_books').delete().eq('id', book.id).select('id').single();
  if (result.error) throw result.error;
}

// Original PDF, independent of the offline rendered-page cache.
export async function exportLibraryPdf(scope: LibraryScope, book: LibraryBook, signal: AbortSignal): Promise<'downloaded' | 'shared' | 'cancelled'> {
  if (book.is_archived || book.mime_type !== 'application/pdf') throw new Error('Оригинал PDF недоступен.');
  const generation = cacheGeneration(scope.userId);
  const check = () => {
    if (signal.aborted || generation !== cacheGeneration(scope.userId)) throw new Error('Скачивание отменено.');
  };
  check();
  const name = pdfDownloadName(book.file_name);
  if (book.size_bytes > SINGLE_PDF_BYTES) return exportChunkedPdf(book, name, signal, check);
  const bucket = supabase.storage.from(LIBRARY_BUCKET);
  if (Platform.OS === 'web') {
    const { data, error } = await bucket.download(book.storage_path, {}, { signal, cache: 'no-store' });
    if (error || !data) throw error ?? new Error('Не удалось скачать PDF.');
    check();
    if (data.size !== book.size_bytes) throw new Error('PDF скачан не полностью.');
    const url = URL.createObjectURL(data);
    const link = document.createElement('a');
    link.href = url; link.download = name;
    document.body.appendChild(link);
    try { link.click(); } finally { link.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000); }
    return 'downloaded';
  }
  const saf = FileSystem.StorageAccessFramework;
  const permission = Platform.OS === 'android'
    ? await saf.requestDirectoryPermissionsAsync(saf.getUriForDirectoryInRoot('Download')) : null;
  if (permission && !permission.granted) return 'cancelled';
  check();
  if (!FileSystem.cacheDirectory) throw new Error('Хранилище устройства недоступно.');
  const dir = FileSystem.cacheDirectory + 'library-pdf-' + Crypto.randomUUID() + '/';
  const target = dir + encodeURIComponent(name);
  await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
  try {
    const { data, error } = await bucket.createSignedUrl(book.storage_path, 300);
    if (error || !data) throw new Error('Не удалось получить PDF.');
    check();
    const download = FileSystem.createDownloadResumable(data.signedUrl, target);
    const cancel = () => { void download.cancelAsync().catch(() => {}); };
    signal.addEventListener('abort', cancel, { once: true });
    let result;
    try { result = await download.downloadAsync(); } finally { signal.removeEventListener('abort', cancel); }
    check();
    const info = await FileSystem.getInfoAsync(target);
    if (!result || result.status !== 200 || !info.exists || info.size !== book.size_bytes) throw new Error('PDF скачан не полностью.');
    if (permission?.granted) {
      const output = await saf.createFileAsync(permission.directoryUri, name.slice(0, -4), 'application/pdf');
      try {
        check();
        const bytes = await FileSystem.readAsStringAsync(target, { encoding: FileSystem.EncodingType.Base64 });
        check();
        await saf.writeAsStringAsync(output, bytes, { encoding: FileSystem.EncodingType.Base64 });
      } catch (e) { await saf.deleteAsync(output, { idempotent: true }).catch(() => {}); throw e; }
      return 'downloaded';
    }
    if (!(await Sharing.isAvailableAsync())) throw new Error('Сохранение файлов на устройстве недоступно.');
    check();
    await Sharing.shareAsync(target, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle: 'Сохранить PDF в Файлы' });
    return 'shared';
  } finally { await FileSystem.deleteAsync(dir, { idempotent: true }).catch(() => {}); }
}

async function exportChunkedPdf(book: LibraryBook, name: string, signal: AbortSignal, check: () => void): Promise<'downloaded' | 'shared' | 'cancelled'> {
  const sizes = originalPartSizes(book.size_bytes);
  const bucket = supabase.storage.from(ORIGINAL_PARTS_BUCKET);
  async function get(index: number) {
    check();
    const { data, error } = await bucket.download(originalPartPath(book.id, index), {}, { signal, cache: 'no-store' });
    if (error || !data || data.size !== sizes[index]) throw error ?? new Error('Часть PDF скачана не полностью.');
    check();
    return data;
  }
  if (Platform.OS === 'web') {
    const chunks: Blob[] = [];
    for (let index = 0; index < sizes.length; index++) chunks.push(await get(index));
    check();
    const url = URL.createObjectURL(new Blob(chunks, { type: 'application/pdf' }));
    const link = document.createElement('a');
    link.href = url; link.download = name;
    document.body.appendChild(link);
    try { link.click(); } finally { link.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000); }
    return 'downloaded';
  }
  const saf = FileSystem.StorageAccessFramework;
  const permission = Platform.OS === 'android' ? await saf.requestDirectoryPermissionsAsync(saf.getUriForDirectoryInRoot('Download')) : null;
  if (permission && !permission.granted) return 'cancelled';
  check();
  if (!FileSystem.cacheDirectory) throw new Error('Хранилище устройства недоступно.');
  const dir = FileSystem.cacheDirectory + 'library-pdf-' + Crypto.randomUUID() + '/';
  await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
  const target = new ExpoFile(dir + encodeURIComponent(name));
  try {
    target.create();
    const handle = target.open(FileMode.WriteOnly);
    try {
      for (let index = 0; index < sizes.length; index++) {
        const bytes = new Uint8Array(await blobArrayBuffer(await get(index)));
        check();
        if (bytes.length !== sizes[index]) throw new Error('Часть PDF повреждена.');
        await handle.writeBytes(bytes);
      }
    } finally { handle.close(); }
    check();
    if (target.size !== book.size_bytes) throw new Error('PDF скачан не полностью.');
    if (permission?.granted) {
      const output = await saf.createFileAsync(permission.directoryUri, name.slice(0, -4), 'application/pdf');
      try {
        const reader = target.open(FileMode.ReadOnly);
        try {
          const writer = new ExpoFile(output).open(FileMode.WriteOnly);
          try {
            for (const size of sizes) {
              check();
              const data = await reader.readBytes(size);
              if (data.length !== size) throw new Error('Ошибка чтения PDF.');
              await writer.writeBytes(data);
            }
          } finally { writer.close(); }
        } finally { reader.close(); }
      } catch (e) { await saf.deleteAsync(output, { idempotent: true }).catch(() => {}); throw e; }
      return 'downloaded';
    }
    if (!(await Sharing.isAvailableAsync())) throw new Error('Сохранение файлов на устройстве недоступно.');
    await Sharing.shareAsync(target.uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle: 'Сохранить PDF в Файлы' });
    return 'shared';
  } finally { await FileSystem.deleteAsync(dir, { idempotent: true }).catch(() => {}); }
}
