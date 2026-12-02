import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, Modal, Pressable, ScrollView, SectionList, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { BackBar } from '@/components/recipe-ui';
import {
  barFields, barStatusLabels, fetchBarSpecification, updateBarPosition, type BarPosition,
} from '@/lib/bar-specification';
import { usePermissions } from '@/lib/permissions';
import { normalizeSearch } from '@/lib/recipe-model';
import { useAuth } from '@/providers/auth';
import { useAppTheme } from '@/providers/theme';

const filters = [
  ['all', 'Все'], ['coming_soon', 'На ввод'], ['phasing_out', 'На вывод'], ['archive', 'Архив'],
] as const;
type Filter = (typeof filters)[number][0];
type Action = { item: BarPosition; type: 'edit' | 'archive' | 'restore' };

export default function InfoScreen() {
  const { colors } = useAppTheme();
  const { session, staff } = useAuth();
  const { canManage } = usePermissions();
  const canEdit = staff?.isAdmin === true && canManage('info');
  const [rows, setRows] = useState<BarPosition[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [reload, setReload] = useState(0);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [group, setGroup] = useState('');
  const [expanded, setExpanded] = useState<number | null>(null);
  const [action, setAction] = useState<Action | null>(null);
  const [draft, setDraft] = useState<BarPosition | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);

  useFocusEffect(useCallback(() => {
    void reload;
    if (!session?.user.id || staff?.roleId == null) return;
    const request = new AbortController();
    setLoading(true);
    setLoadError(false);
    void fetchBarSpecification(request.signal).then(result => {
      if (!request.signal.aborted) setRows(result);
    }).catch(() => {
      if (!request.signal.aborted) setLoadError(true);
    }).finally(() => {
      if (!request.signal.aborted) setLoading(false);
    });
    return () => request.abort();
  }, [reload, session?.user.id, staff?.roleId]));

  const groups = useMemo(() => [...new Set(rows.filter(item => !item.is_archived).map(item => item.group_name))], [rows]);
  const activeFilter = filter === 'archive' && !canEdit ? 'all' : filter;
  const sections = useMemo(() => {
    const words = normalizeSearch(query).split(' ').filter(Boolean);
    const grouped = new Map<string, BarPosition[]>();
    for (const item of rows) {
      if (item.is_archived !== (activeFilter === 'archive')) continue;
      if (activeFilter !== 'all' && activeFilter !== 'archive' && (item.kind !== 'position' || item.status !== activeFilter)) continue;
      if (group && item.group_name !== group) continue;
      if (words.length && (item.kind === 'note' || !words.every(word => normalizeSearch(item.name).includes(word)))) continue;
      const current = grouped.get(item.group_name) ?? [];
      current.push(item);
      grouped.set(item.group_name, current);
    }
    return [...grouped].map(([title, data]) => ({ title, data }));
  }, [activeFilter, group, query, rows]);

  const chip = [styles.chip, { borderColor: colors.border, backgroundColor: colors.surface }];
  const inputStyle = [styles.input, { borderColor: colors.border, color: colors.text, backgroundColor: colors.input }];
  const activeChip = { borderColor: colors.primary };

  function chooseAction(item: BarPosition, type: Action['type']) {
    setError('');
    setAction({ item, type });
    setDraft(type === 'edit' ? { ...item } : null);
  }

  function close() {
    if (!saving.current) {
      setAction(null);
      setDraft(null);
    }
  }

  async function save() {
    if (!canEdit || !action || saving.current) return;
    const patch = action.type === 'edit' && draft ? {
      group_name: draft.group_name.trim(), name: draft.name.trim(),
      ingredients: draft.ingredients, serving: draft.serving, description: draft.description,
      comment: draft.comment, prep_time: draft.prep_time, status: draft.status,
    } : { is_archived: action.type === 'archive' };
    if ('name' in patch && (!patch.name || !patch.group_name)) {
      setError('Укажите название и группу.');
      return;
    }
    saving.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await updateBarPosition(action.item, patch);
      setRows(values => values.map(item => item.id === result.id ? result : item));
      setAction(null);
      setDraft(null);
    } catch (issue) {
      setError((issue as { message?: string })?.message || 'Не удалось сохранить позицию.');
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  function renderItem(item: BarPosition) {
    const open = expanded === item.id;
    const status = item.status !== 'active' && item.kind === 'position' ? barStatusLabels[item.status] : null;
    const statusColor = item.status === 'coming_soon' ? colors.success : colors.error;
    return <View style={[styles.card, {
      borderColor: colors.border, backgroundColor: colors.surface,
      borderLeftColor: status && !item.is_archived ? statusColor : colors.border,
    }]}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }}
        onPress={() => setExpanded(open ? null : item.id)} style={styles.cardHeader}>
        <Text style={[styles.cardTitle, { color: colors.text }]}>{item.name}</Text>
        {(item.is_archived || status || item.kind === 'note') && <Text style={[styles.badge, {
          color: item.is_archived || !status ? colors.muted : statusColor,
        }]}>{item.is_archived ? 'В архиве' : status || 'Справка'}</Text>}
        <Text style={{ color: colors.muted, fontSize: 16 }}>{open ? '−' : '+'}</Text>
      </Pressable>
      {!open && item.prep_time ? <Text style={[styles.time, { color: colors.muted }]}>{item.prep_time}</Text> : null}
      {open && <View style={styles.details}>
        {barFields.slice(2).map(([field, title]) => item[field] ? <View key={field} style={styles.field}>
          <Text style={[styles.label, { color: colors.muted }]}>{title}</Text>
          <Text selectable style={[styles.body, { color: colors.text }]}>{item[field]}</Text>
        </View> : null)}
      </View>}
      {canEdit && (open || item.is_archived || item.status === 'phasing_out') && <View style={styles.cardActions}>
        {open && <Pressable accessibilityRole="button" onPress={() => chooseAction(item, 'edit')} style={chip}>
          <Text style={{ color: colors.text }}>Редактировать</Text>
        </Pressable>}
        <Pressable accessibilityRole="button" accessibilityLabel={(item.is_archived ? 'Вернуть: ' : 'Убрать: ') + item.name}
          onPress={() => chooseAction(item, item.is_archived ? 'restore' : 'archive')} style={chip}>
          <Text style={{ color: item.is_archived ? colors.text : colors.error }}>{item.is_archived ? 'Вернуть' : 'Убрать'}</Text>
        </Pressable>
      </View>}
    </View>;
  }

  return <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }}>
    <BackBar title="СПРАВОЧНИК" />
    <View style={styles.page}>
      <View style={styles.heading}>
        <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>Полезная информация</Text>
        <Text style={[styles.subtitle, { color: colors.muted }]}>Барная спецификация · Санкт-Петербург</Text>
      </View>
      <TextInput value={query} onChangeText={value => { setGroup(''); setQuery(value); }}
        accessibilityLabel="Поиск позиции по названию" placeholder="Поиск позиции по названию"
        placeholderTextColor={colors.muted} returnKeyType="search" autoCorrect={false} style={inputStyle} />
      <View style={styles.filters}>
        {filters.filter(([key]) => key !== 'archive' || canEdit).map(([key, title]) =>
          <Pressable key={key} accessibilityRole="button" accessibilityState={{ selected: activeFilter === key }}
            onPress={() => { setFilter(key); setGroup(''); }} style={[chip, activeFilter === key && activeChip]}>
            <Text style={{ color: key === 'phasing_out' ? colors.error : key === 'coming_soon' ? colors.success : colors.text }}>{title}</Text>
          </Pressable>)}
      </View>
      {activeFilter === 'all' && !query.trim() && groups.length > 1 && <View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters}>
          {['', ...groups].map(name =>
            <Pressable key={name} accessibilityRole="button" accessibilityState={{ selected: group === name }}
              onPress={() => setGroup(name)} style={[chip, group === name && activeChip]}>
              <Text style={{ color: colors.text }}>{name || 'Все группы'}</Text>
            </Pressable>)}
        </ScrollView>
      </View>}
      {loading ? <ActivityIndicator color={colors.primary} style={{ margin: 24 }} /> :
        loadError ? <Pressable accessibilityRole="button" onPress={() => setReload(value => value + 1)} style={chip}>
          <Text style={{ color: colors.error }}>Не удалось загрузить. Повторить</Text>
        </Pressable> :
        <SectionList sections={sections} keyExtractor={item => String(item.id)}
          contentContainerStyle={styles.list} keyboardShouldPersistTaps="handled" stickySectionHeadersEnabled={false}
          renderSectionHeader={({ section }) => <Text style={[styles.group, { color: colors.text }]}>{section.title}</Text>}
          renderItem={({ item }) => renderItem(item)}
          ListEmptyComponent={<Text style={{ color: colors.muted }}>Позиции не найдены.</Text>} />}
    </View>
    <Modal visible={!!action && canEdit} transparent animationType="fade" onRequestClose={close}>
      <View style={styles.overlay}>
        <View accessibilityViewIsModal style={[styles.dialog, { backgroundColor: colors.background }]}>
          <Text accessibilityRole="header" style={[styles.cardTitle, { color: colors.text }]}>
            {action?.type === 'edit' ? 'Редактировать' : action?.type === 'archive' ? 'Убрать в архив?' : 'Вернуть в список?'}
          </Text>
          {draft && action?.type === 'edit' ? <ScrollView keyboardShouldPersistTaps="handled"
            style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 8 }}>
            {barFields.map(([field, label], index) => <View style={styles.field} key={field}>
              <Text style={[styles.label, { color: colors.muted }]}>{label}</Text>
              <TextInput accessibilityLabel={label} value={draft[field]} editable={!busy}
                multiline={index >= 2 && field !== 'prep_time'} style={inputStyle}
                onChangeText={value => setDraft({ ...draft, [field]: value })} />
            </View>)}
            {draft.kind === 'position' && <View style={styles.filters}>
              {Object.entries(barStatusLabels).map(([key, label]) =>
                <Pressable key={key} accessibilityRole="button" disabled={busy}
                  accessibilityState={{ selected: draft.status === key }} style={[chip, draft.status === key && activeChip]}
                  onPress={() => setDraft({ ...draft, status: key as BarPosition['status'] })}>
                  <Text style={{ color: colors.text }}>{label}</Text>
                </Pressable>)}
            </View>}
          </ScrollView> : <Text style={[styles.body, { color: colors.text }]}>{action?.item.name}</Text>}
          {!!error && <Text accessibilityRole="alert" style={{ color: colors.error }}>{error}</Text>}
          <View style={styles.dialogActions}>
            <Pressable accessibilityRole="button" onPress={close} disabled={busy} style={chip}>
              <Text style={{ color: colors.text }}>Отмена</Text>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={() => void save()} disabled={busy}
              style={[styles.chip, { backgroundColor: colors.primary, borderColor: colors.primary }]}>
              <Text style={{ color: colors.onPrimary }}>{busy ? 'Сохраняем…' : action?.type === 'edit' ? 'Сохранить' : 'Подтвердить'}</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  page: { flex: 1, width: '100%', maxWidth: 1000, alignSelf: 'center', paddingHorizontal: 16, gap: 10 },
  heading: { gap: 4, paddingBottom: 4 },
  title: { fontSize: 28, fontWeight: '700' },
  subtitle: { fontSize: 13 },
  input: { borderWidth: 1, borderRadius: 9, paddingHorizontal: 12, paddingVertical: 9, minHeight: 44, fontSize: 14 },
  filters: { flexDirection: 'row', gap: 6 },
  chip: { borderWidth: 1, borderRadius: 8, minHeight: 34, justifyContent: 'center', paddingHorizontal: 10, paddingVertical: 5 },
  list: { paddingBottom: 24 },
  group: { fontSize: 17, fontWeight: '700', marginTop: 16, marginBottom: 7 },
  card: { borderWidth: 1, borderLeftWidth: 3, borderRadius: 9, marginBottom: 7 },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 11 },
  cardTitle: { flex: 1, fontSize: 16, fontWeight: '700' },
  badge: { fontSize: 11, fontWeight: '700' },
  time: { paddingHorizontal: 11, paddingBottom: 9, fontSize: 12 },
  details: { gap: 10, paddingHorizontal: 11, paddingBottom: 11 },
  field: { gap: 4 },
  label: { fontSize: 12, fontWeight: '600' },
  body: { fontSize: 14, lineHeight: 21 },
  cardActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 6, paddingHorizontal: 11, paddingBottom: 8 },
  overlay: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 16, backgroundColor: '#0009' },
  dialog: { width: '100%', maxWidth: 560, maxHeight: '90%', borderRadius: 12, padding: 16, gap: 10 },
  dialogActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8 },
});
