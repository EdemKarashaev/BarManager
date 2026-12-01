import { Platform } from 'react-native';
import { File } from 'expo-file-system';
import { supabase } from './supabase';
import type {
  ProcessedRecipePhoto,
} from './recipe-photo-processing';

const BUCKET = 'recipe-images';

const MAX_PHOTO_BYTES = 512 * 1024;
const MAX_THUMB_BYTES = 128 * 1024;

export type RecipePhotoStatus =
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'archived';

export type RecipePhoto = {
  id: string;
  recipe_id: number;
  storage_path: string;
  thumbnail_path: string | null;
  submitted_by: string | null;
  location_id: string | null;
  author_name: string | null;
  author_location_name: string | null;

  status: RecipePhotoStatus;
  created_at: string;
  uploaded_at: string | null;
  reviewed_at: string | null;
  reviewed_by: string | null;
  review_comment: string | null;
};

type PhotoDraft = {
  id: string;
  recipe_id: number;
  storage_path: string;
  thumbnail_path: string;
};

const PHOTO_FIELDS = 'id,recipe_id,storage_path,thumbnail_path,submitted_by,location_id,status,created_at,uploaded_at,reviewed_at,reviewed_by,review_comment,author_name,author_location_name' as const;

export function recipePhotoError(error: unknown): string {
  if (
    error &&
    typeof error === 'object' &&
    'message' in error
  ) {
    return String(error.message);
  }

  return 'Не удалось выполнить операцию с фотографией.';
}

async function readImage(
  uri: string,
  maxBytes: number,
): Promise<ArrayBuffer> {
  let buffer: ArrayBuffer;

  if (Platform.OS === 'web') {
    const response = await fetch(uri);

    if (!response.ok) {
      throw new Error(
        'Не удалось прочитать фотографию.'
      );
    }

    buffer = await response.arrayBuffer();
  } else {
    const file = new File(uri);
    buffer = await file.arrayBuffer();
  }

  if (buffer.byteLength > maxBytes) {
    throw new Error(
      `Размер фотографии превышает ${
        Math.round(maxBytes / 1024)
      } КБ. Выберите другое фото.`
    );
  }

  const bytes = new Uint8Array(buffer);

  if (
    bytes.length < 4 ||
    bytes[0] !== 0xff ||
    bytes[1] !== 0xd8 ||
    bytes[2] !== 0xff
  ) {
    throw new Error(
      'Не удалось подготовить фотографию JPEG.'
    );
  }

  return buffer;
}

export async function fetchApprovedRecipePhoto(
  recipeId: number,
  signal?: AbortSignal,
): Promise<RecipePhoto | null> {
  let query = supabase
    .from('recipe_images')
    .select(PHOTO_FIELDS)
    .eq('recipe_id', recipeId)
    .eq('status', 'approved');

  if (signal) {
    query = query.abortSignal(signal);
  }

  const { data, error } =
    await query.maybeSingle();

  if (error) throw error;

  return data as RecipePhoto | null;
}

export async function fetchMyRecipePhoto(
  recipeId: number,
  userId: string,
): Promise<RecipePhoto | null> {
  const { data, error } = await supabase
    .from('recipe_images')
    .select(PHOTO_FIELDS)
    .eq('recipe_id', recipeId)
    .eq('submitted_by', userId)
    .in('status', ['pending', 'rejected'])
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw error;

  return data as RecipePhoto | null;
}

export async function downloadRecipePhoto(
  path: string,
): Promise<Blob> {
  const { data, error } = await supabase
    .storage
    .from(BUCKET)
    .download(path);

  if (error) throw error;

  if (!data || !data.size) {
    throw new Error('Фотография недоступна.');
  }

  return data;
}

async function uploadImage(
  path: string,
  buffer: ArrayBuffer,
): Promise<void> {
  const { error } = await supabase
    .storage
    .from(BUCKET)
    .upload(path, buffer, {
      contentType: 'image/jpeg',
      cacheControl: '0',
      upsert: false,
    });

  if (error) throw error;
}

export async function cancelRecipePhoto(
  photoId: string,
): Promise<void> {
  const { error } = await supabase.rpc(
    'bm_recipe_photo_cancel',
    { p_photo_id: photoId },
  );

  if (error) throw error;
}

export async function submitRecipePhoto(
  recipeId: number,
  photo: ProcessedRecipePhoto,
  directPublish = false,
): Promise<string> {
  // Проверяем оба файла до создания заявки.

  const full = await readImage(
    photo.full.uri,
    MAX_PHOTO_BYTES,
  );

  const thumbnail = await readImage(
    photo.thumbnail.uri,
    MAX_THUMB_BYTES,
  );

  const { data, error } = await supabase.rpc(
    'bm_recipe_photo_create',
    { p_recipe_id: recipeId },
  );

  if (error) throw error;

  const draft = data as PhotoDraft;

  if (
    !draft?.id ||
    !draft.storage_path ||
    !draft.thumbnail_path
  ) {
    throw new Error(
      'Не удалось создать заявку на фотографию.'
    );
  }

  try {
    await uploadImage(
      draft.storage_path,
      full,
    );

    await uploadImage(
      draft.thumbnail_path,
      thumbnail,
    );
  } catch (uploadError) {
    try {
      await cancelRecipePhoto(draft.id);
    } catch {
      throw new Error(
        'Загрузка прервана. Отмените незавершённую заявку перед повторной отправкой.'
      );
    }

    throw uploadError;
  }

  // Если подтверждение не удалось, сохраняем
  // заявку для повторного подтверждения.

  if (directPublish) {
    await publishRecipePhoto(draft.id);
  } else {
    await finalizeRecipePhoto(draft.id);
  }

  return draft.id;
}

export async function finalizeRecipePhoto(
  photoId: string,
): Promise<void> {
  const { error } = await supabase.rpc(
    'bm_recipe_photo_submit',
    { p_photo_id: photoId },
  );

  if (error) throw error;
}

export async function fetchPendingRecipePhotos():
  Promise<RecipePhoto[]> {
  const { data, error } = await supabase
    .from('recipe_images')
    .select(PHOTO_FIELDS)
    .eq('status', 'pending')
    .not('uploaded_at', 'is', null)
    .order('created_at', { ascending: false });

  if (error) throw error;

  return (data || []) as RecipePhoto[];
}

export async function reviewRecipePhoto(
  photoId: string,
  action: 'approved' | 'rejected',
  comment = '',
): Promise<void> {
  const { error } = await supabase.rpc(
    'bm_recipe_photo_review',
    {
      p_photo_id: photoId,
      p_action: action,
      p_comment: comment.trim(),
    },
  );

  if (error) throw error;
}

export async function publishRecipePhoto(
  photoId: string,
): Promise<void> {
  const { error } = await supabase.rpc(
    'bm_recipe_photo_publish',
    { p_photo_id: photoId },
  );

  if (error) throw error;
}

export async function removeRecipePhoto(
  photoId: string,
): Promise<void> {
  const { error } = await supabase.rpc(
    'bm_recipe_photo_remove',
    { p_photo_id: photoId },
  );

  if (error) throw error;
}

export async function fetchRecipePhotoHistory(
  recipeId: number,
): Promise<RecipePhoto[]> {
  const { data, error } = await supabase
    .from('recipe_images')
    .select(PHOTO_FIELDS)
    .eq('recipe_id', recipeId)
    .in('status', ['approved', 'archived', 'rejected'])
    .not('uploaded_at', 'is', null)
    .order('created_at', { ascending: false });

  if (error) throw error;

  return (data || []) as RecipePhoto[];
}
