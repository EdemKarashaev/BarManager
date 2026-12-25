import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { addBook, archiveBook, deleteBook, exportLibraryPdf, downloadLibraryBook, fetchLibrary, updateBook, type LibraryBook } from '@/lib/encyclopedia-library';
import { LibraryBookReader } from '@/components/library-book-reader';
import { cacheGeneration, withCacheLock } from '@/lib/cache-lock';
import { localBooks, reconcileLocalBooks, removeLocalBook, readingBookmark, clearStreamingCache } from '@/lib/library-cache';
import { validatePdfFile, validManifest, cachedBookBytes, isFullyDownloaded, type LocalBook } from '@/lib/library-reader-model';
import { type BookMetadata } from '@/lib/encyclopedia-library-model';
import { usePermissions } from '@/lib/permissions';
import { useAuth } from '@/providers/auth';
import { useAppTheme } from '@/providers/theme';

const empty: BookMetadata = { title: '', author: '', description: '' };

function errorMessage(error: unknown) {
  return typeof error === 'object' && error && 'message' in error
    ? String(error.message) : 'Не удалось выполнить операцию. Попробуйте ещё раз.';
}

export function EncyclopediaLibrary() {
  const { colors } = useAppTheme();
  const { session, staff, offline } = useAuth();
  const userId = session?.user.id ?? '';
  const roleId = staff?.roleId ?? -1;
  const scope = useMemo(() => ({ userId, roleId }), [userId, roleId]);
  const { canRead, canManage } = usePermissions();
  const read = !!session && canRead('encyclopedia');
  const admin = read && !!staff?.isAdmin && canManage('encyclopedia');
  const [books, setBooks] = useState<LibraryBook[]>([]);
  const [local, setLocal] = useState<LocalBook[]>([]);
  const [reading, setReading] = useState<{ id: string; page: number }>();
  const [taskLabel, setTaskLabel] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<string>();
  const [revision, setRevision] = useState(0);
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [metadata, setMetadata] = useState<BookMetadata>(empty);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const task = useRef<AbortController | null>(null);
  useEffect(() => () => { task.current?.abort(); }, []);
  const pageChanged = useCallback((id: string, page: number) => {
    setLocal(previous => previous.map(item => item.book.id === id ? { ...item, page } : item));
    const generation = cacheGeneration(scope.userId);
    void localBooks(scope).then(items => { if (generation === cacheGeneration(scope.userId)) setLocal(items); }).catch(() => {});
  }, [scope]);

  useFocusEffect(useCallback(() => {
    void revision; void admin;
    let alive = true;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20000);
    const generation = cacheGeneration(scope.userId);
    setLoading(true);
    setLoadError('');
    if (read) void (async () => {
      const downloaded = await localBooks(scope);
      if (!alive) return;
      if (offline) {
        setBooks(downloaded.map(item => item.book));
        setLocal(downloaded);
        return;
      }
      try {
        const result = await fetchLibrary(controller.signal);
        if (!alive) return;
        const retained = await reconcileLocalBooks(scope, result, generation);
        if (alive) { setBooks(result); setLocal(retained); }
      } catch {
        if (alive) {
          setBooks(downloaded.map(item => item.book));
          setLocal(downloaded);
          setLoadError('Не удалось обновить библиотеку. Доступны скачанные книги.');
        }
      }
    })().catch(() => {
      if (alive) setLoadError('Не удалось прочитать локальную библиотеку.');
    }).finally(() => {
      if (alive) setLoading(false);
      clearTimeout(timeout);
    });
    else setLoading(false);
    return () => { alive = false; clearTimeout(timeout); controller.abort(); };
  }, [read, admin, offline, scope, revision]));

  function start(book?: LibraryBook) {
    if (!admin || busy) return;
    setError('');
    setEditing(book?.id ?? 'new');
    setMetadata(book ? { title: book.title, author: book.author, description: book.description } : empty);
    setFile(null);
  }

  function cancel() {
    setEditing(null); setMetadata(empty); setFile(null); setError('');
  }

  async function mutate(action: (signal: AbortSignal) => Promise<void>, close = false) {
    if (!admin || lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    const controller = new AbortController();
    task.current = controller;
    setTaskLabel('Сохранение…');
    try {
      await action(controller.signal);
      if (close) cancel();
      setRevision(value => value + 1);
    } catch (e) {
      setError(errorMessage(e));
    } finally { task.current = null; lock.current = false; setBusy(false); setTaskLabel(''); }
  }

  function save() {
    if (!editing || !admin) return;
    if (editing === 'new') {
      if (!file) { setError('Выберите файл книги.'); return; }
      void mutate(signal => addBook(metadata, file, setTaskLabel, signal), true);
    } else {
      void mutate(() => updateBook(editing, metadata), true);
    }
  }

  async function download(book: LibraryBook) {
    if (!read || offline || lock.current) return;
    lock.current = true; setBusy(true); setError('');
    const controller = new AbortController();
    task.current = controller;
    setTaskLabel('Скачивание книги…');
    try {
      if (Platform.OS === 'web' && navigator.storage?.persist) {
        void navigator.storage.persist().catch(() => {});
      }
      const record = await downloadLibraryBook(scope, book, (done, total) => setTaskLabel(`Скачивание: ${Math.round(100 * done / total)}%`), controller.signal);
      setLocal(previous => [...previous.filter(item => item.book.id !== book.id), record]);
      setReading({ id: book.id, page: record.page });
    } catch (e) {
      if (!controller.signal.aborted) setError(errorMessage(e));
      setLocal(await localBooks(scope).catch(() => []));
    } finally { task.current = null; lock.current = false; setBusy(false); setTaskLabel(''); }
  }

  async function downloadPdf(book: LibraryBook) {
    if (!read || offline || lock.current) return;
    lock.current = true; setBusy(true); setError(''); setNotice('');
    const controller = new AbortController(); task.current = controller;
    setTaskLabel(Platform.OS === 'android' ? 'Выберите папку для PDF (Загрузки или вложенная папка)…' : 'Скачивание оригинала PDF…');
    try {
      const result = await exportLibraryPdf(scope, book, controller.signal);
      if (result === 'downloaded') setNotice(Platform.OS === 'web' ? 'PDF передан браузеру для скачивания.' : 'PDF сохранён в выбранной папке.');
      if (result === 'shared') setNotice('Для сохранения PDF выберите «Сохранить в Файлы».');
    } catch (e) { if (!controller.signal.aborted) setError(errorMessage(e)); }
    finally { task.current = null; lock.current = false; setBusy(false); setTaskLabel(''); }
  }

  function removeBook(book: LibraryBook) {
    if (!admin || offline || !confirmDelete || confirmDelete !== book.id) return;
    setConfirmDelete(undefined); setNotice('');
    void mutate(async () => {
      try { await deleteBook(book); }
      catch (e) {
        setRevision(value => value + 1);
        throw new Error('Не удалось завершить удаление. Если книга скрыта, повторите удаление: ' + errorMessage(e));
      }
      setBooks(previous => previous.filter(item => item.id !== book.id));
      setLocal(previous => previous.filter(item => item.book.id !== book.id));
      setReading(previous => previous?.id === book.id ? undefined : previous);
      await withCacheLock(scope.userId, () => removeLocalBook(scope, book.id)).catch(() => {});
      setNotice('Книга удалена из библиотеки.');
    });
  }

  async function removeDownload(book: LibraryBook) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError('');
    try {
      await withCacheLock(scope.userId, () => removeLocalBook(scope, book.id));
      setLocal(previous => previous.filter(item => item.book.id !== book.id));
      if (offline) setBooks(previous => previous.filter(item => item.id !== book.id));
    } catch (e) { setError(errorMessage(e)); }
    finally { lock.current = false; setBusy(false); }
  }

  const panel = [styles.panel, { backgroundColor: colors.surface, borderColor: colors.border }];
  const inputStyle = [styles.input, { backgroundColor: colors.input, borderColor: colors.border, color: colors.text }];
  const text = { color: colors.text, fontSize: 15, lineHeight: 22 };
  const muted = { color: colors.muted, fontSize: 13, lineHeight: 19 };
  const heading = { color: colors.text, fontSize: 19, fontWeight: '700' as const };

  if (!read) return null;
  const visible = books.filter(book => !book.is_archived || admin);
  const readBook = visible.find(book => book.id === reading?.id && !book.is_archived);
  const readRecord = readBook && reading ? { book: readBook, page: reading.page, savedAt: 0 } : undefined;
  const cacheBytes = local.filter(item => !isFullyDownloaded(item)).reduce((sum, item) => sum + cachedBookBytes(item), 0);
  const fullBytes = local.filter(isFullyDownloaded).reduce((sum, item) => sum + cachedBookBytes(item), 0);
  async function openBook(book: LibraryBook) {
    if (lock.current) return;
    const generation = cacheGeneration(scope.userId);
    try {
      const page = await readingBookmark(scope, book);
      if (generation === cacheGeneration(scope.userId)) setReading({ id: book.id, page });
    } catch (e) { setError(errorMessage(e)); }
  }
  async function clearCache() {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError('');
    try {
      await clearStreamingCache(scope);
      const items = await localBooks(scope);
      setLocal(items);
      if (offline) setBooks(items.map(item => item.book));
    } catch (e) { setError(errorMessage(e)); }
    finally { lock.current = false; setBusy(false); }
  }

  return <View style={{ gap: 12 }}>
    <Text accessibilityRole="header" style={heading}>Барная библиотека</Text>
    <Text style={muted}>{offline ? 'Автономный режим · скачанные книги' : 'Читайте сразу через интернет или скачайте всю книгу для офлайн-доступа.'}</Text>
    {readRecord && <LibraryBookReader key={readRecord.book.id} scope={scope} record={readRecord} offline={offline} onClose={() => setReading(undefined)} onPage={pageChanged} />}
    <View style={panel}>
      <Text style={muted}>На устройстве: {(fullBytes / 1048576).toFixed(1)} МБ офлайн · {(cacheBytes / 1048576).toFixed(1)} МБ временный кеш</Text>
      <LibraryButton label="Очистить кеш чтения" disabled={busy || cacheBytes === 0} onPress={() => void clearCache()} />
    </View>
    {admin && !editing && Platform.OS === 'web' && <LibraryButton label="＋ Добавить книгу" disabled={busy} onPress={() => start()} primary />}
    {admin && Platform.OS !== 'web' && <Text style={muted}>Добавление PDF — в веб-версии. Здесь доступны скачивание, чтение и редактирование описаний.</Text>}
    {admin && editing && <View style={panel}>
      <Text style={heading}>{editing === 'new' ? 'Новая книга' : 'Редактировать книгу'}</Text>
      <Text style={muted}>Название *</Text>
      <TextInput value={metadata.title} editable={!busy} maxLength={200} accessibilityLabel="Название книги"
        onChangeText={title => setMetadata(value => ({ ...value, title }))} style={inputStyle} />
      <Text style={muted}>Автор</Text>
      <TextInput value={metadata.author} editable={!busy} maxLength={200} accessibilityLabel="Автор книги"
        onChangeText={author => setMetadata(value => ({ ...value, author }))} style={inputStyle} />
      <Text style={muted}>Описание</Text>
      <TextInput value={metadata.description} editable={!busy} maxLength={4000} multiline accessibilityLabel="Описание книги"
        onChangeText={description => setMetadata(value => ({ ...value, description }))} style={[...inputStyle, { minHeight: 100, textAlignVertical: 'top' }]} />
      {editing === 'new' && Platform.OS === 'web' && <>
        <Text style={muted}>Файл PDF · до 200 МБ и 1000 страниц</Text>
        <input type="file" aria-label="Файл книги" accept=".pdf,application/pdf" disabled={busy}
          style={{ color: colors.text, fontSize: 14, maxWidth: '100%' }}
          onChange={event => {
            setError('');
            const chosen = event.currentTarget.files?.[0] ?? null;
            setFile(null);
            if (!chosen) return;
            try { validatePdfFile(chosen); setFile(chosen); }
            catch (e) { setError(errorMessage(e)); event.currentTarget.value = ''; }
          }} />
        {file && <Text style={muted}>{file.name}</Text>}
      </>}
      <View style={styles.actions}><LibraryButton label={busy ? "Сохранение…" : "Сохранить"} disabled={busy} onPress={save} primary /><LibraryButton label="Отмена" disabled={busy} onPress={cancel} /></View>
    </View>}
    {!!taskLabel && <View style={panel}>
      <ActivityIndicator color={colors.primary} />
      <Text style={text}>{taskLabel}</Text>
      <LibraryButton label="Отменить операцию" disabled={false} onPress={() => task.current?.abort()} />
    </View>}
    {!!loadError && <View style={panel}><Text style={muted}>{loadError}</Text><LibraryButton label="Повторить" disabled={busy} onPress={() => setRevision(value => value + 1)} /></View>}
    {!!notice && <Text accessibilityRole="alert" style={muted}>{notice}</Text>}
    {!!error && <Text accessibilityRole="alert" style={{ color: colors.error }}>{error}</Text>}
    {loading ? <ActivityIndicator color={colors.primary} /> : visible.length === 0 ? <View style={panel}>
      <Text style={heading}>{offline ? 'Нет скачанных книг' : 'Пока здесь нет книг'}</Text>
      <Text style={muted}>{offline ? 'Подключитесь к интернету, чтобы скачать материалы.' : admin ? 'Добавьте PDF, название и описание. Книга появится после подготовки всех страниц.' : 'Материалы появятся после добавления администратором.'}</Text>
    </View> : visible.map(book => {
      const saved = local.find(item => item.book.id === book.id);
      const manifest = validManifest(book.reader_manifest) ? book.reader_manifest : null;
      return <View key={book.id} style={panel}>
        <Text style={heading}>{book.title}</Text>
        {!!book.author && <Text style={muted}>{book.author}</Text>}
        {!!book.description && <Text selectable style={text}>{book.description}</Text>}
        <Text style={muted}>{manifest ? `PDF · ${manifest.pages} стр. · ${(manifest.bytes / 1048576).toFixed(1)} МБ` : 'Книга не подготовлена для чтения'}{book.delete_pending ? ' · Удаление не завершено' : book.is_archived ? ' · Скрыта' : ''}</Text>
        {saved && manifest && <>
          <Text style={{ color: colors.success, fontSize: 13, fontWeight: '600' }}>{isFullyDownloaded(saved) ? '✓ Скачано полностью' : 'Кеш: ' + (cachedBookBytes(saved) / 1048576).toFixed(1) + ' МБ'} · страница {saved.page} из {manifest.pages}</Text>
          <View style={{ height: 5, backgroundColor: colors.border, borderRadius: 3 }}>
            <View style={{ height: 5, borderRadius: 3, backgroundColor: colors.primary, width: `${100 * saved.page / manifest.pages}%` }} />
          </View>
        </>}
        <View style={styles.actions}>
          {!book.is_archived && manifest && <LibraryButton label={saved && saved.page > 1 ? 'Продолжить чтение' : 'Читать'} disabled={busy || (offline && !saved)} onPress={() => void openBook(book)} primary />}
          {!book.is_archived && manifest && (!saved || !isFullyDownloaded(saved)) && <LibraryButton label="Скачать для офлайн" disabled={busy || offline} onPress={() => void download(book)} />}
          {!book.is_archived && book.mime_type === 'application/pdf' && <LibraryButton label="Скачать PDF" disabled={busy || offline} onPress={() => void downloadPdf(book)} />}
          {saved && <LibraryButton label="Удалить с устройства" disabled={busy} onPress={() => void removeDownload(book)} />}
          {saved && isFullyDownloaded(saved) && !offline && <LibraryButton label="Проверить офлайн-копию" disabled={busy} onPress={() => void download(book)} />}
          {admin && !book.delete_pending && <LibraryButton label="Редактировать" disabled={busy} onPress={() => start(book)} />}
          {admin && <LibraryButton label={book.delete_pending ? "Повторить удаление" : "Удалить книгу"} disabled={busy || offline} onPress={() => setConfirmDelete(book.id)} />}
          {admin && !book.delete_pending && <LibraryButton label={book.is_archived ? 'Восстановить' : 'Скрыть'} disabled={busy} onPress={() => void mutate(() => archiveBook(book.id, !book.is_archived))} />}
        </View>
        {admin && confirmDelete === book.id && <View style={{ gap: 8 }}>
          <Text style={{ color: colors.error }}>Удалить «{book.title}» из общей библиотеки? Это действие нельзя отменить. Уже экспортированные PDF останутся на устройствах.</Text>
          <View style={styles.actions}>
            <LibraryButton label="Удалить окончательно" disabled={busy || offline} onPress={() => removeBook(book)} />
            <LibraryButton label="Отмена" disabled={busy} onPress={() => setConfirmDelete(undefined)} />
          </View>
        </View>}
      </View>;
    })}
  </View>;
}

function LibraryButton({ label, onPress, disabled, primary = false }: { label: string; onPress: () => void; disabled: boolean; primary?: boolean }) {
  const { colors } = useAppTheme();
  return <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress}
    style={[styles.button, { borderColor: colors.border, backgroundColor: primary ? colors.input : colors.surface, opacity: disabled ? 0.6 : 1 }]}>
    <Text style={{ color: primary ? colors.primary : colors.text, fontWeight: '700' }}>{label}</Text>
  </Pressable>;
}

const styles = StyleSheet.create({
  panel: { padding: 15, borderRadius: 13, borderWidth: 1, gap: 9 },
  input: { borderWidth: 1, borderRadius: 9, padding: 10, fontSize: 15, minHeight: 44 },
  button: { borderWidth: 1, borderRadius: 9, alignItems: 'center', justifyContent: 'center', minHeight: 42, paddingHorizontal: 13, paddingVertical: 9 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
});

