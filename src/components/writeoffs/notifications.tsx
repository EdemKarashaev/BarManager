import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { supabase } from '@/lib/supabase';
import { changeWriteoffDate, type WriteoffAlert, writeoffDateLabel, writeoffToday } from '@/lib/writeoffs';
import { useAppTheme } from '@/providers/theme';

export function useWriteoffAlerts(userId: string | undefined, enabled: boolean) {
  const [inbox, setInbox] = useState<{ owner: string; items: WriteoffAlert[]; count: number }>();
  useFocusEffect(useCallback(() => {
    if (!userId || !enabled) return;
    let active = true;
    async function refresh() {
      const result = await supabase.from('bm_writeoff_alerts').select('id,location_id,work_date,kind', { count: 'exact' })
        .eq('user_id', userId).eq('seen', false).eq('resolved', false)
        .order('created_at', { ascending: false }).limit(25);
      if (!result.error && active && userId) {
        setInbox({ owner: userId, items: (result.data ?? []) as WriteoffAlert[], count: result.count ?? 0 });
      }
    }
    void refresh();
    const timer = setInterval(() => void refresh(), 30000);
    return () => { active = false; clearInterval(timer); };
  }, [userId, enabled]));

  const current = enabled && inbox?.owner === userId ? inbox : undefined;
  return { items: current?.items ?? [], count: current?.count ?? 0 };
}

export function WriteoffNotificationList({ items, onNavigate }: { items: WriteoffAlert[]; onNavigate: () => void }) {
  const { colors } = useAppTheme();
  return (
    <View style={{ gap: 6 }}>
      {items.map(item => (
        <Pressable key={item.id} accessibilityRole="button"
          style={{ padding: 12, borderWidth: 1, borderColor: colors.border, borderRadius: 10, backgroundColor: colors.surface, gap: 4 }}
          onPress={() => {
            void supabase.from('bm_writeoff_alerts').update({ seen: true }).eq('id', item.id).then(() => {});
            onNavigate();
            const due = changeWriteoffDate(item.work_date, -1);
            const date = item.kind === 'approval' ? item.work_date
              : due >= changeWriteoffDate(writeoffToday(), -2) ? due : changeWriteoffDate(writeoffToday(), -1);
            router.push({ pathname: '/writeoffs', params: { location: item.location_id, date } });
          }}>
          <Text style={{ color: colors.text, fontWeight: '700' }}>
            {item.kind === 'approval' ? 'Списание ждёт подтверждения' : 'Заполните списания'}
          </Text>
          <Text style={{ color: colors.muted }}>
            {item.kind === 'approval' ? writeoffDateLabel(item.work_date)
              : `${writeoffDateLabel(changeWriteoffDate(item.work_date, -1))} и ${writeoffDateLabel(item.work_date)} · отчёт не отправлен`}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}
