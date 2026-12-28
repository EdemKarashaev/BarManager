import { shareBase64 } from '@/lib/order-excel-export';
import { TransferSummary } from '@/components/transfers/summary';
import { palettes, useAppTheme, type Appearance } from '@/providers/theme';

import { supabase } from '@/lib/supabase';
import { fetchTransferLocationNames, transferLocationName } from '@/lib/transfer-location-names';
import { usePermissions } from '@/lib/permissions';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

type Tab = 'outgoing' | 'incoming' | 'history' | 'archive';

type Transfer = {
  id: string;
  from_location_id: string;
  to_location_id: string;
  created_by: string;
  status: string;
  created_at: string;
  sent_at: string | null;
  sender_comment: string | null;
};

type ArchiveSummary = {
  id: string;
  period_start: string;
  period_end: string;
  filename: string;
  created_at: string;
};

type Location = {
  id: string;
  name: string;
};

const makeThemeC = (bmMode: Appearance) => ({
  bg: (bmMode === 'winter' ? palettes.winter.background : bmMode === 'light' ? '#FFFFFF' : '#080809'),
  card: (bmMode === 'winter' ? palettes.winter.surface : bmMode === 'light' ? '#F5F5F5' : '#242428'),
  red: (bmMode === 'winter' ? palettes.winter.primary : bmMode === 'light' ? '#B00020' : '#CC0014'),
  white: (bmMode === 'light' ? '#111111' : '#FFFFFF'),
  muted: (bmMode === 'winter' ? palettes.winter.muted : bmMode === 'light' ? '#666666' : '#AAAAAA'),
  green: (bmMode === 'light' ? '#187747' : '#79D5A4'),
  border: (bmMode === 'winter' ? palettes.winter.border : bmMode === 'light' ? '#DDDDDD' : '#39393E'),
});
const themeCacheC = { dark: makeThemeC('dark'), light: makeThemeC('light'), winter: makeThemeC('winter') };
const getThemeC = (mode: Appearance) => themeCacheC[mode];


const STATUS: Record<string, string> = {
  draft: 'Черновик',
  pending_receipt: 'Ожидает получения',
  pending_sender: 'Ожидает отправителя',
  completed: 'Завершено',
  disputed: 'Расхождение',
  cancelled: 'Отменено',
};

const TRANSFER_COLUMNS = 'id,from_location_id,to_location_id,created_by,status,created_at,sent_at,sender_comment';

async function loadTransferPages(): Promise<Transfer[]> {
  const pageSize = 200;
  const transfers: Transfer[] = [];

  for (let offset = 0; ; offset += pageSize) {
    const query = supabase
      .from('inventory_transfers')
      .select(TRANSFER_COLUMNS);
    const { data, error } = await query.is('archived_at', null)
      .order('created_at', { ascending: false })
      .order('id')
      .range(offset, offset + pageSize - 1);

    if (error) throw error;

    const page = (data ?? []) as Transfer[];
    transfers.push(...page);
    if (page.length < pageSize) return transfers;
  }
}

