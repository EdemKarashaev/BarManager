import AsyncStorage from '@react-native-async-storage/async-storage';
import { Image } from 'expo-image';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { BackBar } from '@/components/recipe-ui';
import { EncyclopediaLibrary } from '@/components/encyclopedia-library';
import { EncyclopediaRecipePhoto } from '@/components/encyclopedia-recipe-photo';
import { articles, categories, linkedRecipes, searchArticles, type Article, type CategoryId, type Level, type RecipeLink } from '@/lib/encyclopedia';
import { usePermissions } from '@/lib/permissions';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/providers/auth';
import { useAppTheme } from '@/providers/theme';

type Progress = { favorites: string[]; completed: string[] };
type Catalog = { state: 'loading' | 'ready' | 'error'; rows: RecipeLink[] };
const empty: Progress = { favorites: [], completed: [] };
const levels: Level[] = ['Base', 'Professional', 'Expert'];
const articleIds = new Set(articles.map(article => article.id));
const techniquePhotos: Record<string, { source: number; caption: string }> = {
  'shake-technique': { source: require('../../assets/encyclopedia/lessons/shake.jpg'), caption: 'Работа с двухчастным шейкером: удерживай обе части.' },
  'stir-technique': { source: require('../../assets/encyclopedia/lessons/ice.jpg'), caption: 'Смесительные бокалы и разные формы льда.' },
  'build-technique': { source: require('../../assets/encyclopedia/lessons/aperitif.jpg'), caption: 'Газированные длинные напитки: пример деликатной сборки в бокале.' },
  'hard-shake': { source: require('../../assets/encyclopedia/lessons/shake.jpg'), caption: 'Безопасный хват шейкера. Это не демонстрация движения Уэды.' },
  'fine-strain': { source: require('../../assets/encyclopedia/lessons/infusion.jpg'), caption: 'Мелкое сито на переднем плане — инструмент дополнительной фильтрации.' },
};

function validProgress(value: unknown): Progress {
  const raw = value as Partial<Progress> | null;
  const ids = (items: unknown) => Array.isArray(items) ? [...new Set(items.filter((id): id is string => typeof id === 'string' && articleIds.has(id)))] : [];
  return { favorites: ids(raw?.favorites), completed: ids(raw?.completed) };
}

