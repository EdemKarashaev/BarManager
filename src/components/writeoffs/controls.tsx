import { type ReactNode, useEffect, useState } from 'react';
import { Image, Modal, Pressable, ScrollView, Text, TextInput, type TextInputProps, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { supabase } from '@/lib/supabase';
import { getWriteoffPhoto } from '@/lib/writeoff-photo';
import { type WriteoffCatalogItem, writeoffError } from '@/lib/writeoffs';
import { useAppTheme } from '@/providers/theme';

export function WriteoffButton({ title, accessibilityLabel, onPress, disabled = false, primary = false, selected = false }: {
  title: string; accessibilityLabel?: string; onPress: () => void; disabled?: boolean; primary?: boolean; selected?: boolean;
}) {
  const { colors, mode } = useAppTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled, selected }}
      disabled={disabled}
      onPress={onPress}
      style={{
        paddingHorizontal: 12, paddingVertical: 9, borderRadius: 8, minHeight: 40,
        justifyContent: 'center', opacity: disabled ? 0.45 : 1,
        backgroundColor: primary ? colors.accent : colors.surface,
        borderWidth: 1, borderColor: selected || primary ? colors.accent : colors.border,
      }}
    >
      <Text style={{ color: primary ? (mode === 'light' ? '#fff' : '#121212') : colors.text, fontWeight: '600' }}>
        {title}
      </Text>
    </Pressable>
  );
}

export function WriteoffInput({
  invalid = false, style, ...props
}: TextInputProps & { invalid?: boolean }) {
  const { colors } = useAppTheme();
  return (
    <TextInput
      placeholderTextColor={colors.muted}
      {...props}
      style={[{
        borderColor: invalid ? '#d76c39' : colors.border,
        borderWidth: 1, borderRadius: 8, color: colors.text, fontSize: 16,
        paddingHorizontal: 10, paddingVertical: 8, minHeight: 40,
        backgroundColor: colors.background,
      }, style]}
    />
  );
}

export function WriteoffText({ children, muted = false, alert = false }: {
  children: ReactNode; muted?: boolean; alert?: boolean;
}) {
  const { colors, mode } = useAppTheme();
  return <Text style={{ color: alert ? (mode === 'light' ? '#983714' : '#ffae80') : muted ? colors.muted : colors.text }}>{children}</Text>;
}

export function WriteoffDialog({ title, onClose, children }: {
  title: string; onClose: () => void; children: ReactNode;
}) {
  const { colors } = useAppTheme();
  const { height } = useWindowDimensions();
  return (
    <Modal transparent animationType="fade" onRequestClose={onClose}>
      <SafeAreaView style={{ flex: 1, backgroundColor: '#0009', padding: 14, justifyContent: 'center' }}>
        <View
          accessibilityViewIsModal
          style={{
            padding: 16, width: '100%', maxWidth: 520, maxHeight: height * 0.83, alignSelf: 'center',
            backgroundColor: colors.surface, borderRadius: 14, gap: 12,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <Text accessibilityRole="header" style={{ flex: 1, color: colors.text, fontSize: 20, fontWeight: '700' }}>
              {title}
            </Text>
            <WriteoffButton title="Закрыть" onPress={onClose} />
          </View>
          {children}
        </View>
      </SafeAreaView>
    </Modal>
  );
}

export function WriteoffCatalog({ onClose, onSelect, excluded }: {
  onClose: () => void; onSelect: (item: WriteoffCatalogItem) => void; excluded: Set<string>;
}) {
  const { colors } = useAppTheme();
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<WriteoffCatalogItem[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    void (async () => {
      const result = await supabase.from('bm_writeoff_catalog').select('code,name,unit,threshold_key,settings:bm_writeoff_thresholds(quantity_step,default_quantity,threshold)').order('name');
      if (active) {
        setItems((result.data ?? []) as unknown as WriteoffCatalogItem[]);
        if (result.error) setError(writeoffError(result.error));
      }
    })();
    return () => { active = false; };
  }, []);

  const needle = query.trim().toLocaleLowerCase('ru');
  const matched = (items ?? []).filter(item =>
    !excluded.has('c:' + item.code) && (item.code.includes(needle) || item.name.toLocaleLowerCase('ru').includes(needle)),
  );
  return (
    <WriteoffDialog title="Добавить из инвенты" onClose={onClose}>
      <WriteoffInput accessibilityLabel="Поиск по названию или коду" placeholder="Название или код" value={query} onChangeText={setQuery} />
      {error ? <WriteoffText alert>{error}</WriteoffText> : items === null ? (
        <WriteoffText muted>Загрузка…</WriteoffText>
      ) : matched.length === 0 ? <WriteoffText muted>Позиций не найдено</WriteoffText> : (
        <ScrollView keyboardShouldPersistTaps="handled">
          {matched.map(item => (
            <Pressable
              key={item.code}
              accessibilityRole="button"
              onPress={() => onSelect(item)}
              style={{ borderBottomWidth: 1, borderColor: colors.border, paddingVertical: 11, gap: 3 }}
            >
              <WriteoffText>{item.name}</WriteoffText>
              <WriteoffText muted>{item.code} · {item.unit}</WriteoffText>
            </Pressable>
          ))}
        </ScrollView>
      )}
    </WriteoffDialog>
  );
}

export function WriteoffPhoto({ uri, path, onClose }: { uri?: string; path?: string; onClose: () => void }) {
  const [source, setSource] = useState(uri ?? '');
  const [error, setError] = useState('');
  const { height } = useWindowDimensions();
  useEffect(() => {
    if (!path) return;
    let active = true;
    void getWriteoffPhoto(path).then(
      value => { if (active) setSource(value); },
      reason => { if (active) setError(writeoffError(reason)); },
    );
    return () => { active = false; };
  }, [path]);
  return (
    <WriteoffDialog title="Фото списания" onClose={onClose}>
      {source ? (
        <Image accessibilityLabel="Фото списания" resizeMode="contain" source={{ uri: source }}
          onError={() => setError('Не удалось открыть фото.')} style={{ width: '100%', height: height * 0.58 }} />
      ) : null}
      {error ? <WriteoffText alert>{error}</WriteoffText> : !source ? <WriteoffText muted>Загрузка…</WriteoffText> : null}
    </WriteoffDialog>
  );
}
