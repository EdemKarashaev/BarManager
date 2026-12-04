import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import {
  fetchWriteoffThresholds, parseWriteoffQuantity, saveWriteoffThreshold, type WriteoffThreshold, writeoffError,
} from '@/lib/writeoffs';
import { useAppTheme } from '@/providers/theme';
import { WriteoffButton, WriteoffDialog, WriteoffInput, WriteoffText } from './controls';

export function SharedWriteoffThresholds() {
  const { colors } = useAppTheme();
  const [rows, setRows] = useState<WriteoffThreshold[] | null>(null);
  const [query, setQuery] = useState('');
  const [editor, setEditor] = useState<WriteoffThreshold | null>(null);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let active = true;
    void fetchWriteoffThresholds().then(data => {
      if (active) setRows(data);
    }, reason => {
      if (active) setError(writeoffError(reason));
    });
    return () => { active = false; };
  }, [revision]);

  const needle = query.trim().toLocaleLowerCase('ru').replace(/ё/g, 'е');
  const visible = rows?.filter(row => row.threshold_key.includes(needle));
  const cellWidth = 96;

  return (
    <View style={{ gap: 10 }}>
      <WriteoffText muted>Порог действует во всех ресторанах. При превышении бармен добавляет комментарий или фото.</WriteoffText>
      <WriteoffInput accessibilityLabel="Поиск общих порогов" placeholder="Поиск по названию" value={query} onChangeText={setQuery} />
      {error ? (
        <View style={{ gap: 8, alignItems: 'flex-start' }}>
          <WriteoffText alert>{error}</WriteoffText>
          <WriteoffButton title="Повторить" onPress={() => { setError(''); setRevision(value => value + 1); }} />
        </View>
      ) : rows === null ? <ActivityIndicator color={colors.accent} /> : !visible?.length ? (
        <WriteoffText muted>Позиций не найдено</WriteoffText>
      ) : (
        <View style={{ borderColor: colors.border, borderWidth: 1, borderRadius: 10, overflow: 'hidden' }}>
          <View style={{ flexDirection: 'row', backgroundColor: colors.surface, paddingVertical: 10 }}>
            <Text style={{ width: cellWidth, paddingLeft: 12, color: colors.text, fontWeight: '700' }}>Порог</Text>
            <Text style={{ color: colors.text, fontWeight: '700' }}>Наименование</Text>
          </View>
          {visible.map(row => {
            const formatted = row.threshold?.toLocaleString('ru-RU', { maximumFractionDigits: 12 }) ?? '—';
            return (
              <View key={row.threshold_key} style={{
                flexDirection: 'row', alignItems: 'center', borderTopWidth: 1, borderColor: colors.border,
              }}>
                <Pressable accessibilityRole="button" accessibilityLabel={`Порог, ${row.name}, ${formatted}`}
                  onPress={() => { setFeedback(''); setEditor(row); }}
                  style={({ pressed }) => ({
                    width: cellWidth, alignSelf: 'stretch', minHeight: 44, justifyContent: 'center',
                    paddingHorizontal: 12, backgroundColor: pressed ? colors.surface : colors.background,
                  })}>
                  <Text style={{ color: colors.accent, fontSize: 16, fontWeight: '600' }}>{formatted}</Text>
                </Pressable>
                <View style={{ flex: 1, paddingVertical: 8, paddingRight: 10 }}>
                  <WriteoffText>{row.name}</WriteoffText>
                  {!!row.unit && <WriteoffText muted>{row.unit}</WriteoffText>}
                  {feedback === row.threshold_key && <WriteoffText muted>Сохранено для всех ресторанов</WriteoffText>}
                </View>
              </View>
            );
          })}
        </View>
      )}
      {editor && (
        <ThresholdEditor row={editor} onClose={() => setEditor(null)} onSaved={saved => {
          setRows(current => current?.map(row => row.threshold_key === saved.threshold_key ? saved : row) ?? null);
          setFeedback(saved.threshold_key);
          setEditor(null);
        }} />
      )}
    </View>
  );
}

function ThresholdEditor({ row, onClose, onSaved }: {
  row: WriteoffThreshold; onClose: () => void; onSaved: (row: WriteoffThreshold) => void;
}) {
  const [value, setValue] = useState(row.threshold?.toString() ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function save() {
    setSaving(true);
    setError('');
    try {
      onSaved(await saveWriteoffThreshold(row.threshold_key, parseWriteoffQuantity(value)));
    } catch (reason) {
      setError(writeoffError(reason));
    } finally {
      setSaving(false);
    }
  }

  return (
    <WriteoffDialog title={row.name} onClose={() => { if (!saving) onClose(); }}>
      <WriteoffInput accessibilityLabel="Общий порог" placeholder="Пусто" inputMode="decimal"
        value={value} onChangeText={setValue} editable={!saving} />
      <WriteoffText muted>Пустое поле снимает порог во всех ресторанах.</WriteoffText>
      {!!error && <WriteoffText alert>{error}</WriteoffText>}
      <WriteoffButton title={saving ? 'Сохранение…' : 'Сохранить'} primary disabled={saving} onPress={() => void save()} />
    </WriteoffDialog>
  );
}
