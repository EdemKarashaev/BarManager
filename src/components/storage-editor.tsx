import { useRef, useState } from 'react';
import {
  Modal, View, Text, TextInput,
  Pressable, ScrollView, ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAppTheme } from '@/providers/theme';
import { useAuth } from '@/providers/auth';
import { usePermissions } from '@/lib/permissions';
import { supabase } from '@/lib/supabase';
import {
  saveStorageNorm,
  deleteStorageNorm,
  type StorageNormInput,
} from '@/lib/storage-api';
import type { StorageNorm } from '@/lib/storage-rules';

type Props = {
  item: StorageNorm | null;
  onClose: () => void;
  onSaved: (saved?: StorageNorm) => void;
  initialName?: string;
};

const fields: {
  key: keyof StorageNormInput;
  label: string;
  placeholder: string;
}[] = [
  {
    key: 'product_name',
    label: 'Наименование',
    placeholder: 'Название продукта или ПФ',
  },
  {
    key: 'category',
    label: 'Категория',
    placeholder: 'Полуфабрикаты',
  },
  {
    key: 'shelf_life',
    label: 'Срок хранения',
    placeholder: 'Например, 48 часов',
  },
  {
    key: 'temperature',
    label: 'Температура',
    placeholder: 'Температурный режим',
  },
  {
    key: 'storage_conditions',
    label: 'Условия хранения',
    placeholder: 'Место хранения, тара',
  },
  {
    key: 'notes',
    label: 'Примечание',
    placeholder: 'Дополнительная информация',
  },
];

