import { useEffect, useState } from 'react';
import { Linking, Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { supabase } from '@/lib/supabase';
import { exportAllWriteoffs } from '@/lib/writeoff-excel';
import {
  parseWriteoffQuantity, setWriteoffRowHidden, type WriteoffCatalogItem, type WriteoffDay, type WriteoffLocation, type WriteoffRule,
  writeoffDateLabel, writeoffError, writeoffReportRows, writeoffStatusLabel, writeoffToday,
} from '@/lib/writeoffs';
import { useAppTheme } from '@/providers/theme';
import { WriteoffButton, WriteoffDialog, WriteoffInput, WriteoffPhoto, WriteoffText } from './controls';
import { DailyWriteoffReview } from './daily';
import { WriteoffRowsManager } from './rows';

type Editor = { kind: 'rule'; row: WriteoffRule } | { kind: 'cell'; row: WriteoffRule; date: string; day?: WriteoffDay };
const DATE_WIDTH = 72;
const ROW_HEIGHT = 53;

export function MonthlyWriteoffs({ location, locations, dates, days, rules, products, onSaved }: {
  location: WriteoffLocation; locations: WriteoffLocation[]; dates: string[]; days: WriteoffDay[]; rules: WriteoffRule[]; products: WriteoffCatalogItem[];
  onSaved: () => void;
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
  const monthName = new Intl.DateTimeFormat('ru', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(dates[dates.length - 1]));
  const preview = dates[0] > today;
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

  const [exportOpen, setExportOpen] = useState(false);

  async function download() {
    setExporting(true);
    setError('');
    try {
      await exportAllWriteoffs(locations, dates, products);
    } catch (reason) {
      setError(writeoffError(reason));
    } finally {
      setExporting(false);
    }
  }

  return (
    <View style={{ gap: 12 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        <WriteoffButton title={monthName[0].toUpperCase() + monthName.slice(1)} selected onPress={onSaved} />
        <WriteoffButton title="Скачать списания (.xlsx)" primary disabled={exporting || !!toggling} onPress={() => setExportOpen(true)} />
        {exportOpen && <ExportDialog dates={dates} dismiss={() => setExportOpen(false)} refresh={onSaved} />}
        <Text style={{ color: colors.text, fontSize: 17, fontWeight: '700' }}>
          {writeoffDateLabel(dates[0])} — {writeoffDateLabel(dates[dates.length - 1])}
        </Text>
        <WriteoffButton title="Отчёт за период из приложения" disabled={exporting || !!toggling} onPress={() => void download()} />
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
                <GridCell width={DATE_WIDTH} header label={date.slice(-2) + '.' + date.slice(5, 7) + (pending ? ' •' : draft ? ' ◦' : '')}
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


type ExportJob = {
  id: string; first_day: string; last_day: string; state: string;
  file_id: string | null; problem: string | null;
};
const displayDay = (day: string) => day.split('-').reverse().join('.');
const parseDay = (day: string) => day.trim().split('.').reverse().join('-');

function ExportDialog({ dates, dismiss, refresh }: {
  dates: string[]; dismiss: () => void; refresh: () => void;
}) {
  const start = dates[0], end = dates[dates.length - 1];
  const [from, setFrom] = useState(displayDay(start));
  const [to, setTo] = useState(displayDay(end));
  const [job, setJob] = useState<ExportJob | null>(null);
  const [opened, setOpened] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [watch, setWatch] = useState('latest');
  const first = parseDay(from), last = parseDay(to);
  const valid = dates.includes(first) && dates.includes(last) && first <= last;
  const eligible = valid && first === start && last <= writeoffToday();
  const next = new Date((valid ? last : end) + 'T00:00:00Z');
  next.setUTCDate(next.getUTCDate() + 1);
  const nextStart = next.toISOString().slice(0, 10);
  const nextEnd = last < end ? end : new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth()+1, 0)).toISOString().slice(0,10);

  useEffect(() => {
    if (!watch) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    async function check() {
      let query = supabase.from('bm_writeoff_exports')
        .select('id,first_day,last_day,state,file_id,problem');
      if (watch === 'latest') query = query.eq('source_start',start).eq('source_end',end);
      else query = query.eq('id',watch);
      const { data, error } = await query.order('created_at',{ascending:false}).limit(1).maybeSingle();
      if (stopped) return;
      if (error) { setError(writeoffError(error)); setWatch(''); return; }
      if (!data || data.state === 'done') {
        setWatch('');
        if (data) { dismiss(); refresh(); }
        return;
      }
      setJob(data);
      setFrom(displayDay(data.first_day));
      setTo(displayDay(data.last_day));
      if (['queued','closing','applying'].includes(data.state)) timer = setTimeout(check, 12000);
      else setWatch('');
    }
    void check();
    return () => { stopped = true; clearTimeout(timer); };
  }, [watch,start,end]);

  async function request(close: boolean) {
    if (!valid || busy || watch || (close && (!eligible || !opened || !job))) return;
    setBusy(true);
    setError('');
    try {
      const {data,error} = await supabase.rpc('request_writeoff_export',{
        p_first:first, p_last:last, p_close:close ? job!.id : null,
      });
      if (error) throw error;
      setOpened(false);
      setJob(null);
      setWatch(data);
    } catch (e) { setError(writeoffError(e)); }
    finally { setBusy(false); }
  }

  return <WriteoffDialog title="Скачать списания" onClose={dismiss}>
    <WriteoffText muted>Все рестораны · {displayDay(start)} — {displayDay(end)} включительно</WriteoffText>
    <WriteoffText>Дата начала</WriteoffText>
    <WriteoffInput accessibilityLabel="Дата начала" value={from} placeholder="ДД.ММ.ГГГГ" editable={!job && !busy && !watch} onChangeText={setFrom} />
    <WriteoffText>Дата окончания</WriteoffText>
    <WriteoffInput accessibilityLabel="Дата окончания" value={to} placeholder="ДД.ММ.ГГГГ" editable={!job && !busy && !watch} onChangeText={setTo} />
    {!valid && <WriteoffText>Проверьте даты и их порядок в пределах периода.</WriteoffText>}
    {!!error && <WriteoffText>{error}</WriteoffText>}
    {!!watch && <WriteoffText>{job?.state === 'queued' ? 'Готовим файл' : job ? 'Обновляем таблицу' : 'Проверяем запрос'}… Можно закрыть окно и вернуться через 5 минут.</WriteoffText>}
    {!watch && !job && <WriteoffButton primary title="Подготовить файл" disabled={!valid || busy} onPress={() => void request(false)} />}
    {!watch && job?.state === 'ready' && job.file_id && <>
      <WriteoffButton primary title="Скачать .xlsx" disabled={busy} onPress={async () => {
        try {
          await Linking.openURL('https://docs.google.com/spreadsheets/d/' + job.file_id + '/export?format=xlsx');
          setOpened(true);
        } catch { setError('Проверьте доступ к файлу в Google.'); }
      }} />
      {eligible ? <>
        <WriteoffText>После подтверждения выбранные дни уйдут в архив. Новый период с {displayDay(nextStart)} по {displayDay(nextEnd)}.</WriteoffText>
        {opened && <WriteoffButton title="Файл сохранён · обновить таблицу" disabled={busy} onPress={() => void request(true)} />}
      </> : <WriteoffText muted>Только скачивание. Для закрытия выберите дни с начала периода по дату не позднее сегодняшней.</WriteoffText>}
    </>}
    {job?.problem && <WriteoffText>{job.problem}</WriteoffText>}
    {!watch && job && <WriteoffButton title="Выбрать даты заново" disabled={busy} onPress={() => {
      setOpened(false); setJob(null); setError('');
    }} />}
  </WriteoffDialog>;
}
