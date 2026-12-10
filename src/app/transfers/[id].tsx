import { supabase } from '@/lib/supabase';
import { useAppTheme } from '@/providers/theme';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

type Transfer = {
  status: string;
  from_location_id: string;
  to_location_id: string;
  sender_comment: string | null;
};

type Item = {
  id: string;
  sent_quantity: number;
  product: { name: string; unit: string };
};

export default function TransferReceiptScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { colors } = useAppTheme();
  const [document, setDocument] = useState<{ transfer: Transfer; items: Item[]; route: string; canReceive: boolean }>();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState('');

  useFocusEffect(useCallback(() => {
    let active = true;
    setLoading(true);
    setDocument(undefined);
    setError('');
    setConfirmed(false);
    async function load() {
      try {
        const { data: { user }, error: authError } = await supabase.auth.getUser();
        if (authError || !user) throw new Error('Войдите в приложение');
        const [transfer, items, access, locations] = await Promise.all([
          supabase.from('inventory_transfers')
            .select('status,from_location_id,to_location_id,sender_comment')
            .eq('id', id).single().overrideTypes<Transfer, { merge: false }>(),
          supabase.from('inventory_transfer_items')
            .select('id,sent_quantity,product:inventory_nomenclature(name,unit)')
            .eq('transfer_id', id).overrideTypes<Item[], { merge: false }>(),
          supabase.from('order_user_access').select('location_id').eq('user_id', user.id),
          supabase.rpc('get_inventory_transfer_locations').overrideTypes<{ id: string; name: string }[], { merge: false }>(),
        ]);
        if (transfer.error || items.error || access.error || locations.error) throw new Error('Не удалось открыть перемещение');
        const name = (locationId: string) => locations.data.find((row) => row.id === locationId)?.name ?? 'Ресторан';
        if (active) setDocument({
          route: `${name(transfer.data.from_location_id)} → ${name(transfer.data.to_location_id)}`,
          transfer: transfer.data,
          items: items.data,
          canReceive: access.data.some((row) => row.location_id === transfer.data.to_location_id),
        });
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : 'Не удалось открыть перемещение');
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => { active = false; };
  }, [id]));

  async function confirmReceipt() {
    if (!document?.canReceive || saving || confirmed) return;
    setSaving(true);
    setError('');
    try {
      const result = await supabase.rpc('receive_inventory_transfer', {
        p_transfer_id: id,
        p_items: document.items.map((item) => ({ item_id: item.id, quantity: item.sent_quantity })),
      });
      if (result.error) throw new Error(result.error.message);
      setConfirmed(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось подтвердить приёмку');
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
              {document.route}
            </Text>
            {document.transfer.sender_comment ? (
              <Text style={{ color: colors.text }}>{document.transfer.sender_comment}</Text>
            ) : null}
            {document.items.map((item) => (
              <View key={item.id} style={{ padding: 12, borderWidth: 1, borderColor: colors.border, borderRadius: 10 }}>
                <Text style={{ color: colors.text, fontWeight: '700' }}>{item.product.name}</Text>
                <Text style={{ color: colors.muted }}>{item.sent_quantity} {item.product.unit}</Text>
              </View>
            ))}
            {confirmed ? <Text style={{ color: colors.text }}>Приёмка подтверждена</Text> : null}
            {!confirmed && document.canReceive && document.transfer.status === 'pending_receipt' && document.items.length ? (
              <Pressable accessibilityRole="button" disabled={saving} onPress={() => void confirmReceipt()}
                style={{ backgroundColor: colors.primary, padding: 14, alignItems: 'center', borderRadius: 10 }}>
                <Text style={{ color: colors.onPrimary, fontWeight: '700' }}>
                  {saving ? 'Подтверждаем…' : 'Подтвердить получение в указанных количествах'}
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
