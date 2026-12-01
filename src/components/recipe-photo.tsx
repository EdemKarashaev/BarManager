import {
  readCachedRecipePhoto,
  writeCachedRecipePhoto,
  removeCachedRecipePhoto,
} from '@/lib/recipe-photo-cache';
import {
  cacheGeneration,
  withCacheLock,
} from '@/lib/cache-lock';
import { readRecipeCache } from '@/lib/recipe-cache';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { Image } from 'expo-image';
import { useFocusEffect } from 'expo-router';
import { useAppTheme } from '@/providers/theme';
import { useAuth } from '@/providers/auth';
import { usePermissions } from '@/lib/permissions';
import {
  fetchApprovedRecipePhoto,
  fetchMyRecipePhoto,
  downloadRecipePhoto,
  submitRecipePhoto,
  cancelRecipePhoto,
  finalizeRecipePhoto,
  publishRecipePhoto,
  removeRecipePhoto,
  fetchRecipePhotoHistory,
  recipePhotoError,
  type RecipePhoto,
} from '@/lib/recipe-photos';
import {
  pickRecipePhoto,
  processRecipePhoto,
  type PhotoSource,
  type ProcessedRecipePhoto,
} from '@/lib/recipe-photo-processing';

type Props = {
  recipeId: number;
  offline: boolean;
  desktop?: boolean;
};

function blobToUri(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Не удалось открыть фото.'));
      }
    };

    reader.onerror = () => reject(
      new Error('Не удалось прочитать фото.')
    );

    reader.readAsDataURL(blob);
  });
}

