import { supabase } from './supabase';
import {
  cacheGeneration,
  withCacheLock,
} from './cache-lock';
import {
  readCachedRecipePhoto,
  writeCachedRecipePhoto,
  removeCachedRecipePhoto,
} from './recipe-photo-cache';
import { downloadRecipePhoto } from './recipe-photos';
import { readRecipeCache } from './recipe-cache';

type RemotePhoto = {
  id: string;
  recipe_id: number;
  thumbnail_path: string | null;
};

type SyncResult = {
  downloaded: number;
  unchanged: number;
  removed: number;
  failed: number;
  cancelled: boolean;
};

const running = new Map<string, AbortController>();

export async function syncRecipePhotos(
  userId: string,
  roleId: number,
  recipeIds: number[],
  generation: number,
  signal: AbortSignal,
): Promise<SyncResult> {
  const key = `${userId}:${roleId}`;

  const controller = new AbortController();

  running.get(key)?.abort();
  running.set(key, controller);

  const cancel = () => controller.abort();

  signal.addEventListener('abort', cancel, {
    once: true,
  });

  if (signal.aborted) controller.abort();

  try {
    return await performSync(
      userId,
      roleId,
      recipeIds,
      generation,
      controller.signal,
    );
  } finally {
    signal.removeEventListener('abort', cancel);

    if (running.get(key) === controller) {
      running.delete(key);
    }
  }
}

async function performSync(
  userId: string,
  roleId: number,
  recipeIds: number[],
  generation: number,
  signal: AbortSignal,
): Promise<SyncResult> {
  const result: SyncResult = {
    downloaded: 0,
    unchanged: 0,
    removed: 0,
    failed: 0,
    cancelled: false,
  };

  const active = () =>
    !signal.aborted &&
    generation === cacheGeneration(userId);

  const ids = [...new Set(recipeIds)];
  const remote = new Map<number, RemotePhoto>();

  // Получаем метаданные фотографий небольшими группами.
  for (let i = 0; i < ids.length; i += 100) {
    if (!active()) {
      result.cancelled = true;
      return result;
    }

    const { data, error } = await supabase
      .from('recipe_images')
      .select('id,recipe_id,thumbnail_path')
      .eq('status', 'approved')
      .in('recipe_id', ids.slice(i, i + 100))
      .abortSignal(signal);

    if (error) throw error;

    for (const photo of data || []) {
      remote.set(photo.recipe_id, photo);
    }
  }

  for (const recipeId of ids) {
    if (!active()) {
      result.cancelled = true;
      break;
    }

    try {
      const photo = remote.get(recipeId);

      const cached = await withCacheLock(
        userId,
        async () => {
          if (!active()) return null;

          return readCachedRecipePhoto(
            userId,
            roleId,
            recipeId,
          );
        },
      );

      if (!active()) {
        result.cancelled = true;
        break;
      }

      if (!photo || !photo.thumbnail_path) {
        if (cached) {
          await withCacheLock(userId, async () => {
            if (!active()) return;

            await removeCachedRecipePhoto(
              userId,
              roleId,
              recipeId,
            );

            result.removed++;
          });
        }

        continue;
      }

      if (cached?.photoId === photo.id) {
        result.unchanged++;
        continue;
      }

      // Скачивание выполняется вне блокировки кеша.
      const blob = await downloadRecipePhoto(
        photo.thumbnail_path
      );

      if (!active()) break;

      // Проверяем, не изменилось ли фото
      // во время скачивания миниатюры.
      const { data: latest, error: latestError } =
        await supabase
          .from('recipe_images')
          .select('id')
          .eq('recipe_id', recipeId)
          .eq('status', 'approved')
          .abortSignal(signal)
          .maybeSingle();

      if (latestError) throw latestError;

      if (!active()) break;

      if (latest?.id !== photo.id) {
        result.failed++;
        continue;
      }

      await withCacheLock(userId, async () => {
        if (!active()) return;

        // Проверяем, что ТТК всё ещё доступна офлайн.
        const snapshot = await readRecipeCache(
          userId,
          roleId,
        );

        const allowed = snapshot?.recipes.some(
          recipe =>
            recipe.id === recipeId &&
            recipe.admin_only === false &&
            !recipe.archived_at
        );

        if (!allowed || !active()) return;

        await writeCachedRecipePhoto(
          userId,
          roleId,
          recipeId,
          photo.id,
          blob,
        );

        result.downloaded++;
      });
    } catch {
      if (!active()) {
        result.cancelled = true;
        break;
      }

      result.failed++;
    }
  }

  return result;
}
