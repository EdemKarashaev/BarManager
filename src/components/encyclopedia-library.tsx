import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { addBook, archiveBook, openLibraryBook, fetchLibrary, updateBook, type LibraryBook } from '@/lib/encyclopedia-library';
import { validateBookFile, type BookMetadata } from '@/lib/encyclopedia-library-model';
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
  const { session, staff } = useAuth();
  const { canRead, canManage } = usePermissions();
  const read = !!session && canRead('encyclopedia');
  const admin = read && !!staff?.isAdmin && canManage('encyclopedia');
  const [books, setBooks] = useState<LibraryBook[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [metadata, setMetadata] = useState<BookMetadata>(empty);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);

  useFocusEffect(useCallback(() => {
    void revision; void admin;
    let alive = true;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20000);
    setBooks([]);
    setLoading(true);
    setLoadError('');
    if (read) void fetchLibrary(controller.signal).then(result => {
      if (alive) setBooks(result);
    }).catch(() => {
      if (alive) setLoadError('Не удалось загрузить библиотеку.');
    }).finally(() => {
      if (alive) setLoading(false);
      clearTimeout(timeout);
    });
    else setLoading(false);
    return () => { alive = false; clearTimeout(timeout); controller.abort(); };
  }, [read, admin, revision]));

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

  async function mutate(action: () => Promise<void>, close = false) {
    if (!admin || lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
      if (close) cancel();
      setRevision(value => value + 1);
    } catch (e) {
      setError(errorMessage(e));
    } finally { lock.current = false; setBusy(false); }
  }

  function save() {
    if (!editing || !admin) return;
    if (editing === 'new') {
      if (!file) { setError('Выберите файл книги.'); return; }
      void mutate(() => addBook(metadata, file), true);
    } else {
      void mutate(() => updateBook(editing, metadata), true);
    }
  }

  async function open(book: LibraryBook) {
    if (!read || lock.current) return;
    lock.current = true; setBusy(true); setError('');
    try {
      await openLibraryBook(book);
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

  return <View style={{ gap: 12 }}>
    <Text accessibilityRole="header" style={heading}>Барная библиотека</Text>
    {admin && !editing && Platform.OS === 'web' && <LibraryButton label="＋ Добавить книгу" disabled={busy} onPress={() => start()} primary />}
    {admin && Platform.OS !== 'web' && <Text style={muted}>Новые файлы можно загрузить в веб-версии. Здесь доступны чтение и редактирование описаний.</Text>}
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
        <Text style={muted}>Файл (PDF, EPUB, DOCX, TXT; до 50 МБ)</Text>
        <input type="file" aria-label="Файл книги" accept=".pdf,.epub,.docx,.txt" disabled={busy}
          style={{ color: colors.text, fontSize: 14, maxWidth: '100%' }}
          onChange={event => {
            setError('');
            const chosen = event.currentTarget.files?.[0] ?? null;
            setFile(null);
            if (!chosen) return;
            try { validateBookFile(chosen); setFile(chosen); }
            catch (e) { setError(errorMessage(e)); event.currentTarget.value = ''; }
          }} />
        {file && <Text style={muted}>{file.name}</Text>}
      </>}
      <View style={styles.actions}><LibraryButton label={busy ? "Сохранение…" : "Сохранить"} disabled={busy} onPress={save} primary /><LibraryButton label="Отмена" disabled={busy} onPress={cancel} /></View>
    </View>}
    {!!error && <Text accessibilityRole="alert" style={{ color: colors.error }}>{error}</Text>}
    {loading ? <ActivityIndicator color={colors.primary} /> : loadError ? <View style={panel}>
      <Text style={{ color: colors.error }}>{loadError}</Text>
      <LibraryButton label="Повторить" disabled={busy} onPress={() => setRevision(value => value + 1)} />
    </View> : visible.length === 0 ? <View style={panel}>
      <Text style={heading}>Пока здесь нет книг</Text>
      <Text style={muted}>{admin ? 'Добавьте файл, название и описание. Материалы будут доступны сотрудникам с доступом к энциклопедии.' : 'Материалы появятся после добавления администратором.'}</Text>
    </View> : visible.map(book => <View key={book.id} style={panel}>
      <Text style={heading}>{book.title}</Text>
      {!!book.author && <Text style={muted}>{book.author}</Text>}
      {!!book.description && <Text selectable style={text}>{book.description}</Text>}
      <Text style={muted}>{book.file_name} · {(book.size_bytes / 1048576).toFixed(1)} МБ{book.is_archived ? ' · Скрыта' : ''}</Text>
      <View style={styles.actions}>
        <LibraryButton label={Platform.OS === "web" ? "Скачать файл" : "Открыть или сохранить"} disabled={busy} onPress={() => void open(book)} primary />
        {admin && <LibraryButton label="Редактировать" disabled={busy} onPress={() => start(book)} />}
        {admin && <LibraryButton label={book.is_archived ? "Восстановить" : "Скрыть"} disabled={busy} onPress={() => void mutate(() => archiveBook(book.id, !book.is_archived))} />}
      </View>
    </View>)}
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
