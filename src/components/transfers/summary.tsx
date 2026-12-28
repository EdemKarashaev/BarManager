import { supabase } from '@/lib/supabase';
import { useAppTheme } from '@/providers/theme';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

type SummaryRow = {
  item_id: string;
  sent_at: string;
  date_period: string | null;
  sender: string;
  recipient: string;
  product: string;
  unit: string;
  sent_quantity: number;
  received_quantity: number | null;
  status: string;
};

const PAGE_SIZE = 50;
const statusLabels: Record<string, string> = {
  pending_receipt: 'Ожидает',
  pending_sender: 'На согласовании',
  completed: 'Принято',
  disputed: 'Расхождение',
  cancelled: 'Отменено',
};

const dateFormat = new Intl.DateTimeFormat('ru-RU', {
  day: '2-digit',
  month: '2-digit',
  year: '2-digit',
  timeZone: 'Europe/Moscow',
});
const quantityFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 3 });
const restaurantOrder = ['Озерки', 'Фьюче', 'Площадь', 'Восход', 'Васька', 'ЮЗ', 'Победа', 'Хэппи'];
const restaurantRank = new Map(restaurantOrder.map((name, index) => [name, index]));
const dateWidth = 87;
const unitWidth = 48;
const quantityWidth = 60;
const receiptWidth = 120;
const recipientWidth = quantityWidth + receiptWidth + 1;
const lightFill = { accepted: '#D4EFDB', awaiting: '#FFF2B3', discrepancy: '#F7C7C7' };
const darkFill = { accepted: '#183B2D', awaiting: '#493918', discrepancy: '#50262B' };

function compareRestaurants(a: string, b: string) {
  return (restaurantRank.get(a) ?? restaurantOrder.length) -
    (restaurantRank.get(b) ?? restaurantOrder.length) || a.localeCompare(b, 'ru');
}

function formatDate(row: SummaryRow) {
  const match = row.date_period?.match(/^(\d{4}-\d{2}-\d{2})\/(\d{4}-\d{2}-\d{2})$/);
  if (!match) return dateFormat.format(new Date(row.sent_at));
  return match.slice(1).map(date => dateFormat.format(new Date(date))).join('–');
}

async function fetchSummaryPage(cursor: SummaryRow | undefined, signal: AbortSignal) {
  const { data, error } = await supabase.rpc('get_inventory_transfer_summary', cursor ? {
    p_before_sent_at: cursor.sent_at,
    p_before_item_id: cursor.item_id,
  } : {}).abortSignal(signal);
  if (error || !Array.isArray(data)) throw error ?? new Error('Не удалось загрузить сводку.');
  return { page: data.slice(0, PAGE_SIZE) as SummaryRow[], hasMore: data.length > PAGE_SIZE };
}

