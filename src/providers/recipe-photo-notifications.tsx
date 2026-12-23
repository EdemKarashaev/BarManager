import { router } from 'expo-router';
import {
  createContext,
  useContext,
  useEffect,
  useState,
  useRef,
  type PropsWithChildren,
} from "react";
import {
  AppState,
  Platform,
  Pressable,
  Text,
  View,
} from "react-native";
import { useAuth } from "@/providers/auth";
import { useAppTheme } from "@/providers/theme";
import { usePermissions } from "@/lib/permissions";
import { supabase } from "@/lib/supabase";

type PhotoNotification = {
  id: string;
  photo_id: string;
  event_type: "submitted" | "approved" | "rejected";
  title: string;
  message: string;
  is_read: boolean;
  created_at: string;
};

const Context = createContext<{
  items: PhotoNotification[];
  count: number;
  refresh: () => Promise<void>;
}>({
  items: [],
  count: 0,
  refresh: async () => {},
});

export function RecipePhotoNotificationsProvider({
  children,
}: PropsWithChildren) {
  const { session, staff, offline } = useAuth();
  const { ready, canRead } = usePermissions();

  const userId =
    staff && ready && !offline && canRead("recipes")
      ? session?.user.id
      : undefined;

  const scope = userId
    ? `${userId}:${staff?.roleId}`
    : undefined;

  const [state, setState] = useState<{
    scope: string;
    items: PhotoNotification[];
    count: number;
  } | null>(null);

  const refreshRef =
    useRef<() => Promise<void>>(async () => {});

  const [previousScope, setPreviousScope] = useState(scope);
  if (previousScope !== scope) {
    setPreviousScope(scope);
    setState(null);
  }

  useEffect(() => {
    if (!userId || !scope) return;

    let active = true;
    let pending: Promise<void> | null = null;
    let controller: AbortController | null = null;

    function refresh(): Promise<void> {
      if (!active) return Promise.resolve();
      if (pending) return pending;

      controller = new AbortController();
      const request = controller;
      const timeout = setTimeout(
        () => request.abort(),
        15000
      );

      pending = (async () => {
        try {
          const { data, error, count } = await supabase
            .from("recipe_photo_notifications")
            .select(
              "id,photo_id,event_type,title,message,is_read,created_at",
              { count: "exact" }
            )
            .eq("user_id", userId!)
            .eq("is_read", false)
            .order("created_at", { ascending: false })
            .limit(50)
            .abortSignal(request.signal);

          if (error) throw error;

          if (active) {
            setState({
              scope: scope!,
              items: (data || []) as PhotoNotification[],
              count: count ?? data?.length ?? 0,
            });
          }
        } catch (error) {
          if (active) setState(null);
          throw error;
        } finally {
          clearTimeout(timeout);
          pending = null;
        }
      })();

      return pending;
    }

    refreshRef.current = refresh;

    const check = () => {
      if (
        Platform.OS === "web" &&
        typeof document !== "undefined" &&
        document.visibilityState !== "visible"
      ) return;

      if (
        Platform.OS !== "web" &&
        AppState.currentState !== "active"
      ) return;

      void refresh().catch(() => {});
    };

    check();

    const timer = setInterval(check, 30000);

    const sub = AppState.addEventListener(
      "change",
      value => {
        if (value === "active") check();
      }
    );

    if (Platform.OS === "web") {
      document.addEventListener("visibilitychange", check);
      window.addEventListener("online", check);
    }

    return () => {
      active = false;
      controller?.abort();
      clearInterval(timer);
      sub.remove();

      if (Platform.OS === "web") {
        document.removeEventListener("visibilitychange", check);
        window.removeEventListener("online", check);
      }

      refreshRef.current = async () => {};
    };
  }, [userId, scope]);

  const current =
    scope && state?.scope === scope ? state : null;

  return (
    <Context.Provider value={{
      items: current?.items ?? [],
      count: current?.count ?? 0,
      refresh: () => refreshRef.current(),
    }}>
      {children}
    </Context.Provider>
  );
}

export function useRecipePhotoNotifications() {
  return useContext(Context);
}

export function RecipePhotoNotificationList() {
  const { staff, offline } = useAuth();
  const { canManage } = usePermissions();

  const canReview =
    !!staff?.isAdmin &&
    !offline &&
    canManage('recipes');

  const { colors } = useAppTheme();
  const { items, refresh } = useRecipePhotoNotifications();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const working = useRef(false);

  async function markRead(id: string) {
    if (working.current) return;

    working.current = true;
    setBusy(true);
    setError("");

    try {
      const { error } = await supabase.rpc(
        "bm_recipe_photo_notification_read",
        { p_notification_id: id }
      );

      if (error) throw error;

      await refresh();
    } catch {
      setError("Не удалось обновить уведомление. Повторите попытку.");
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  return (
    <View style={{ gap: 10 }}>
      {!!error && (
        <Text style={{ color: colors.error }}>
          {error}
        </Text>
      )}

      {items.map(n => (
        <View
          key={n.id}
          style={{
            backgroundColor: colors.surface,
            borderColor: colors.border,
            borderWidth: 1,
            borderRadius: 12,
            padding: 12,
            gap: 8,
          }}
        >
          <View style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
          }}>
            <View style={{
              width: 7,
              height: 7,
              borderRadius: 4,
              backgroundColor: colors.accent,
            }} />

            <Text style={{
              flex: 1,
              fontSize: 15,
              fontWeight: "700",
              color:
                n.event_type === "approved"
                  ? colors.success
                  : n.event_type === "rejected"
                    ? colors.error
                    : colors.accent,
            }}>
              {n.title}
            </Text>
          </View>

          <Text style={{
            color: colors.text,
            lineHeight: 20,
          }}>
            {n.message}
          </Text>

          <Text style={{
            color: colors.muted,
            fontSize: 11,
          }}>
            {new Date(n.created_at).toLocaleString("ru-RU")}
          </Text>

          {n.event_type === 'submitted' && canReview && (
            <Pressable
              onPress={() =>
                router.push('/admin/recipe-photos')
              }
              style={{
                backgroundColor: colors.primary,
                borderRadius: 8,
                padding: 11,
                alignItems: 'center',
              }}
            >
              <Text style={{
                color: colors.onPrimary,
                fontWeight: '600',
                fontSize: 13,
              }}>
                Перейти к согласованию →
              </Text>
            </Pressable>
          )}

          <Pressable
            disabled={busy}
            onPress={() => void markRead(n.id)}
            style={{
              alignSelf: "flex-end",
              padding: 8,
              opacity: busy ? 0.5 : 1,
            }}
          >
            <Text style={{
              color: colors.accent,
              fontSize: 12,
            }}>
              Прочитано ✓
            </Text>
          </Pressable>
        </View>
      ))}
    </View>
  );
}
