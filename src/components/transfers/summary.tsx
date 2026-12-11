import { supabase } from '@/lib/supabase';
import { useAppTheme } from '@/providers/theme';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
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

function formatDate(row: SummaryRow) {
  const match = row.date_period?.match(/^(\d{4}-\d{2}-\d{2})\/(\d{4}-\d{2}-\d{2})$/);
  if (!match) return dateFormat.format(new Date(row.sent_at));
  return match.slice(1).map(date => dateFormat.format(new Date(date))).join('–');
}

export function TransferSummary({ onClose }: { onClose: () => void }) {
  const { colors } = useAppTheme();
  const [rows, setRows] = useState<SummaryRow[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const request = useRef<AbortController | null>(null);

  const load = useCallback(async (cursor?: SummaryRow) => {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;

    try {
      const result = await supabase.rpc('get_inventory_transfer_summary', cursor ? {
        p_before_sent_at: cursor.sent_at,
        p_before_item_id: cursor.item_id,
      } : {}).abortSignal(controller.signal);

      if (controller.signal.aborted) return;
      if (result.error || !Array.isArray(result.data)) {
        setError(true);
        return;
      }

      const page = result.data.slice(0, PAGE_SIZE) as SummaryRow[];
      setRows(previous => cursor ? [...previous, ...page] : page);
      setHasMore(result.data.length > PAGE_SIZE);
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
    };
  }, [load]);

  function loadMore() {
    setLoading(true);
    setError(false);
    void load(rows[rows.length - 1]);
  }

  return (
    <Modal visible animationType="fade" onRequestClose={onClose}>
      <SafeAreaView style={[styles.screen, { backgroundColor: colors.background }]}>
        <View style={styles.content} accessibilityViewIsModal>
          <View style={styles.header}>
            <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>Сводка перемещений</Text>
            <Pressable accessibilityRole="button" onPress={onClose} hitSlop={8}>
              <Text style={{ color: colors.accent, fontWeight: '700' }}>Закрыть</Text>
            </Pressable>
          </View>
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
            ListFooterComponent={loading ? (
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
            ) : undefined}
          />
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { flex: 1, width: '100%', maxWidth: 850, alignSelf: 'center', paddingHorizontal: 12 },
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
});