export function RecipePhotoBlock({
  recipeId,
  offline,
  desktop = false,
}: Props) {
  const { colors } = useAppTheme();
  const {
    session,
    staff,
    offline: authOffline,
  } = useAuth();
  const { canManage, ready } = usePermissions();

  const userId = session?.user.id;
  const roleId = staff?.roleId;
  const online = !offline && !authOffline && !!userId;

  const canPublish =
    ready &&
    online &&
    !!staff?.isAdmin &&
    canManage('recipes');

  const [removeOpen, setRemoveOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [history, setHistory] = useState<RecipePhoto[]>([]);
  const [historyUri, setHistoryUri] = useState('');
  const [historyError, setHistoryError] = useState('');


  const [approved, setApproved] =
    useState<RecipePhoto | null>(null);

  const [mine, setMine] =
    useState<RecipePhoto | null>(null);

  const [uri, setUri] = useState('');
  const [largeUri, setLargeUri] = useState('');

  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);

  const [proposalOpen, setProposalOpen] =
    useState(false);

  const [viewerOpen, setViewerOpen] =
    useState(false);

  const [preview, setPreview] =
    useState<ProcessedRecipePhoto | null>(null);

  const working = useRef(false);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useFocusEffect(useCallback(() => {
    if (!userId || roleId == null) {
      setUri('');
      setLargeUri('');
      setApproved(null);
      setMine(null);
      return;
    }

    let active = true;
    const controller = new AbortController();
    const generation = cacheGeneration(userId);

    const valid = () =>
      active &&
      !controller.signal.aborted &&
      generation === cacheGeneration(userId);

    setLoading(true);
    setError('');
    setUri('');
    setLargeUri('');
    setApproved(null);
    setMine(null);

    (async () => {
      // Сначала проверяем доступность ТТК офлайн.
      const cached = await withCacheLock(
        userId,
        async () => {
          if (!valid()) return null;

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

          if (!allowed || !valid()) return null;

          return readCachedRecipePhoto(
            userId,
            roleId,
            recipeId,
          );
        },
      );

      if (!valid()) return;

      if (cached) {
        setUri(cached.uri);
      }

      // Без интернета используем локальную миниатюру.
      if (!online) return;

      const current = await fetchApprovedRecipePhoto(
        recipeId,
        controller.signal,
      );

      if (!valid()) return;

      setApproved(current);

      if (!current) {
        setUri('');
        setLargeUri('');

        await withCacheLock(userId, async () => {
          if (!valid()) return;

          await removeCachedRecipePhoto(
            userId,
            roleId,
            recipeId,
          );
        });
      } else if (cached?.photoId !== current.id) {
        const blob = await downloadRecipePhoto(
          current.thumbnail_path ||
          current.storage_path
        );

        if (!valid()) return;

        const imageUri = await blobToUri(blob);

        if (!valid()) return;

        // Фото доступно онлайн даже при ошибке
        // записи в постоянное хранилище.
        setUri(imageUri);

        if (current.thumbnail_path) {
          await withCacheLock(userId, async () => {
            if (!valid()) return;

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

            if (!allowed || !valid()) return;

            await writeCachedRecipePhoto(
              userId,
              roleId,
              recipeId,
              current.id,
              blob,
            );
          }).catch(() => {});
        }
      }

      if (!valid()) return;

      const personal = await fetchMyRecipePhoto(
        recipeId,
        userId,
      );

      if (valid()) setMine(personal);
    })().catch(e => {
      if (valid()) setError(recipePhotoError(e));
    }).finally(() => {
      if (valid()) setLoading(false);
    });

    return () => {
      active = false;
      controller.abort();
    };
  }, [recipeId, userId, roleId, online, revision]));

  async function run(action: () => Promise<void>) {
    if (working.current || !online) return;

    working.current = true;
    setBusy(true);
    setError('');

    try {
      await action();
    } catch (e) {
      if (alive.current) {
        setError(recipePhotoError(e));
      }
    } finally {
      working.current = false;
      if (alive.current) setBusy(false);
    }
  }

  function choose(source: PhotoSource) {
    void run(async () => {
      const asset = await pickRecipePhoto(source);

      if (!asset) return;

      const result = await processRecipePhoto(asset);

      if (alive.current) setPreview(result);
    });
  }

  function send() {
    if (!preview) return;

    void run(async () => {
      try {
        await submitRecipePhoto(recipeId, preview, canPublish);
      } catch (e) {
        if (alive.current) {
          setRevision(v => v + 1);
        }
        throw e;
      }

      if (!alive.current) return;

      setPreview(null);
      setProposalOpen(false);
      setRevision(v => v + 1);
    });
  }

  function cancel() {
    if (!mine) return;

    void run(async () => {
      await cancelRecipePhoto(mine.id);

      if (alive.current) {
        setRevision(v => v + 1);
      }
    });
  }

  function finalize() {
    if (!mine) return;

    void run(async () => {
      if (canPublish) {
        await publishRecipePhoto(mine.id);
      } else {
        await finalizeRecipePhoto(mine.id);
      }

      if (alive.current) {
        setRevision(v => v + 1);
      }
    });
  }

  function removeCurrent() {
    if (!canPublish || !approved || !userId || roleId == null) return;

    const photoId = approved.id;
    const generation = cacheGeneration(userId);

    void run(async () => {
      await removeRecipePhoto(photoId);

      await withCacheLock(userId, async () => {
        if (generation !== cacheGeneration(userId)) return;

        const cached = await readCachedRecipePhoto(
          userId, roleId, recipeId
        );

        if (cached?.photoId === photoId) {
          await removeCachedRecipePhoto(
            userId, roleId, recipeId
          );
        }
      }).catch(() => {});

      if (!alive.current) return;

      setApproved(null);
      setUri('');
      setLargeUri('');
      setRemoveOpen(false);
      setRevision(v => v + 1);
    });
  }

  function openHistory() {
    if (!canPublish || working.current) return;

    setHistory([]);
    setHistoryUri('');
    setHistoryError('');
    setHistoryOpen(true);

    void run(async () => {
      try {
        const rows = await fetchRecipePhotoHistory(recipeId);
        if (alive.current) setHistory(rows);
      } catch (e) {
        if (alive.current) setHistoryError(recipePhotoError(e));
      }
    });
  }

  function showHistoryPhoto(photo: RecipePhoto) {
    if (!canPublish || working.current) return;

    setHistoryUri('');
    setHistoryError('');

    void run(async () => {
      try {
        const blob = await downloadRecipePhoto(
          photo.storage_path
        );
        const result = await blobToUri(blob);

        if (alive.current) setHistoryUri(result);
      } catch (e) {
        if (alive.current) setHistoryError(recipePhotoError(e));
      }
    });
  }

  function openViewer() {
    setViewerOpen(true);

    if (!approved || !online || largeUri) return;

    void run(async () => {
      const blob = await downloadRecipePhoto(
        approved.storage_path
      );

      const result = await blobToUri(blob);

      if (alive.current) setLargeUri(result);
    });
  }

  function closeProposal() {
    if (busy) return;

    setProposalOpen(false);
    setPreview(null);
    setError('');
  }

  const pending = mine?.status === 'pending';

  const buttonStyle = {
    padding: 14,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center' as const,
    opacity: busy ? 0.5 : 1,
  };

  return (
    <View style={{
      gap: 6,
      width: '100%',
      maxWidth: desktop ? 400 : 280,
      padding: desktop ? 14 : 0,
      borderWidth: desktop ? 1 : 0,
      borderColor: colors.border,
      borderRadius: 12,
      backgroundColor: desktop
        ? colors.surface
        : 'transparent',
      alignSelf: 'center',
    }}>
      {desktop && (
        <Text style={{
          color: colors.muted,
          fontSize: 11,
          letterSpacing: 1.5,
          marginBottom: 6,
        }}>
          ВНЕШНИЙ ВИД
        </Text>
      )}

      {!!uri && (
        <Pressable
          onPress={openViewer}
          accessibilityRole="button"
          accessibilityLabel="Увеличить фотографию"
        >
          <Image
            source={{ uri }}
            contentFit="contain"
            cachePolicy="none"
            style={{
              width: '100%',
              height: desktop ? 420 : 210,
              borderRadius: 8,
              backgroundColor: 'transparent',
            }}
          />
        </Pressable>
      )}

      {loading && !uri && (
        <ActivityIndicator color={colors.accent} />
      )}

      {online && !loading && !pending && (
        <Pressable
          disabled={busy}
          onPress={() => {
            setError('');
            setProposalOpen(true);
          }}
          hitSlop={8}
          style={uri ? {
            alignSelf: desktop ? 'center' : 'flex-end',
            paddingVertical: desktop ? 12 : 8,
          } : {
            minHeight: 76,
            borderWidth: 1,
            borderStyle: 'dashed',
            borderColor: colors.border,
            borderRadius: 12,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Text style={{
            color: colors.accent,
            fontSize: desktop ? 13 : uri ? 11 : 13,
          }}>
            {canPublish
              ? (uri ? '• Заменить фото' : '+ Добавить фотографию')
              : (uri
                ? '• Предложить фото лучше'
                : '+ Добавить фотографию')}
          </Text>
        </Pressable>
      )}

      {canPublish && !loading && (
        <View style={{
          flexDirection: 'row',
          justifyContent: desktop
            ? 'space-between'
            : 'flex-end',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 12,
          borderTopWidth: desktop ? 1 : 0,
          borderTopColor: colors.border,
          paddingTop: desktop ? 6 : 0,
        }}>
          <Pressable
            disabled={busy}
            onPress={openHistory}
            style={{ paddingVertical: 8 }}
          >
            <Text style={{
              color: colors.muted,
              fontSize: 11,
            }}>
              История фотографий
            </Text>
          </Pressable>

          {!!approved && (
            <Pressable
              disabled={busy}
              onPress={() => setRemoveOpen(true)}
              style={{ paddingVertical: 8 }}
            >
              <Text style={{
                color: colors.error,
                fontSize: 11,
              }}>
                Удалить фото
              </Text>
            </Pressable>
          )}
        </View>
      )}

      {online && pending && (
        <View style={{
          padding: 10,
          borderWidth: 1,
          borderColor: colors.border,
          borderRadius: 10,
          gap: 8,
        }}>
          <Text style={{
            color: colors.accent,
            fontSize: 12,
          }}>
            {canPublish
              ? 'Фотография ожидает публикации'
              : (mine.uploaded_at
                ? '◷ Ваше фото на согласовании'
                : 'Загрузка не завершена')}
          </Text>

          {(canPublish || !mine.uploaded_at) && (
            <Pressable
              disabled={busy}
              onPress={finalize}
              style={{ paddingVertical: 8 }}
            >
              <Text style={{ color: colors.accent }}>
                {canPublish
                  ? 'Опубликовать'
                  : 'Повторить подтверждение'}
              </Text>
            </Pressable>
          )}

          <Pressable
            disabled={busy}
            onPress={cancel}
            style={{ paddingVertical: 8 }}
          >
            <Text style={{
              color: colors.muted,
              fontSize: 12,
            }}>
              Отменить заявку
            </Text>
          </Pressable>
        </View>
      )}

      {online && mine?.status === 'rejected' && (
        <Text style={{
          color: colors.error,
          fontSize: 12,
        }}>
          Фото отклонено: {mine.review_comment || 'Без комментария'}
        </Text>
      )}

      {!!error && !proposalOpen && (
        <View style={{ gap: 6 }}>
          <Text style={{
            color: colors.error,
            fontSize: 12,
          }}>
            {error}
          </Text>
          {online && (
            <Pressable
              disabled={busy}
              onPress={() => setRevision(v => v + 1)}
            >
              <Text style={{ color: colors.accent }}>
                Обновить
              </Text>
            </Pressable>
          )}
        </View>
      )}

      <Modal
        visible={proposalOpen && online}
        transparent
        animationType="fade"
        onRequestClose={closeProposal}
      >
        <View style={{
          flex: 1,
          backgroundColor: 'rgba(0,0,0,0.65)',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 20,
        }}>
          <View style={{
            width: '100%',
            maxWidth: 440,
            maxHeight: '90%',
            backgroundColor: colors.background,
            borderWidth: 1,
            borderColor: colors.border,
            borderRadius: 18,
            padding: 18,
          }}>
            <ScrollView contentContainerStyle={{
              gap: 14,
            }}>
              <Text style={{
                color: colors.text,
                fontSize: 19,
                fontWeight: '700',
              }}>
                {canPublish
                  ? 'Публикация фотографии'
                  : 'Предложить фотографию'}
              </Text>

              <Text style={{
                color: colors.muted,
                fontSize: 13,
                lineHeight: 19,
              }}>
                {canPublish
                  ? 'Фотография будет опубликована сразу после загрузки.'
                  : 'Фотография будет опубликована после согласования администратором.'}
              </Text>

              {preview && (
                <Image
                  source={{ uri: preview.full.uri }}
                  contentFit="contain"
                  cachePolicy="none"
                  style={{
                    width: '100%',
                    height: 240,
                    borderRadius: 10,
                    backgroundColor: colors.surface,
                  }}
                />
              )}

              {!preview && Platform.OS !== 'web' && (
                <Pressable
                  disabled={busy}
                  onPress={() => choose('camera')}
                  style={buttonStyle}
                >
                  <Text style={{ color: colors.text }}>
                    Сделать фото
                  </Text>
                </Pressable>
              )}

              <Pressable
                disabled={busy}
                onPress={() => choose('gallery')}
                style={buttonStyle}
              >
                <Text style={{ color: colors.text }}>
                  {preview
                    ? 'Выбрать другое фото'
                    : 'Выбрать фотографию'}
                </Text>
              </Pressable>

              {!!error && (
                <Text style={{ color: colors.error }}>
                  {error}
                </Text>
              )}

              {busy && (
                <ActivityIndicator
                  color={colors.accent}
                />
              )}

              {preview && (
                <Pressable
                  disabled={busy}
                  onPress={send}
                  style={{
                    ...buttonStyle,
                    backgroundColor: colors.primary,
                  }}
                >
                  <Text style={{
                    color: colors.onPrimary,
                    fontWeight: '700',
                  }}>
                    {canPublish
                      ? 'Опубликовать'
                      : 'Отправить на согласование'}
                  </Text>
                </Pressable>
              )}

              <Pressable
                disabled={busy}
                onPress={closeProposal}
                style={{ padding: 10 }}
              >
                <Text style={{
                  color: colors.muted,
                  textAlign: 'center',
                }}>
                  Отмена
                </Text>
              </Pressable>
            </ScrollView>
          </View>
        </View>
      </Modal>

      <Modal
        visible={removeOpen && canPublish}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!busy) setRemoveOpen(false);
        }}
      >
        <View style={{
          flex: 1,
          backgroundColor: 'rgba(0,0,0,0.65)',
          justifyContent: 'center',
          alignItems: 'center',
          padding: 20,
        }}>
          <View style={{
            width: '100%',
            maxWidth: 400,
            padding: 20,
            borderRadius: 16,
            backgroundColor: colors.background,
            borderWidth: 1,
            borderColor: colors.border,
            gap: 14,
          }}>
            <Text style={{
              color: colors.text,
              fontSize: 18,
              fontWeight: '700',
            }}>
              Удалить фотографию?
            </Text>

            <Text style={{ color: colors.muted }}>
              Фото исчезнет из ТТК, но останется в истории.
            </Text>

            {!!error && (
              <Text style={{ color: colors.error }}>
                {error}
              </Text>
            )}

            <Pressable
              disabled={busy}
              onPress={removeCurrent}
              style={buttonStyle}
            >
              <Text style={{ color: colors.error }}>
                {busy ? 'Удаление...' : 'Удалить'}
              </Text>
            </Pressable>

            <Pressable
              disabled={busy}
              onPress={() => setRemoveOpen(false)}
              style={buttonStyle}
            >
              <Text style={{ color: colors.text }}>
                Отмена
              </Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      <Modal
        visible={historyOpen && canPublish}
        animationType="slide"
        onRequestClose={() => {
          if (!busy) {
            setHistoryOpen(false);
            setHistoryUri('');
          }
        }}
      >
        <View style={{
          flex: 1,
          padding: 20,
          paddingTop: 48,
          backgroundColor: colors.background,
          gap: 16,
        }}>
          <Text style={{
            color: colors.text,
            fontSize: 20,
            fontWeight: '700',
          }}>
            История фотографий
          </Text>

          <ScrollView contentContainerStyle={{ gap: 10 }}>
            {busy && (
              <ActivityIndicator color={colors.accent} />
            )}

            {!!historyError && (
              <Text style={{ color: colors.error }}>
                {historyError}
              </Text>
            )}

            {!!historyUri && (
              <Image
                source={{ uri: historyUri }}
                contentFit="contain"
                cachePolicy="none"
                style={{
                  width: '100%',
                  height: 260,
                  borderRadius: 12,
                  backgroundColor: colors.surface,
                }}
              />
            )}

            {!busy && !history.length && !historyError && (
              <Text style={{ color: colors.muted }}>
                История пока пуста
              </Text>
            )}

            {history.map(photo => (
              <Pressable
                key={photo.id}
                disabled={busy}
                onPress={() => showHistoryPhoto(photo)}
                style={{
                  padding: 14,
                  borderWidth: 1,
                  borderColor: colors.border,
                  borderRadius: 12,
                  backgroundColor: colors.surface,
                  gap: 6,
                }}
              >
                <Text style={{
                  color: photo.status === 'approved'
                    ? colors.success
                    : photo.status === 'rejected'
                      ? colors.error
                      : colors.muted,
                  fontWeight: '600',
                }}>
                  {photo.status === 'approved'
                    ? 'Текущая фотография'
                    : photo.status === 'rejected'
                      ? 'Отклонена'
                      : 'В архиве'}
                </Text>

                <Text style={{ color: colors.text }}>
                  {photo.author_name || 'Сотрудник'}
                </Text>

                <Text style={{
                  color: colors.muted,
                  fontSize: 12,
                }}>
                  {photo.author_location_name || 'Ресторан не указан'}
                </Text>

                <Text style={{
                  color: colors.muted,
                  fontSize: 12,
                }}>
                  {new Date(photo.created_at).toLocaleString('ru-RU')}
                </Text>

                {!!photo.review_comment && (
                  <Text style={{
                    color: colors.muted,
                    fontSize: 12,
                  }}>
                    {photo.review_comment}
                  </Text>
                )}

                <Text style={{
                  color: colors.accent,
                  fontSize: 12,
                }}>
                  Открыть фотографию
                </Text>
              </Pressable>
            ))}
          </ScrollView>

          <Pressable
            disabled={busy}
            onPress={() => {
              setHistoryOpen(false);
              setHistoryUri('');
              setHistory([]);
            }}
            style={buttonStyle}
          >
            <Text style={{ color: colors.text }}>
              Закрыть
            </Text>
          </Pressable>
        </View>
      </Modal>

      <Modal
        visible={viewerOpen}
        animationType="fade"
        onRequestClose={() => setViewerOpen(false)}
      >
        <View style={{
          flex: 1,
          backgroundColor: '#080809',
          justifyContent: 'center',
          padding: 16,
        }}>
          <Pressable
            onPress={() => setViewerOpen(false)}
            style={{
              alignSelf: 'flex-end',
              padding: 20,
              marginTop: 24,
            }}
          >
            <Text style={{
              color: '#FFFFFF',
              fontSize: 28,
            }}>
              ×
            </Text>
          </Pressable>

          <Image
            source={{ uri: largeUri || uri }}
            contentFit="contain"
            cachePolicy="none"
            style={{
              flex: 1,
              width: '100%',
            }}
          />

          {busy && (
            <ActivityIndicator color={colors.accent} />
          )}
        </View>
      </Modal>
    </View>
  );
}