function TransferMatrix({ rows, locations, empty }: {
  rows: SummaryRow[];
  locations: readonly { name: string }[];
  empty: boolean;
}) {
  const { colors, mode } = useAppTheme();
  const { width } = useWindowDimensions();
  const productWidth = width < 600 ? 144 : 260;
  const { recipients, matrixRows } = useMemo(() => {
    const groups = new Map<string, SummaryRow[]>();
    for (const row of rows) {
      const group = groups.get(row.sender);
      if (group) group.push(row);
      else groups.set(row.sender, [row]);
    }

    return {
      recipients: [...new Set([...locations.map(location => location.name), ...rows.map(row => row.recipient)])]
        .sort(compareRestaurants),
      matrixRows: [...groups]
        .sort(([senderA], [senderB]) => compareRestaurants(senderA, senderB))
        .flatMap(([, group]) => group.map((row, index) => ({ row, startsGroup: index === 0 }))),
    };
  }, [locations, rows]);

  const tableWidth = dateWidth + productWidth + unitWidth + recipients.length * recipientWidth + 2;
  const fill = mode === 'light' ? lightFill : darkFill;
  const cellBorder = { borderColor: colors.border };
  const headerStyle = [styles.matrixCell, styles.matrixLabel, cellBorder, { color: colors.text }];

  return (
    <View style={styles.matrixFrame}>
      {tableWidth > width - 24 && (
        <Text style={[styles.matrixHint, { color: colors.muted }]}>Листайте вправо, чтобы увидеть получателей</Text>
      )}
      <ScrollView horizontal nestedScrollEnabled style={styles.matrixFrame}>
        <FlatList
          nestedScrollEnabled
          style={[styles.matrixTable, cellBorder, { width: tableWidth }]}
          data={matrixRows}
          keyExtractor={({ row }) => row.item_id}
          stickyHeaderIndices={[0]}
          ListHeaderComponent={(
            <View style={[styles.matrixRow, styles.matrixHeader, cellBorder, { backgroundColor: colors.surface }]}>
              <Text accessibilityRole="header" style={[...headerStyle, { width: dateWidth }]}>Дата</Text>
              <Text accessibilityRole="header" style={[...headerStyle, { width: productWidth }]}>Наименование</Text>
              <Text accessibilityRole="header" style={[...headerStyle, { width: unitWidth }]}>Ед.</Text>
              {recipients.map(recipient => (
                <View key={recipient} style={[styles.recipientGroup, cellBorder]}>
                  <Text accessibilityRole="header" style={[styles.recipientName, { color: colors.text }]}>{recipient}</Text>
                  <View style={[styles.matrixRow, styles.recipientSubheader, cellBorder]}>
                    <Text style={[...headerStyle, { width: quantityWidth }]}>Кол-во</Text>
                    <Text style={[...headerStyle, styles.noRightBorder, { width: receiptWidth }]}>Приёмка</Text>
                  </View>
                </View>
              ))}
            </View>
          )}
          renderItem={({ item: { row, startsGroup } }) => {
            const statusColor = row.status === 'completed' ? fill.accepted
              : row.status === 'pending_receipt' ? fill.awaiting
              : ['pending_sender', 'disputed'].includes(row.status) ? fill.discrepancy
              : colors.surface;
            const status = row.status === 'pending_receipt' ? 'Ожидает приёмки' : statusLabels[row.status] ?? row.status;
            const received = row.received_quantity;
            const showReceived = received !== null && Number(received) !== Number(row.sent_quantity);

            return (
              <>
                {startsGroup && (
                  <Text accessibilityRole="header" style={[styles.senderGroup, cellBorder, {
                    color: colors.text, backgroundColor: colors.surface,
                  }]}>{row.sender}</Text>
                )}
                <View style={[styles.matrixRow, styles.divider, cellBorder]}>
                  <View style={[styles.matrixCell, cellBorder, { width: dateWidth }]}>
                    <Text style={[styles.matrixText, { color: colors.muted }]}>{formatDate(row).replace('–', '–\n')}</Text>
                  </View>
                  <View style={[styles.matrixCell, cellBorder, { width: productWidth }]}>
                    <Text style={[styles.matrixText, { color: colors.text }]}>{row.product}</Text>
                  </View>
                  <View style={[styles.matrixCell, cellBorder, { width: unitWidth }]}>
                    <Text style={[styles.matrixText, { color: colors.muted }]}>{row.unit}</Text>
                  </View>
                  {recipients.map(recipient => (
                    <View key={recipient} style={[styles.recipientGroup, styles.matrixRow, cellBorder, {
                      backgroundColor: recipient === row.sender && recipient !== row.recipient ? colors.surface : undefined,
                    }]}>
                      {recipient === row.recipient ? (
                        <>
                          <View style={[styles.matrixCell, cellBorder, { width: quantityWidth }]}>
                            <Text style={[styles.matrixText, { color: colors.text }]}>{quantityFormat.format(row.sent_quantity)}</Text>
                          </View>
                          <View style={[styles.matrixCell, styles.noRightBorder, { width: receiptWidth, backgroundColor: statusColor }]}>
                            <Text style={[styles.matrixLabel, { color: colors.text }]}>{status}</Text>
                            {showReceived && <Text style={[styles.matrixText, { color: colors.text }]}>
                              Факт: {quantityFormat.format(received)}
                            </Text>}
                          </View>
                        </>
                      ) : <View style={[styles.matrixCell, cellBorder, { width: quantityWidth }]} />}
                    </View>
                  ))}
                </View>
              </>
            );
          }}
          ListEmptyComponent={empty ? (
            <Text style={[styles.message, { color: colors.muted }]}>Отправленных перемещений пока нет.</Text>
          ) : undefined}
        />
      </ScrollView>
    </View>
  );
}

