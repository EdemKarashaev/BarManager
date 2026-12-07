import { FunctionsHttpError } from '@supabase/supabase-js';
import { supabase } from './supabase';

export function webPushAvailable() {
  return typeof window !== 'undefined' && window.isSecureContext &&
    'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

export async function webPushRegistration() {
  if (!webPushAvailable()) return undefined;
  return navigator.serviceWorker.getRegistration('/');
}

export async function webPushRequest<T>(action: string, fields: Record<string, unknown> = {}) {
  const { data, error } = await supabase.functions.invoke<T>('web-push', {
    body: { action, ...fields },
  });
  if (error instanceof FunctionsHttpError) {
    const body = await error.context.json().catch(() => null);
    throw new Error(body?.error || 'Сервис уведомлений временно недоступен.');
  }
  if (error || !data) throw new Error('Сервис уведомлений временно недоступен.');
  return data;
}

export async function disableWebPush(registration?: ServiceWorkerRegistration) {
  registration ??= await webPushRegistration();
  const subscription = await registration?.pushManager.getSubscription();
  if (!subscription) return;
  await webPushRequest('unsubscribe', { endpoint: subscription.endpoint }).finally(async () => {
    await subscription.unsubscribe();
  });
}

export function webPushServerKey(key: string) {
  const encoded = key.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(key.length / 4) * 4, '=');
  return Uint8Array.from(atob(encoded), character => character.charCodeAt(0));
}
