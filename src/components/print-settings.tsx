import { useCallback, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import {
  ActivityIndicator,
  Pressable,
  Text,
  View,
} from 'react-native';

import { LabelSizeSettings } from '@/components/label-size-settings';

import { useAppTheme } from '@/providers/theme';
import { useAuth } from '@/providers/auth';
import { usePermissions } from '@/lib/permissions';

import {
  fetchPrintContext,
  createPrintPairing,
  revokePrintDevice,
  fetchPrintUpdates,
  requestPrintUpdate,
  type PrintUpdate,
  type PrintLocation,
  type PrintPairing,
} from '@/lib/print-api';

export function PrintSettings() {
  const { colors } = useAppTheme();
  const { staff, session, offline } = useAuth();
  const { ready, canManage } = usePermissions();

  const allowed =
    ready &&
    !!session &&
    !!staff?.isAdmin &&
    canManage('labels') &&
    !offline;

  const [locations, setLocations] =
    useState<PrintLocation[]>([]);

  const [updates, setUpdates] = useState<PrintUpdate[]>([]);
  const [updatedAt, setUpdatedAt] = useState(0);
  const [updateError, setUpdateError] = useState('');
  const [updateConfirm, setUpdateConfirm] = useState('');

  const [expanded, setExpanded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  const [pairing, setPairing] =
    useState<PrintPairing | null>(null);

  const [confirmId, setConfirmId] = useState('');
  const locked = useRef(false);

  const refresh = useCallback(async () => {
    if (!allowed || locked.current) return;

    locked.current = true;
    setLoading(true);
    setError('');

    try {
      const result = await fetchPrintContext();

      setLocations(
        result.isAdmin ? result.locations : []
      );
      try {
        setUpdates(result.isAdmin ? await fetchPrintUpdates() : []);
        setUpdatedAt(Date.now());
        setUpdateError('');
      } catch (e) {
        setUpdates([]);
        setUpdateError(e instanceof Error ? e.message : 'Не удалось получить статус обновлений.');
      }
    } catch (e) {
      setLocations([]);
      setError(
        e instanceof Error
          ? e.message
          : 'Не удалось загрузить принтеры.'
      );
    } finally {
      locked.current = false;
      setLoading(false);
    }
  }, [allowed, session?.user.id]);

  useFocusEffect(useCallback(() => {
    if (!allowed || !expanded) return;

    void refresh();

    const timer = setInterval(() => {
      void refresh();
    }, 15000);

    return () => {
      clearInterval(timer);
      setPairing(null);
      setConfirmId('');
      setUpdateConfirm('');
    };
  }, [allowed, expanded, refresh]));

  async function connect(location: PrintLocation) {
    if (!allowed || locked.current) return;

    locked.current = true;
    setBusy(location.id);
    setError('');
    setPairing(null);

    try {
      const result = await createPrintPairing(location.id);
      setPairing(result);
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : 'Не удалось создать код.'
      );
    } finally {
      locked.current = false;
      setBusy('');
    }
  }

  async function disconnect(location: PrintLocation) {
    if (
      !allowed ||
      locked.current ||
      !location.device_id ||
      confirmId !== location.id
    ) return;

    locked.current = true;
    setBusy(location.id);
    setError('');

    try {
      await revokePrintDevice(location.device_id);

      setPairing(null);
      setConfirmId('');
      setLocations([]);
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : 'Не удалось отключить устройство.'
      );
    } finally {
      locked.current = false;
      setBusy('');
    }

    await refresh();
  }

  async function sendUpdate(device: PrintUpdate, kind: 'check' | 'install') {
    if (!allowed || locked.current) return;
    locked.current = true;
    setBusy(device.device_id);
    setUpdateError('');
    try {
      await requestPrintUpdate(device.device_id, kind);
      setUpdateConfirm('');
      setUpdates(previous => previous.map(item => item.device_id === device.device_id
        ? { ...item, request_kind: kind, request_status: 'pending' } : item));
    } catch (e) {
      setUpdateError(e instanceof Error ? e.message : 'Не удалось отправить команду.');
    } finally {
      locked.current = false;
      setBusy('');
    }
  }

  if (!allowed) return null;

  return (
    <View style={{
      marginTop: 12,
      padding: 14,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
      gap: 12,
    }}>
      <Pressable
        accessibilityRole="button"
        onPress={() => setExpanded(v => !v)}
        style={{
          flexDirection: 'row',
          justifyContent: 'space-between',
          alignItems: 'center',
        }}
      >
        <Text style={{
          color: colors.text,
          fontSize: 17,
          fontWeight: '700',
        }}>
          Принтеры ресторанов
        </Text>

        <Text style={{
          color: colors.primary,
          fontSize: 20,
        }}>
          {expanded ? '−' : '+'}
        </Text>
      </Pressable>

      {expanded && <>
        <Text style={{ color: colors.muted }}>
          Подключение компьютеров и управление печатью.
        </Text>

        <PrintAction label="Обновить состояние" onPress={() => void refresh()} disabled={!!busy || loading}/>

        {loading && !locations.length && (
          <ActivityIndicator color={colors.primary}/>
        )}

        {!!error && (
          <Text style={{ color: colors.error }}>
            {error}
          </Text>
        )}

        {!!updateError && <Text style={{ color: colors.error }}>Обновления: {updateError}</Text>}

        {locations.map(location => (
          <View key={location.id} style={{
            borderWidth: 1,
            borderColor: colors.border,
            borderRadius: 10,
            padding: 12,
            gap: 9,
          }}>
            <View style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 8,
            }}>
              <Text style={{
                color: colors.text,
                fontWeight: '700',
                fontSize: 16,
              }}>
                {location.name}
              </Text>

              <Text style={{
                color: location.online
                  ? '#4CAF78'
                  : colors.muted,
                fontSize: 12,
              }}>
                {location.device_id
                  ? location.online
                    ? '● В сети'
                    : '○ Не в сети'
                  : '○ Не подключён'}
              </Text>
            </View>

            {!!location.printer_name && (
              <Text style={{ color: colors.muted }}>
                {location.printer_name}
              </Text>
            )}

            {!!location.last_seen_at && (
              <Text style={{
                color: colors.muted,
                fontSize: 12,
              }}>
                Последняя связь: {
                  new Date(location.last_seen_at)
                    .toLocaleString('ru-RU', {
                      timeZone: 'Europe/Moscow',
                    })
                }
              </Text>
            )}

            <UpdatePanel
              device={updates.find(item => item.device_id === location.device_id)}
              updatedAt={updatedAt}
              disabled={!!busy || loading}
              confirming={updateConfirm === location.device_id}
              onCheck={device => void sendUpdate(device, 'check')}
              onInstall={device => void sendUpdate(device, 'install')}
              onConfirm={setUpdateConfirm}
            />

            <LabelSizeSettings
              locationId={location.id}
            />

            {!location.device_id
              ? <PrintAction label="Подключить компьютер" onPress={() => void connect(location)} disabled={!!busy || loading}/>
              : confirmId !== location.id
                ? <PrintAction label="Отключить устройство" onPress={() => setConfirmId(location.id)} disabled={!!busy || loading} danger/>
                : <>
                    <Text style={{ color: colors.error }}>
                      Компьютер потеряет доступ к очереди.
                      Ожидающие задания будут отменены.
                      Уже переданная Windows печать
                      может продолжиться.
                    </Text>

                    <PrintAction label="Подтвердить отключение" onPress={() => void disconnect(location)} disabled={!!busy || loading} danger/>

                    <PrintAction label="Отмена" onPress={() => setConfirmId('')} disabled={!!busy || loading}/>
                  </>
            }

            {pairing?.location_id === location.id &&
              !location.device_id && (
              <View style={{
                borderWidth: 1,
                borderColor: colors.primary,
                borderRadius: 8,
                padding: 12,
                gap: 8,
              }}>
                <Text style={{
                  color: colors.text,
                  fontWeight: '700',
                }}>
                  Код подключения
                </Text>

                <Text selectable style={{
                  color: colors.primary,
                  fontSize: 18,
                  fontWeight: '700',
                }}>
                  {pairing.code}
                </Text>

                <Text style={{ color: colors.muted }}>
                  Действует до {
                    new Date(pairing.expires_at)
                      .toLocaleTimeString('ru-RU', {
                        timeZone: 'Europe/Moscow',
                      })
                  } (МСК).
                </Text>

                <Text style={{ color: colors.muted }}>
                  Введите код в Print Service:
                  пункт 5 — «Подключить ресторан».
                  Не передавайте код посторонним.
                </Text>

                <PrintAction label="Скрыть код" onPress={() => setPairing(null)} disabled={!!busy || loading}/>
              </View>
            )}
          </View>
        ))}
      </>}
    </View>
  );
}