export function TransferSummary({ onClose, matrixLocations, canManagePeriod = false }: {
  onClose: () => void;
  canManagePeriod?: boolean;
  matrixLocations?: readonly { name: string }[];
}) {
  const { colors } = useAppTheme();
  const [rows, setRows] = useState<SummaryRow[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [periodOpen, setPeriodOpen] = useState(false);
  const [periodStart, setPeriodStart] = useState('');
  const [periodEnd, setPeriodEnd] = useState('');
  const [refreshingSheet, setRefreshingSheet] = useState(false);
  const [refreshMessage, setRefreshMessage] = useState('');
  const refreshLock = useRef(false);
  const snapshotId = useRef<string | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const [jobStatus, setJobStatus] = useState<string | null>(null);
  const activeJob = jobStatus === 'pending' || jobStatus === 'processing';

  function validPeriodDate(value: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(value + 'T12:00:00Z');
    return Number.isFinite(date.getTime()) &&
      date.toISOString().slice(0, 10) === value;
  }

  function changePeriodStart(value: string) {
    setPeriodStart(value);
    const [year, month] = value.split('-').map(Number);
    setPeriodEnd(validPeriodDate(value)
      ? new Date(Date.UTC(year, month + 1, 0)).toISOString().slice(0, 10)
      : '');
  }

  const periodValid =
    validPeriodDate(periodStart) &&
    validPeriodDate(periodEnd) &&
    periodEnd >= periodStart;
  const [exportError, setExportError] = useState(false);
  const request = useRef<AbortController | null>(null);
  const exportRequest = useRef<AbortController | null>(null);

  const load = useCallback(async (cursor?: SummaryRow) => {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;

    try {
      const { page, hasMore } = await fetchSummaryPage(cursor, controller.signal);
      if (controller.signal.aborted) return;
      setRows(previous => cursor ? [...previous, ...page] : page);
      setHasMore(hasMore);
    } catch {
      if (!controller.signal.aborted) setError(true);
    } finally {
      if (request.current === controller) {
        request.current = null;
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) void load();
    });
    return () => {
      active = false;
      request.current?.abort();
      request.current = null;
      exportRequest.current?.abort();
    };
  }, [load]);

  // Restore an in-flight close after the administrator leaves/reopens this screen.
  useEffect(() => {
    if (!canManagePeriod) return;
    let active = true;
    void (async () => {
      const result = await supabase.from('transfer_sheet_refresh_requests')
        .select('id,status,period_start,period_end,error_message')
        .in('status',['pending','processing']).order('created_at',{ascending:false}).limit(1);
      const job = result.data?.[0];
      if (!active || result.error || !job) return;
      setJobId(job.id);
      setJobStatus(job.status);
      setPeriodStart(job.period_start);
      setPeriodEnd(job.period_end);
      setPeriodOpen(true);
    })();
    return () => { active = false; };
  }, [canManagePeriod]);

  useEffect(() => {
    if (!jobId) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function poll() {
      const result = await supabase.from('transfer_sheet_refresh_requests')
        .select('status,error_message').eq('id',jobId!).single();
      if (!active) return;
      if (result.error || !result.data) {
        setRefreshMessage('Не удалось проверить состояние. Повторяем проверку…');
      } else {
        const job = result.data;
        setJobStatus(job.status);
        if (job.status === 'completed') {
          snapshotId.current = null;
          setRefreshMessage('Таблица обновлена. Оригинальный XLSX сохранён в архиве.');
          request.current?.abort();
          request.current = null;
          setLoading(true);
          void load();
          return;
        }
        if (job.status === 'failed') {
          snapshotId.current = null;
          setRefreshMessage((job.error_message || 'Обновление не выполнено.') + ' Скачайте таблицу повторно.');
          return;
        }
        setRefreshMessage(job.error_message
          ? 'Обновление приостановлено: ' + job.error_message
          : job.status === 'pending' ? 'Запрос принят. Ожидаем синхронизацию Google Таблицы.'
          : 'Сохраняем архив и обновляем Google Таблицу…');
      }
      timer = setTimeout(() => void poll(), 4000);
    }
    void poll();
    return () => { active = false; if (timer) clearTimeout(timer); };
  }, [jobId, load]);

  function loadMore() {
    setLoading(true);
    setError(false);
    void load(rows[rows.length - 1]);
  }

  async function downloadSummary() {
    if (exportRequest.current || activeJob || refreshingSheet || (matrixLocations && !canManagePeriod)) return;
    const now = new Date();
    const controller = new AbortController();
    exportRequest.current = controller;
    setExporting(true);
    setExportError(false);
    snapshotId.current = null;
    setJobId(null);
    setJobStatus(null);
    setPeriodOpen(false);

    try {
      if (canManagePeriod) {
        const { data, error } = await supabase.functions.invoke(
          'download-transfer-summary',
          { body: {} }
        );

        if (error) throw error;

        if (
          data?.ok !== true ||
          typeof data.file_base64 !== 'string' ||
          typeof data.filename !== 'string' ||
          !data.filename.endsWith('.xlsx') ||
          typeof data.snapshot_id !== 'string'
        ) {
          throw new Error('Сервер не вернул файл XLSX.');
        }

        if (controller.signal.aborted) return;

        const { shareBase64 } = await import(
          '@/lib/order-excel-export'
        );

        const saved = await shareBase64(
          data.file_base64,
          data.filename,
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Сохранить сводную таблицу'
        );

        if (saved === false || controller.signal.aborted) return;

        const { transferExportPeriod } = await import(
          '@/lib/transfer-summary-excel'
        );

        if (!data.sheet_revision) throw new Error('Не удалось проверить версию Google Таблицы.');
        snapshotId.current = data.snapshot_id;
        const nextPeriod = transferExportPeriod(now);

        setPeriodStart(nextPeriod.start);
        setPeriodEnd(nextPeriod.end);
        setRefreshMessage('');
        setPeriodOpen(true);

        return;
      }

      const all: SummaryRow[] = [];
      let cursor: SummaryRow | undefined;
      for (;;) {
        const { page, hasMore } = await fetchSummaryPage(cursor, controller.signal);
        all.push(...page);
        if (!hasMore) break;
        cursor = page[page.length - 1];
      }

      const [{ buildTransferXls, transferDay, transferExportPeriod }, { shareBase64 }] = await Promise.all([
        import('@/lib/transfer-summary-excel'),
        import('@/lib/order-excel-export'),
      ]);
      if (controller.signal.aborted) return;
      request.current?.abort();
      request.current = null;
      setRows(all);
      setHasMore(false);
      setLoading(false);
      setError(false);

      const period = transferExportPeriod(now);
      const inPeriod = all.filter(row => {
        const day = transferDay(new Date(row.sent_at));
        return day >= period.start && day <= period.end;
      });
      const recipients = matrixLocations && [...new Set([
        ...matrixLocations.map(location => location.name), ...inPeriod.map(row => row.recipient),
      ])].sort(compareRestaurants);
      const ordered = recipients ? inPeriod.sort((a, b) => compareRestaurants(a.sender, b.sender)) : inPeriod;
      const data = ordered.map(row => ({
        ...row,
        date: formatDate(row),
        label: row.status === 'pending_receipt' ? 'Ожидает приёмки' : statusLabels[row.status] ?? row.status,
      }));
      const filename =
        `Перемещения_${period.start}_${period.end}.xls`;

      const fileBase64 =
        buildTransferXls(data, period, recipients);

      const saved = await shareBase64(
        fileBase64,
        filename,
        'application/vnd.ms-excel',
        'Сохранить сводку перемещений'
      );

      if (saved === false) return;
    } catch {
      if (!controller.signal.aborted) setExportError(true);
    } finally {
      exportRequest.current = null;
      if (!controller.signal.aborted) setExporting(false);
    }
  }

  async function refreshTransferSheet() {
    if (!canManagePeriod || !periodValid || refreshLock.current || activeJob || !snapshotId.current) return;
    refreshLock.current = true;
    setRefreshingSheet(true);
    setRefreshMessage('');
    try {
      const { data, error } = await supabase.functions.invoke('download-transfer-summary', {
        body: {action:'close-period', snapshot_id:snapshotId.current,
          period_start:periodStart, period_end:periodEnd},
      });
      if (error) {
        const response = await error.context?.json?.().catch(() => null);
        throw new Error(response?.error || 'Не удалось отправить запрос. Повторите.');
      }
      if (!data?.ok || typeof data.request_id !== 'string') throw new Error('Сервер не подтвердил запрос.');
      setJobStatus('pending');
      setJobId(data.request_id);
      setRefreshMessage('Запрос принят. Ожидаем обновление Google Таблицы.');
    } catch (e) {
      setRefreshMessage(e instanceof Error ? e.message : 'Не удалось отправить запрос на обновление.');
    } finally {
      refreshLock.current = false;
      setRefreshingSheet(false);
    }
  }

  const footer = loading ? (
    <ActivityIndicator style={styles.message} color={colors.accent} />
  ) : hasMore || error ? (
    <View style={styles.message}>
      {error ? <Text style={{ color: colors.error }}>Не удалось загрузить сводку.</Text> : null}
      <Pressable accessibilityRole="button" onPress={loadMore}>
        <Text style={{ color: colors.accent, fontWeight: '700', paddingVertical: 12 }}>
          {error ? 'Повторить' : 'Показать ещё'}
        </Text>
      </Pressable>
    </View>
  ) : undefined;

  return (
    <Modal visible animationType="fade" onRequestClose={onClose}>
      <SafeAreaView style={[styles.screen, { backgroundColor: colors.background }]}>
        <View style={[styles.content, matrixLocations && styles.wideContent]} accessibilityViewIsModal>
          <View style={styles.header}>
            <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>Сводка перемещений</Text>
            {(!matrixLocations || canManagePeriod) && <Pressable accessibilityRole="button" disabled={exporting || activeJob || refreshingSheet} onPress={() => void downloadSummary()} hitSlop={8}>
              <Text style={{ color: exporting ? colors.muted : colors.accent, fontWeight: '700' }}>
                {exporting ? 'Скачиваем…' : canManagePeriod
                  ? 'Скачать таблицу (.xlsx)'
                  : 'Скачать таблицу (.xls)'}
              </Text>
            </Pressable>}
            <Pressable accessibilityRole="button" onPress={onClose} hitSlop={8}>
              <Text style={{ color: colors.accent, fontWeight: '700' }}>Закрыть</Text>
            </Pressable>
          </View>
          {periodOpen && canManagePeriod && (
            <View style={{
              padding: 16,
              marginBottom: 12,
              borderWidth: 1,
              borderColor: colors.border,
              borderRadius: 12,
              backgroundColor: colors.surface,
              gap: 12,
            }}>
              <Text style={{
                color: colors.text,
                fontSize: 18,
                fontWeight: '700',
              }}>
                Обновление таблицы перемещений
              </Text>

              <Text style={{ color: colors.muted }}>
                Дата начала (ГГГГ-ММ-ДД)
              </Text>

              <TextInput
                value={periodStart}
                onChangeText={changePeriodStart}
                editable={!activeJob && !refreshingSheet && jobStatus !== 'completed'}
                placeholder="2026-12-28"
                placeholderTextColor={colors.muted}
                maxLength={10}
                style={{
                  color: colors.text,
                  borderColor: colors.border,
                  borderWidth: 1,
                  borderRadius: 8,
                  padding: 12,
                }}
              />

              <Text style={{ color: colors.muted }}>
                Дата окончания (ГГГГ-ММ-ДД)
              </Text>

              <TextInput
                value={periodEnd}
                editable={false}
                placeholder="2027-01-31"
                placeholderTextColor={colors.muted}
                maxLength={10}
                style={{
                  color: colors.text,
                  borderColor: colors.border,
                  borderWidth: 1,
                  borderRadius: 8,
                  padding: 12,
                }}
              />

              {periodValid ? (
                <Text style={{
                  color: colors.text,
                  fontWeight: '700',
                }}>
                  {periodStart.split('-').reverse().join('.')}
                  {' — '}
                  {periodEnd.split('-').reverse().join('.')}
                </Text>
              ) : (
                <Text style={{ color: colors.error }}>
                  Проверьте даты выбранного периода.
                </Text>
              )}

              <Text style={{ color: colors.muted }}>
                По три свободные строки на ресторан.
              </Text>

              <Pressable
                accessibilityRole="button"
                disabled={!periodValid || refreshingSheet || activeJob || !snapshotId.current}
                onPress={() => void refreshTransferSheet()}
                style={{
                  backgroundColor: colors.accent,
                  opacity: !periodValid || refreshingSheet || activeJob || !snapshotId.current ? 0.5 : 1,
                  borderRadius: 10,
                  padding: 14,
                  alignItems: 'center',
                }}
              >
                <Text style={{ color: '#ffffff', fontWeight: '700' }}>
                  {refreshingSheet
                    ? 'Отправляем запрос…'
                    : activeJob ? 'Обновление выполняется…' : 'Обновить таблицу'}
                </Text>
              </Pressable>

              {!!refreshMessage && (
                <Text style={{ color: colors.text }}>
                  {refreshMessage}
                </Text>
              )}

              <Pressable onPress={() => setPeriodOpen(false)}>
                <Text style={{
                  color: colors.accent,
                  fontWeight: '700',
                  paddingVertical: 8,
                }}>
                  {activeJob || jobStatus === 'completed' ? 'Скрыть' : 'Отмена'}
                </Text>
              </Pressable>
            </View>
          )}
          {exportError && <Text accessibilityRole="alert" style={[styles.message, { color: colors.error }]}>Не удалось сохранить сводку.</Text>}
          {matrixLocations ? (
            <>
              <TransferMatrix rows={rows} locations={matrixLocations} empty={!loading && !error} />
              {footer}
            </>
          ) : (
            <>
              <View style={[styles.row, { backgroundColor: colors.surface, borderRadius: 8 }]}>
                <Text style={[styles.route, styles.label, { color: colors.muted }]}>Маршрут / дата</Text>
                <Text style={[styles.product, styles.label, { color: colors.muted }]}>Товар / количество</Text>
                <Text style={[styles.status, styles.label, { color: colors.muted }]}>Статус</Text>
              </View>
              <FlatList
                data={rows}
                keyExtractor={row => row.item_id}
                renderItem={({ item }) => (
                  <View style={[styles.row, styles.divider, { borderColor: colors.border }]}>
                    <View style={styles.route}>
                      <Text style={{ color: colors.text }}>{item.sender} → {item.recipient}</Text>
                      <Text style={[styles.detail, { color: colors.muted }]}>{formatDate(item)}</Text>
                    </View>
                    <View style={styles.product}>
                      <Text style={{ color: colors.text }}>{item.product}</Text>
                      <Text style={[styles.detail, { color: colors.muted }]}>
                        {quantityFormat.format(item.sent_quantity)} {item.unit}
                        {item.received_quantity !== null && item.received_quantity !== item.sent_quantity
                          ? ` · принято ${quantityFormat.format(item.received_quantity)} ${item.unit}`
                          : ''}
                      </Text>
                    </View>
                    <Text style={[styles.status, styles.label, {
                      color: item.status === 'completed' ? colors.success : colors.muted,
                    }]}>{statusLabels[item.status] ?? item.status}</Text>
                  </View>
                )}
                ListEmptyComponent={!loading && !error ? (
                  <Text style={[styles.message, { color: colors.muted }]}>Отправленных перемещений пока нет.</Text>
                ) : undefined}
                ListFooterComponent={footer}
              />
            </>
          )}
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { flex: 1, width: '100%', maxWidth: 850, alignSelf: 'center', paddingHorizontal: 12 },
  wideContent: { maxWidth: 2000 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingVertical: 16 },
  title: { flexShrink: 1, fontSize: 20, fontWeight: '800' },
  row: { flexDirection: 'row', gap: 8, paddingVertical: 10, paddingHorizontal: 8 },
  divider: { borderBottomWidth: StyleSheet.hairlineWidth },
  route: { flex: 1.15, minWidth: 0 },
  product: { flex: 1.3, minWidth: 0 },
  status: { flex: 0.85, minWidth: 0 },
  label: { fontSize: 12, fontWeight: '700' },
  detail: { marginTop: 3, fontSize: 12 },
  message: { padding: 14 },
  matrixFrame: { flex: 1 },
  matrixHint: { fontSize: 12, marginBottom: 8 },
  matrixTable: { flexGrow: 0, flexShrink: 0, borderWidth: 1 },
  matrixRow: { flexDirection: 'row' },
  matrixHeader: { borderBottomWidth: 1 },
  matrixCell: { justifyContent: 'center', paddingHorizontal: 8, paddingVertical: 7, borderRightWidth: StyleSheet.hairlineWidth },
  matrixLabel: { fontSize: 11, fontWeight: '700' },
  matrixText: { fontSize: 12 },
  recipientGroup: { width: recipientWidth, borderRightWidth: 1 },
  recipientName: { padding: 8, fontSize: 12, fontWeight: '800' },
  recipientSubheader: { borderTopWidth: StyleSheet.hairlineWidth },
  noRightBorder: { borderRightWidth: 0 },
  senderGroup: { paddingHorizontal: 8, paddingVertical: 6, borderTopWidth: 2, borderBottomWidth: 1, fontSize: 13, fontWeight: '800' },
});
