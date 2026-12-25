import { supabase } from '@/lib/supabase';
import { fetchTransferLocationNames, transferLocationName, type TransferLocation } from '@/lib/transfer-location-names';
import { usePermissions } from '@/lib/permissions';
import { useAppTheme } from '@/providers/theme';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

type Transfer = {
  status: string;
  created_by: string;
  from_location_id: string;
  to_location_id: string;
  sender_comment: string | null;
};

type Item = {
  id: string;
  sent_quantity: number;
  received_quantity: number | null;
  product: { name: string; unit: string };
};

export default function TransferReceiptScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { colors } = useAppTheme();
  const { canManage } = usePermissions();
  const canEditTransfers = canManage('transfers');
  const [document, setDocument] = useState<{ transfer: Transfer; items: Item[]; canReceive: boolean; canReview: boolean }>();
  const [locations, setLocations] = useState<TransferLocation[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [resultMessage, setResultMessage] = useState('');
  const [error, setError] = useState('');

  useFocusEffect(useCallback(() => {
    let active = true;
    setLoading(true);
    setDocument(undefined);
    setError('');
    setResultMessage('');
    async function load() {
      try {
        const { data: { user }, error: authError } = await supabase.auth.getUser();
        if (authError || !user) throw new Error('Войдите в приложение');
        const [transfer, items, access, staffLocations, names] = await Promise.all([
          supabase.from('inventory_transfers')
            .select('status,created_by,from_location_id,to_location_id,sender_comment')
            .eq('id', id).single().overrideTypes<Transfer, { merge: false }>(),
          supabase.from('inventory_transfer_items')
            .select('id,sent_quantity,received_quantity,product:inventory_nomenclature(name,unit)')
            .eq('transfer_id', id).overrideTypes<Item[], { merge: false }>(),
          supabase.from('order_user_access').select('location_id').eq('user_id', user.id),
          supabase.from('staff_locations').select('location_id').eq('user_id', user.id),
          fetchTransferLocationNames(),
        ]);
        if (transfer.error || items.error || access.error || staffLocations.error) throw new Error('Не удалось открыть перемещение');
        if (active) {
          setLocations(names);
          setQuantities(Object.fromEntries(items.data.map(item => [item.id, String(item.sent_quantity)])));
          setDocument({
            transfer: transfer.data,
            items: items.data,
            canReceive: [...access.data, ...staffLocations.data].some(row => row.location_id === transfer.data.to_location_id),
            canReview: transfer.data.created_by === user.id,
          });
        }
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : 'Не удалось открыть перемещение');
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => { active = false; };
  }, [id]));

  const receiving = canEditTransfers && document?.canReceive && document.transfer.status === 'pending_receipt';
  const reviewing = canEditTransfers && document?.canReview && document.transfer.status === 'pending_sender';

  async function submit() {
    if (!document || saving || resultMessage || (!receiving && !reviewing)) return;
    const items = document.items.map(item => {
      const quantity = quantities[item.id]?.trim().replace(',', '.') ?? '';
      return { item_id: item.id, quantity: /^\d+(?:\.\d{1,3})?$/.test(quantity) ? Number(quantity) : NaN };
    });
    if (receiving && (!items.length || items.some(item => !Number.isFinite(item.quantity) || item.quantity > 99999999999))) {
      setError('Укажите фактически полученное количество для каждого товара. Можно указать 0. Допускается до трёх знаков после запятой.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const result = receiving
        ? await supabase.rpc('receive_inventory_transfer', { p_transfer_id: id, p_items: items })
        : await supabase.rpc('review_inventory_transfer', { p_transfer_id: id, p_approve: true });
      if (result.error) throw new Error(result.error.message);
      setResultMessage(result.data === 'pending_sender'
        ? 'Расхождение отправлено на согласование отправителю.'
        : reviewing ? 'Расхождение согласовано.' : 'Приёмка подтверждена.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось сохранить перемещение');
    } finally {
      setSaving(false);
    }
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background, padding: 20 }}>
      <ScrollView contentContainerStyle={{ gap: 14 }}>
        <Pressable onPress={() => router.dismissTo('/transfers')} disabled={saving}>
          <Text style={{ color: colors.accent }}>← Перемещения</Text>
        </Pressable>
        {loading ? <ActivityIndicator color={colors.accent} /> : document ? (
          <>
            <Text style={{ color: colors.text, fontSize: 24, fontWeight: '700' }}>
              {reviewing ? 'Согласование расхождения' : receiving ? 'Приёмка перемещения' : 'Перемещение'}
            </Text>
            <View style={{ gap: 4, padding: 12, borderWidth: 1, borderColor: colors.border, borderRadius: 10 }}>
              <Text style={{ color: colors.text, fontWeight: '700' }}>Откуда: {transferLocationName(locations, document.transfer.from_location_id)}</Text>
              <Text style={{ color: colors.muted }}>Куда: {transferLocationName(locations, document.transfer.to_location_id)}</Text>
            </View>
            {document.transfer.sender_comment ? (
              <Text style={{ color: colors.text }}>{document.transfer.sender_comment}</Text>
            ) : null}
            {document.items.map((item) => (
              <View key={item.id} style={{ padding: 12, borderWidth: 1, borderColor: colors.border, borderRadius: 10 }}>
                <Text style={{ color: colors.text, fontWeight: '700' }}>{item.product.name}</Text>
                <Text style={{ color: colors.muted }}>Отправлено: {item.sent_quantity} {item.product.unit}</Text>
                {receiving && !resultMessage ? (
                  <TextInput
                    accessibilityLabel={`Получено ${item.product.name}`}
                    placeholder="Фактически получено"
                    placeholderTextColor={colors.muted}
                    keyboardType="decimal-pad"
                    editable={!saving}
                    value={quantities[item.id] ?? ''}
                    onChangeText={value => setQuantities(previous => ({ ...previous, [item.id]: value }))}
                    style={{ color: colors.text, backgroundColor: colors.input, padding: 10, marginTop: 6 }}
                  />
                ) : (
                  <Text style={{ color: colors.text }}>
                    Получено: {item.received_quantity ?? (resultMessage && receiving ? quantities[item.id] : '—')} {item.product.unit}
                  </Text>
                )}
              </View>
            ))}
            {resultMessage ? <Text style={{ color: colors.text }}>{resultMessage}</Text> : null}
            {!resultMessage && (receiving || reviewing) && document.items.length > 0 ? (
              <Pressable accessibilityRole="button" disabled={saving} onPress={() => void submit()}
                style={{ backgroundColor: colors.primary, padding: 14, alignItems: 'center', borderRadius: 10 }}>
                <Text style={{ color: colors.onPrimary, fontWeight: '700' }}>
                  {saving ? 'Сохраняем…' : reviewing ? 'Согласовать количество' : 'Подтвердить приёмку'}
                </Text>
              </Pressable>
            ) : null}
          </>
        ) : null}
        {error ? <Text style={{ color: colors.text }}>{error}</Text> : null}
      </ScrollView>
    </SafeAreaView>
  );
}