export default function EncyclopediaScreen() {
  const { colors } = useAppTheme();
  const { session, staff, offline } = useAuth();
  const { canRead } = usePermissions();
  const userId = session?.user.id;
  const roleId = staff?.roleId;
  const recipeAccess = canRead('recipes');
  const storageKey = userId ? 'bm:encyclopedia:v1:' + userId : null;
  const [saved, setSaved] = useState<{ key: string; progress: Progress } | null>(null);
  const [storageIssue, setStorageIssue] = useState(false);
  const pendingWrites = useRef(Promise.resolve());
  const progress = saved?.key === storageKey ? saved.progress : empty;
  const hydrated = !!storageKey && saved?.key === storageKey;
  const [category, setCategory] = useState<CategoryId>();
  const [level, setLevel] = useState<Level>();
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<'all' | 'favorites' | 'books'>(offline ? 'books' : 'all');
  const [selected, setSelected] = useState<Article>();
  const [catalog, setCatalog] = useState<Catalog>({ state: 'loading', rows: [] });
  const [retryCatalog, setRetryCatalog] = useState(0);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);

  useEffect(() => {
    let alive = true;
    if (!storageKey) return;
    void AsyncStorage.getItem(storageKey).then(raw => {
      if (alive) setSaved({ key: storageKey, progress: validProgress(raw ? JSON.parse(raw) : null) });
    }).catch(() => {
      if (alive) {
        setStorageIssue(true);
        setSaved({ key: storageKey, progress: empty });
      }
    });
    return () => { alive = false; };
  }, [storageKey]);

  useEffect(() => {
    if (!storageKey || saved?.key !== storageKey) return;
    const value = JSON.stringify(saved.progress);
    pendingWrites.current = pendingWrites.current.catch(() => {}).then(async () => {
      await AsyncStorage.setItem(storageKey, value);
    }).catch(() => setStorageIssue(true));
  }, [saved, storageKey]);

  useFocusEffect(useCallback(() => {
    void retryCatalog;
    setCatalog({ state: 'loading', rows: [] });
    if (offline || !recipeAccess || !userId || roleId == null) {
      setCatalog({ state: 'ready', rows: [] }); return;
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20000);
    let alive = true;
    void (async () => {
      const rows: RecipeLink[] = [];
      const pageSize = 100;
      for (let start = 0; ; start += pageSize) {
        const { data, error } = await supabase.from('recipes')
          .select('id,name,status,admin_only,archived_at,source_sheet')
          .eq('admin_only', false).is('archived_at', null).eq('status', 'active')
          .order('id').range(start, start + pageSize - 1).abortSignal(controller.signal);
        if (error) throw error;
        if (!alive) return;
        if (controller.signal.aborted) throw new Error('Catalog timeout');
        const page = (data ?? []) as RecipeLink[];
        rows.push(...page);
        if (page.length < pageSize) break;
      }
      if (alive) setCatalog({ state: 'ready', rows });
    })().catch(() => {
      if (alive) setCatalog({ state: 'error', rows: [] });
    }).finally(() => clearTimeout(timeout));
    return () => { alive = false; clearTimeout(timeout); controller.abort(); };
  }, [recipeAccess, userId, roleId, retryCatalog, offline]));

  const visible = useMemo(() => searchArticles(query, category, level)
    .filter(article => mode !== 'favorites' || progress.favorites.includes(article.id)),
  [query, category, level, mode, progress.favorites]);

  const setProgress = (update: (current: Progress) => Progress) => {
    if (!storageKey || !hydrated) return;
    setSaved(current => current?.key === storageKey ? { key: storageKey, progress: update(current.progress) } : current);
  };
  const toggleFavorite = (id: string) => setProgress(current => ({
    ...current,
    favorites: current.favorites.includes(id) ? current.favorites.filter(item => item !== id) : [...current.favorites, id],
  }));
  function complete(id: string) {
    setProgress(current => current.completed.includes(id) ? current : { ...current, completed: [...current.completed, id] });
  }
  function showArticle(article: Article) {
    setSelected(article);
    scroll.current?.scrollTo({ y: 0, animated: false });
  }
  function closeArticle() {
    setSelected(undefined);
    scroll.current?.scrollTo({ y: 0, animated: false });
  }
  function chip(label: string, active: boolean, onPress: () => void) {
    return <Pressable key={label} accessibilityRole="button" accessibilityState={{ selected: active }} onPress={onPress}
      style={[styles.chip, { borderColor: active ? colors.primary : colors.border, backgroundColor: active ? colors.input : colors.surface }]}>
      <Text style={{ color: active ? colors.primary : colors.text, fontWeight: active ? '700' : '500', fontSize: 13 }}>{label}</Text>
    </Pressable>;
  }
  const panel = [styles.panel, { backgroundColor: colors.surface, borderColor: colors.border }];
  const body = [styles.body, { color: colors.text }];
  const muted = [styles.caption, { color: colors.muted }];
  const heading = [styles.heading, { color: colors.text }];
  return <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }}>
    {selected ? <View style={styles.articleNav}>
      <Pressable accessibilityRole="button" accessibilityLabel="К каталогу энциклопедии" onPress={closeArticle} style={styles.navBack}>
        <Text style={{ color: colors.text, fontSize: 15, fontWeight: '700' }}>‹ Энциклопедия</Text>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel={progress.favorites.includes(selected.id) ? 'Убрать из избранного' : 'В избранное'}
        disabled={!hydrated} onPress={() => toggleFavorite(selected.id)} style={styles.navBack}>
        <Text style={{ color: colors.accent, fontSize: 22 }}>{progress.favorites.includes(selected.id) ? '★' : '☆'}</Text>
      </Pressable>
    </View> : <BackBar title="БАРНАЯ ШКОЛА" />}
    <ScrollView ref={scroll} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.page}>
      {selected ? <>
        <View style={[styles.hero, { borderColor: colors.border, backgroundColor: colors.surface }]}>
          <Text style={[styles.caption, { color: colors.accent, fontWeight: '700' }]}>{categories.find(item => item.id === selected.category)?.title}</Text>
          <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>{selected.title}</Text>
          <Text style={muted}>{selected.level} · {selected.minutes} мин чтения{progress.completed.includes(selected.id) ? ' · Прочитано ✓' : ''}</Text>
          <Text style={body}>{selected.summary}</Text>
        </View>
        {techniquePhotos[selected.id] && <View style={panel}>
          <Image
            source={techniquePhotos[selected.id].source}
            contentFit="contain"
            accessibilityLabel={techniquePhotos[selected.id].caption}
            style={{ width: '100%', aspectRatio: 1.5, borderRadius: 9, backgroundColor: colors.input }}
          />
          <Text style={muted}>{techniquePhotos[selected.id].caption} · Учебная иллюстрация, не фото утверждённой подачи.</Text>
        </View>}
        {selected.sections.map(section => <View key={section.title} style={styles.section}>
          <Text accessibilityRole="header" style={heading}>{section.title}</Text>
          <Text selectable style={body}>{section.text}</Text>
        </View>)}
        {selected.quote && <View style={[styles.quote, { borderLeftColor: colors.accent }]}>
          <Text selectable style={[body, { fontStyle: 'italic' }]}>«{selected.quote.original}»</Text>
          <Text selectable style={muted}>{selected.quote.translation}</Text>
          <Text style={muted}>{selected.source.author} · {selected.source.title}</Text>
        </View>}
        {(selected.id === 'milk-punch' || selected.id === 'infusions') && <View style={panel}>
          <Image
            source={selected.id === 'milk-punch' ? require('../../assets/encyclopedia/milk-punch.jpg') : require('../../assets/encyclopedia/infusions.jpg')}
            contentFit="contain" accessibilityLabel={selected.id === 'milk-punch' ? 'Пример фильтрации молочного панча' : 'Пример барных настоек'}
            style={{ width: '100%', aspectRatio: 1.5, borderRadius: 9, backgroundColor: colors.input }}
          />
          <Text style={muted}>{selected.id === 'milk-punch' ? 'Фильтрация и осветлённый напиток' : 'Разные виды сырья для инфузий'} · Учебная иллюстрация, не фотография нашей заготовки.</Text>
        </View>}
        <View style={styles.section}>
          <Text accessibilityRole="header" style={heading}>Применение в KETCH UP</Text>
          <Text style={muted}>Учебные примеры из ТТК, в том числе сезонных. Открываются только доступные действующие карты.</Text>
          {recipeAccess && catalog.state === 'loading' && <ActivityIndicator color={colors.primary} />}
          {recipeAccess && catalog.state === 'error' && <Pressable accessibilityRole="button" style={panel} onPress={() => setRetryCatalog(value => value + 1)}>
            <Text style={{ color: colors.error }}>Не удалось обновить каталог ТТК. Повторить</Text>
          </Pressable>}
          {selected.recipes.map(reference => {
            const matches = recipeAccess && catalog.state === 'ready' ? linkedRecipes(reference, catalog.rows) : [];
            return <View style={panel} key={reference.title}>
              <Text style={[body, { fontWeight: '700' }]}>{reference.title}</Text>
              <Text style={muted}>{reference.application}</Text>
              {!recipeAccess ? <Text style={muted}>Для перехода нужны права на ТТК.</Text> :
                catalog.state === 'ready' && matches.length === 0 ? <Text style={muted}>Нет доступной действующей ТТК — учебный пример.</Text> :
                matches.map(match => <View key={String(userId) + ':' + String(roleId) + ':' + match.id}>
                  <EncyclopediaRecipePhoto recipeId={match.id} />
                  <Pressable accessibilityRole="button"
                  accessibilityLabel={'Открыть ТТК: ' + match.name}
                  onPress={() => router.push({ pathname: '/recipes/[id]', params: { id: String(match.id) } })}
                  style={[styles.recipeLink, { borderColor: colors.border }]}>
                  <Text style={[body, { flex: 1, fontWeight: '600' }]}>Открыть ТТК: {match.name}{matches.length > 1 && match.source_sheet ? ' · ' + match.source_sheet : ''}</Text>
                  <Text style={{ color: colors.primary, fontSize: 19 }}>›</Text>
                </Pressable></View>)}
            </View>;
          })}
        </View>
        <View style={panel}>
          <Text accessibilityRole="header" style={heading}>Практика</Text>
          <Text style={body}>{selected.practice}</Text>
        </View>
        <View style={styles.section}>
          <Text accessibilityRole="header" style={heading}>Типичные ошибки</Text>
          {selected.errors.map(error => <Text style={body} key={error}>• {error}</Text>)}
        </View>
        <Pressable accessibilityRole="button" disabled={!hydrated || progress.completed.includes(selected.id)}
          onPress={() => complete(selected.id)}
          style={[styles.option, { borderColor: colors.border, backgroundColor: colors.input }]}>
          <Text style={[body, { color: progress.completed.includes(selected.id) ? colors.success : colors.primary, fontWeight: '700', textAlign: 'center' }]}>
            {progress.completed.includes(selected.id) ? '✓ Прочитано' : 'Отметить прочитанным'}
          </Text>
        </Pressable>
        {storageIssue && <Text style={muted}>Локальное сохранение прогресса может быть недоступно.</Text>}
      </> : <>
        <View style={[styles.hero, { borderColor: colors.border, backgroundColor: colors.surface }]}>
          <Text style={[styles.caption, { color: colors.accent, fontWeight: '700', letterSpacing: 1 }]}>KETCH UP</Text>
          <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>Барная энциклопедия</Text>
          <Text style={body}>Профессиональные знания на примерах наших напитков.</Text>
          <View style={[styles.progressTrack, { backgroundColor: colors.border }]}>
            <View style={[styles.progressFill, { width: `${100 * progress.completed.length / articles.length}%`, backgroundColor: colors.success }]} />
          </View>
          <Text style={muted}>Прочитано {progress.completed.length} из {articles.length} статей · на этом устройстве</Text>
          {storageIssue && <Text style={muted}>Локальное сохранение может быть недоступно.</Text>}
        </View>
        <View style={styles.chips}>
          {chip('Все статьи', mode === 'all', () => { setMode('all'); setCategory(undefined); })}
          {chip('★ Избранное', mode === 'favorites', () => { setMode('favorites'); setCategory(undefined); })}
          {chip('Библиотека', mode === 'books', () => setMode('books'))}
        </View>
        {mode === 'books' ? <EncyclopediaLibrary key={String(userId) + ':' + String(roleId)} /> : <>
          <TextInput value={query} onChangeText={setQuery} placeholder="Поиск темы или коктейля"
            accessibilityLabel="Поиск статьи" placeholderTextColor={colors.muted} returnKeyType="search"
            style={[styles.input, { backgroundColor: colors.input, borderColor: colors.border, color: colors.text }]} />
          <View style={styles.chips}>
            {chip('Все уровни', !level, () => setLevel(undefined))}
            {levels.map(item => chip(item, level === item, () => setLevel(level === item ? undefined : item)))}
          </View>
          {!query.trim() && mode === 'all' && !category && !level && <View style={styles.section}>
            <Text accessibilityRole="header" style={heading}>Разделы</Text>
            <View style={styles.grid}>
              {categories.map(item => <Pressable key={item.id} accessibilityRole="button" onPress={() => setCategory(item.id)}
                style={[styles.categoryCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                <Text style={{ fontSize: 25 }}>{item.icon}</Text>
                <Text style={[styles.categoryTitle, { color: colors.text }]}>{item.title}</Text>
                <Text style={muted}>{articles.filter(article => article.category === item.id).length} · {item.description}</Text>
              </Pressable>)}
            </View>
          </View>}
          {category && <View style={styles.chips}>
            {chip('‹ Все разделы', false, () => setCategory(undefined))}
            <Text style={[heading, { flexShrink: 1 }]}>{categories.find(item => item.id === category)?.title}</Text>
          </View>}
          <Text accessibilityRole="header" style={heading}>{mode === 'favorites' ? 'Избранные статьи' : 'Статьи'}</Text>
          {visible.map(article => <Pressable key={article.id} accessibilityRole="button" onPress={() => showArticle(article)}
            style={[styles.articleCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <View style={{ flex: 1, gap: 5 }}>
              <Text style={[muted, { color: colors.accent }]}>{article.level} · {article.minutes} мин</Text>
              <Text style={[styles.categoryTitle, { color: colors.text }]}>{article.title}</Text>
              <Text style={muted}>{article.summary}</Text>
              {progress.completed.includes(article.id) && <Text style={{ color: colors.success, fontSize: 12, fontWeight: '600' }}>✓ Прочитано</Text>}
            </View>
            <Text style={{ color: colors.accent, fontSize: 20 }}>{progress.favorites.includes(article.id) ? '★' : '›'}</Text>
          </Pressable>)}
          {!visible.length && <Text style={muted}>Нет подходящих статей. Попробуйте изменить фильтры.</Text>}
        </>}
      </>}
    </ScrollView>
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  page: { width: '100%', maxWidth: 850, alignSelf: 'center', paddingHorizontal: 16, paddingBottom: 36, gap: 15 },
  hero: { borderWidth: 1, borderRadius: 16, padding: 18, gap: 12 },
  title: { fontSize: 29, lineHeight: 35, fontWeight: '800' },
  heading: { fontSize: 19, lineHeight: 25, fontWeight: '700' },
  body: { fontSize: 15, lineHeight: 23 },
  caption: { fontSize: 13, lineHeight: 19 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, alignItems: 'center' },
  chip: { paddingHorizontal: 12, paddingVertical: 9, borderRadius: 20, borderWidth: 1, minHeight: 38, justifyContent: 'center' },
  input: { borderWidth: 1, minHeight: 46, borderRadius: 10, paddingHorizontal: 13, fontSize: 15 },
  section: { gap: 9 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 9 },
  categoryCard: { flexGrow: 1, flexBasis: '47%', minWidth: 136, borderWidth: 1, borderRadius: 12, padding: 13, gap: 7 },
  categoryTitle: { fontSize: 16, lineHeight: 21, fontWeight: '700' },
  panel: { padding: 15, borderRadius: 13, borderWidth: 1, gap: 8 },
  articleCard: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, padding: 14, borderRadius: 12 },
  quote: { borderLeftWidth: 3, paddingLeft: 12, gap: 5 },
  recipeLink: { flexDirection: 'row', paddingTop: 11, borderTopWidth: 1, alignItems: 'center', gap: 8 },
  option: { padding: 12, borderWidth: 1, borderRadius: 9 },
  articleNav: { width: '100%', maxWidth: 850, alignSelf: 'center', flexDirection: 'row', paddingHorizontal: 16, justifyContent: 'space-between', alignItems: 'center' },
  navBack: { minHeight: 44, justifyContent: 'center' },
  progressTrack: { height: 7, borderRadius: 5, overflow: 'hidden' },
  progressFill: { height: '100%', borderRadius: 5 },
});