function PrintAction({ label, onPress, disabled, danger = false }: {
  label: string; onPress: () => void; disabled: boolean; danger?: boolean;
}) {
  const { colors } = useAppTheme();
  return (
    <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress}
      style={{ padding: 11, borderWidth: 1, borderRadius: 8,
        borderColor: danger ? colors.error : colors.primary,
        alignItems: 'center', opacity: disabled ? 0.5 : 1 }}>
      <Text style={{ color: danger ? colors.error : colors.primary, fontWeight: '600' }}>{label}</Text>
    </Pressable>
  );
}

const phaseNames: Record<string, string> = {
  idle: 'Ожидает проверки', disabled: 'Автообновление выключено',
  checking: 'Проверяет обновление', downloading: 'Скачивает обновление',
  available: 'Доступна новая версия', up_to_date: 'Установлена актуальная версия',
  waiting_print: 'Ожидает завершения печати', installing: 'Устанавливает обновление',
  updated: 'Обновление успешно', failed: 'Ошибка обновления', rolled_back: 'Выполнен откат',
};
function UpdatePanel({ device, updatedAt, disabled, confirming, onCheck, onInstall, onConfirm }: {
  device?: PrintUpdate; updatedAt: number; disabled: boolean; confirming: boolean;
  onCheck: (device: PrintUpdate) => void; onInstall: (device: PrintUpdate) => void;
  onConfirm: (id: string) => void;
}) {
  const { colors } = useAppTheme();
  if (!device) return null;
  const live = !!device.launcher_seen_at && updatedAt - new Date(device.launcher_seen_at).getTime() < 90000;
  const pending = device.request_status === 'pending' || device.request_status === 'running';
  const date = (value: string | null) => value
    ? new Date(value).toLocaleString('ru-RU', { timeZone: 'Europe/Moscow' }) : '—';
  return (
    <View style={{ borderTopWidth: 1, borderColor: colors.border, paddingTop: 10, gap: 7 }}>
      <Text style={{ color: colors.text, fontWeight: '700' }}>
        Служба печати · {device.device_name}
      </Text>
      <Text style={{ color: colors.text }}>Версия: {device.app_version ?? '—'}</Text>
      <Text style={{ color: colors.muted }}>
        Launcher: {device.launcher_version ?? 'не поддерживает управление'} · {live ? 'в сети' : 'не в сети'}
      </Text>
      <Text style={{ color: colors.muted }}>Связь Launcher: {date(device.launcher_seen_at)}</Text>
      <Text style={{ color: colors.muted }}>Проверка обновлений: {date(device.checked_at)}</Text>
      <Text style={{ color: colors.text }}>
        {phaseNames[device.phase ?? ''] ?? 'Статус пока не получен'}
        {device.target_version ? ' · ' + device.target_version : ''}
      </Text>
      {device.launcher_version && <Text style={{ color: colors.muted }}>
        Автопроверка: {device.automatic_enabled ? 'включена' : 'выключена'}
      </Text>}
      {!!device.detail && <Text selectable style={{ color: colors.error }}>{device.detail}</Text>}
      {pending && <Text style={{ color: colors.primary }}>
        {device.request_status === 'pending' ? 'Команда отправлена, ожидает получения' : 'Команда выполняется'}
      </Text>}
      {device.request_status === 'expired' && <Text style={{ color: colors.error }}>
        Время ожидания команды истекло. Проверьте связь Launcher.
      </Text>}
      {!live ? <Text style={{ color: colors.muted }}>
        Для удалённого управления нужен запущенный Launcher 0.9.5 или новее.
      </Text> : !pending && <>
        <PrintAction label="Проверить обновления" onPress={() => onCheck(device)} disabled={disabled}/>
        {confirming ? <>
          <Text style={{ color: colors.muted }}>
            Будет установлена только более новая подписанная версия после завершения печати.
          </Text>
          <PrintAction label="Подтвердить обновление" onPress={() => onInstall(device)} disabled={disabled}/>
          <PrintAction label="Отмена" onPress={() => onConfirm('')} disabled={disabled}/>
        </> : <PrintAction label="Обновить принудительно" onPress={() => onConfirm(device.device_id)} disabled={disabled}/>}
      </>}
    </View>
  );
}
