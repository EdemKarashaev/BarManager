import { Pressable, Text, View } from 'react-native';
import {
  useAppTheme,
  type Appearance,
} from '@/providers/theme';

export function ThemeSelector() {
  const { appearance: mode, winterAvailable, colors, setMode, storageError } = useAppTheme();

  const options: { value: Appearance; label: string }[] = [
    { value: 'light', label: '☀ Светлая' },
    { value: 'dark', label: '☾ Тёмная' },
  ];

  if (winterAvailable) options.unshift({ value: 'winter', label: '❄ Новогодняя' });

  return (
    <View style={{ marginTop: 14, gap: 7 }}>
      <Text style={{
        color: colors.muted,
        fontSize: 11,
        fontWeight: '600',
        letterSpacing: 1,
      }}>
        ОФОРМЛЕНИЕ
      </Text>

      <View style={{
        backgroundColor: colors.surface,
        borderRadius: 10,
        padding: 10,
        gap: 8,
      }}>
        <Text style={{
          color: colors.text,
          fontSize: 14,
          fontWeight: '600',
        }}>
          Тема приложения
        </Text>

        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {options.map((option) => (
            <Pressable
              key={option.value}
              accessibilityRole="radio"
              accessibilityState={{
                checked: mode === option.value,
              }}
              onPress={() => setMode(option.value)}
              style={{
                flexGrow: 1, flexBasis: 105,
                minHeight: 40,
                justifyContent: 'center',
                alignItems: 'center',
                padding: 8,
                borderRadius: 7,
                borderWidth: 1,
                borderColor: mode === option.value
                  ? colors.primary
                  : colors.border,
                backgroundColor: mode === option.value
                  ? colors.primary
                  : colors.input,
              }}
            >
              <Text style={{
                color: mode === option.value
                  ? colors.onPrimary
                  : colors.text,
                fontSize: 13,
                fontWeight: '600',
              }}>
                {option.label}
              </Text>
            </Pressable>
          ))}
        </View>

        {winterAvailable && (
          <Text style={{ color: colors.muted, fontSize: 13 }}>
            Новогодняя тема доступна до 17 января включительно. Светлую или тёмную можно выбрать в любой момент.
          </Text>
        )}

        {storageError && (
          <Text style={{ color: colors.error, fontSize: 12 }}>
            Не удалось сохранить выбранную тему.
          </Text>
        )}
      </View>
    </View>
  );
}
