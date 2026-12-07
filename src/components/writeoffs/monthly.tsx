import { useState } from 'react';
import { Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { supabase } from '@/lib/supabase';
import { exportWriteoffs } from '@/lib/writeoff-excel';
import {
  catalogRule, changeWriteoffMonth, parseWriteoffQuantity, parseWriteoffStep, type WriteoffDay, type WriteoffLocation, type WriteoffRule, type WriteoffSharedRow,
  writeoffDateLabel, writeoffError, writeoffMonthDays, writeoffReportRows, writeoffToday,
} from '@/lib/writeoffs';
import { useAppTheme } from '@/providers/theme';
import { WriteoffButton, WriteoffCatalog, WriteoffDialog, WriteoffInput, WriteoffPhoto, WriteoffText } from './controls';
import { DailyWriteoffReview } from './daily';

const settingColumns = [
  { field: 'quantity_step', label: 'Шаг', title: 'Шаг списания' },
  { field: 'default_quantity', label: 'Авто', title: 'Автосписание' },
  { field: 'threshold', label: 'Порог', title: 'Порог для комментария или фото' },
] as const;
type SettingColumn = (typeof settingColumns)[number];
type Editor =
  | { kind: 'rule'; row: WriteoffRule }
  | { kind: 'setting'; row: WriteoffRule; column: SettingColumn }
  | { kind: 'cell'; row: WriteoffRule; date: string; day?: WriteoffDay };
const DATE_WIDTH = 72;
const ROW_HEIGHT = 53;

export function MonthlyWriteoffs({ location, locations, showSettings, month, days, rules, sharedRows, onMonth, onSaved }: {
  location: WriteoffLocation; locations: WriteoffLocation[]; showSettings: boolean;
  month: string; days: WriteoffDay[]; rules: WriteoffRule[]; sharedRows: WriteoffSharedRow[];
  onMonth: (month: string) => void; onSaved: () => void;
}) {
  const { colors, mode } = useAppTheme();
  const { width } = useWindowDimensions();
  const [dialog, setDialog] = useState<Editor | null>(null);
  const [review, setReview] = useState('');
  const [catalog, setCatalog] = useState(false);
  const [query, setQuery] = useState('');
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');
  const today = writeoffToday();
  const dates = writeoffMonthDays(month);
  const byDate = new Map(days.map(day => [day.work_date, day]));
  const allRows = writeoffReportRows(rules, days);
  const localSettings = new Set(rules.map(rule => rule.threshold_key));
  const otherRows: WriteoffRule[] = sharedRows.filter(row => !localSettings.has(row.threshold_key))
    .map(row => ({ ...row, item_key: 'shared:' + row.threshold_key, category: '', sort_order: 999 }));
  const rows = [
    ...allRows.map(row => ({ row, sharedOnly: false })),
    ...otherRows.map(row => ({ row, sharedOnly: true })),
  ].filter(({ row }) => row.name.toLocaleLowerCase('ru').includes(query.trim().toLocaleLowerCase('ru')));
  const nameWidth = width < 500 ? (showSettings ? 104 : 152) : 254;
  const settingWidth = width < 500 ? 40 : 72;
  const selectedDay = byDate.get(review);

  async function download() {
    setExporting(true);
    setError('');
    try {
      await exportWriteoffs(locations, month);
    } catch (reason) {
      setError(writeoffError(reason));
    } finally {
      setExporting(false);
    }
  }

  return (
    <View style={{ gap: 12 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        <WriteoffButton title="‹ Месяц" onPress={() => onMonth(changeWriteoffMonth(month, -1))} />
        <Text style={{ color: colors.text, fontSize: 17, fontWeight: '700' }}>
          {new Intl.DateTimeFormat('ru', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(month + '-01T00:00:00Z'))}
        </Text>
        <WriteoffButton title="Месяц ›" disabled={month >= today.slice(0, 7)} onPress={() => onMonth(changeWriteoffMonth(month, 1))} />
        <WriteoffButton title={exporting ? 'Выгрузка…' : 'Скачать Excel всех ресторанов'} primary disabled={exporting} onPress={() => void download()} />
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        <WriteoffInput accessibilityLabel="Найти позицию" placeholder="Поиск по названию" value={query} onChangeText={setQuery} style={{ flex: 1, minWidth: 150 }} />
        <WriteoffButton title="+ Позиция из инвенты" onPress={() => setCatalog(true)} />
      </View>
      {error ? <WriteoffText alert>{error}</WriteoffText> : null}
      <WriteoffText muted>{showSettings ? 'Шаг, авто и порог действуют во всех ресторанах. ' : ''}Даты с заявками на проверке отмечены точкой.</WriteoffText>
      <View style={{ flexDirection: 'row', borderWidth: 1, borderColor: colors.border, borderRadius: 10, overflow: 'hidden' }}>
        <View style={{ zIndex: 1, borderRightWidth: 1, borderColor: colors.border }}>
          <View style={{ flexDirection: 'row' }}>
            {showSettings && settingColumns.map(column => (
              <GridCell key={column.field} width={settingWidth} label={column.label} accessibilityLabel={column.title} header />
            ))}
            <GridCell width={nameWidth} label="Позиция" header alignStart />
          </View>
          {rows.map(({ row, sharedOnly }) => (
            <View key={row.item_key} style={{ flexDirection: 'row' }}>
              {showSettings && settingColumns.map(column => (
                <GridCell key={column.field} width={settingWidth}
                  label={row.threshold_key ? format(row[column.field]) : '—'}
                  onPress={row.threshold_key ? () => setDialog({ kind: 'setting', row, column }) : undefined}
                  accessibilityLabel={`${column.title}, ${row.name}, ${format(row[column.field])}`} />
              ))}
              <GridCell width={nameWidth} label={row.name} subtitle={sharedOnly ? 'Другие рестораны' : row.unit || row.category} alignStart
                onPress={sharedOnly ? undefined : () => setDialog({ kind: 'rule', row })} accessibilityLabel={row.name} />
            </View>
          ))}
        </View>
        <ScrollView horizontal directionalLockEnabled style={{ flex: 1, minWidth: 0 }} contentContainerStyle={{ flexDirection: 'row' }}>
          {dates.map(date => {
            const day = byDate.get(date);
            const pending = day?.status === 'pending';
            return (
              <View key={date} style={date === today ? { backgroundColor: mode === 'light' ? '#fff6ec' : '#2c211c' } : undefined}>
                <GridCell width={DATE_WIDTH} header label={date.slice(-2) + (pending ? ' •' : '')}
                  accessibilityLabel={`${writeoffDateLabel(date)}${pending ? ', на проверке' : day ? ', подтверждено' : ''}`}
                  onPress={day ? () => setReview(date) : undefined} />
                {rows.map(({ row, sharedOnly }) => {
                  const entry = day?.entries[row.item_key];
                  return (
                    <GridCell key={row.item_key} width={DATE_WIDTH}
                      label={entry ? format(entry.quantity) : '—'} subtitle={entry?.photo ? 'Фото' : entry?.comment ? 'Коммент.' : undefined}
                      flagged={!sharedOnly && (pending || (!!entry && row.threshold !== null && entry.quantity > row.threshold))}
                      onPress={!sharedOnly && date <= today ? () => setDialog({ kind: 'cell', row, date, day }) : undefined}
                      accessibilityLabel={`${row.name}, ${writeoffDateLabel(date)}, ${format(entry?.quantity ?? null)}`} />
                  );
                })}
              </View>
            );
          })}
          <View>
            <GridCell width={83} label="Итого ✓" header accessibilityLabel="Итого подтверждено" />
            {rows.map(({ row, sharedOnly }) => (
              <GridCell key={row.item_key} width={83} label={sharedOnly ? '—' : format(days.reduce((sum, day) => (
                sum + (day.status === 'approved' ? day.entries[row.item_key]?.quantity ?? 0 : 0)
              ), 0))} />
            ))}
          </View>
        </ScrollView>
      </View>
      {!rows.length && <WriteoffText muted>Позиций не найдено</WriteoffText>}
      {catalog && <WriteoffCatalog excluded={new Set(allRows.map(row => row.item_key))} onClose={() => setCatalog(false)}
        onSelect={item => { setCatalog(false); setDialog({ kind: 'rule', row: catalogRule(item) }); }} />}
      {dialog && (
        <AdminWriteoffEditor locationId={location.id} editor={dialog} onClose={() => setDialog(null)}
          onSaved={() => { setDialog(null); onSaved(); }} />
      )}
      {selectedDay && (
        <WriteoffDialog title="Списание за день" onClose={() => setReview('')}>
          <ScrollView>
            <DailyWriteoffReview day={selectedDay} locationId={location.id} canApprove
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
  const [setting, setSetting] = useState(editor.kind === 'setting' ? editor.row[editor.column.field]?.toString() ?? '' : '');
  const [quantity, setQuantity] = useState(existing?.quantity.toString() ?? '');
  const [comment, setComment] = useState(existing?.comment ?? '');
  const [photo, setPhoto] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function save() {
    setBusy(true);
    setError('');
    try {
      if (editor.kind === 'setting') {
        const key = editor.row.threshold_key;
        if (!key) throw new Error('Позиция не найдена.');
        const field = editor.column.field;
        const value = field === 'quantity_step' ? parseWriteoffStep(setting) : parseWriteoffQuantity(setting);
        const { error } = await supabase.from('bm_writeoff_thresholds')
          .update({ [field]: value }).eq('threshold_key', key).select('threshold_key').single();
        if (error) throw error;
        onSaved();
        return;
      }

      if (editor.kind === 'rule' && !name.trim()) throw new Error('Введите название позиции.');
      const result = editor.kind === 'rule' ? await supabase.rpc('bm_writeoff_admin_item', {
        p_location: locationId, p_key: editor.row.item_key, p_name: name, p_unit: unit,
      }) : await supabase.rpc('bm_writeoff_admin_cell', {
        p_location: locationId, p_date: editor.date, p_revision: editor.day?.revision ?? 0,
        p_key: editor.row.item_key, p_quantity: parseWriteoffQuantity(quantity), p_comment: comment,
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
    <WriteoffDialog title={editor.kind === 'cell' ? writeoffDateLabel(editor.date) : editor.kind === 'setting' ? editor.column.title : 'Настройки позиции'}
      onClose={() => { if (!busy) onClose(); }}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 8 }}>
        {editor.kind === 'setting' ? <>
          <WriteoffText>{editor.row.name}{editor.row.unit ? ' · ' + editor.row.unit : ''}</WriteoffText>
          <WriteoffInput accessibilityLabel={editor.column.title} value={setting} onChangeText={setSetting}
            inputMode="decimal" selectTextOnFocus placeholder={editor.column.field === 'quantity_step' ? undefined : 'Пусто'}
            editable={!busy} />
        </> : editor.kind === 'rule' ? <>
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
