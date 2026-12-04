import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { AppState, Platform, Pressable, Text, View } from 'react-native';
import { supabase } from '@/lib/supabase';
import { useAppTheme } from '@/providers/theme';

type Announcement = {
  batch_id: string;
  title: string;
  message: string;
  created_at: string;
};

const empty = { items: [] as Announcement[], count: 0, error: false };

export function useStaffAnnouncementInbox(userId: string | undefined) {
  const request = useRef<AbortController | null>(null);
  const activeUser = useRef<string | undefined>(undefined);
  const [snapshot, setSnapshot] = useState<(typeof empty & { userId: string }) | null>(null);

  const refresh = useCallback(async () => {
    if (!userId || activeUser.current !== userId) return;

    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const { data, error, count } = await supabase
      .from('bm_staff_announcements')
      .select('batch_id,title,message,created_at', { count: 'exact' })
      .eq('user_id', userId)
      .eq('is_read', false)
      .order('created_at', { ascending: false })
      .order('batch_id')
      .limit(50)
      .abortSignal(controller.signal);

    if (controller.signal.aborted) return;
    request.current = null;
    setSnapshot(previous => error
      ? { ...(previous?.userId === userId ? previous : empty), userId, error: true }
      : { userId, items: data ?? [], count: count ?? data?.length ?? 0, error: false },
    );
  }, [userId]);

  useFocusEffect(useCallback(() => {
    if (!userId) return;
    activeUser.current = userId;

    const check = () => {
      if (request.current) return;
      if (Platform.OS === 'web' && document.visibilityState === 'hidden') return;
      if (Platform.OS !== 'web' && AppState.currentState === 'background') return;
      void refresh();
    };
    check();

    const timer = setInterval(check, 30000);
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') check();
    });
    if (Platform.OS === 'web') {
      document.addEventListener('visibilitychange', check);
      window.addEventListener('online', check);
    }

    return () => {
      activeUser.current = undefined;
      request.current?.abort();
      request.current = null;
      clearInterval(timer);
      subscription.remove();
      if (Platform.OS === 'web') {
        document.removeEventListener('visibilitychange', check);
        window.removeEventListener('online', check);
      }
    };
  }, [refresh, userId]));

  const markRead = useCallback(async (id: string) => {
    if (!userId) return;
    const { error } = await supabase
      .from('bm_staff_announcements')
      .update({ is_read: true })
      .eq('user_id', userId)
      .eq('batch_id', id);

    if (error) throw error;
    if (activeUser.current !== userId) return;

    setSnapshot(previous => {
      if (previous?.userId !== userId || !previous.items.some(item => item.batch_id === id)) return previous;
      return {
        ...previous,
        items: previous.items.filter(item => item.batch_id !== id),
        count: Math.max(0, previous.count - 1),
      };
    });
    await refresh();
  }, [refresh, userId]);

  return { ...(userId && snapshot?.userId === userId ? snapshot : empty), refresh, markRead };
}

function AnnouncementCard({
  item,
  markRead,
}: {
  item: Announcement;
  markRead: (id: string) => Promise<void>;
}) {
  const { colors } = useAppTheme();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  async function read() {
    setBusy(true);
    setError(false);
    try {
      await markRead(item.batch_id);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={{
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
      padding: 12,
      gap: 7,
    }}>
      <Text style={{ color: colors.muted, fontSize: 12 }}>
        От администратора · {new Date(item.created_at).toLocaleString('ru-RU', {
          dateStyle: 'short',
          timeStyle: 'short',
        })}
      </Text>
      <Text style={{ color: colors.text, fontWeight: '700' }}>{item.title}</Text>
      <Text selectable style={{ color: colors.text }}>{item.message}</Text>
      {error && <Text style={{ color: colors.error }}>Не удалось отметить оповещение</Text>}
      <Pressable
        accessibilityRole="button"
        disabled={busy}
        onPress={() => void read()}
        style={{ alignSelf: 'flex-start', paddingVertical: 5 }}
      >
        <Text style={{ color: colors.accent }}>{busy ? 'Сохраняем…' : 'Отметить прочитанным'}</Text>
      </Pressable>
    </View>
  );
}

export function StaffAnnouncementList({ inbox }: { inbox: ReturnType<typeof useStaffAnnouncementInbox> }) {
  const { colors } = useAppTheme();

  if (!inbox.items.length && !inbox.error) return null;

  return (
    <View style={{ gap: 8 }}>
      {inbox.error && (
        <Pressable accessibilityRole="button" onPress={() => void inbox.refresh()}>
          <Text style={{ color: colors.error }}>Не удалось загрузить оповещения. Повторить</Text>
        </Pressable>
      )}
      {inbox.items.map(item => (
        <AnnouncementCard key={item.batch_id} item={item} markRead={inbox.markRead} />
      ))}
    </View>
  );
}
