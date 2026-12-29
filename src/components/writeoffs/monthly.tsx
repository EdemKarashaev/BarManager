import { useState } from 'react';
import { Linking, Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { supabase } from '@/lib/supabase';
import { exportAllWriteoffs } from '@/lib/writeoff-excel';
import {
  changeWriteoffMonth, parseWriteoffQuantity, setWriteoffRowHidden, type WriteoffCatalogItem, type WriteoffDay, type WriteoffLocation, type WriteoffRule,
  writeoffDateLabel, writeoffError, writeoffMonthDays, writeoffReportRows, writeoffStatusLabel, writeoffToday,
} from '@/lib/writeoffs';
import { useAppTheme } from '@/providers/theme';
import { WriteoffButton, WriteoffDialog, WriteoffInput, WriteoffPhoto, WriteoffText } from './controls';
import { DailyWriteoffReview } from './daily';
import { WriteoffRowsManager } from './rows';

type Editor = { kind: 'rule'; row: WriteoffRule } | { kind: 'cell'; row: WriteoffRule; date: string; day?: WriteoffDay };
const DATE_WIDTH = 72;
const ROW_HEIGHT = 53;

export function MonthlyWriteoffs({ location, locations, month, days, rules, products, onMonth, onSaved }: {
  location: WriteoffLocation; locations: WriteoffLocation[]; month: string; days: WriteoffDay[]; rules: WriteoffRule[]; products: WriteoffCatalogItem[];
  onMonth: (month: string) => void; onSaved: () => void;
}) {
  const { colors, mode } = useAppTheme();
  const { width } = useWindowDimensions();
  const [dialog, setDialog] = useState<Editor | null>(null);
  const [review, setReview] = useState('');
  const [manageRows, setManageRows] = useState(false);
  const [query, setQuery] = useState('');
  const [exporting, setExporting] = useState(false);
  const [visibility, setVisibility] = useState<Record<string, boolean>>({});
  const [toggling, setToggling] = useState<string | null>(null);
  const [error, setError] = useState('');
  const today = writeoffToday();
  const preview = month > today.slice(0, 7);
  const dates = writeoffMonthDays(month);
  const byDate = new Map(days.map(day => [day.work_date, day]));
  const allRows = writeoffReportRows(rules, days, products);
  const rows = allRows.filter(row => row.is_active && row.name.toLocaleLowerCase('ru').includes(query.trim().toLocaleLowerCase('ru')));
  const checkboxWidth = 40;
  const nameWidth = width < 500 ? 122 : 254;
  const selectedDay = byDate.get(review);

  async function toggleHidden(row: WriteoffRule) {
    const key = row.item_key;
    const hidden = !(visibility[key] ?? row.is_hidden);
    setToggling(key);
    setError('');
    try {
      await setWriteoffRowHidden(location.id, key, hidden);
      setVisibility(current => ({ ...current, [key]: hidden }));
    } catch (reason) {
      setError(writeoffError(reason));
    } finally {
      setToggling(null);
    }
  }

  async function downloadSheet() {
    setExporting(true);
    setError('');
    try {
      // Google enforces workbook access and exports all tabs with their formatting.
      await Linking.openURL('https://docs.google.com/spreadsheets/d/1XpEMWM_ic2eEruqCYpYloklPLsdsakChW6WQooe0lwY/export?format=xlsx');
      onSaved();
    } catch {
      setError('Не удалось открыть Google Таблицы. Проверьте вход в аккаунт с доступом к списаниям.');
    } finally {
      setExporting(false);
    }
  }

  async function download() {
    setExporting(true);
    setError('');
    try {
      await exportAllWriteoffs(locations, month, products);
    } catch (reason) {
      setError(writeoffError(reason));
    } finally {
      setExporting(false);
    }
  }

  return (
    <View style={{ gap: 12 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        <WriteoffButton title="Скачать списания (.xlsx)" primary disabled={exporting || !!toggling} onPress={() => void downloadSheet()} />
        <WriteoffButton title="‹ Месяц" onPress={() => onMonth(changeWriteoffMonth(month, -1))} />
        <Text style={{ color: colors.text, fontSize: 17, fontWeight: '700' }}>
          {new Intl.DateTimeFormat('ru', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(month + '-01T00:00:00Z'))}
        </Text>
        <WriteoffButton title="Месяц ›" onPress={() => onMonth(changeWriteoffMonth(month, 1))} />
        <WriteoffButton title="Отчёт за месяц из приложения" disabled={exporting || !!toggling} onPress={() => void download()} />
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        <WriteoffInput accessibilityLabel="Найти позицию" placeholder="Поиск по названию" value={query} onChangeText={setQuery} style={{ flex: 1, minWidth: 150 }} />
        {!preview && <WriteoffButton title="Управление строками" onPress={() => setManageRows(true)} />}
      </View>
      {error ? <WriteoffText alert>{error}</WriteoffText> : null}
      {preview ? <WriteoffText muted>Предпросмотр. Вносить списания можно с {writeoffDateLabel(dates[0])}. Доступна выгрузка в Excel.</WriteoffText>
        : <WriteoffText muted>Галочка «Нет» скрывает позицию в этом ресторане и исключает её из Excel. Заявки на проверке отмечены точкой, на доработке — кружком.</WriteoffText>}
      <View style={{ flexDirection: 'row', borderWidth: 1, borderColor: colors.border, borderRadius: 10, overflow: 'hidden' }}>
        <View style={{ zIndex: 1, borderRightWidth: 1, borderColor: colors.border }}>
          <View style={{ flexDirection: 'row' }}>
            <GridCell width={checkboxWidth} label="Нет" accessibilityLabel="Нет в ресторане" header />
            <GridCell width={nameWidth} label="Позиция" header alignStart />
          </View>
          {rows.map(row => {
            const hidden = visibility[row.item_key] ?? row.is_hidden;
            return (
              <View key={row.item_key} style={{ flexDirection: 'row' }}>
                <Pressable
                  accessibilityRole="checkbox"
                  accessibilityLabel={`Нет в ресторане, ${row.name}`}
                  accessibilityState={{ checked: hidden, disabled: preview || !!toggling || exporting }}
                  aria-checked={hidden}
                  disabled={preview || !!toggling || exporting}
                  onPress={() => void toggleHidden(row)}
                  style={{
                    width: checkboxWidth, height: ROW_HEIGHT, borderRightWidth: 1, borderBottomWidth: 1,
                    borderColor: colors.border, alignItems: 'center', justifyContent: 'center',
                  }}
                >
                  <Text style={{ color: hidden ? colors.accent : colors.muted, fontSize: 20 }}>
                    {hidden ? '☑' : '☐'}
                  </Text>
                </Pressable>
                <GridCell width={nameWidth} label={row.name} subtitle={hidden ? 'Нет в ресторане' : row.unit || row.category} alignStart
                  onPress={preview ? undefined : () => setDialog({ kind: 'rule', row })} accessibilityLabel={preview ? row.name : `Изменить название, ${row.name}`} />
              </View>
            );
          })}
        </View>
        <ScrollView horizontal directionalLockEnabled style={{ flex: 1, minWidth: 0 }} contentContainerStyle={{ flexDirection: 'row' }}>
          {dates.map(date => {
            const day = byDate.get(date);
            const pending = day?.status === 'pending';
            const draft = day?.status === 'draft';
            return (
              <View key={date} style={date === today ? { backgroundColor: mode === 'light' ? '#fff6ec' : '#2c211c' } : undefined}>
                <GridCell width={DATE_WIDTH} header label={date.slice(-2) + (pending ? ' •' : draft ? ' ◦' : '')}
                  accessibilityLabel={`${writeoffDateLabel(date)}${day ? ', ' + writeoffStatusLabel(day.status).toLowerCase() : ''}`}
                  onPress={day && date <= today ? () => setReview(date) : undefined} />
                {rows.map(row => {
                  const entry = day?.entries[row.item_key];
                  return (
                    <GridCell key={row.item_key} width={DATE_WIDTH}
                      label={entry ? format(entry.quantity) : '—'} subtitle={entry?.photo ? 'Фото' : entry?.comment ? 'Коммент.' : undefined}
                      flagged={pending || (!!entry && row.threshold !== null && entry.quantity > row.threshold)}
                      onPress={date <= today ? () => setDialog({ kind: 'cell', row, date, day }) : undefined}
                      accessibilityLabel={`${row.name}, ${writeoffDateLabel(date)}, ${format(entry?.quantity ?? null)}`} />
                  );
                })}
              </View>
            );
          })}
          <View>
            <GridCell width={83} label="Итого ✓" header accessibilityLabel="Итого подтверждено" />
            {rows.map(row => (
              <GridCell key={row.item_key} width={83} label={format(days.reduce((sum, day) => (
                sum + (day.status === 'approved' ? day.entries[row.item_key]?.quantity ?? 0 : 0)
              ), 0))} />
            ))}
          </View>
        </ScrollView>
      </View>
      {!rows.length && <WriteoffText muted>Позиций не найдено</WriteoffText>}
      {manageRows && <WriteoffRowsManager locationId={location.id} rules={rules}
        onClose={() => setManageRows(false)} onSaved={onSaved} />}
      {dialog && (
        <AdminWriteoffEditor locationId={location.id} editor={dialog} onClose={() => setDialog(null)}
          onSaved={() => { setDialog(null); onSaved(); }} />
      )}
      {selectedDay && (
        <WriteoffDialog title="Списание за день" onClose={() => setReview('')}>
          <ScrollView>
            <DailyWriteoffReview day={selectedDay} rules={rules} locationId={location.id} canApprove
              onSaved={() => { setReview(''); onSaved(); }} />
          </ScrollView>
        </WriteoffDialog>
      )}
    </View>
  );
}

function format(value: number | null) {
  return value == null ? '—' : value.toLocaleString('ru-RU', { maximumFractionDigits: 6 });
}

function GridCell({ width, label, subtitle, accessibilityLabel, onPress, header = false, alignStart = false, flagged = false }: {
  width: number; label: string; subtitle?: string; accessibilityLabel?: string; onPress?: () => void;
  header?: boolean; alignStart?: boolean; flagged?: boolean;
}) {
  const { colors, mode } = useAppTheme();
  return (
    <Pressable
      disabled={!onPress}
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      style={({ pressed }) => ({
        width, height: ROW_HEIGHT, justifyContent: 'center', alignItems: alignStart ? 'flex-start' : 'center',
        borderRightWidth: 1, borderBottomWidth: 1, borderColor: colors.border, paddingHorizontal: 5,
        backgroundColor: pressed || header ? colors.surface : undefined,
      })}
    >
      <Text numberOfLines={subtitle ? 1 : 2}
        style={{
          color: flagged ? (mode === 'light' ? '#983714' : '#ffae80') : colors.text,
          fontSize: header ? 13 : 12, fontWeight: header ? '700' : '500', textAlign: alignStart ? 'left' : 'center',
        }}>{label}</Text>
      {!!subtitle && <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 10 }}>{subtitle}</Text>}
    </Pressable>
  );
}

function AdminWriteoffEditor({ editor, locationId, onSaved, onClose }: {
  editor: Editor; locationId: string; onSaved: () => void; onClose: () => void;
}) {
  const existing = editor.kind === 'cell' ? editor.day?.entries[editor.row.item_key] : undefined;
  const [name, setName] = useState(editor.row.name);
  const [unit, setUnit] = useState(editor.row.unit);
  const [quantity, setQuantity] = useState(existing?.quantity.toString() ?? '');
  const [comment, setComment] = useState(existing?.comment ?? '');
  const [photo, setPhoto] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function save() {
    setBusy(true);
    setError('');
    try {
      if (editor.kind === 'rule' && !name.trim()) throw new Error('Введите название позиции.');
      const amount = editor.kind === 'cell' ? parseWriteoffQuantity(quantity) : null;
      if (amount !== null && editor.row.threshold !== null && amount > editor.row.threshold &&
          !comment.trim() && !existing?.photo) {
        throw new Error('Выше порога. Добавьте комментарий или прикрепите фото в дневной форме.');
      }
      const result = editor.kind === 'rule' ? await supabase.rpc('bm_writeoff_admin_rule', {
        p_location: locationId, p_key: editor.row.item_key, p_name: name, p_unit: unit,
        p_default: null, p_threshold: null,
      }) : await supabase.rpc('bm_writeoff_admin_cell', {
        p_location: locationId, p_date: editor.date, p_revision: editor.day?.revision ?? 0,
        p_key: editor.row.item_key, p_quantity: amount, p_comment: comment,
      });
      if (result.error) throw result.error;
      onSaved();
    } catch (reason) {
      setError(writeoffError(reason));
    } finally {
      setBusy(false);
    }
  }

  if (photo) return <WriteoffPhoto path={photo} onClose={() => setPhoto('')} />;
  return (
    <WriteoffDialog title={editor.kind === 'cell' ? writeoffDateLabel(editor.date) : 'Настройки позиции'}
      onClose={() => { if (!busy) onClose(); }}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 8 }}>
        {editor.kind === 'rule' ? <>
          <WriteoffText>Наименование</WriteoffText>
          <WriteoffInput accessibilityLabel="Наименование" value={name} onChangeText={setName} maxLength={250} editable={!busy} />
          <WriteoffText>Единица измерения</WriteoffText>
          <WriteoffInput accessibilityLabel="Единица измерения" value={unit} onChangeText={setUnit} maxLength={30} editable={!busy} />
        </> : <>
          <WriteoffText>{editor.row.name} {editor.row.unit ? '· ' + editor.row.unit : ''}</WriteoffText>
          <WriteoffInput accessibilityLabel="Количество" value={quantity} onChangeText={setQuantity}
            inputMode="decimal" placeholder="Количество" editable={!busy} />
          <WriteoffText muted>Пустое количество удалит значение за этот день.</WriteoffText>
          <WriteoffInput accessibilityLabel="Комментарий" value={comment} onChangeText={setComment}
            placeholder="Комментарий" editable={!busy} multiline maxLength={2000} />
          {!!existing?.photo && <WriteoffButton title="Посмотреть фото" onPress={() => setPhoto(existing.photo ?? '')} disabled={busy} />}
        </>}
        {error ? <WriteoffText alert>{error}</WriteoffText> : null}
        <WriteoffButton title={busy ? 'Сохранение…' : 'Сохранить'} primary onPress={() => void save()} disabled={busy} />
      </ScrollView>
    </WriteoffDialog>
  );
}
