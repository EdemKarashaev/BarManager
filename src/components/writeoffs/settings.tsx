import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import {
  fetchSharedWriteoffSettings, parseWriteoffQuantity, saveSharedWriteoffSettings, type SharedWriteoffSettings,
  type WriteoffSettings, writeoffError,
} from '@/lib/writeoffs';
import { useAppTheme } from '@/providers/theme';
import { WriteoffButton, WriteoffDialog, WriteoffInput, WriteoffText } from './controls';

const FIELDS = [
  { key: 'quantity_step', label: 'Шаг', description: 'На сколько меняется количество при нажатии «+» или «−».' },
  { key: 'default_quantity', label: 'Авто', description: 'Количество, которое подставляется в новую форму. Пустое поле отключает подстановку.' },
  { key: 'threshold', label: 'Порог', description: 'При превышении нужен комментарий или фото. Пустое поле снимает порог.' },
] as const satisfies readonly { key: keyof WriteoffSettings; label: string; description: string }[];

type SettingField = typeof FIELDS[number];

const normalize = (value: string) => value.trim().toLocaleLowerCase('ru').replace(/ё/g, 'е');

export function WriteoffSettingsTable() {
  const { colors } = useAppTheme();
  const [rows, setRows] = useState<SharedWriteoffSettings[] | null>(null);
  const [query, setQuery] = useState('');
  const [editor, setEditor] = useState<{ row: SharedWriteoffSettings; field?: SettingField } | null>(null);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let active = true;
    void fetchSharedWriteoffSettings().then(data => {
      if (active) setRows(data);
    }, reason => {
      if (active) setError(writeoffError(reason));
    });
    return () => { active = false; };
  }, [revision]);

  const needle = normalize(query);
  const visible = rows?.filter(row => row.threshold_key.includes(needle) || normalize(row.name).includes(needle));
  const cellWidth = 56;

  return (
    <View style={{ gap: 10 }}>
      <WriteoffText muted>Наименование, шаг, автоподстановка и порог действуют во всех ресторанах.</WriteoffText>
      <WriteoffInput accessibilityLabel="Поиск по общим настройкам" placeholder="Поиск по названию" value={query} onChangeText={setQuery} />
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
            {FIELDS.map(field => (
              <Text key={field.key} style={{ width: cellWidth, textAlign: 'center', color: colors.text, fontWeight: '700' }}>{field.label}</Text>
            ))}
            <Text style={{ flex: 1, color: colors.text, fontWeight: '700' }}>Наименование</Text>
          </View>
          {visible.map(row => (
            <View key={row.threshold_key} style={{
              flexDirection: 'row', alignItems: 'center', borderTopWidth: 1, borderColor: colors.border,
            }}>
              {FIELDS.map(field => {
                const value = row[field.key]?.toLocaleString('ru-RU', { maximumSignificantDigits: 12 }) ?? '—';
                return (
                  <Pressable key={field.key} accessibilityRole="button"
                    accessibilityLabel={`${field.label}, ${row.name}, ${value}`}
                    onPress={() => { setFeedback(''); setEditor({ row, field }); }}
                    style={({ pressed }) => ({
                      width: cellWidth, alignSelf: 'stretch', minHeight: 44, justifyContent: 'center',
                      paddingHorizontal: 3, backgroundColor: pressed ? colors.surface : colors.background,
                    })}>
                    <Text numberOfLines={1} style={{ color: colors.accent, fontSize: 15, fontWeight: '600', textAlign: 'center' }}>{value}</Text>
                  </Pressable>
                );
              })}
                <Pressable accessibilityRole="button" accessibilityLabel={`Изменить общее наименование, ${row.name}`}
                  onPress={() => { setFeedback(''); setEditor({ row }); }}
                  style={({ pressed }) => ({
                    flex: 1, paddingVertical: 8, paddingRight: 10,
                    backgroundColor: pressed ? colors.surface : colors.background,
                  })}>
                  <Text style={{ color: colors.accent, fontWeight: '600' }}>{row.name}</Text>
                  {!!row.unit && <WriteoffText muted>{row.unit}</WriteoffText>}
                  {feedback === row.threshold_key && <WriteoffText muted>Сохранено для всех ресторанов</WriteoffText>}
                </Pressable>
            </View>
          ))}
        </View>
      )}
      {editor && (
        <SettingsEditor row={editor.row} field={editor.field} onClose={() => setEditor(null)} onSaved={saved => {
          setRows(current => current?.map(row => row.threshold_key === saved.threshold_key ? saved : row) ?? null);
          setFeedback(saved.threshold_key);
          setEditor(null);
        }} />
      )}
    </View>
  );
}

function SettingsEditor({ row, field, onClose, onSaved }: {
  row: SharedWriteoffSettings; field?: SettingField; onClose: () => void; onSaved: (row: SharedWriteoffSettings) => void;
}) {
  const [value, setValue] = useState(field
    ? row[field.key]?.toLocaleString('en-US', { useGrouping: false, maximumSignificantDigits: 15 }) ?? ''
    : row.name);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function save() {
    setSaving(true);
    setError('');
    try {
      if (!field) {
        const name = value.trim();
        if (!name) throw new Error('Введите наименование позиции.');
        onSaved(await saveSharedWriteoffSettings(row.threshold_key, { name }));
        return;
      }
      const amount = parseWriteoffQuantity(value);
      if (field.key === 'quantity_step' && (amount === null || amount <= 0)) throw new Error('Шаг должен быть больше нуля.');
      onSaved(await saveSharedWriteoffSettings(row.threshold_key, { [field.key]: amount }));
    } catch (reason) {
      setError(writeoffError(reason));
    } finally {
      setSaving(false);
    }
  }

  return (
    <WriteoffDialog title={row.name} onClose={() => { if (!saving) onClose(); }}>
      <WriteoffInput accessibilityLabel={field?.label ?? 'Общее наименование'}
        placeholder={field ? 'Пусто' : 'Наименование'} inputMode={field ? 'decimal' : 'text'}
        maxLength={field ? undefined : 250} value={value} onChangeText={setValue} editable={!saving} />
      <WriteoffText muted>{field?.description ?? 'Новое название появится во всех ресторанах.'}</WriteoffText>
      {!!error && <WriteoffText alert>{error}</WriteoffText>}
      <WriteoffButton title={saving ? 'Сохранение…' : 'Сохранить'} primary disabled={saving} onPress={() => void save()} />
    </WriteoffDialog>
  );
}
