// These specifiers are resolved by the Edge Runtime.
/* eslint-disable import/no-unresolved */
import { createClient } from "npm:@supabase/supabase-js@2.119.0";
import webPush from "npm:web-push@3.6.7";
/* eslint-enable import/no-unresolved */

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const url = Deno.env.get("SUPABASE_URL")!;
const db = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const table = "bm_web_push_subscriptions";
const keyPattern = /^[A-Za-z0-9_-]+$/;
const uuidPattern = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const messages = {
  announcement: { body: "Новое оповещение от администратора", path: "/home" },
  writeoff_approval: { body: "Списание ждёт подтверждения", path: "/writeoffs" },
  writeoff_reminder: { body: "Заполните списания", path: "/writeoffs" },
  test: { body: "Тестовое уведомление. Веб-пуши подключены.", path: "/home" },
};

type Subscription = { endpoint: string; user_id: string; p256dh: string; auth_key: string };
type Vapid = { publicKey: string; privateKey: string };

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function validEndpoint(endpoint: unknown): endpoint is string {
  if (typeof endpoint !== "string" || endpoint.length > 2048) return false;
  try {
    const u = new URL(endpoint);
    return u.protocol === "https:" && !u.port && !u.username && !u.password && !u.hash &&
      (u.hostname === "fcm.googleapis.com" && u.pathname.startsWith("/fcm/send/") ||
       u.hostname === "updates.push.services.mozilla.com" && /^\/wpush\/v[12]\//.test(u.pathname) ||
       u.hostname === "web.push.apple.com");
  } catch {
    return false;
  }
}

async function getKeys(): Promise<Vapid> {
  const saved = await db.rpc("bm_web_push_vapid");
  if (saved.error) throw saved.error;
  if (saved.data) return saved.data;
  const created = await db.rpc("bm_web_push_vapid", { p_candidate: webPush.generateVAPIDKeys() });
  if (created.error || !created.data) throw new Error("VAPID initialization failed");
  return created.data;
}

const clock = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Moscow", hour: "2-digit", minute: "2-digit", second: "2-digit",
});

function delivery(forceSound: boolean) {
  const [hours, minutes, seconds] = clock.format(new Date()).split(":").map(Number);
  const silent = !forceSound && (hours >= 22 || hours < 9);
  // Expire daytime notifications before quiet hours if a browser is offline.
  const ttl = forceSound || silent ? 1800 : Math.min(1800, 22 * 3600 - (hours * 3600 + minutes * 60 + seconds));
  return { silent, ttl };
}

async function send(row: Subscription, message: typeof messages.test, keys: Vapid, forceSound = false) {
  if (!validEndpoint(row.endpoint)) return false;
  const { silent, ttl } = delivery(forceSound);
  try {
    await webPush.sendNotification(
      { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth_key } },
      JSON.stringify({ ...message, silent }),
      {
        vapidDetails: { ...keys, subject: "https://barmanager-web.layero.app/" },
        TTL: ttl,
        timeout: 8000,
      },
    );
    return true;
  } catch (error) {
    const code = (error as { statusCode?: number }).statusCode;
    if (code === 404 || code === 410) {
      await db.from(table).delete().eq("endpoint", row.endpoint)
        .eq("user_id", row.user_id).eq("p256dh", row.p256dh).eq("auth_key", row.auth_key);
    } else {
      console.error("Web push delivery failed", code ?? "network");
    }
    return false;
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return json({ error: "Метод не поддерживается" }, 405);

  try {
    const raw = await req.text();
    if (raw.length > 8192) return json({ error: "Запрос слишком большой" }, 413);
    const body = JSON.parse(raw);
    if (!body || typeof body !== "object") return json({ error: "Неверный запрос" }, 400);

    if (body.action === "dispatch") {
      const token = req.headers.get("X-BM-Dispatch");
      if (!token || token.length !== 72) return json({ error: "Доступ запрещён" }, 403);
      const auth = await db.rpc("bm_web_push_check_dispatch", { p_token: token });
      if (auth.error || auth.data !== true) return json({ error: "Доступ запрещён" }, 403);
      if (typeof body.userId !== "string" || !uuidPattern.test(body.userId) ||
          !["announcement", "writeoff_approval", "writeoff_reminder"].includes(body.event)) {
        return json({ error: "Неверное событие" }, 400);
      }
      const result = await db.from(table).select("*").eq("user_id", body.userId);
      if (result.error) throw result.error;
      const keys = await getKeys();
      const outcomes = await Promise.all(result.data.map((row) =>
        send(row, messages[body.event as keyof typeof messages], keys, body.forceSound === true)));
      return json({ accepted: outcomes.filter(Boolean).length });
    }

    const token = req.headers.get("Authorization");
    if (!token?.startsWith("Bearer ")) return json({ error: "Требуется вход" }, 401);
    const check = await db.auth.getUser(token.slice(7));
    const user = check.data.user;
    if (check.error || !user) return json({ error: "Войдите снова" }, 401);
    const profile = await db.from("profiles").select("id").eq("id", user.id).maybeSingle();
    if (profile.error) throw profile.error;
    if (!profile.data) return json({ error: "Нет профиля сотрудника" }, 403);

    const endpoint = body.endpoint;
    if (body.action === "status") {
      const keys = await getKeys();
      const entry = validEndpoint(endpoint)
        ? await db.from(table).select("endpoint").eq("endpoint", endpoint).eq("user_id", user.id).maybeSingle()
        : null;
      if (entry?.error) throw entry.error;
      return json({ publicKey: keys.publicKey, enabled: !!entry?.data });
    }

    if (!validEndpoint(endpoint)) return json({ error: "Браузер не поддерживает эту подписку" }, 400);
    if (body.action === "subscribe") {
      const { p256dh, auth } = body;
      if (typeof p256dh !== "string" || p256dh.length !== 87 || !keyPattern.test(p256dh) ||
          typeof auth !== "string" || auth.length !== 22 || !keyPattern.test(auth)) {
        return json({ error: "Браузер передал неверные данные подписки" }, 400);
      }
      const result = await db.from(table).upsert({ endpoint, user_id: user.id, p256dh, auth_key: auth });
      if (result.error) throw result.error;
      return json({ enabled: true });
    }

    if (body.action === "unsubscribe") {
      const result = await db.from(table).delete().eq("endpoint", endpoint).eq("user_id", user.id);
      if (result.error) throw result.error;
      return json({ enabled: false });
    }

    if (body.action === "test") {
      const result = await db.from(table).update({ last_test_at: new Date().toISOString() })
        .eq("endpoint", endpoint).eq("user_id", user.id)
        .or(`last_test_at.is.null,last_test_at.lt.${new Date(Date.now() - 30000).toISOString()}`)
        .select().maybeSingle();
      if (result.error) throw result.error;
      if (!result.data) return json({ error: "Включите уведомления или подождите 30 секунд перед повтором" }, 429);
      return (await send(result.data, messages.test, await getKeys()))
        ? json({ accepted: true })
        : json({ error: "Браузер не принял пуш. Попробуйте выключить и снова включить уведомления." }, 502);
    }

    return json({ error: "Неизвестное действие" }, 400);
  } catch (error) {
    console.error("Web push request failed", error instanceof SyntaxError ? "bad JSON" : "internal error");
    return error instanceof SyntaxError
      ? json({ error: "Неверный запрос" }, 400)
      : json({ error: "Не удалось выполнить запрос. Попробуйте позже." }, 500);
  }
});
