import { Platform } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';

const DB_NAME = 'bar-manager-recipe-photos';
const STORE = 'thumbnails';
const MAX_BYTES = 128 * 1024;

export type CachedRecipePhoto = {
  photoId: string;
  uri: string;
};

type WebPhoto = {
  photoId: string;
  blob: Blob;
};

function prefix(userId: string) {
  return `${userId}:`;
}

function key(
  userId: string,
  roleId: number,
  recipeId: number,
) {
  return `${userId}:${roleId}:${recipeId}`;
}

function userDirectory(userId: string) {
  return new Directory(
    Paths.document,
    'recipe-photos-v1',
    encodeURIComponent(userId),
  );
}

function recipeDirectory(
  userId: string,
  roleId: number,
  recipeId: number,
) {
  return new Directory(
    userDirectory(userId),
    String(roleId),
    String(recipeId),
  );
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);

    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) {
        request.result.createObjectStore(STORE);
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function webRead(k: string): Promise<WebPhoto | null> {
  const db = await openDatabase();

  try {
    return await new Promise((resolve, reject) => {
      const request = db
        .transaction(STORE, 'readonly')
        .objectStore(STORE)
        .get(k);

      request.onsuccess = () =>
        resolve(request.result ?? null);

      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

async function webWrite(
  k: string,
  value: WebPhoto | null,
) {
  const db = await openDatabase();

  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);

      if (value === null) {
        store.delete(k);
      } else {
        store.put(value, k);
      }

      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

function blobToDataUri(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Не удалось прочитать фото'));
      }
    };

    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export async function readCachedRecipePhoto(
  userId: string,
  roleId: number,
  recipeId: number,
): Promise<CachedRecipePhoto | null> {
  try {
    if (Platform.OS === 'web') {
      const saved = await webRead(
        key(userId, roleId, recipeId)
      );

      if (!saved?.blob?.size) return null;

      return {
        photoId: saved.photoId,
        uri: await blobToDataUri(saved.blob),
      };
    }

    const dir = recipeDirectory(
      userId, roleId, recipeId
    );

    if (!dir.exists) return null;

    const manifest = new File(dir, 'current.json');

    if (!manifest.exists) return null;

    const data = JSON.parse(await manifest.text());

    if (
      typeof data.photoId !== 'string' ||
      !/^[0-9a-f-]{36}$/i.test(data.photoId)
    ) return null;

    const file = new File(
      dir,
      `${data.photoId}.jpg`,
    );

    if (
      !file.exists ||
      !file.size ||
      file.size > MAX_BYTES
    ) return null;

    return {
      photoId: data.photoId,
      uri: file.uri,
    };
  } catch {
    return null;
  }
}

export async function writeCachedRecipePhoto(
  userId: string,
  roleId: number,
  recipeId: number,
  photoId: string,
  blob: Blob,
): Promise<void> {
  if (
    !blob.size ||
    blob.size > MAX_BYTES ||
    !/^[0-9a-f-]{36}$/i.test(photoId)
  ) {
    throw new Error('Некорректная миниатюра');
  }

  const bytes = new Uint8Array(
    await blob.arrayBuffer()
  );

  if (
    bytes.length < 4 ||
    bytes[0] !== 0xff ||
    bytes[1] !== 0xd8 ||
    bytes[2] !== 0xff
  ) {
    throw new Error('Некорректный формат JPEG');
  }

  if (Platform.OS === 'web') {
    await webWrite(
      key(userId, roleId, recipeId),
      { photoId, blob },
    );

    return;
  }

  const dir = recipeDirectory(
    userId, roleId, recipeId
  );

  dir.create({
    intermediates: true,
    idempotent: true,
  });

  const file = new File(dir, `${photoId}.jpg`);

  file.create({ overwrite: true });
  file.write(bytes);

  if (file.size !== bytes.length) {
    throw new Error('Миниатюра сохранена не полностью');
  }

  const manifest = new File(dir, 'current.json');

  manifest.create({ overwrite: true });
  manifest.write(JSON.stringify({ photoId }));

  // Удаляем предыдущие версии только после записи новой.
  for (const entry of dir.list()) {
    if (
      entry instanceof File &&
      entry.name.endsWith('.jpg') &&
      entry.name !== file.name
    ) {
      entry.delete();
    }
  }
}

export async function removeCachedRecipePhoto(
  userId: string,
  roleId: number,
  recipeId: number,
): Promise<void> {
  if (Platform.OS === 'web') {
    await webWrite(
      key(userId, roleId, recipeId),
      null,
    );
    return;
  }

  const dir = recipeDirectory(
    userId, roleId, recipeId
  );

  if (dir.exists) dir.delete();
}

export async function clearRecipePhotoCache(
  userId: string,
): Promise<void> {
  if (Platform.OS !== 'web') {
    const dir = userDirectory(userId);

    if (dir.exists) dir.delete();

    return;
  }

  const db = await openDatabase();

  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      const request = store.openCursor();

      request.onsuccess = () => {
        const cursor = request.result;

        if (!cursor) return;

        if (
          typeof cursor.key === 'string' &&
          cursor.key.startsWith(prefix(userId))
        ) {
          cursor.delete();
        }

        cursor.continue();
      };

      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
