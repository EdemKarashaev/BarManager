import { useRef, useState } from 'react';
import {
  Modal, Pressable, ScrollView,
  Text, View, ActivityIndicator, TextInput,
} from 'react-native';
import { useAppTheme } from '@/providers/theme';
import { useAuth } from '@/providers/auth';
import { usePermissions } from '@/lib/permissions';
import { supabase } from '@/lib/supabase';

type Props = {
  norms: { id: number; product_name: string | null; shelf_life: string | null }[];
  hidden: number[];
  onChanged: (hidden: number[]) => void;
};

export function LabelNormControls({
  norms, hidden, onChanged,
}: Props) {
  const { colors } = useAppTheme();
  const { staff, offline } = useAuth();
  const { ready, canManage } = usePermissions();

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const lock = useRef(false);

  const allowed =
    !!staff?.isAdmin &&
    ready &&
    canManage('labels') &&
    !offline;

  async function toggle(id: number) {
    if (!allowed || lock.current) return;

    lock.current = true;
    setBusy(true);
    setError('');

    try {
      const isHidden = hidden.includes(id);

      const result = isHidden
        ? await supabase
            .from('label_hidden_storage_norms')
            .delete()
            .eq('norm_id', id)
        : await supabase
            .from('label_hidden_storage_norms')
            .insert({ norm_id: id });

      if (result.error) throw result.error;

      const { data, error } = await supabase
        .from('label_hidden_storage_norms')
        .select('norm_id');

      if (error) throw error;

      onChanged((data ?? []).map(row => row.norm_id));
    } catch (e) {
      setError(
        (e as { message?: string })?.message ||
        'Не удалось изменить видимость нормы.'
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
        setQuery('');
        setOpen(true);
      }}
      style={button}
    >
      <Text style={{
        color: colors.primary,
        fontWeight: '700',
      }}>
        Управление списком норм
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
            Нормы для маркировки
          </Text>

          <Text style={{
            color: colors.muted,
            fontSize: 13,
          }}>
            Отметьте нужные нормы хранения.
            Настройки действуют для всех ресторанов.
            Общий справочник норм не изменяется.
          </Text>

          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Поиск нормы"
            placeholderTextColor={colors.muted}
            style={{ ...button, color: colors.text }}
          />

          <ScrollView
            style={{ flexGrow: 0 }}
            keyboardShouldPersistTaps="handled"
          >
            {norms.filter(n =>
              (n.product_name || '').toLowerCase()
                .includes(query.trim().toLowerCase())
            ).map(section => {
              const checked =
                !hidden.includes(section.id);

              return (
                <Pressable
                  key={section.id}
                  disabled={busy}
                  accessibilityRole="checkbox"
                  accessibilityState={{
                    checked,
                    disabled: busy,
                  }}
                  onPress={() =>
                    void toggle(section.id)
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
                    {section.product_name}
                  </Text>

                  <Text style={{
                    color: colors.muted,
                    fontSize: 12,
                  }}>
                    {section.shelf_life || '—'}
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
            Видимых норм: {
              norms.filter(
                s => !hidden.includes(s.id)
              ).length
            } из {norms.length}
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
