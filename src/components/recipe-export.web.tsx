import { useEffect, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { getThemepalette, getThemeui } from '@/components/recipe-ui';
import { useAppTheme } from '@/providers/theme';
import { buildRecipeXls, recipePdfDefinition } from '@/lib/recipe-export-files';
import { visibleRecipes } from '@/lib/recipe-model';
import { recipeSection, recipeSections } from '@/lib/recipe-sections';
import { fetchRecipes, fetchRecipeSteps, recipeError } from '@/lib/recipes';
import type { RecipeExportProps } from './recipe-export';

type ExportFormat = 'xls' | 'pdf';

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export function RecipeExport({ recipes, activeSection, includeArchive, offline }: RecipeExportProps) {
  const { mode } = useAppTheme();
  const palette = getThemepalette(mode);
  const ui = getThemeui(mode);
  const [format, setFormat] = useState<ExportFormat | null>(null);
  const [section, setSection] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const current = useRef<AbortController | null>(null);
  useEffect(() => () => {
    const request = current.current;
    current.current = null;
    request?.abort();
  }, []);

  const allowed = visibleRecipes(recipes, includeArchive);
  const sections = recipeSections(allowed);
  const chip = {
    borderWidth: 1, borderColor: palette.border, backgroundColor: palette.panel,
    paddingHorizontal: 8, paddingVertical: 6, borderRadius: 7,
  };

  function open(next: ExportFormat) {
    setSection(sections.some((item) => item.name === activeSection) ? activeSection : '');
    setError('');
    setFormat(next);
  }

  async function save() {
    if (!format || current.current) return;
    if (offline) {
      setError('Подключитесь к интернету, чтобы проверить доступ к ТТК перед выгрузкой.');
      return;
    }

    const request = new AbortController();
    current.current = request;
    const timeout = setTimeout(() => request.abort(), 90_000);
    setBusy(true);
    setError('');
    try {
      // Fetch under the current RLS permissions before exporting cached cards.
      const live = visibleRecipes(await fetchRecipes(request.signal), includeArchive);
      const cards = section ? live.filter((card) => recipeSection(card) === section) : live;
      if (!cards.length) {
        setError('В выбранном разделе нет доступных ТТК.');
        return;
      }

      const steps = await fetchRecipeSteps(cards.map((card) => card.id), request.signal);
      let blob: Blob;
      if (format === 'xls') {
        blob = new Blob([buildRecipeXls(cards, steps)], { type: 'application/vnd.ms-excel' });
      } else {
        const [{ default: pdfMake }, { default: fonts }] = await Promise.all([
          import('pdfmake/build/pdfmake'),
          import('pdfmake/build/vfs_fonts'),
        ]);
        blob = await new Promise<Blob>((resolve, reject) => {
          if (request.signal.aborted) {
            reject(new Error('Export cancelled'));
            return;
          }
          request.signal.addEventListener('abort', () => reject(new Error('Export cancelled')), { once: true });
          // pdfmake 0.2.20 exports the font files directly from vfs_fonts.
          const vfs = fonts as unknown as Record<string, string>;
          pdfMake.createPdf(recipePdfDefinition(cards, steps), {}, {
            Roboto: {
              normal: 'Roboto-Regular.ttf', bold: 'Roboto-Medium.ttf',
              italics: 'Roboto-Italic.ttf', bolditalics: 'Roboto-MediumItalic.ttf',
            },
          }, vfs).getBlob(resolve);
        });
      }
      if (request.signal.aborted) return;
      const name = (section || 'Все доступные ТТК').replace(/[<>:"/\\|?*]/g, ' ').trim().slice(0, 100);
      download(blob, 'Bar Manager - ' + name + '.' + format);
      setFormat(null);
    } catch (issue) {
      if (!request.signal.aborted) setError(recipeError(issue));
    } finally {
      clearTimeout(timeout);
      if (current.current === request) {
        current.current = null;
        if (request.signal.aborted) setError('Выгрузка прервана. Попробуйте ещё раз.');
        setBusy(false);
      }
    }
  }

  return <View style={{ flexDirection: 'row', gap: 5 }}>
    {(['xls', 'pdf'] as const).map((type) =>
      <Pressable key={type} accessibilityRole="button"
        accessibilityLabel={'Скачать ТТК в ' + type.toUpperCase()}
        disabled={!allowed.length} onPress={() => open(type)}
        style={[chip, !allowed.length && { opacity: 0.45 }]}>
        <Text style={{ color: palette.text, fontSize: 11, fontWeight: '700' }}>{type.toUpperCase()}</Text>
      </Pressable>
    )}
    <Modal visible={format !== null} transparent animationType="fade"
      onRequestClose={() => { if (!busy) setFormat(null); }}>
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 18, backgroundColor: '#0009' }}>
        <View style={{ width: '100%', maxWidth: 460, maxHeight: '85%', padding: 16, gap: 10,
          backgroundColor: palette.bg, borderRadius: 12 }} accessibilityViewIsModal>
          <Text style={ui.text}>Скачать ТТК · {format?.toUpperCase()}</Text>
          <ScrollView style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 5 }}>
            {[{ name: '', count: allowed.length }, ...sections].map((item) =>
              <Pressable key={item.name} accessibilityRole="button"
                accessibilityState={{ selected: item.name === section }}
                disabled={busy} onPress={() => setSection(item.name)}
                style={[chip, item.name === section && { borderColor: palette.red }]}>
                <Text style={{ color: palette.text }}>
                  {item.name || 'Все доступные ТТК'} · {item.count}
                </Text>
              </Pressable>
            )}
          </ScrollView>
          {!!error && <Text accessibilityRole="alert" style={{ color: palette.red }}>{error}</Text>}
          <View style={{ flexDirection: 'row', gap: 8, justifyContent: 'flex-end' }}>
            <Pressable accessibilityRole="button" disabled={busy} onPress={() => setFormat(null)} style={chip}>
              <Text style={{ color: palette.text }}>Отмена</Text>
            </Pressable>
            <Pressable accessibilityRole="button" disabled={busy} onPress={() => void save()} style={chip}>
              <Text style={{ color: palette.text }}>{busy ? 'Готовим файл…' : 'Скачать'}</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  </View>;
}
