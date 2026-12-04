import { randomUUID } from 'expo-crypto';
import { File } from 'expo-file-system';
import { Platform } from 'react-native';
import { pickRecipePhoto, processRecipePhoto } from '@/lib/recipe-photo-processing';
import { supabase } from '@/lib/supabase';
import { WRITE_OFF_PHOTOS } from '@/lib/writeoffs';

export async function pickWriteoffPhoto() {
  const asset = await pickRecipePhoto('gallery');
  if (!asset) return null;
  const { full } = await processRecipePhoto(asset);
  return full.uri;
}

export async function uploadWriteoffPhoto(uri: string, locationId: string, userId: string) {
  let bytes: ArrayBuffer;
  if (Platform.OS === 'web') {
    const response = await fetch(uri);
    if (!response.ok) throw new Error('Не удалось прочитать фотографию.');
    bytes = await response.arrayBuffer();
  } else {
    bytes = await new File(uri).arrayBuffer();
  }
  const path = locationId + '/' + userId + '/' + randomUUID() + '.jpg';
  const { error } = await supabase.storage.from(WRITE_OFF_PHOTOS)
    .upload(path, bytes, { contentType: 'image/jpeg' });
  if (error) throw error;
  return path;
}

export async function getWriteoffPhoto(path: string) {
  const { data, error } = await supabase.storage.from(WRITE_OFF_PHOTOS).createSignedUrl(path, 120);
  if (error) throw error;
  return data.signedUrl;
}
