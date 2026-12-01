import {
  useRecipePhotoNotifications,
} from '@/providers/recipe-photo-notifications';
import { useCallback, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Image } from 'expo-image';
import { Redirect, useFocusEffect } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAuth } from '@/providers/auth';
import { useAppTheme } from '@/providers/theme';
import { usePermissions } from '@/lib/permissions';
import { BackBar } from '@/components/recipe-ui';
import { supabase } from '@/lib/supabase';
import {
  fetchPendingRecipePhotos,
  fetchApprovedRecipePhoto,
  downloadRecipePhoto,
  reviewRecipePhoto,
  recipePhotoError,
  type RecipePhoto,
} from '@/lib/recipe-photos';

type Entry = RecipePhoto & {
  recipeName: string;
};

function imageUri(path: string): Promise<string> {
  return downloadRecipePhoto(path).then(blob =>
    new Promise<string>((resolve, reject) => {
      const reader = new FileReader();

      reader.onload = () => {
        if (typeof reader.result === 'string') {
          resolve(reader.result);
        } else {
          reject(new Error('Не удалось открыть фото'));
        }
      };

      reader.onerror = reject;
      reader.readAsDataURL(blob);
    })
  );
}

function PhotoCard({
  item,
  onReviewed,
}: {
  item: Entry;
  onReviewed: () => void;
}) {
  const { colors } = useAppTheme();

  const [current, setCurrent] = useState('');
  const [proposed, setProposed] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [comment, setComment] = useState('');
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);

  const working = useRef(false);

  useFocusEffect(useCallback(() => {
    let active = true;

    setLoading(true);
    setError('');
    setCurrent('');
    setProposed('');

    (async () => {
      const old = await fetchApprovedRecipePhoto(
        item.recipe_id
      );

      const [oldUri, newUri] = await Promise.all([
        old
          ? imageUri(old.thumbnail_path || old.storage_path)
          : Promise.resolve(''),
        imageUri(item.storage_path),
      ]);

      if (!active) return;

      setCurrent(oldUri);
      setProposed(newUri);
    })().catch(e => {
      if (active) setError(recipePhotoError(e));
    }).finally(() => {
      if (active) setLoading(false);
    });

    return () => {
      active = false;
    };
  }, [item.id, item.recipe_id, item.storage_path, revision]));

  async function review(
    action: 'approved' | 'rejected'
  ) {
    if (working.current) return;

    if (action === 'approved' && !proposed) return;

    if (action === 'rejected' && !comment.trim()) {
      setError('Укажите причину отклонения.');
      return;
    }

    working.current = true;
    setBusy(true);
    setError('');

    try {
      await reviewRecipePhoto(
        item.id,
        action,
        action === 'rejected' ? comment : ''
      );

      onReviewed();
    } catch (e) {
      setError(recipePhotoError(e));
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  const button = {
    flex: 1,
    minHeight: 44,
    padding: 10,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  };

  return (
    <View style={{
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 14,
      padding: 14,
      gap: 12,
    }}>
      <Text style={{
        color: colors.text,
        fontSize: 19,
        fontWeight: '700',
      }}>
        {item.recipeName}
      </Text>

      <Text style={{
        color: colors.muted,
        fontSize: 12,
      }}>
        {new Date(
          item.uploaded_at || item.created_at
        ).toLocaleString('ru-RU')}
      </Text>

      <View style={{
        backgroundColor: colors.background,
        borderWidth: 1,
        borderColor: colors.border,
        borderRadius: 8,
        padding: 10,
        gap: 5,
      }}>
        <Text style={{
          color: colors.text,
          fontSize: 13,
          fontWeight: '600',
        }}>
          {item.author_name || 'Автор не указан'}
        </Text>

        <Text style={{
          color: colors.muted,
          fontSize: 12,
        }}>
          {item.author_location_name || 'Ресторан не указан'}
        </Text>
      </View>

      {loading ? (
        <ActivityIndicator color={colors.accent} />
      ) : (
        <View style={{
          flexDirection: 'row',
          gap: 10,
        }}>
          {[
            { label: 'Текущее фото', uri: current },
            { label: 'Предложенное фото', uri: proposed },
          ].map(photo => (
            <View
              key={photo.label}
              style={{ flex: 1, gap: 6 }}
            >
              <Text style={{
                color: colors.muted,
                fontSize: 11,
              }}>
                {photo.label}
              </Text>

              {photo.uri ? (
                <Image
                  source={{ uri: photo.uri }}
                  contentFit="contain"
                  cachePolicy="none"
                  style={{
                    width: '100%',
                    aspectRatio: 3 / 4,
                    borderRadius: 8,
                    backgroundColor: colors.background,
                  }}
                />
              ) : (
                <View style={{
                  aspectRatio: 3 / 4,
                  borderWidth: 1,
                  borderColor: colors.border,
                  borderRadius: 8,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}>
                  <Text style={{
                    color: colors.muted,
                    fontSize: 12,
                  }}>
                    Нет фото
                  </Text>
                </View>
              )}
            </View>
          ))}
        </View>
      )}

      {rejecting && (
        <TextInput
          value={comment}
          onChangeText={setComment}
          placeholder="Причина отклонения"
          placeholderTextColor={colors.muted}
          multiline
          maxLength={2000}
          editable={!busy}
          style={{
            color: colors.text,
            backgroundColor: colors.background,
            borderColor: colors.border,
            borderWidth: 1,
            borderRadius: 8,
            padding: 12,
            minHeight: 80,
            textAlignVertical: 'top',
          }}
        />
      )}

      {!!error && (
        <View style={{ gap: 8 }}>
          <Text style={{ color: colors.error }}>
            {error}
          </Text>

          {!proposed && (
            <Pressable
              onPress={() => setRevision(v => v + 1)}
            >
              <Text style={{ color: colors.accent }}>
                Повторить загрузку
              </Text>
            </Pressable>
          )}
        </View>
      )}

      {busy && (
        <ActivityIndicator color={colors.accent} />
      )}

      <View style={{
        flexDirection: 'row',
        gap: 8,
        opacity: busy ? 0.5 : 1,
      }}>
        <Pressable
          disabled={busy || loading}
          onPress={() => {
            if (rejecting) {
              void review('rejected');
            } else {
              setRejecting(true);
            }
          }}
          style={{
            ...button,
            borderColor: colors.error,
          }}
        >
          <Text style={{
            color: colors.error,
            textAlign: 'center',
          }}>
            {rejecting
              ? 'Подтвердить отказ'
              : 'Отклонить'}
          </Text>
        </Pressable>

        <Pressable
          disabled={busy || loading || (!rejecting && !proposed)}
          onPress={() => {
            if (rejecting) {
              setRejecting(false);
              setComment('');
              setError('');
            } else {
              void review('approved');
            }
          }}
          style={{
            ...button,
            backgroundColor: rejecting
              ? colors.background
              : colors.primary,
            opacity: !rejecting && !proposed ? 0.4 : 1,
          }}
        >
          <Text style={{
            color: rejecting
              ? colors.text
              : colors.onPrimary,
            fontWeight: '700',
          }}>
            {rejecting ? 'Отмена' : 'Одобрить'}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

export default function RecipePhotosAdminScreen() {
  const { refresh: refreshNotifications } =
    useRecipePhotoNotifications();

  const { colors } = useAppTheme();
  const { staff, session, offline } = useAuth();
  const { ready, canManage } = usePermissions();

  const allowed =
    !!session &&
    !!staff?.isAdmin &&
    ready &&
    !offline &&
    canManage('recipes');

  const [items, setItems] = useState<Entry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);

  useFocusEffect(useCallback(() => {
    if (!allowed) return;

    let active = true;

    setLoading(true);
    setError('');
    setItems([]);

    (async () => {
      const photos = await fetchPendingRecipePhotos();

      const ids = [...new Set(
        photos.map(p => p.recipe_id)
      )];

      const names = new Map<number, string>();

      for (let i = 0; i < ids.length; i += 50) {
        const { data, error } = await supabase
          .from('recipes')
          .select('id,name')
          .in('id', ids.slice(i, i + 50));

        if (error) throw error;

        for (const recipe of data || []) {
          names.set(recipe.id, recipe.name);
        }
      }

      if (!active) return;

      setItems(
        photos
          .filter(p => names.has(p.recipe_id))
          .map(p => ({
            ...p,
            recipeName:
              names.get(p.recipe_id) || 'Без названия',
          }))
      );
    })().catch(e => {
      if (active) setError(recipePhotoError(e));
    }).finally(() => {
      if (active) setLoading(false);
    });

    return () => {
      active = false;
    };
  }, [allowed, revision, session?.user.id, staff?.roleId]));

  if (!allowed) {
    return <Redirect href="/home" />;
  }

  return (
    <SafeAreaView style={{
      flex: 1,
      backgroundColor: colors.background,
    }}>
      <BackBar title="ФОТОГРАФИИ ТТК" />

      <View style={{
        paddingHorizontal: 16,
        paddingVertical: 12,
        gap: 6,
      }}>
        <Text style={{
          color: colors.text,
          fontSize: 24,
          fontWeight: '700',
        }}>
          На согласовании
        </Text>

        <Text style={{
          color: colors.muted,
          fontSize: 13,
        }}>
          {loading
            ? 'Загрузка заявок…'
            : `Ожидают проверки: ${items.length}`}
        </Text>
      </View>

      {!!error && (
        <Text style={{
          color: colors.error,
          padding: 16,
        }}>
          {error}
        </Text>
      )}

      <FlatList
        data={items}
        keyExtractor={item => item.id}
        refreshing={loading}
        onRefresh={() => setRevision(v => v + 1)}
        initialNumToRender={2}
        maxToRenderPerBatch={2}
        windowSize={3}
        contentContainerStyle={{
          padding: 14,
          gap: 12,
        }}
        ListEmptyComponent={
          !loading && !error ? (
            <Text style={{
              color: colors.muted,
              textAlign: 'center',
              padding: 30,
            }}>
              Новых заявок нет
            </Text>
          ) : undefined
        }
        renderItem={({ item }) => (
          <PhotoCard
            item={item}
            onReviewed={() => {
              setItems(old =>
                old.filter(p => p.id !== item.id)
              );

              void refreshNotifications().catch(() => {});
              setRevision(v => v + 1);
            }}
          />
        )}
      />
    </SafeAreaView>
  );
}
