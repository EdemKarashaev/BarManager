import AsyncStorage from '@react-native-async-storage/async-storage';
import { Directory, File, Paths } from 'expo-file-system';
import JSZip from 'jszip';
import { Platform } from 'react-native';
import { cacheGeneration, withCacheLock } from './cache-lock';
import { MAX_PAGE_BYTES, clampPage, isBookId, pagePart, validManifest, type LibraryBook, type LibraryScope, type LocalBook } from './library-reader-model';

const PREFIX = 'bm:reader:v1:';
const DB = 'bar-manager-offline-library-v1';
const STORE = 'book-parts';
function userPrefix(userId: string) { return PREFIX + userId + ':'; }
function scopePrefix(scope: LibraryScope) { return userPrefix(scope.userId) + scope.roleId + ':'; }
function bookKey(scope: LibraryScope, bookId: string) { return scopePrefix(scope) + bookId; }
function bookmarkKey(scope: LibraryScope, bookId: string) { return scopePrefix(scope) + 'bookmark:' + bookId; }
function packKey(scope: LibraryScope, bookId: string, index: number) { return bookKey(scope, bookId) + ':' + index; }
function root(userId: string) { return new Directory(Paths.document, 'offline-library-v1', encodeURIComponent(userId)); }
function folder(scope: LibraryScope, bookId: string) { return new Directory(root(scope.userId), String(scope.roleId), bookId); }
function packFile(scope: LibraryScope, bookId: string, index: number) { return new File(folder(scope, bookId), index + '.zip'); }

function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function dbOperation<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await database();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = action(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error('Локальное хранилище недоступно.'));
    });
  } finally { db.close(); }
}

async function clearWebPrefix(prefix: string) {
  const db = await database();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const req = tx.objectStore(STORE).openCursor(IDBKeyRange.bound(prefix, prefix + '\uffff'));
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        cursor.delete();
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error('Не удалось очистить книги.'));
    });
  } finally { db.close(); }
}
export async function savePack(scope: LibraryScope, bookId: string, index: number, bytes: ArrayBuffer) {
  if (!isBookId(bookId)) throw new Error('Некорректный идентификатор книги.');
  if (Platform.OS === 'web') {
    await dbOperation('readwrite', store => store.put(bytes, packKey(scope, bookId, index)));
    return;
  }
  const dir = folder(scope, bookId);
  dir.create({ idempotent: true, intermediates: true });
  const file = packFile(scope, bookId, index);
  file.create({ overwrite: true });
  await file.write(new Uint8Array(bytes));
  if (file.size !== bytes.byteLength) throw new Error('Часть книги сохранена не полностью.');
}
async function getPack(scope: LibraryScope, bookId: string, index: number): Promise<ArrayBuffer> {
  if (Platform.OS === 'web') {
    const bytes = await dbOperation('readonly', store => store.get(packKey(scope, bookId, index)));
    if (!(bytes instanceof ArrayBuffer)) throw new Error('Локальная копия книги недоступна.');
    return bytes;
  }
  const file = packFile(scope, bookId, index);
  if (!file.exists) throw new Error('Локальная копия книги недоступна.');
  return file.arrayBuffer();
}