export default function TransfersScreen() {
  const { appearance: bmMode } = useAppTheme();
  const { canManage } = usePermissions();
  const canEditTransfers = canManage('transfers');
  const C = getThemeC(bmMode);
  const styles = getThemestyles(bmMode);

  const [tab, setTab] = useState<Tab>('incoming');
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [transfers, setTransfers] = useState<Transfer[]>([]);
  const [archives, setArchives] = useState<ArchiveSummary[]>([]);
  const [archiveBusy, setArchiveBusy] = useState<string | null>(null);
  const [locations, setLocations] = useState<Location[]>([]);
  const [userId, setUserId] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [myLocations, setMyLocations] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');

    try {
      const userResult = await supabase.auth.getUser();

      if (userResult.error) throw userResult.error;

      const user = userResult.data.user;
      if (!user) throw new Error('Необходимо войти в приложение');

      const [openTransfers, locationResult, accessResult, staffLocationResult, adminResult] =
        await Promise.all([
          loadTransferPages(),

          fetchTransferLocationNames(),

          supabase
            .from('order_user_access')
            .select('location_id')
            .eq('user_id', user.id),

          supabase.from('staff_locations').select('location_id').eq('user_id', user.id),
          supabase.rpc('is_inventory_admin'),
        ]);

      if (accessResult.error) throw accessResult.error;
      if (staffLocationResult.error) throw staffLocationResult.error;
      if (adminResult.error) {
        throw adminResult.error;
      }

      setIsAdmin(adminResult.data === true);
      setUserId(user.id);
      setTransfers(openTransfers);
      if (adminResult.data === true) {
        const result = await supabase
          .from('transfer_summary_archives')
          .select('id,period_start,period_end,filename,created_at')
          .order('period_start', { ascending: false });

        if (result.error) throw result.error;
        setArchives(result.data ?? []);
      } else {
        setArchives([]);
      }
      setLocations(locationResult);
      const orderLocations = (accessResult.data ?? []).map(item => item.location_id);
      setMyLocations([...new Set([
        ...orderLocations,
        ...(staffLocationResult.data ?? []).map(item => item.location_id),
      ])]);
    } catch (e: unknown) {
  console.error('TRANSFERS LOAD ERROR:', e);

  const err = e as {
    message?: string;
    details?: string;
    hint?: string;
    code?: string;
  };

  const message = [
    err?.message || 'Неизвестная ошибка',
    err?.code ? `Код: ${err.code}` : '',
    err?.details ? `Детали: ${err.details}` : '',
    err?.hint ? `Подсказка: ${err.hint}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  setError(message);
} finally {
  setLoading(false);
}
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  function locationName(id: string) {
    return transferLocationName(locations, id);
  }

  const tabTransfers = transfers;
  const visibleTransfers = tabTransfers.filter((transfer) => {
    const isSender =
      isAdmin ||
      transfer.created_by === userId ||
      myLocations.includes(transfer.from_location_id);
    const isRecipient = isAdmin || myLocations.includes(transfer.to_location_id);
    const isClosed = ['completed', 'cancelled'].includes(transfer.status);

    if (tab === 'outgoing') return isSender && !isClosed;
    if (tab === 'incoming') return isRecipient && !isClosed && transfer.status !== 'draft';

    return (isSender || isRecipient) && (tab === 'archive' || isClosed);
  });

  async function downloadArchive(archive: ArchiveSummary) {
    if (archiveBusy || !isAdmin) return;
    setArchiveBusy(archive.id);

    try {
      const { data, error } = await supabase
        .from('transfer_summary_archives')
        .select('file_base64,filename')
        .eq('id', archive.id)
        .single();

      if (error) throw error;

      await shareBase64(
        data.file_base64,
        data.filename,
        data.filename.endsWith('.xlsx')
          ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
          : 'application/vnd.ms-excel',
        'Скачать архивную сводную'
      );
    } catch (e) {
      Alert.alert(
        'Ошибка скачивания',
        e instanceof Error ? e.message : 'Не удалось скачать архив.'
      );
    } finally {
      setArchiveBusy(null);
    }
  }

  async function sendDraft(transfer: Transfer) {
    if (sendingId) return;

    setSendingId(transfer.id);

    try {
      const result = await supabase.rpc(
        'send_inventory_transfer',
        { p_transfer_id: transfer.id }
      );

      if (result.error) throw result.error;

      Alert.alert(
        'Перемещение отправлено',
        `Документ отправлен в ресторан «${locationName(
          transfer.to_location_id
        )}».`
      );

      await load();
    } catch (e) {
      Alert.alert(
        'Ошибка отправки',
        e instanceof Error ? e.message : String(e)
      );
    } finally {
      setSendingId(null);
    }
  }

  function confirmSend(transfer: Transfer) {
    Alert.alert(
      'Отправить перемещение?',
      `${locationName(transfer.from_location_id)} → ${locationName(
        transfer.to_location_id
      )}`,
      [
        { text: 'Отмена', style: 'cancel' },
        {
          text: 'Отправить',
          onPress: () => void sendDraft(transfer),
        },
      ]
    );
  }

  function formatDate(value: string) {
    return new Date(value).toLocaleString('ru-RU', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  return (
    <SafeAreaView style={styles.screen}>
      <Pressable onPress={() => router.back()}>
        <Text style={styles.back}>← Назад</Text>
      </Pressable>

      <Text style={styles.title}>Перемещения</Text>
      <Text style={styles.subtitle}>
        Перемещения товаров между ресторанами
      </Text>

      {canEditTransfers && <Pressable
        style={styles.createButton}
        onPress={() => router.push('/transfers/create')}
      >
        <Text style={styles.buttonText}>
          + Создать перемещение
        </Text>
      </Pressable>}

      <Pressable
        accessibilityRole="button"
        style={styles.summaryButton}
        onPress={() => setSummaryOpen(true)}
      >
        <Text style={styles.summaryButtonText}>Сводная таблица</Text>
      </Pressable>
      {summaryOpen && (
        <TransferSummary
          matrixLocations={isAdmin || canEditTransfers ? locations : undefined}
          canManagePeriod={isAdmin}
          onClose={() => {
            setSummaryOpen(false);
            void load();
          }}
        />
      )}

      <View style={styles.tabs}>
        {(
          [
            ['outgoing', 'Исходящие'],
            ['incoming', 'Входящие'],
            ['history', 'История'],
            ['archive', 'Архив'],
          ] as const
        ).map(([key, label]) => (
          <Pressable
            key={key}
            style={[
              styles.tab,
              tab === key && styles.activeTab,
            ]}
            onPress={() => setTab(key)}
          >
            <Text
              style={[
                styles.tabText,
                tab === key && styles.activeTabText,
              ]}
            >
              {label}
            </Text>
          </Pressable>
        ))}
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator color={C.red} size="large" />
          <Text style={styles.muted}>Загружаем перемещения…</Text>
        </View>
      ) : error ? (
        <View style={styles.center}>
          <Text style={styles.error}>{error}</Text>
          <Pressable onPress={() => void load()}>
            <Text style={styles.retry}>Повторить</Text>
          </Pressable>
        </View>
      ) : (
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.list}
          refreshControl={undefined}
        >
          {tab === 'archive' ? (
            <>
              <Text style={styles.archiveMonth}>
                Архив сводных таблиц
              </Text>

              {!isAdmin ? (
                <Text style={styles.empty}>
                  Полные архивные сводные доступны администратору.
                </Text>
              ) : archives.length === 0 ? (
                <Text style={styles.empty}>
                  Сохранённых сводных пока нет.
                </Text>
              ) : archives.map(archive => (
                <View key={archive.id} style={styles.card}>
                  <Text style={styles.route}>
                    Сводная по перемещениям
                  </Text>
                  <Text style={styles.date}>
                    {archive.period_start.split('-').reverse().join('.')}
                    {' — '}
                    {archive.period_end.split('-').reverse().join('.')}
                  </Text>
                  <Text style={styles.comment}>
                    {archive.filename}
                  </Text>
                  <Pressable
                    disabled={archiveBusy !== null}
                    style={[
                      styles.sendButton,
                      archiveBusy !== null && styles.disabled
                    ]}
                    onPress={() => void downloadArchive(archive)}
                  >
                    <Text style={styles.buttonText}>
                      {archiveBusy === archive.id
                        ? 'Скачиваем…'
                        : 'Скачать Excel'}
                    </Text>
                  </Pressable>
                </View>
              ))}
            </>
          ) : visibleTransfers.length === 0 ? (
            <Text style={styles.empty}>
              В этом разделе пока нет перемещений.
            </Text>
          ) : (
            visibleTransfers.map((transfer) => (
              <View key={transfer.id} style={styles.card}>
                <View style={styles.cardHeader}>
                  <Text style={styles.route}>
                    {locationName(transfer.from_location_id)}
                    {' → '}
                    {locationName(transfer.to_location_id)}
                  </Text>
                </View>

                <Text style={styles.date}>
                  {formatDate(transfer.sent_at ?? transfer.created_at)}
                </Text>

                {transfer.sender_comment ? (
                  <Text style={styles.comment}>
                    Комментарий отправителя: {transfer.sender_comment}
                  </Text>
                ) : null}

                <View style={styles.statusRow}>
                  <Text
                    style={[
                      styles.status,
                      transfer.status === 'completed' &&
                        styles.completed,
                    ]}
                  >
                    {STATUS[transfer.status] ??
                      transfer.status}
                  </Text>
                </View>

                {(tab === 'incoming' ||
                  (canEditTransfers && tab === 'outgoing' && transfer.status === 'pending_sender' && transfer.created_by === userId)) && (
                  <Pressable
                    style={styles.sendButton}
                    onPress={() => router.push({ pathname: '/transfers/[id]', params: { id: transfer.id } })}
                  >
                    <Text style={styles.buttonText}>
                    {tab === 'outgoing' ? 'Согласовать количество'
                      : canEditTransfers && transfer.status === 'pending_receipt' && myLocations.includes(transfer.to_location_id)
                        ? 'Открыть приёмку'
                        : 'Открыть перемещение'}
                    </Text>
                  </Pressable>
                )}

                {canEditTransfers && transfer.status === 'draft' &&
                  transfer.created_by === userId && (
                    <Pressable
                      disabled={sendingId !== null}
                      style={[
                        styles.sendButton,
                        sendingId !== null && styles.disabled,
                      ]}
                      onPress={() => confirmSend(transfer)}
                    >
                      {sendingId === transfer.id ? (
                        <ActivityIndicator color={(bmMode === 'light' ? '#111111' : "#FFFFFF")} />
                      ) : (
                        <Text style={styles.buttonText}>
                          Отправить
                        </Text>
                      )}
                    </Pressable>
                  )}
              </View>
            ))
          )}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

const makeThemestyles = (bmMode: Appearance) => StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: getThemeC(bmMode).bg,
    padding: 20,
  },
  back: {
    color: getThemeC(bmMode).red,
    fontSize: 15,
    marginBottom: 24,
    fontWeight: '600',
  },
  title: {
    color: getThemeC(bmMode).white,
    fontSize: 28,
    fontWeight: '800',
  },
  subtitle: {
    color: getThemeC(bmMode).muted,
    fontSize: 14,
    marginTop: 8,
    marginBottom: 20,
  },
  createButton: {
    backgroundColor: getThemeC(bmMode).red,
    padding: 16,
    borderRadius: 12,
    alignItems: 'center',
    marginBottom: 8,
  },
  summaryButton: {
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderColor: getThemeC(bmMode).border,
    borderRadius: 9,
    paddingHorizontal: 12,
    paddingVertical: 9,
    marginBottom: 16,
  },
  summaryButtonText: {
    color: getThemeC(bmMode).white,
    fontSize: 13,
    fontWeight: '700',
  },
  buttonText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
  tabs: {
    flexDirection: 'row',
    backgroundColor: getThemeC(bmMode).card,
    borderRadius: 12,
    padding: 4,
    marginBottom: 18,
  },
  tab: {
    flex: 1,
    paddingVertical: 12,
    alignItems: 'center',
    borderRadius: 9,
  },
  activeTab: {
    backgroundColor: (bmMode === 'winter' ? palettes.winter.border : bmMode === 'light' ? '#F5F5F5' : '#404046'),
  },
  tabText: {
    color: getThemeC(bmMode).muted,
    fontSize: 12,
    fontWeight: '600',
  },
  activeTabText: {
    color: getThemeC(bmMode).white,
  },
  scroll: {
    flex: 1,
  },
  archiveMonth: {
    color: getThemeC(bmMode).white,
    fontSize: 16,
    fontWeight: '700',
    marginBottom: 12,
  },
  list: {
    paddingBottom: 30,
  },
  card: {
    backgroundColor: getThemeC(bmMode).card,
    padding: 17,
    borderRadius: 14,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: getThemeC(bmMode).border,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  route: {
    color: getThemeC(bmMode).white,
    fontSize: 16,
    fontWeight: '700',
    flex: 1,
  },
  date: {
    color: getThemeC(bmMode).muted,
    fontSize: 12,
    marginTop: 10,
  },
  comment: {
    color: getThemeC(bmMode).white,
    fontSize: 14,
    marginTop: 10,
  },
  statusRow: {
    marginTop: 12,
  },
  status: {
    color: (bmMode === 'winter' ? palettes.winter.accent : bmMode === 'light' ? '#B00020' : '#F1C47B'),
    fontSize: 13,
    fontWeight: '700',
  },
  completed: {
    color: getThemeC(bmMode).green,
  },
  sendButton: {
    backgroundColor: getThemeC(bmMode).red,
    padding: 14,
    borderRadius: 10,
    alignItems: 'center',
    marginTop: 16,
  },
  disabled: {
    opacity: 0.45,
  },
  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 12,
  },
  muted: {
    color: getThemeC(bmMode).muted,
    fontSize: 14,
  },
  error: {
    color: (bmMode === 'light' ? '#B00020' : '#FF8B8B'),
    fontSize: 14,
    textAlign: 'center',
  },
  retry: {
    color: getThemeC(bmMode).red,
    fontSize: 15,
    fontWeight: '700',
    marginTop: 12,
  },
  empty: {
    color: getThemeC(bmMode).muted,
    fontSize: 14,
    lineHeight: 22,
    marginTop: 20,
    textAlign: 'center',
  },
});
const themeCachestyles = { dark: makeThemestyles('dark'), light: makeThemestyles('light'), winter: makeThemestyles('winter') };
const getThemestyles = (mode: Appearance) => themeCachestyles[mode];
