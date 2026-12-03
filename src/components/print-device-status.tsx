import { Pressable, Text, View } from 'react-native';
import { useAppTheme } from '@/providers/theme';
import type { PrintLocation } from '@/lib/print-api';

type Props = {
  location?: PrintLocation;
  loading?: boolean;
  error?: string;
  onRefresh: () => void;
};

export function PrintDeviceStatus({
  location,
  loading,
  error,
  onRefresh,
}: Props) {
  const { colors } = useAppTheme();

  const online =
    !!location?.device_id &&
    !!location.online &&
    !error;

  const status = loading
    ? 'Проверка связи…'
    : error
      ? 'Не удалось проверить связь'
      : !location
        ? 'Выберите ресторан'
        : !location.device_id
          ? 'Не подключён'
          : online
            ? 'Компьютер в сети'
            : 'Компьютер не в сети';

  return (
    <View style={{
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: 12,
      padding: 12,
      gap: 6,
    }}>
      <View style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 10,
      }}>
        <Text style={{
          color: colors.text,
          fontWeight: '700',
          flex: 1,
        }}>
          Принтер ресторана
        </Text>

        <Pressable
          accessibilityRole="button"
          disabled={loading}
          onPress={onRefresh}
          hitSlop={8}
        >
          <Text style={{ color: colors.primary }}>
            Обновить
          </Text>
        </Pressable>
      </View>

      {!!location && (
        <Text style={{ color: colors.text }}>
          {location.name}
        </Text>
      )}

      {!!location?.printer_name && (
        <Text style={{
          color: colors.muted,
          fontSize: 12,
        }}>
          {location.printer_name}
        </Text>
      )}

      <View style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
      }}>
        <View style={{
          width: 8,
          height: 8,
          borderRadius: 4,
          backgroundColor: online
            ? '#4CAF78'
            : colors.muted,
        }}/>

        <Text style={{
          color: online
            ? '#4CAF78'
            : colors.muted,
          fontSize: 13,
        }}>
          {status}
        </Text>
      </View>
    </View>
  );
}
