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

  if (!allowed) return null;

  function action(
    label: string,
    onPress: () => void,
    danger = false,
  ) {
    return (
      <Pressable
        accessibilityRole="button"
        disabled={!!busy || loading}
        onPress={onPress}
        style={{
          padding: 11,
          borderWidth: 1,
          borderRadius: 8,
          borderColor: danger
            ? colors.error
            : colors.primary,
          alignItems: 'center',
          opacity: busy || loading ? 0.5 : 1,
        }}
      >
        <Text style={{
          color: danger
            ? colors.error
            : colors.primary,
          fontWeight: '600',
        }}>
          {label}
        </Text>
      </Pressable>
    );
  }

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

        {action('Обновить состояние', () => void refresh())}

        {loading && !locations.length && (
          <ActivityIndicator color={colors.primary}/>
        )}

        {!!error && (
          <Text style={{ color: colors.error }}>
            {error}
          </Text>
        )}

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

            <LabelSizeSettings
              locationId={location.id}
            />

            {!location.device_id
              ? action(
                  'Подключить компьютер',
                  () => void connect(location)
                )
              : confirmId !== location.id
                ? action(
                    'Отключить устройство',
                    () => setConfirmId(location.id),
                    true
                  )
                : <>
                    <Text style={{ color: colors.error }}>
                      Компьютер потеряет доступ к очереди.
                      Ожидающие задания будут отменены.
                      Уже переданная Windows печать
                      может продолжиться.
                    </Text>

                    {action(
                      'Подтвердить отключение',
                      () => void disconnect(location),
                      true
                    )}

                    {action(
                      'Отмена',
                      () => setConfirmId('')
                    )}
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

                {action(
                  'Скрыть код',
                  () => setPairing(null)
                )}
              </View>
            )}
          </View>
        ))}
      </>}
    </View>
  );
}