export function StorageEditor({
  item, onClose, onSaved, initialName,
}: Props) {
  const { colors } = useAppTheme();
  const { staff, offline } = useAuth();
  const { ready, canManage } = usePermissions();

  const [form, setForm] = useState<StorageNormInput>({
    product_name: item?.product_name ?? initialName ?? '',
    category: item?.category ?? '',
    shelf_life: item?.shelf_life ?? '',
    temperature: item?.temperature ?? '',
    storage_conditions: item?.storage_conditions ?? '',
    notes: item?.notes ?? '',
  });

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const lock = useRef(false);

  const allowed =
    !!staff?.isAdmin &&
    ready &&
    canManage('storage') &&
    !offline;

  async function save() {
    if (!allowed || lock.current) return;

    if (!form.product_name?.trim()) {
      setError('Укажите наименование.');
      return;
    }

    if (!form.shelf_life?.trim()) {
      setError('Укажите срок хранения.');
      return;
    }

    lock.current = true;
    setBusy(true);
    setError('');

    try {
      const saved = await saveStorageNorm(
        supabase, form, item?.id,
      );
      onSaved(saved);
    } catch (e) {
      setError(
        e && typeof e === 'object' && 'message' in e
          ? String(e.message)
          : 'Не удалось сохранить позицию.',
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function remove() {
    if (!allowed || !item || lock.current || !confirmDelete) return;

    lock.current = true;
    setBusy(true);
    setError('');

    try {
      await deleteStorageNorm(supabase, item.id);
      onSaved();
    } catch (e) {
      setError(
        e && typeof e === 'object' && 'message' in e
          ? String(e.message)
          : 'Не удалось удалить позицию.',
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return (
    <Modal
      visible
      animationType="slide"
      onRequestClose={() => {
        if (!lock.current) onClose();
      }}
    >
      <SafeAreaView style={{
        flex: 1,
        backgroundColor: colors.background,
      }}>
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            padding: 20,
            gap: 12,
            width: '100%',
            maxWidth: 640,
            alignSelf: 'center',
          }}
        >
          <Text style={{
            color: colors.accent,
            fontWeight: '800',
            letterSpacing: 2,
          }}>
            KETCH UP
          </Text>

          <Text style={{
            color: colors.text,
            fontSize: 24,
            fontWeight: '700',
          }}>
            {item
              ? 'Редактирование нормы'
              : 'Новая норма хранения'}
          </Text>

          {fields.map(field => (
            <View key={field.key} style={{ gap: 6 }}>
              <Text style={{
                color: colors.muted,
                fontSize: 12,
                fontWeight: '600',
              }}>
                {field.label}
              </Text>

              <TextInput
                value={form[field.key] ?? ''}
                editable={allowed && !busy}
                placeholder={field.placeholder}
                placeholderTextColor={colors.muted}
                multiline={
                  field.key === 'notes' ||
                  field.key === 'storage_conditions'
                }
                onChangeText={value =>
                  setForm(previous => ({
                    ...previous,
                    [field.key]: value,
                  }))
                }
                style={{
                  color: colors.text,
                  backgroundColor: colors.surface,
                  borderColor: colors.border,
                  borderWidth: 1,
                  borderRadius: 10,
                  padding: 12,
                  fontSize: 15,
                  minHeight: 46,
                }}
              />
            </View>
          ))}

          {!!error && (
            <Text style={{ color: colors.error }}>
              {error}
            </Text>
          )}

          {!allowed && (
            <Text style={{ color: colors.error }}>
              Нет разрешения на изменение норм.
            </Text>
          )}

          <Pressable
            disabled={!allowed || busy || confirmDelete}
            onPress={() => void save()}
            style={{
              backgroundColor: colors.primary,
              borderRadius: 10,
              padding: 15,
              alignItems: 'center',
              opacity: !allowed || busy ? 0.5 : 1,
            }}
          >
            {busy
              ? <ActivityIndicator color={colors.onPrimary}/>
              : <Text style={{
                  color: colors.onPrimary,
                  fontWeight: '700',
                }}>
                  Сохранить
                </Text>}
          </Pressable>

          <Pressable
            disabled={busy}
            onPress={onClose}
            style={{
              borderWidth: 1,
              borderColor: colors.border,
              borderRadius: 10,
              padding: 14,
              alignItems: 'center',
            }}
          >
            <Text style={{ color: colors.text }}>
              Отмена
            </Text>
          </Pressable>
          {item && allowed && (
            <View style={{
              marginTop: 16,
              paddingTop: 16,
              borderTopWidth: 1,
              borderTopColor: colors.border,
              gap: 12,
            }}>
              {confirmDelete ? (
                <>
                  <Text style={{
                    color: colors.error,
                    fontWeight: '700',
                    fontSize: 16,
                  }}>
                    Удалить норму хранения?
                  </Text>

                  <Text style={{ color: colors.text }}>
                    {item.product_name}
                  </Text>

                  <Text style={{ color: colors.muted }}>
                    Позиция будет удалена для всех ресторанов.
                    Отменить удаление будет невозможно.
                  </Text>

                  <Pressable
                    disabled={busy}
                    onPress={() => void remove()}
                    style={{
                      backgroundColor: '#B83D3D',
                      padding: 14,
                      borderRadius: 10,
                      alignItems: 'center',
                      opacity: busy ? 0.5 : 1,
                    }}
                  >
                    <Text style={{
                      color: '#FFFFFF',
                      fontWeight: '700',
                    }}>
                      {busy ? 'Удаление...' : 'Да, удалить'}
                    </Text>
                  </Pressable>

                  <Pressable
                    disabled={busy}
                    onPress={() => setConfirmDelete(false)}
                    style={{ padding: 12, alignItems: 'center' }}
                  >
                    <Text style={{ color: colors.text }}>
                      Не удалять
                    </Text>
                  </Pressable>
                </>
              ) : (
                <Pressable
                  disabled={busy}
                  onPress={() => {
                    setError('');
                    setConfirmDelete(true);
                  }}
                  style={{
                    borderWidth: 1,
                    borderColor: colors.error,
                    borderRadius: 10,
                    padding: 14,
                    alignItems: 'center',
                    opacity: busy ? 0.5 : 1,
                  }}
                >
                  <Text style={{
                    color: colors.error,
                    fontWeight: '700',
                  }}>
                    Удалить норму хранения
                  </Text>
                </Pressable>
              )}
            </View>
          )}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}
