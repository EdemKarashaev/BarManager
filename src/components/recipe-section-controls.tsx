import { useState } from 'react';
import { Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { getThemepalette, getThemeui } from '@/components/recipe-ui';
import {
  fetchRecipeSections, saveSectionOrder, setSectionArchived, type ManagedRecipeSection,
} from '@/lib/recipe-section-controls';
import { useAppTheme } from '@/providers/theme';

type Props = {
  sections: ManagedRecipeSection[];
  inArchive: boolean;
  onChanged: (sections: ManagedRecipeSection[], refreshRecipes: boolean) => void;
};

export function RecipeSectionControls({ sections, inArchive, onChanged }: Props) {
  const { mode } = useAppTheme();
  const palette = getThemepalette(mode);
  const ui = getThemeui(mode);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<ManagedRecipeSection | null>(null);
  const [error, setError] = useState('');
  const group = sections.filter((section) => section.is_archived === inArchive);
  const button = {
    borderWidth: 1, borderColor: palette.border, backgroundColor: palette.panel,
    borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8,
  };

  async function change(operation: () => Promise<void>, refreshRecipes = false) {
    setBusy(true);
    setError('');
    try {
      await operation();
      setPending(null);
      onChanged(await fetchRecipeSections(), refreshRecipes);
    } catch (issue) {
      const message = (issue as { message?: string })?.message;
      setError(message || 'Действие не завершилось. Обновите список и попробуйте ещё раз.');
    } finally {
      setBusy(false);
    }
  }

  function move(index: number, offset: number) {
    const next = [...group];
    const destination = index + offset;
    if (busy || destination < 0 || destination >= next.length) return;
    [next[index], next[destination]] = [next[destination], next[index]];
    void change(() => saveSectionOrder(inArchive, group, next));
  }

  function close() {
    if (busy) return;
    setOpen(false);
    setPending(null);
  }

  return <>
    <Pressable accessibilityRole="button" onPress={() => {
      setError('');
      setOpen(true);
    }} style={button}>
      <Text style={{ color: palette.text, fontSize: 13, fontWeight: '600' }}>Разделы</Text>
    </Pressable>
    <Modal visible={open} transparent animationType="fade" onRequestClose={close}>
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 18, backgroundColor: '#0009' }}>
        <View accessibilityViewIsModal style={{ backgroundColor: palette.bg, borderRadius: 12,
          width: '100%', maxWidth: 600, maxHeight: '85%', padding: 16, gap: 10 }}>
          <Text style={ui.text}>{inArchive ? 'Разделы архива' : 'Разделы меню'}</Text>
          <ScrollView style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 6 }}>
            {!group.length && <Text style={ui.body}>В этой вкладке нет разделов.</Text>}
            {group.map((section, index) =>
              <View key={section.id} style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 5 }}>
                <Text style={{ flex: 1, minWidth: 130, color: palette.text }}>{section.name}</Text>
                {([-1, 1] as const).map((offset) => {
                  const blocked = busy || !!pending || !group[index + offset];
                  return <Pressable key={offset} accessibilityRole="button"
                    accessibilityLabel={section.name + (offset < 0 ? ' — выше' : ' — ниже')}
                    onPress={() => move(index, offset)} disabled={blocked}
                    style={[button, blocked && { opacity: 0.4 }]}>
                    <Text style={ui.text}>{offset < 0 ? '↑' : '↓'}</Text>
                  </Pressable>;
                })}
                {(!section.is_archived || !!section.bulk_archived_at) &&
                  <Pressable accessibilityRole="button" disabled={busy || !!pending}
                    accessibilityLabel={section.name + (section.is_archived ? ' — вернуть в меню' : ' — в архив')}
                    onPress={() => { setError(''); setPending(section); }} style={button}>
                    <Text style={{ color: palette.text }}>{section.is_archived ? 'В меню' : 'В архив'}</Text>
                  </Pressable>}
              </View>
            )}
          </ScrollView>
          {pending && <View style={{ gap: 8 }}>
            <Text style={ui.body}>
              {pending.is_archived
                ? 'Вернуть раздел «' + pending.name + '» в меню?'
                : 'Переместить раздел «' + pending.name + '» и его карты в архив?'}
            </Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Pressable accessibilityRole="button" disabled={busy} onPress={() => setPending(null)} style={button}>
                <Text style={{ color: palette.text }}>Отмена</Text>
              </Pressable>
              <Pressable accessibilityRole="button" disabled={busy}
                onPress={() => void change(() => setSectionArchived(pending), true)} style={button}>
                <Text style={{ color: palette.red }}>Подтвердить</Text>
              </Pressable>
            </View>
          </View>}
          {!!error && <Text accessibilityRole="alert" style={{ color: palette.red }}>{error}</Text>}
          <Pressable accessibilityRole="button" disabled={busy} onPress={close}
            style={[button, { alignSelf: 'flex-end' }]}>
            <Text style={{ color: palette.text }}>{busy ? 'Сохраняем…' : 'Закрыть'}</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  </>;
}
