import * as ImagePicker from 'expo-image-picker';
import {
  manipulateAsync,
  SaveFormat,
} from 'expo-image-manipulator';

export type PhotoSource = 'camera' | 'gallery';

export type ProcessedRecipePhoto = {
  full: {
    uri: string;
    width: number;
    height: number;
  };
  thumbnail: {
    uri: string;
    width: number;
    height: number;
  };
};

export async function pickRecipePhoto(
  source: PhotoSource,
): Promise<ImagePicker.ImagePickerAsset | null> {
  const options: ImagePicker.ImagePickerOptions = {
    mediaTypes: ['images'],
    allowsEditing: false,
    allowsMultipleSelection: false,
    quality: 1,
    exif: false,
  };

  if (source === 'camera') {
    const permission =
      await ImagePicker.requestCameraPermissionsAsync();

    if (!permission.granted) {
      throw new Error(
        'Разрешите доступ к камере в настройках устройства.'
      );
    }
  }

  const result = source === 'camera'
    ? await ImagePicker.launchCameraAsync(options)
    : await ImagePicker.launchImageLibraryAsync(options);

  if (result.canceled) return null;

  return result.assets[0] ?? null;
}

function resizeActions(
  width: number,
  height: number,
  maxSide: number,
) {
  if (Math.max(width, height) <= maxSide) {
    return [];
  }

  return [
    {
      resize: width >= height
        ? { width: maxSide }
        : { height: maxSide },
    },
  ];
}

export async function processRecipePhoto(
  asset: ImagePicker.ImagePickerAsset,
): Promise<ProcessedRecipePhoto> {
  if (
    !asset.uri ||
    asset.width <= 0 ||
    asset.height <= 0
  ) {
    throw new Error('Не удалось открыть фотографию.');
  }

  const full = await manipulateAsync(
    asset.uri,
    resizeActions(
      asset.width,
      asset.height,
      1200
    ),
    {
      compress: 0.8,
      format: SaveFormat.JPEG,
    }
  );

  const thumbnail = await manipulateAsync(
    full.uri,
    resizeActions(
      full.width,
      full.height,
      600
    ),
    {
      compress: 0.65,
      format: SaveFormat.JPEG,
    }
  );

  return {
    full,
    thumbnail,
  };
}
