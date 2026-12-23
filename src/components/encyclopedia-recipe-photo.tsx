import { Image } from 'expo-image';
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { downloadRecipePhoto, fetchApprovedRecipePhoto } from '@/lib/recipe-photos';
import { useAppTheme } from '@/providers/theme';

export function EncyclopediaRecipePhoto({ recipeId }: { recipeId: number }) {
  const { colors } = useAppTheme();
  const [uri, setUri] = useState<string>();
  useFocusEffect(useCallback(() => {
    let alive = true;
    const controller = new AbortController();
    setUri(undefined);
    void (async () => {
      const photo = await fetchApprovedRecipePhoto(recipeId, controller.signal);
      if (!photo || !alive) return;
      const blob = await downloadRecipePhoto(photo.storage_path);
      if (!alive) return;
      const reader = new FileReader();
      reader.onload = () => {
        if (alive && typeof reader.result === 'string') setUri(reader.result);
      };
      reader.readAsDataURL(blob);
    })().catch(() => { /* An unavailable photo must not block reading. */ });
    return () => { alive = false; controller.abort(); setUri(undefined); };
  }, [recipeId]));
  if (!uri) return null;
  return <View style={{ gap: 5, marginTop: 6 }}>
    <Image source={{ uri }} accessibilityLabel="Утверждённое фото напитка из ТТК"
      contentFit="contain" cachePolicy="none" onError={() => setUri(undefined)}
      style={{ width: '100%', height: 220, borderRadius: 9, backgroundColor: colors.input }} />
    <Text style={{ color: colors.muted, fontSize: 12 }}>Фото из утверждённой ТТК</Text>
  </View>;
}
