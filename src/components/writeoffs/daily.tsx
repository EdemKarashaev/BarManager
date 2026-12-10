import { useRef, useState } from 'react';
import { Text, useWindowDimensions, View } from 'react-native';
import { supabase } from '@/lib/supabase';
import { pickWriteoffPhoto, uploadWriteoffPhoto } from '@/lib/writeoff-photo';
import {
  adjustWriteoffQuantity, catalogRule, isDailyWriteoffRule, parseWriteoffQuantity, removeWriteoffExtraDraft, saveWriteoffExtraDraft, type WriteoffCatalogItem, type WriteoffDay, type WriteoffExtraDraft, type WriteoffRule, updateWriteoffExtraDraft, writeoffDateLabel, writeoffError, writeoffStatusLabel,
} from '@/lib/writeoffs';
import { useAppTheme } from '@/providers/theme';
import { WriteoffButton, WriteoffCatalog, WriteoffInput, WriteoffPhoto, WriteoffText } from './controls';

type Draft = { quantity: string; comment: string; photoUri?: string; photoPath?: string };
const EMPTY: Draft = { quantity: '', comment: '' };

export function DailyWriteoffForm({ date, rules, products, existing, extraDrafts, locationId, userId, senior, onSaved, onCancel }: {
  date: string; rules: WriteoffRule[]; products: WriteoffCatalogItem[]; existing?: WriteoffDay; extraDrafts: WriteoffExtraDraft[];
  locationId: string; userId: string; senior: boolean; onSaved: () => void; onCancel?: () => void;
}) {
  const { colors, mode } = useAppTheme();
  const { width } = useWindowDimensions();
  const dailyRules = rules.filter(isDailyWriteoffRule);
  const [draft, setDraft] = useState<Record<string, Draft>>(() => {
    const values: Record<string, Draft> = existing
      ? Object.fromEntries(Object.entries(existing.entries).map(([key, value]) => [
        key, { quantity: value.quantity.toString(), comment: value.comment, photoPath: value.photo ?? undefined },
      ]))
      : Object.fromEntries(dailyRules.map(rule => [
        rule.item_key, { quantity: rule.default_quantity?.toString() ?? '', comment: '' },
      ]));
    for (const row of extraDrafts) {
      values[row.item_key] = { quantity: row.quantity, comment: row.comment, photoPath: row.photo_path };
    }
    return values;
  });
  const [savedDraftKeys, setSavedDraftKeys] = useState(() => new Set(extraDrafts.map(row => row.item_key)));
  const [extras, setExtras] = useState<WriteoffRule[]>(() => {
    const rows = new Map<string, { name: string; unit: string }>(Object.entries(existing?.entries ?? {}));
    for (const row of extraDrafts) rows.set(row.item_key, row);
    return [...rows].flatMap(([key, value]) => {
      if (dailyRules.some(rule => rule.item_key === key)) return [];
      const rule = rules.find(item => item.item_key === key);
      const product = products.find(item => key === 'c:' + item.code);
      return [rule ?? {
        ...catalogRule({
          code: key.slice(2), name: value.name, unit: value.unit, threshold: product?.threshold ?? null,
          default_quantity: product?.default_quantity ?? null, quantity_step: product?.quantity_step ?? 1,
        }),
        item_key: key,
      }];
    });
  });
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [preview, setPreview] = useState<{ uri?: string; path?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState('');
  const dailyRows = [...dailyRules, ...extras];
  const extraKeys = new Set(extras.map(rule => rule.item_key));
  const draftWrites = useRef(Promise.resolve());

  function update(key: string, patch: Partial<Draft>) {
    setDraft(current => ({ ...current, [key]: { ...(current[key] ?? EMPTY), ...patch } }));
  }

  function persistEdits(key: string, values: Partial<Pick<Draft, 'quantity' | 'comment'>>) {
    const photoPath = draft[key]?.photoPath;
    if (!savedDraftKeys.has(key) || !photoPath) return;
    draftWrites.current = draftWrites.current
      .then(() => updateWriteoffExtraDraft(locationId, userId, date, key, photoPath, values))
      .catch(reason => setError(writeoffError(reason)));
  }

  function adjust(key: string, delta: number) {
    const value = draft[key] ?? EMPTY;
    try {
      const quantity = adjustWriteoffQuantity(value.quantity, delta);
      update(key, { quantity });
      persistEdits(key, { quantity });
    } catch {
      return;
    }
  }

  async function attach(rule: WriteoffRule) {
    const key = rule.item_key;
    const value = draft[key] ?? EMPTY;
    setPicking(true);
    setError('');
    try {
      const uri = await pickWriteoffPhoto();
      if (!uri) return;
      if (extraKeys.has(key) && key.startsWith('c:')) {
        const path = await uploadWriteoffPhoto(uri, locationId, userId);
        await saveWriteoffExtraDraft(locationId, userId, {
          work_date: date, item_key: key, name: rule.name, unit: rule.unit,
          quantity: value.quantity, comment: value.comment.trim(), photo_path: path,
        });
        update(key, { photoUri: undefined, photoPath: path });
        setSavedDraftKeys(current => new Set([...current, key]));
      } else {
        update(key, { photoUri: uri, photoPath: undefined });
      }
    } catch (reason) {
      setError(writeoffError(reason));
    } finally {
      setPicking(false);
    }
  }

  async function removeEvidence(key: string, removeRow = false) {
    setBusy(true);
    setError('');
    try {
      if (savedDraftKeys.has(key)) {
        await removeWriteoffExtraDraft(locationId, userId, date, key);
        setSavedDraftKeys(current => new Set([...current].filter(item => item !== key)));
      }
      if (removeRow) {
        setExtras(current => current.filter(item => item.item_key !== key));
        setDraft(current => Object.fromEntries(Object.entries(current).filter(([itemKey]) => itemKey !== key)));
      } else {
        update(key, { photoUri: undefined, photoPath: undefined });
      }
    } catch (reason) {
      setError(writeoffError(reason));
    } finally {
      setBusy(false);
    }
  }

  function needsThresholdPhoto(rule: WriteoffRule, quantity: number, value: Draft) {
    const saved = existing?.entries[rule.item_key];
    const unchanged = existing?.status !== 'draft' && saved?.quantity === quantity &&
      saved.comment === value.comment.trim() && !saved.photo;
    return rule.threshold !== null && quantity > rule.threshold &&
      !value.photoUri && !value.photoPath && !unchanged;
  }

  async function submit(empty = false, forceWithoutPhoto = false) {
    setBusy(true);
    setError('');
    try {
      const entries: Record<string, { quantity: number; comment: string; photo?: string; forced_without_photo?: boolean }> = {};
      if (!empty) {
        const filled = dailyRows.flatMap(rule => {
          const value = draft[rule.item_key] ?? EMPTY;
          let quantity: number | null;
          try {
            quantity = parseWriteoffQuantity(value.quantity);
          } catch {
            throw new Error(`Проверьте количество для «${rule.name}».`);
          }
          if (quantity === null) {
            if (savedDraftKeys.has(rule.item_key)) throw new Error(`Введите количество для «${rule.name}».`);
            return [];
          }
          const saved = existing?.entries[rule.item_key];
          const comment = value.comment.trim();
          const hasPhoto = !!(value.photoUri || value.photoPath);
          const unchangedExtra = saved?.quantity === quantity && saved.comment === comment && !saved.photo;
          const requiresPhoto = needsThresholdPhoto(rule, quantity, value);
          if (requiresPhoto && !forceWithoutPhoto) {
            throw new Error(`Прикрепите фото для «${rule.name}» или отправьте списание принудительно.`);
          }
          const forced = requiresPhoto && forceWithoutPhoto;
          if (extraKeys.has(rule.item_key) && !hasPhoto && !unchangedExtra && !forced) {
            throw new Error(`Прикрепите фото для «${rule.name}».`);
          }
          return [{ rule, value, quantity, forced }];
        });
        if (!filled.length && !existing) throw new Error('Введите количество или выберите «Списаний не было».');
        for (const { rule, value, quantity, forced } of filled) {
          let photo = value.photoPath;
          if (!photo && value.photoUri) {
            photo = await uploadWriteoffPhoto(value.photoUri, locationId, userId);
            update(rule.item_key, { photoPath: photo });
          }
          entries[rule.item_key] = { quantity, comment: value.comment.trim(), photo, forced_without_photo: forced || undefined };
        }
      }
      const params = { p_location: locationId, p_date: date, p_entries: entries };
      const { error: rpcError } = existing
        ? await supabase.rpc('bm_writeoff_save', { ...params, p_revision: existing.revision })
        : await supabase.rpc('bm_writeoff_submit', params);
      if (rpcError) throw rpcError;
      onSaved();
    } catch (reason) {
      setError(writeoffError(reason));
    } finally {
      setBusy(false);
    }
  }

  const hasValues = savedDraftKeys.size > 0 || Object.values(draft).some(value => value.quantity.trim() !== '');
  const canForce = dailyRows.some(rule => {
    const value = draft[rule.item_key] ?? EMPTY;
    const quantity = Number(value.quantity.replace(',', '.'));
    return Number.isFinite(quantity) && needsThresholdPhoto(rule, quantity, value);
  });

  return (
    <View style={{ gap: 12 }}>
      {dailyRows.map((rule, index) => {
        const key = rule.item_key;
        const value = draft[key] ?? EMPTY;
        const exceeded = rule.threshold !== null && Number(value.quantity.replace(',', '.')) > rule.threshold;
        const saved = existing?.entries[key];
        const hasPhoto = !!(value.photoUri || value.photoPath);
        const isExtra = extraKeys.has(key);
        const showEvidence = isExtra || exceeded || !!(saved?.comment || saved?.photo || value.comment || hasPhoto);
        const section = rule.category || 'Дополнительные позиции';
        const newSection = index === 0 || rule.category !== dailyRows[index - 1].category;
        return (
          <View key={key} style={{ gap: 8 }}>
            {newSection && <Text style={{ color: colors.muted, fontWeight: '700', marginTop: 6 }}>{section}</Text>}
            <View style={{
              borderWidth: 1, borderColor: exceeded ? '#d76c39' : colors.border, borderRadius: 10,
              paddingHorizontal: 10, paddingVertical: 8, gap: 8, backgroundColor: colors.surface,
            }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <View style={{ flex: width >= 740 && showEvidence ? 0.85 : 1, gap: 3 }}>
                  <WriteoffText>{rule.name}</WriteoffText>
                  {rule.unit ? <WriteoffText muted>{rule.unit}</WriteoffText> : null}
                </View>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                  <WriteoffButton title="−" accessibilityLabel={`Уменьшить количество, ${rule.name}`}
                    disabled={busy || picking || Number(value.quantity.replace(',', '.')) === 0}
                    onPress={() => adjust(key, -rule.quantity_step)} />
                  <WriteoffInput
                    accessibilityLabel={`Количество, ${rule.name}`}
                    editable={!busy && !picking} inputMode="decimal" selectTextOnFocus placeholder="—"
                    value={value.quantity} onChangeText={quantity => update(key, { quantity })} maxLength={64}
                    onEndEditing={event => persistEdits(key, { quantity: event.nativeEvent.text })}
                    invalid={exceeded} style={[
                      { width: width < 430 ? 62 : 84, textAlign: 'right' },
                      exceeded && { backgroundColor: mode === 'light' ? '#ffe0c9' : '#43271b' },
                    ]}
                  />
                  <WriteoffButton title="+" accessibilityLabel={`Увеличить количество, ${rule.name}`}
                    disabled={busy || picking || Number(value.quantity.replace(',', '.')) >= 1000000}
                    onPress={() => adjust(key, rule.quantity_step)} />
                </View>
                {width >= 740 && showEvidence && (
                  <WriteoffInput accessibilityLabel={`Комментарий, ${rule.name}`} placeholder="Комментарий"
                    editable={!busy && !picking} value={value.comment} style={{ flex: 1 }}
                    onChangeText={comment => update(key, { comment })} maxLength={2000}
                    onEndEditing={event => persistEdits(key, { comment: event.nativeEvent.text.trim() })} />
                )}
              </View>
              {showEvidence && (
                <View style={{ gap: 6, paddingTop: 1 }}>
                  {savedDraftKeys.has(key) && <WriteoffText muted>Фото и строка сохранены в черновике.</WriteoffText>}
                  {!exceeded && isExtra && !hasPhoto && <WriteoffText alert>При добавлении или изменении позиции прикрепите фото.</WriteoffText>}
                  {exceeded && !hasPhoto && <WriteoffText alert>Выше порога {rule.threshold}. Прикрепите фото. Если это невозможно, отправьте принудительно.</WriteoffText>}
                  {width < 740 && (
                    <WriteoffInput accessibilityLabel={`Комментарий, ${rule.name}`} placeholder="Комментарий"
                      editable={!busy && !picking} value={value.comment}
                      onChangeText={comment => update(key, { comment })} maxLength={2000}
                    onEndEditing={event => persistEdits(key, { comment: event.nativeEvent.text.trim() })} />
                  )}
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                    <WriteoffButton title={hasPhoto ? 'Заменить фото' : 'Прикрепить фото'} disabled={busy || picking} onPress={() => void attach(rule)} />
                    {hasPhoto && <>
                      <WriteoffButton title="Открыть фото" onPress={() => setPreview(
                        value.photoUri ? { uri: value.photoUri } : { path: value.photoPath },
                      )} />
                      <WriteoffButton title="Убрать фото" disabled={busy || picking} onPress={() => void removeEvidence(key)} />
                    </>}
                  </View>
                </View>
              )}
              {isExtra && (
                <View style={{ alignSelf: 'flex-start' }}>
                  <WriteoffButton title="Убрать позицию" disabled={busy || picking} onPress={() => void removeEvidence(key, true)} />
                </View>
              )}
            </View>
          </View>
        );
      })}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <WriteoffButton title="+ Добавить позицию" disabled={busy} onPress={() => setCatalogOpen(true)} />
        {onCancel && <WriteoffButton title="Отменить правку" disabled={busy || picking} onPress={onCancel} />}
        <WriteoffButton
          title={busy ? 'Сохранение…' : existing?.status === 'draft' ? 'Отправить повторно' : existing ? 'Сохранить изменения'
            : hasValues ? senior ? 'Подтвердить списание' : 'Отправить старшему' : 'Списаний не было'}
          primary disabled={busy || picking} onPress={() => void submit(!hasValues)}
        />
        {canForce && (
          <WriteoffButton title="Отправить принудительно" disabled={busy || picking} onPress={() => void submit(false, true)} />
        )}
      </View>
      {error ? <WriteoffText alert>{error}</WriteoffText> : null}
      {catalogOpen && (
        <WriteoffCatalog locationId={locationId} excluded={new Set([
          ...dailyRows.map(rule => rule.item_key),
          ...rules.filter(rule => !rule.is_active).map(rule => rule.item_key),
        ])} onClose={() => setCatalogOpen(false)}
          onSelect={item => {
            const rule = rules.find(r => r.item_key === 'c:' + item.code) ?? catalogRule(item);
            setExtras(current => [...current, rule]);
            update(rule.item_key, { quantity: rule.default_quantity?.toString() ?? '' });
            setCatalogOpen(false);
          }} />
      )}
      {preview ? <WriteoffPhoto {...preview} onClose={() => setPreview(null)} /> : null}
    </View>
  );
}

export function DailyWriteoffReview({ day, rules, locationId, canApprove, onSaved }: {
  day: WriteoffDay; rules: WriteoffRule[]; locationId: string; canApprove: boolean; onSaved: () => void;
}) {
  const { colors } = useAppTheme();
  const [photo, setPhoto] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const entries = Object.entries(day.entries);

  async function approve() {
    setBusy(true);
    setError('');
    try {
      const result = await supabase.rpc('bm_writeoff_approve', {
        p_location: locationId, p_date: day.work_date, p_revision: day.revision,
      });
      if (result.error) throw result.error;
      onSaved();
    } catch (reason) {
      setError(writeoffError(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={{ gap: 8 }}>
      <WriteoffText>{writeoffDateLabel(day.work_date)} · {writeoffStatusLabel(day.status)}</WriteoffText>
      {!entries.length && <WriteoffText muted>В отчёте нет позиций</WriteoffText>}
      {entries.map(([key, entry]) => {
        const rule = rules.find(item => item.item_key === key);
        return (
          <View key={key} style={{ padding: 10, gap: 5, borderColor: colors.border, borderBottomWidth: 1 }}>
            <WriteoffText>{rule?.name ?? entry.name} · {entry.quantity.toLocaleString('ru-RU', { maximumFractionDigits: 12 })} {rule?.unit ?? entry.unit}</WriteoffText>
            {!!entry.comment && <WriteoffText muted>{entry.comment}</WriteoffText>}
            {entry.forced_without_photo && <WriteoffText alert>Отправлено принудительно без фото</WriteoffText>}
            {!!entry.photo && (
              <View style={{ alignSelf: 'flex-start' }}>
                <WriteoffButton title="Открыть фото" onPress={() => setPhoto(entry.photo ?? '')} />
              </View>
            )}
          </View>
        );
      })}
      {canApprove && day.status === 'pending' && (
        <View style={{ alignSelf: 'flex-start' }}>
          <WriteoffButton title={busy ? 'Подтверждение…' : 'Подтвердить списание'} primary disabled={busy} onPress={() => void approve()} />
        </View>
      )}
      {error ? <WriteoffText alert>{error}</WriteoffText> : null}
      {photo ? <WriteoffPhoto path={photo} onClose={() => setPhoto('')} /> : null}
    </View>
  );
}
