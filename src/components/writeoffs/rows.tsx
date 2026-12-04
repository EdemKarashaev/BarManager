import { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import {
  addWriteoffRow, isDailyWriteoffRule, reorderWriteoffRows, setWriteoffRowActive, type WriteoffRule, writeoffError,
} from '@/lib/writeoffs';
import { useAppTheme } from '@/providers/theme';
import { WriteoffButton, WriteoffCatalog, WriteoffDialog, WriteoffInput, WriteoffText } from './controls';

type Mode = 'list' | 'catalog' | 'custom' | 'archive';

export function WriteoffRowsManager({ locationId, rules, onClose, onSaved }: {
  locationId: string; rules: WriteoffRule[]; onClose: () => void; onSaved: () => void;
}) {
  const { colors } = useAppTheme();
  const active = rules.filter(row => row.is_active);
  const archived = rules.filter(row => !row.is_active);
  const [initialOrder] = useState(() => active);
  const [order, setOrder] = useState(initialOrder);
  const [mode, setMode] = useState<Mode>('list');
  const [removing, setRemoving] = useState<WriteoffRule | null>(null);
  const [name, setName] = useState('');
  const [unit, setUnit] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const changed = order.some((row, index) => row.item_key !== initialOrder[index]?.item_key);

  function switchMode(next: Mode) {
    setError('');
    setMode(next);
  }

  function move(index: number, offset: number) {
    setOrder(current => {
      const next = [...current];
      const neighbor = index + offset;
      [next[index], next[neighbor]] = [next[neighbor], next[index]];
      return next;
    });
  }

  async function save(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await action();
      onSaved();
    } catch (reason) {
      setError(writeoffError(reason));
    } finally {
      setBusy(false);
    }
  }

  if (mode === 'catalog') {
    return <WriteoffCatalog
      excluded={new Set(rules.filter(row => isDailyWriteoffRule(row) || !row.is_active).map(row => row.item_key))}
      onClose={() => switchMode('list')}
      onSelect={item => {
        switchMode('list');
        void save(() => addWriteoffRow(locationId, { code: item.code }));
      }}
    />;
  }

  if (mode === 'custom') {
    return (
      <WriteoffDialog title="Новая строка" onClose={() => { if (!busy) switchMode('list'); }}>
        <WriteoffInput accessibilityLabel="Наименование новой строки" placeholder="Наименование"
          value={name} onChangeText={setName} maxLength={250} editable={!busy} />
        <WriteoffInput accessibilityLabel="Единица измерения новой строки" placeholder="Единица измерения"
          value={unit} onChangeText={setUnit} maxLength={30} editable={!busy} />
        {!!error && <WriteoffText alert>{error}</WriteoffText>}
        <WriteoffButton title={busy ? 'Добавление…' : 'Добавить строку'} primary disabled={busy || !name.trim()}
          onPress={() => void save(() => addWriteoffRow(locationId, { name, unit }))} />
      </WriteoffDialog>
    );
  }

  if (removing) {
    return (
      <WriteoffDialog title="Убрать строку?" onClose={() => { if (!busy) { setRemoving(null); setError(''); } }}>
        <WriteoffText>{removing.name}</WriteoffText>
        <WriteoffText muted>Строку можно вернуть из архива. Внесённые списания сохранятся в истории.</WriteoffText>
        {!!error && <WriteoffText alert>{error}</WriteoffText>}
        <WriteoffButton title={busy ? 'Сохранение…' : 'Убрать в архив'} primary disabled={busy}
          onPress={() => void save(() => setWriteoffRowActive(locationId, removing.item_key, false))} />
      </WriteoffDialog>
    );
  }

  return (
    <WriteoffDialog title={mode === 'archive' ? 'Архив строк' : 'Управление строками'} onClose={() => {
      if (!busy) {
        if (mode === 'archive') switchMode('list');
        else onClose();
      }
    }}>
      {mode === 'list' && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          <WriteoffButton title="+ Из инвенты" disabled={busy || changed} onPress={() => switchMode('catalog')} />
          <WriteoffButton title="+ Новая строка" disabled={busy || changed} onPress={() => switchMode('custom')} />
          <WriteoffButton title={`Архив (${archived.length})`} disabled={busy || changed} onPress={() => switchMode('archive')} />
        </View>
      )}
      {!!error && <WriteoffText alert>{error}</WriteoffText>}
      <ScrollView keyboardShouldPersistTaps="handled">
        {(mode === 'archive' ? archived : order).map((row, index) => (
          <View key={row.item_key} style={{
            borderTopWidth: 1, borderColor: colors.border, paddingVertical: 8, gap: 6,
          }}>
            <Text style={{ color: colors.text, fontWeight: '600' }}>{row.name}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {mode === 'archive'
                ? <WriteoffButton title="Восстановить" disabled={busy}
                    onPress={() => void save(() => setWriteoffRowActive(locationId, row.item_key, true))} />
                : <>
                  <WriteoffButton title="↑ Выше" accessibilityLabel={`Выше, ${row.name}`} disabled={busy || index === 0} onPress={() => move(index, -1)} />
                  <WriteoffButton title="↓ Ниже" accessibilityLabel={`Ниже, ${row.name}`} disabled={busy || index === order.length - 1} onPress={() => move(index, 1)} />
                  <WriteoffButton title="Убрать" accessibilityLabel={`Убрать, ${row.name}`} disabled={busy || changed}
                    onPress={() => { setError(''); setRemoving(row); }} />
                </>}
            </View>
          </View>
        ))}
        {(mode === 'archive' ? archived : order).length === 0 && (
          <WriteoffText muted>{mode === 'archive' ? 'В архиве пока пусто.' : 'Добавьте первую строку.'}</WriteoffText>
        )}
      </ScrollView>
      {mode === 'list' && changed && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <WriteoffButton title="Сбросить порядок" disabled={busy} onPress={() => { setOrder(initialOrder); setError(''); }} />
          <WriteoffButton title={busy ? 'Сохранение…' : 'Сохранить порядок'} primary disabled={busy}
            onPress={() => void save(() => reorderWriteoffRows(locationId,
              initialOrder.map(row => row.item_key), order.map(row => row.item_key),
            ))} />
        </View>
      )}
    </WriteoffDialog>
  );
}
