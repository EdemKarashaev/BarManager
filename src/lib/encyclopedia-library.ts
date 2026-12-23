import * as Crypto from 'expo-crypto';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';
import { supabase } from './supabase';
import { LIBRARY_BUCKET, validateBookFile, validateBookMetadata, type BookMetadata } from './encyclopedia-library-model';

export type LibraryBook = BookMetadata & {
  id: string;
  storage_path: string;
  file_name: string;
  size_bytes: number;
  mime_type: string;
  is_archived: boolean;
};

const fields = 'id,title,author,description,storage_path,file_name,size_bytes,mime_type,is_archived';

export async function fetchLibrary(signal?: AbortSignal): Promise<LibraryBook[]> {
  const query = supabase.from('encyclopedia_books').select(fields).order('title').order('id');
  const { data, error } = await (signal ? query.abortSignal(signal) : query);
  if (error) throw error;
  return (data ?? []) as LibraryBook[];
}

export async function addBook(metadata: BookMetadata, file: File) {
  const values = validateBookMetadata(metadata);
  const { extension, mime } = validateBookFile(file);
  const id = Crypto.randomUUID();
  const storage_path = id + '.' + extension;
  const bucket = supabase.storage.from(LIBRARY_BUCKET);
  // Send raw bytes to keep the app's direct/proxy storage transport compatible.
  const bytes = await file.arrayBuffer();
  const { error: uploadError } = await bucket.upload(storage_path, bytes, { upsert: false, contentType: mime, cacheControl: '0' });
  if (uploadError) {
    await bucket.remove([storage_path]).catch(() => {});
    throw uploadError;
  }
  const { error } = await supabase.from('encyclopedia_books').insert({
    ...values, id, storage_path, file_name: file.name, size_bytes: file.size, mime_type: mime,
  });
  if (error) {
    // Deletion policy permits removal of unlinked uploads only.
    await bucket.remove([storage_path]).catch(() => {});
    throw error;
  }
}

export async function updateBook(id: string, metadata: BookMetadata) {
  const { error } = await supabase.from('encyclopedia_books').update(validateBookMetadata(metadata))
    .eq('id', id).select('id').single();
  if (error) throw error;
}

export async function archiveBook(id: string, archived: boolean) {
  const { error } = await supabase.from('encyclopedia_books').update({ is_archived: archived })
    .eq('id', id).select('id').single();
  if (error) throw error;
}

export async function openLibraryBook(book: LibraryBook) {
  const { data: blob, error } = await supabase.storage.from(LIBRARY_BUCKET).download(book.storage_path);
  if (error || !blob?.size) throw error ?? new Error('Файл недоступен.');
  // Never publish a public URL for a private library entry.
  const name = book.file_name.replace(/[\\/<>:"|?*\x00-\x1f]/g, '_').replace(/^\.+/, '_') || 'book';
  if (Platform.OS === 'web' && typeof document !== 'undefined') {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    document.body.appendChild(link);
    try { link.click(); }
    finally { link.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000); }
    return;
  }
  if (!(await Sharing.isAvailableAsync()) || !FileSystem.cacheDirectory) {
    throw new Error('Сохранение файлов на этом устройстве недоступно.');
  }
  // React Native Blob -> Base64, as in the existing recipe photo flow.
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Не удалось прочитать файл.'));
    reader.onerror = () => reject(new Error('Не удалось прочитать файл.'));
    reader.readAsDataURL(blob);
  });
  const dir = FileSystem.cacheDirectory + 'library-' + Crypto.randomUUID() + '/';
  await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
  const uri = dir + encodeURIComponent(name);
  try {
    await FileSystem.writeAsStringAsync(uri, dataUrl.slice(dataUrl.indexOf(',') + 1), { encoding: FileSystem.EncodingType.Base64 });
    await Sharing.shareAsync(uri, { mimeType: book.mime_type, dialogTitle: 'Открыть или сохранить книгу' });
  } finally {
    // Let the selected app finish consuming the shared content.
    setTimeout(() => { void FileSystem.deleteAsync(dir, { idempotent: true }).catch(() => {}); }, 120000);
  }
}
