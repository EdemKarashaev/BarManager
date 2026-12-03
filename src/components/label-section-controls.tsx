import { useRef, useState } from 'react';
import {
  Modal, Pressable, ScrollView,
  Text, View, ActivityIndicator,
} from 'react-native';
import { useAppTheme } from '@/providers/theme';
import { useAuth } from '@/providers/auth';
import { usePermissions } from '@/lib/permissions';
import { supabase } from '@/lib/supabase';

type Props = {
  sections: { name: string; count: number }[];
  hidden: string[];
  onChanged: (hidden: string[]) => void;
};

export function LabelSectionControls({
  sections, hidden, onChanged,
}: Props) {
  const { colors } = useAppTheme();
  const { staff, offline } = useAuth();
  const { ready, canManage } = usePermissions();

  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const lock = useRef(false);

  const allowed =
    !!staff?.isAdmin &&
    ready &&
    canManage('labels') &&
    !offline;

  async function toggle(name: string) {
    if (!allowed || lock.current) return;

    lock.current = true;
    setBusy(true);
    setError('');

    try {
      const isHidden = hidden.includes(name);

      const result = isHidden
        ? await supabase
            .from('label_hidden_sections')
            .delete()
            .eq('section_name', name)
        : await supabase
            .from('label_hidden_sections')
            .insert({ section_name: name });

      if (result.error) throw result.error;

      const { data, error } = await supabase
        .from('label_hidden_sections')
        .select('section_name');

      if (error) throw error;

      onChanged((data ?? []).map(row => row.section_name));
    } catch (e) {
      setError(
        (e as { message?: string })?.message ||
        'Не удалось изменить видимость раздела.'
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  if (!allowed) return null;

  const button = {
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    borderRadius: 9,
    padding: 12,
  };

  return <>
    <Pressable
      accessibilityRole="button"
      onPress={() => {
        setError('');
        setOpen(true);
      }}
      style={button}
    >
      <Text style={{
        color: colors.primary,
        fontWeight: '700',
      }}>
        Управление разделами
      </Text>
    </Pressable>

    <Modal
      visible={open}
      transparent
      animationType="fade"
      onRequestClose={() => {
        if (!lock.current) setOpen(false);
      }}
    >
      <View style={{
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
        backgroundColor: '#0009',
        padding: 18,
      }}>
        <View style={{
          width: '100%',
          maxWidth: 560,
          maxHeight: '85%',
          backgroundColor: colors.background,
          borderColor: colors.border,
          borderWidth: 1,
          borderRadius: 14,
          padding: 16,
          gap: 12,
        }}>
          <Text style={{
            color: colors.text,
            fontSize: 20,
            fontWeight: '800',
          }}>
            Разделы маркировки
          </Text>

          <Text style={{
            color: colors.muted,
            fontSize: 13,
          }}>
            Отметьте нужные разделы.
            Настройки действуют для всех ресторанов.
            Справочник ТТК не изменяется.
          </Text>

          <ScrollView style={{ flexGrow: 0 }}>
            {sections.map(section => {
              const checked =
                !hidden.includes(section.name);

              return (
                <Pressable
                  key={section.name}
                  disabled={busy}
                  accessibilityRole="checkbox"
                  accessibilityState={{
                    checked,
                    disabled: busy,
                  }}
                  onPress={() =>
                    void toggle(section.name)
                  }
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 12,
                    paddingVertical: 12,
                    borderBottomWidth: 1,
                    borderBottomColor: colors.border,
                    opacity: busy ? 0.6 : 1,
                  }}
                >
                  <Text style={{
                    color: checked
                      ? colors.primary
                      : colors.muted,
                    fontSize: 24,
                  }}>
                    {checked ? '☑' : '☐'}
                  </Text>

                  <Text style={{
                    flex: 1,
                    color: checked
                      ? colors.text
                      : colors.muted,
                  }}>
                    {section.name}
                  </Text>

                  <Text style={{
                    color: colors.muted,
                    fontSize: 12,
                  }}>
                    {section.count}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>

          {busy && (
            <ActivityIndicator color={colors.primary}/>
          )}

          {!!error && (
            <Text style={{ color: colors.error }}>
              {error}
            </Text>
          )}

          <Text style={{ color: colors.muted }}>
            Видимых разделов: {
              sections.filter(
                s => !hidden.includes(s.name)
              ).length
            } из {sections.length}
          </Text>

          <Pressable
            disabled={busy}
            onPress={() => setOpen(false)}
            style={{
              ...button,
              backgroundColor: colors.primary,
              alignItems: 'center',
            }}
          >
            <Text style={{
              color: colors.onPrimary,
              fontWeight: '700',
            }}>
              {busy ? 'Сохранение...' : 'Готово'}
            </Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  </>;
}