function parseRecord(raw: string | null): LocalBook | null {
  if (!raw) return null;
  try {
    const result = JSON.parse(raw) as LocalBook;
    if (!isBookId(result.book?.id) || !validManifest(result.book.reader_manifest) || result.book.is_archived) return null;
    return { ...result, page: clampPage(result.page, result.book.reader_manifest.pages) };
  } catch { return null; }
}
export async function localBooks(scope: LibraryScope): Promise<LocalBook[]> {
  const keys = (await AsyncStorage.getAllKeys()).filter(key => key.startsWith(scopePrefix(scope)));
  const records = await AsyncStorage.multiGet(keys);
  return records.map(([key, raw]) => {
    const record = parseRecord(raw);
    return record && key === bookKey(scope, record.book.id) ? record : null;
  }).filter((record): record is LocalBook => !!record);
}
export async function recordDownload(scope: LibraryScope, book: LibraryBook, savedPage = 1) {
  if (!validManifest(book.reader_manifest) || book.is_archived) throw new Error('Книга недоступна.');
  const previous = parseRecord(await AsyncStorage.getItem(bookKey(scope, book.id)));
  const bookmark = await AsyncStorage.getItem(bookmarkKey(scope, book.id));
  const record: LocalBook = { book, page: clampPage(previous?.page ?? (bookmark === null ? savedPage : Number(bookmark)), book.reader_manifest.pages), savedAt: Date.now() };
  await AsyncStorage.setItem(bookKey(scope, book.id), JSON.stringify(record));
  return record;
}
export async function markPage(scope: LibraryScope, bookId: string, page: number, generation: number) {
  await withCacheLock(scope.userId, async () => {
    if (cacheGeneration(scope.userId) !== generation) return;
    const k = bookKey(scope, bookId);
    const record = parseRecord(await AsyncStorage.getItem(k));
    if (!record || !record.book.reader_manifest) return;
    const next = clampPage(page, record.book.reader_manifest.pages);
    await AsyncStorage.multiSet([[k, JSON.stringify({ ...record, page: next })], [bookmarkKey(scope, bookId), String(next)]]);
  });
}
export async function validatePackedPages(bytes: ArrayBuffer, firstPage: number, count: number) {
  const zip = await JSZip.loadAsync(bytes, { checkCRC32: true });
  const entries = Object.values(zip.files).filter(file => !file.dir);
  if (entries.length !== count) throw new Error('В загруженной части книги отсутствуют страницы.');
  for (let page = firstPage; page < firstPage + count; page++) {
    const file = zip.file(`p${page}.jpg`);
    if (!file) throw new Error('В загруженной части книги отсутствует страница.');
    const data = await file.async('uint8array');
    if (data.length < 4 || data.length > MAX_PAGE_BYTES || data[0] !== 255 || data[1] !== 216 || data[2] !== 255) throw new Error('Не удалось проверить страницу книги.');
  }
}
export async function readPage(scope: LibraryScope, book: LibraryBook, page: number) {
  if (!validManifest(book.reader_manifest) || !isBookId(book.id)) throw new Error('Книга недоступна.');
  const part = pagePart(book.reader_manifest, page);
  const bytes = await getPack(scope, book.id, part);
  if (bytes.byteLength !== book.reader_manifest.parts[part].bytes) throw new Error('Копия повреждена. Скачайте книгу повторно.');
  const archive = await JSZip.loadAsync(bytes);
  const entry = archive.file(`p${page}.jpg`);
  if (!entry) throw new Error('Страница не найдена. Скачайте книгу повторно.');
  const data = await entry.async('uint8array');
  if (data.length < 4 || data.length > MAX_PAGE_BYTES || data[0] !== 255 || data[1] !== 216 || data[2] !== 255) throw new Error('Некорректная страница.');
  const base64 = await entry.async('base64');
  return 'data:image/jpeg;base64,' + base64;
}
export async function removeLocalBook(scope: LibraryScope, bookId: string) {
  // Remove the published local manifest first; incomplete files cannot be opened.
  await AsyncStorage.removeItem(bookKey(scope, bookId));
  if (Platform.OS === 'web') await clearWebPrefix(bookKey(scope, bookId) + ':');
  else {
    const dir = folder(scope, bookId);
    if (dir.exists) await dir.delete();
  }
}
export async function clearLibraryCache(userId: string) {
  const keys = (await AsyncStorage.getAllKeys()).filter(key => key.startsWith(userPrefix(userId)));
  await AsyncStorage.multiRemove(keys);
  if (Platform.OS === 'web') await clearWebPrefix(userPrefix(userId));
  else {
    const dir = root(userId);
    if (dir.exists) await dir.delete();
  }
}
export async function reconcileLocalBooks(scope: LibraryScope, books: LibraryBook[], generation: number) {
  return withCacheLock(scope.userId, async () => {
    if (cacheGeneration(scope.userId) !== generation) return [];
    const byId = new Map(books.filter(book => !book.is_archived && validManifest(book.reader_manifest)).map(book => [book.id, book]));
    const retained: LocalBook[] = [];
    for (const local of await localBooks(scope)) {
      const updated = byId.get(local.book.id);
      if (!updated || JSON.stringify(updated.reader_manifest) !== JSON.stringify(local.book.reader_manifest)) {
        await removeLocalBook(scope, local.book.id);
      } else {
        const record = { ...local, book: updated };
        await AsyncStorage.setItem(bookKey(scope, updated.id), JSON.stringify(record));
        retained.push(record);
      }
    }
    return retained;
  });
}
