import { useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import {
  disableWebPush, webPushAvailable, webPushRegistration, webPushRequest, webPushServerKey,
} from '@/lib/web-push';
import { useAppTheme } from '@/providers/theme';

type PushStatus = { publicKey: string; enabled: boolean };

export function WebPushSettings() {
  const { colors } = useAppTheme();
  const [registration, setRegistration] = useState<ServiceWorkerRegistration>();
  const [status, setStatus] = useState<PushStatus>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [reload, setReload] = useState(0);
  const pending = useRef(false);
  const supported = webPushAvailable();
  const blocked = supported && Notification.permission === 'denied';

  useEffect(() => {
    if (!supported) return;
    let active = true;

    async function read() {
      const current = await webPushRegistration();
      if (!current?.active) throw new Error('Обновите страницу, чтобы подключить уведомления.');
      const subscription = await current.pushManager.getSubscription();
      const result = await webPushRequest<PushStatus>('status', { endpoint: subscription?.endpoint });
      if (active) {
        setRegistration(current);
        setStatus(result);
        setNotice('');
      }
    }

    void read().catch((error: Error) => {
      if (active) setNotice(error.message);
    });
    return () => { active = false; };
  }, [reload, supported]);

  async function change(action: 'enable' | 'disable' | 'test') {
    if (!registration || !status || pending.current) return;
    pending.current = true;
    setBusy(true);
    setNotice('');
    try {
      if (action === 'enable') {
        const permission = await Notification.requestPermission();
        if (permission !== 'granted') throw new Error('Разрешите уведомления в настройках браузера.');
        const subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: webPushServerKey(status.publicKey),
        });
        const keys = subscription.toJSON().keys;
        if (!keys?.p256dh || !keys.auth) throw new Error('Браузер не создал ключи подписки.');
        await webPushRequest('subscribe', { endpoint: subscription.endpoint, ...keys });
        setStatus({ ...status, enabled: true });
        setNotice('Уведомления включены на этом устройстве.');
      } else if (action === 'disable') {
        try {
          await disableWebPush(registration);
        } finally {
          const subscription = await registration.pushManager.getSubscription();
          if (!subscription) setStatus({ ...status, enabled: false });
        }
      } else {
        const subscription = await registration.pushManager.getSubscription();
        if (!subscription) {
          setStatus({ ...status, enabled: false });
          throw new Error('Подписка потеряна. Включите уведомления снова.');
        }
        await webPushRequest('test', { endpoint: subscription.endpoint });
        setNotice('Тестовый пуш передан браузеру. Проверьте уведомления устройства.');
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Не удалось настроить уведомления.');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return (
    <View style={{
      marginTop: 16, padding: 14, gap: 8, borderRadius: 12, borderWidth: 1,
      backgroundColor: colors.surface, borderColor: colors.border,
    }}>
      <Text style={{ color: colors.text, fontSize: 16, fontWeight: '700' }}>Уведомления браузера</Text>
      {!supported && <Text style={{ color: colors.muted }}>Откройте Bar Manager в Chrome на Android. На iPhone запустите его с экрана «Домой».</Text>}
      {supported && blocked && !status?.enabled &&
        <Text style={{ color: colors.muted }}>Уведомления заблокированы. Разрешите их для этого сайта в браузере.</Text>}
      {notice !== '' && <Text accessibilityLiveRegion="polite" style={{ color: colors.text }}>{notice}</Text>}
      {supported && !status && notice !== '' && (
        <Pressable onPress={() => setReload(value => value + 1)} accessibilityRole="button">
          <Text style={{ color: colors.accent, paddingVertical: 8 }}>Повторить проверку</Text>
        </Pressable>
      )}
      {status && !status.enabled && !blocked && (
        <Pressable disabled={busy} onPress={() => void change('enable')} accessibilityRole="button">
          <Text style={{ color: colors.accent, paddingVertical: 8 }}>Включить уведомления на этом устройстве</Text>
        </Pressable>
      )}
      {status?.enabled && (
        <>
          <Pressable disabled={busy} onPress={() => void change('test')} accessibilityRole="button">
            <Text style={{ color: colors.accent, paddingVertical: 8 }}>Отправить тестовый пуш</Text>
          </Pressable>
          <Pressable disabled={busy} onPress={() => void change('disable')} accessibilityRole="button">
            <Text style={{ color: colors.muted, paddingVertical: 8 }}>Выключить уведомления на этом устройстве</Text>
          </Pressable>
        </>
      )}
    </View>
  );
}
