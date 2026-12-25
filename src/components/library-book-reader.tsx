import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { cacheGeneration } from '@/lib/cache-lock';
import { markPage, readPage } from '@/lib/library-cache';
import { clampPage, readerTap, type LibraryScope, type LocalBook } from '@/lib/library-reader-model';
import { useAppTheme } from '@/providers/theme';

export function LibraryBookReader({ scope, record, offline, onClose, onPage }: {
  scope: LibraryScope; record: LocalBook; offline: boolean;
  onClose: () => void; onPage: (id: string, page: number) => void;
}) {
  const { colors } = useAppTheme();
  const { width, height } = useWindowDimensions();
  const total = record.book.reader_manifest?.pages ?? 1;
  const [page, setPage] = useState(clampPage(record.page, total));
  const [entry, setEntry] = useState(String(page));
  const [zoom, setZoom] = useState(1);
  const [chromeVisible, setChromeVisible] = useState(true);
  const [result, setResult] = useState<{ page: number; uri?: string; error?: string }>();
  const [retry, setRetry] = useState(0);
  const [saveError, setSaveError] = useState(false);
  const [viewSize, setViewSize] = useState({ width: Math.min(width, 1050), height: Math.max(220, height - 220) });

  useEffect(() => {
    void retry;
    let active = true;
    const controller = new AbortController();
    const generation = cacheGeneration(scope.userId);
    void readPage(scope, record.book, page, controller.signal, !offline).then(async uri => {
      if (!active || cacheGeneration(scope.userId) !== generation) return;
      setResult({ page, uri });
      try {
        await markPage(scope, record.book.id, page, generation);
        if (active && cacheGeneration(scope.userId) === generation) {
          onPage(record.book.id, page);
        }
      } catch {
        if (active) setSaveError(true);
      }
    }).catch(error => {
      if (active) setResult({ page, error: error instanceof Error ? error.message : 'Не удалось прочитать страницу.' });
    });
    return () => { active = false; controller.abort(); };
  }, [scope, record.book, page, retry, onPage, offline]);

  function go(target: number) {
    const next = clampPage(target, total);
    setPage(next); setEntry(String(next)); setZoom(1); setSaveError(false);
  }
  const current = result?.page === page ? result : undefined;
  const pageWidth = Math.max(1, viewSize.width * zoom);
  const pageHeight = Math.max(1, viewSize.height * zoom);

  return <Modal visible animationType="slide" onRequestClose={onClose}>
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }}>
      {chromeVisible && <View style={[styles.top, { borderBottomColor: colors.border }]}>
        <ReaderButton label="‹ Библиотека" onPress={onClose} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text numberOfLines={1} style={{ color: colors.text, fontSize: 16, fontWeight: '700' }}>{record.book.title}</Text>
          <Text style={{ color: colors.muted, fontSize: 12 }}>{offline ? 'Автономное чтение' : 'Чтение с кешированием страниц'}</Text>
        </View>
      </View>}
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface }}
        onLayout={({ nativeEvent }) => setViewSize({ width: Math.min(nativeEvent.layout.width, 1050), height: nativeEvent.layout.height })}>
        {current?.uri ? <ScrollView key={String(page) + ':' + zoom} style={{ flex: 1, width: '100%' }} contentContainerStyle={{ flexGrow: 1, alignItems: 'center' }}>
          <ScrollView horizontal contentContainerStyle={{ alignItems: 'center' }} style={{ maxWidth: '100%' }}>
            <Pressable accessibilityRole="button" accessibilityLabel="Страница книги: края — перелистнуть, центр — показать или скрыть меню"
              onPress={({ nativeEvent }) => {
                const action = readerTap(nativeEvent.locationX, pageWidth, zoom);
                if (action === 'previous') { if (page > 1) go(page - 1); }
                else if (action === 'next') { if (page < total) go(page + 1); }
                else setChromeVisible(value => !value);
              }}>
            <Image source={{ uri: current.uri }} cachePolicy="none" contentFit="contain"
              accessibilityLabel={`Страница ${page} из ${total}`}
              style={{ width: pageWidth, height: pageHeight, backgroundColor: '#ffffff' }} />
            </Pressable>
          </ScrollView>
        </ScrollView> : current?.error ? <View style={{ padding: 22, gap: 12 }}>
          <Text accessibilityRole="alert" style={{ color: colors.error }}>{current.error}</Text>
          <ReaderButton label="Повторить" onPress={() => setRetry(value => value + 1)} />
          <ReaderButton label="Вернуться в библиотеку" onPress={onClose} />
        </View> : <ActivityIndicator size="large" color={colors.primary} />}
      </View>
      {chromeVisible && <View style={[styles.controls, { backgroundColor: colors.surface, borderTopColor: colors.border }]}>
        <View style={styles.row}>
          <ReaderButton label="−" onPress={() => setZoom(value => Math.max(1, value - 0.5))} disabled={zoom <= 1} />
          <Text style={{ color: colors.muted, fontWeight: '600' }}>{Math.round(zoom * 100)}%</Text>
          <ReaderButton label="+" onPress={() => setZoom(value => Math.min(3, value + 0.5))} disabled={zoom >= 3} />
          <ReaderButton label="По размеру страницы" onPress={() => setZoom(1)} disabled={zoom === 1} />
        </View>
        <View style={styles.row}>
          <ReaderButton label="‹ Назад" disabled={page === 1} onPress={() => go(page - 1)} />
          <TextInput value={entry} onChangeText={value => setEntry(value.replace(/[^0-9]/g, '').slice(0, 4))}
            accessibilityLabel="Номер страницы" keyboardType="number-pad" returnKeyType="go"
            onSubmitEditing={() => go(Number(entry))} selectTextOnFocus
            style={[styles.number, { color: colors.text, borderColor: colors.border, backgroundColor: colors.input }]} />
          <Text style={{ color: colors.muted }}>из {total}</Text>
          <ReaderButton label="Перейти" onPress={() => go(Number(entry))} />
          <ReaderButton label="Вперёд ›" disabled={page === total} onPress={() => go(page + 1)} />
        </View>
        <View style={{ height: 4, backgroundColor: colors.border, borderRadius: 2 }}>
          <View style={{ height: 4, width: `${100 * page / total}%`, backgroundColor: colors.primary, borderRadius: 2 }} />
        </View>
        {saveError && <Text style={{ color: colors.error, fontSize: 12 }}>Не удалось сохранить позицию чтения.</Text>}
      </View>}
    </SafeAreaView>
  </Modal>;
}

function ReaderButton({ label, onPress, disabled = false }: { label: string; onPress: () => void; disabled?: boolean }) {
  const { colors } = useAppTheme();
  return <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress}
    style={{ borderWidth: 1, borderColor: colors.border, backgroundColor: colors.input, paddingHorizontal: 10, paddingVertical: 9, minHeight: 40, borderRadius: 9, justifyContent: 'center', opacity: disabled ? 0.4 : 1 }}>
    <Text style={{ color: colors.text, fontWeight: '700', fontSize: 13 }}>{label}</Text>
  </Pressable>;
}
const styles = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, borderBottomWidth: 1 },
  controls: { gap: 8, padding: 10, borderTopWidth: 1 },
  row: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', alignItems: 'center', gap: 7 },
  number: { borderWidth: 1, borderRadius: 8, minHeight: 40, width: 54, textAlign: 'center', fontSize: 17 },
});

