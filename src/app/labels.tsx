import {
  calculateVariantAlcohol,
  formatAlcoholStrength,
} from '@/lib/recipe-alcohol';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as Crypto from 'expo-crypto';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  canRetryPrint,
  enqueuePrint,
  fetchPrintContext,
  fetchPrintJob,
  printStatusText,
  verifyPrintRetry,
  type PrintContext,
  type PrintLabelData,
} from '@/lib/print-api';
import { useLabelPrint } from '@/hooks/use-label-print';
import { PrintDeviceStatus } from '@/components/print-device-status';
import { Redirect, router, useFocusEffect } from 'expo-router';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useAppTheme } from '@/providers/theme';
import { StorageEditor } from '@/components/storage-editor';
import { LabelNormControls } from '@/components/label-norm-controls';
import { LabelSectionControls } from '@/components/label-section-controls';
import { useAuth } from '@/providers/auth';
import { usePermissions } from '@/lib/permissions';
import { supabase } from '@/lib/supabase';

import { fetchRecipes } from '@/lib/recipes';
import {
  visibleRecipes,
  matchesRecipe,
  type Recipe,
} from '@/lib/recipe-model';

import {
  recipeSection,
  recipeSections,
} from '@/lib/recipe-sections';

import {
  fetchStorageNorms,
} from '@/lib/storage-api';

import type { StorageNorm } from '@/lib/storage-rules';

import {
  createLabelDraft,
  toggleLabelIngredient,
  labelProductName,
  labelComposition,
  labelWasModified,
  validateLabelDraft,
  parseLabelAmount,
  type LabelDraft,
} from '@/lib/labels-rules';

import {
  parseShelfLife,
  manufacturedDateFields,
  parseManufacturedDate,
  calculateLabelExpiry,
  formatLabelDate,
  formatShelfLife,
  type ShelfLifeUnit,
} from '@/lib/labels-expiry';

import {
  LabelPreview,
} from '@/components/label-preview';

function PrintRetryButton({ onPress }: { onPress: () => void }) {
  const { colors } = useAppTheme();
  const [confirm, setConfirm] = useState(false);

  return (
    <View style={{ gap: 8 }}>
      {confirm && (
        <Text style={{ color: colors.error }}>
          Проверьте, вышли ли этикетки. Повторная отправка может напечатать дубликаты.
        </Text>
      )}
      <Pressable
        accessibilityRole="button"
        style={{ borderColor: colors.primary, borderWidth: 1, borderRadius: 8, padding: 10 }}
        onPress={() => {
          if (!confirm) {
            setConfirm(true);
            return;
          }
          setConfirm(false);
          onPress();
        }}
      >
        <Text style={{ color: colors.text, fontWeight: '700' }}>
          {confirm ? 'Подтвердить повтор печати' : 'Повторить печать'}
        </Text>
      </Pressable>
      {confirm && (
        <Pressable accessibilityRole="button" onPress={() => setConfirm(false)} style={{ padding: 10 }}>
          <Text style={{ color: colors.muted }}>Отмена</Text>
        </Pressable>
      )}
    </View>
  );
}

export default function LabelsScreen() {
  const { colors } = useAppTheme();
  const { staff, session, offline } = useAuth();
  const { ready, canRead, canManage } = usePermissions();

  const canAddNorm =
    !!staff?.isAdmin &&
    ready &&
    canManage('storage') &&
    !offline;

  const allowed =
    ready &&
    !!session &&
    !offline &&
    canRead('labels') &&
    canRead('recipes') &&
    canRead('storage');

  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [norms, setNorms] = useState<StorageNorm[]>([]);
  const [hiddenNorms, setHiddenNorms] = useState<number[]>([]);

  const visibleNorms = useMemo(
    () => norms.filter(n => !hiddenNorms.includes(n.id)),
    [norms, hiddenNorms]
  );
  const [context, setContext] = useState<PrintContext | null>(null);

  const [hiddenSections, setHiddenSections] =
    useState<string[]>([]);

  const [section, setSection] = useState('');
  const [query, setQuery] = useState('');
  const [draft, setDraft] = useState<LabelDraft | null>(null);

  const [normLinks, setNormLinks] = useState<Record<number, number>>({});
  const [linkError, setLinkError] = useState('');
  const [linkSettings, setLinkSettings] = useState(false);
  const [linkSearch, setLinkSearch] = useState('');
  const [linkNormSearch, setLinkNormSearch] = useState('');
  const [linkSelected, setLinkSelected] = useState<number[]>([]);
  const [linkOnlyMissing, setLinkOnlyMissing] = useState(false);
  const [linkSaving, setLinkSaving] = useState(false);
  const [normId, setNormId] = useState<number | null>(null);
  const [normQuery, setNormQuery] = useState('');
  const [normOpen, setNormOpen] = useState(false);
  const [normEditorOpen, setNormEditorOpen] = useState(false);

  const [manual, setManual] = useState(false);
  const [duration, setDuration] = useState('');
  const [lifeUnit, setLifeUnit] =
    useState<ShelfLifeUnit>('hours');

  const [locationId, setLocationId] = useState('');
  const [targetId, setTargetId] = useState('');
  const [blankDates, setBlankDates] = useState(false);
  const admin = !!staff?.isAdmin;
  const withoutDates = admin && blankDates;
  const [bulk, setBulk] = useState(false);
  const [bulkTargets, setBulkTargets] = useState<string[]>([]);
  const [bulkQty, setBulkQty] = useState<Record<string,string>>({});
  const [bulkYield, setBulkYield] = useState<Record<string,{amount:string;unit:string}>>({});
  const [bulkSearch, setBulkSearch] = useState('');
  const [bulkRunning, setBulkRunning] = useState(false);
  const [bulkStatus, setBulkStatus] = useState('');
  const [bulkRetryJobId, setBulkRetryJobId] = useState<string | null>(null);
  const bulkLock = useRef(false);
  const [bulkResetConfirm, setBulkResetConfirm] = useState(false);
  const userId = session?.user.id;

  useFocusEffect(useCallback(() => {
    if (!allowed || !admin || !bulk || !userId) return;
    let active = true;

    async function checkSavedBatch() {
      try {
        const raw = await AsyncStorage.getItem('barmanager:bulk:v1:' + userId);
        const batch = raw ? JSON.parse(raw) as { entries: { jobId?: string }[]; index: number } : null;
        const jobId = batch?.entries[batch.index]?.jobId;
        const job = jobId ? await fetchPrintJob(jobId) : null;
        if (active && !bulkLock.current) {
          setBulkRetryJobId(job && canRetryPrint(job.status) ? job.job_id : null);
        }
      } catch {
        // The normal batch action shows any error when the user asks to resume.
      }
    }

    void checkSavedBatch();
    return () => { active = false; };
  }, [allowed, admin, bulk, userId]));
  const [copies, setCopies] = useState(1);
  const [labelHeight, setLabelHeight] = useState<35 | 60>(60);
  const [selectedSenior, setSelectedSenior] = useState('');
  function chooseLabelHeight(value: 35 | 60) {
    setLabelHeight(value);
  }
  function chooseRestaurant(id: string, height: number) {
    setLocationId(id);
    if (!targetId) setTargetId(id);
    setLabelHeight(height === 35 ? 35 : 60);
    setSelectedSenior('');
  }
  const [madeFields, setMadeFields] = useState(
    () => manufacturedDateFields(new Date())
  );

  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const madeAt = parseManufacturedDate(
    withoutDates ? manufacturedDateFields(new Date()).date : madeFields.date,
    withoutDates ? manufacturedDateFields(new Date()).time : madeFields.time
  );

  const print = useLabelPrint(
    allowed ? session?.user.id ?? null : null
  );

  const [printContext, setPrintContext] =
    useState<PrintContext | null>(null);

  const [printerLoading, setPrinterLoading] = useState(false);
  const [printerError, setPrinterError] = useState('');

  const refreshPrinter = useCallback(async () => {
    setPrinterLoading(true);
    setPrinterError('');

    try {
      setPrintContext(await fetchPrintContext());
    } catch (e) {
      setPrintContext(null);
      setPrinterError(
        e instanceof Error ? e.message : 'Нет связи с сервером.'
      );
    } finally {
      setPrinterLoading(false);
    }
  }, []);

  useFocusEffect(useCallback(() => {
    if (!allowed) return;

    void refreshPrinter();

    const timer = setInterval(() => {
      void refreshPrinter();
    }, 15000);

    return () => clearInterval(timer);
  }, [allowed, refreshPrinter]));

  const refreshJob = print.refresh;

  useFocusEffect(useCallback(() => {
    if (!allowed || !print.job) return;

    if (!['queued', 'processing'].includes(print.job.status)) {
      return;
    }

    const timer = setInterval(() => {
      void refreshJob();
    }, 2000);

    return () => clearInterval(timer);
  }, [allowed, print.job?.status, refreshJob]));

  const printer = printContext?.locations.find(
    l => l.id === locationId
  );

  const printerReady =
    !!printer?.device_id &&
    !!printer.online &&
    !printerError;

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useFocusEffect(useCallback(() => {
    if (!allowed) return;

    const controller = new AbortController();
    let alive = true;

    setLoading(true);
    setError('');
    setRecipes([]);
    setHiddenSections([]);
    setSection('');
    setQuery('');
    setNorms([]);
    setHiddenNorms([]);
    setContext(null);
    setDraft(null);
    setNormId(null);
    setLocationId('');
    setTargetId('');
    setBlankDates(false);

    const timer = setTimeout(
      () => controller.abort(), 60000
    );

    Promise.all([
      fetchRecipes(controller.signal),
      fetchStorageNorms(supabase, controller.signal),
      fetchPrintContext(),
      supabase.from('recipe_label_storage_links').select('recipe_id,norm_id'),
      supabase
        .from('label_hidden_sections')
        .select('section_name')
        .abortSignal(controller.signal),
      supabase
        .from('label_hidden_storage_norms')
        .select('norm_id')
        .abortSignal(controller.signal),
    ]).then(([all, storage, ctx, links, visibility, normVisibility]) => {
      if (!alive) return;
      if (links.error) throw links.error;
      setNormLinks(Object.fromEntries((links.data ?? []).map(row => [row.recipe_id, row.norm_id])));
      if (visibility.error) throw visibility.error;
      if (normVisibility.error) throw normVisibility.error;

      setHiddenNorms(
        (normVisibility.data ?? []).map(row => row.norm_id)
      );

      setHiddenSections(
        (visibility.data ?? []).map(row => row.section_name)
      );

      setRecipes(
        visibleRecipes(all, !!staff?.isAdmin)
          .filter(r => !r.admin_only && !r.archived_at)
      );

      setNorms(storage);
      setContext(ctx);

      const assignedLocation = ctx.locations.find(
        l => l.id === ctx.locationId
      );

      setLocationId(
        assignedLocation?.id ||
        (ctx.canChooseRestaurant && ctx.locations.length === 1
          ? ctx.locations[0].id
          : '')
      );
      setLabelHeight(assignedLocation?.height_mm === 35 ? 35 : 60);
      setSelectedSenior('');
    }).catch(e => {
      if (alive) {
        setError(
          e?.message || 'Не удалось загрузить данные.'
        );
      }
    }).finally(() => {
      clearTimeout(timer);
      if (alive) setLoading(false);
    });

    return () => {
      alive = false;
      clearTimeout(timer);
      controller.abort();
    };
  }, [
    allowed,
    session?.user.id,
    staff?.roleId,
    staff?.isAdmin,
  ]));

  const allSections = useMemo(
    () => recipeSections(recipes),
    [recipes]
  );

  const sections = useMemo(
    () => allSections.filter(
      s => !hiddenSections.includes(s.name)
    ),
    [allSections, hiddenSections]
  );

  const shown = useMemo(
    () => recipes.filter(r =>
      recipeSection(r) === section &&
      !hiddenSections.includes(recipeSection(r)) &&
      matchesRecipe(r, query)
    ),
    [recipes, section, query, hiddenSections]
  );

  const recipe = recipes.find(
    r => r.id === draft?.recipeId &&
      !hiddenSections.includes(recipeSection(r))
  );

  const variant = recipe?.variants.find(
    v => v.id === draft?.variantId
  );

  const alcoholic = !!variant?.items.some(
    item => (item.ingredient?.alcohol?.abv ?? 0) > 0
  );

  const calculatedAlcohol = variant && alcoholic
    ? calculateVariantAlcohol(variant)
    : null;

  const alcoholStrength = calculatedAlcohol !== null
    ? formatAlcoholStrength(calculatedAlcohol)
    : undefined;

  const isPrep = !!recipe && (recipe.recipe_type === 'prep' || /^пф(?:\s|[.\-]|$)/i.test(recipe.name?.trim() || '') || /полуфабрикат|заготовк/i.test(recipeSection(recipe)));
  const alcoholValidation = alcoholic && isPrep
    ? draft?.excludedItemIds.length
      ? 'Восстановите состав алкогольной заготовки.'
      : calculatedAlcohol === null
        ? 'Уточните выход партии и крепость ингредиентов в ТТК.'
        : null
    : null;

  const modified = !!(
    variant && draft &&
    labelWasModified(variant, draft)
  );

  const name = recipe && variant && draft
    ? labelProductName(recipe, variant, draft)
    : '';

  const norm = visibleNorms.find(n => n.id === normId);
  const approvedLife = parseShelfLife(
    norm?.shelf_life ?? null
  );

  const manualAmount = parseLabelAmount(duration);

  const life = manual
    ? manualAmount === null
      ? null
      : { amount: manualAmount, unit: lifeUnit }
    : approvedLife;

  const expiry = life && madeAt
    ? calculateLabelExpiry(madeAt, life)
    : null;

  const approvedExpiry = approvedLife && madeAt
    ? calculateLabelExpiry(madeAt, approvedLife)
    : null;

  const exceedsNorm = !!(
    expiry && approvedExpiry &&
    expiry.getTime() > approvedExpiry.getTime()
  );

  const location = (printContext ?? context)?.locations.find(
    l => l.id === (admin ? targetId || locationId : locationId)
  );

  const metadata = session?.user.user_metadata;

  const ownEmployee =
    String(metadata?.full_name || '').trim() ||
    [
      metadata?.first_name,
      metadata?.last_name,
    ].filter(Boolean).join(' ').trim();

  const crossRestaurant = !!location && (admin || location.id !== (printContext ?? context)?.locationId);
  const seniorNames = location?.senior_names ?? [];
  const employee = crossRestaurant
    ? seniorNames.length === 1 ? seniorNames[0] : seniorNames.includes(selectedSenior) ? selectedSenior : ''
    : ownEmployee;

  const composition = variant && draft
    ? labelComposition(variant, draft)
    : '';

  const yieldText = draft
    ? `${draft.yieldAmount} ${draft.yieldUnit}`.trim()
    : '';

  function resetNorm() {
    setNormId(null);
    setManual(false);
    setDuration('');
    setNormQuery('');
    setNormOpen(false);
  }

  function selectRecipe(r: Recipe) {
    if (!r.variants.length) return;

    setDraft(createLabelDraft(r, r.variants[0]));
    setMadeFields(manufacturedDateFields(new Date()));
    resetNorm();
    const linked = normLinks[r.id];
    if (visibleNorms.some(n => n.id === linked)) setNormId(linked);
  }

  function updateDraft(next: LabelDraft) {
    setDraft(next);
    resetNorm();
    const linked = normLinks[next.recipeId];
    if (visibleNorms.some(n => n.id === linked)) setNormId(linked);
  }

  const validation = !draft || !variant
    ? 'Выберите позицию ТТК.'
    : validateLabelDraft(variant, draft) ||
      alcoholValidation ||
      (!norm ? 'Выберите норму хранения.' : null) ||
      (!madeAt
        ? 'Укажите корректную дату и время изготовления.'
        : null) ||
      (!approvedExpiry
        ? 'Уточните утверждённый срок хранения.'
        : null) ||
      (!expiry ? 'Укажите корректный срок.' : null) ||
      (exceedsNorm
        ? 'Срок превышает утверждённую норму.'
        : null) ||
      (!norm?.temperature?.trim()
        ? 'Не указана температура хранения.'
        : null) ||
      (!norm?.storage_conditions?.trim()
        ? 'Не указаны условия хранения.'
        : null) ||
      (!location
        ? context?.canChooseRestaurant
          ? 'Выберите ресторан.'
          : 'За сотрудником не закреплён ресторан.'
        : null) ||
      (!employee ? (crossRestaurant ? 'Выберите старшего бармена ресторана.' : 'Заполните имя в профиле.') : null);

  const bulkRows = recipes.filter(r => !hiddenSections.includes(recipeSection(r)) && !!normLinks[r.id]).flatMap(r => r.variants.map(v => ({ r, v, key: r.id + ':' + v.id })));
  const bulkTotal = bulkRows.reduce((sum,row) => sum + bulkTargets.reduce((n,id) => n + (Number(bulkQty[row.key + ':' + id]) || 0),0),0);
  function bulkDraft(row: (typeof bulkRows)[number]) {
    const d = createLabelDraft(row.r,row.v);
    const override = bulkYield[row.key];
    return override ? {...d,yieldAmount:override.amount,yieldUnit:override.unit} : d;
  }
  function bulkRowError(row: (typeof bulkRows)[number]) {
    const n = visibleNorms.find(n => n.id === normLinks[row.r.id]);
    const err = validateLabelDraft(row.v, bulkDraft(row));
    if (err) return String(err);
    if (!n) return 'Не привязана доступная норма хранения';
    if (!n.temperature?.trim()) return 'Не указана температура хранения';
    if (!n.storage_conditions?.trim()) return 'Не указаны условия хранения';
    if (!parseShelfLife(n.shelf_life)) return 'Некорректный срок хранения: ' + (n.shelf_life || 'не указан');
    const alc = row.v.items.some(i => (i.ingredient?.alcohol?.abv ?? 0) > 0);
    const prep = row.r.recipe_type === 'prep' || /^пф/i.test(row.r.name || '') || /полуфабрикат|заготовк/i.test(recipeSection(row.r));
    if (alc && prep && calculateVariantAlcohol(row.v) === null) return 'Не удалось рассчитать крепость';
    return '';
  }
  const bulkInvalid = bulkRows.filter(row => bulkTargets.some(id => Number(bulkQty[row.key+':'+id]) > 0) && !!bulkRowError(row));
  async function resetStoppedBulk() {
    if (!admin || !session || bulkLock.current) return;
    bulkLock.current = true;
    setBulkRunning(true);
    setBulkResetConfirm(false);
    const key = 'barmanager:bulk:v1:' + session.user.id;
    try {
      const raw = await AsyncStorage.getItem(key);
      if (raw) {
        const batch = JSON.parse(raw) as { entries: { jobId?: string }[]; index: number };
        const entry = batch.entries[batch.index];
        if (entry) {
          if (!entry.jobId) throw new Error('Отправка не подтверждена. Сначала проверьте исходное задание.');
          const job = await fetchPrintJob(entry.jobId);
          if (!['submitted', 'failed', 'expired', 'uncertain', 'cancelled'].includes(job.status)) {
            throw new Error('Задание ещё активно. Сброс пока невозможен.');
          }
        }
        await AsyncStorage.removeItem(key);
      }
      setBulkRetryJobId(null);
      setBulkStatus('Предыдущая партия сброшена. Проверьте уже напечатанные этикетки перед новой печатью.');
    } catch (e) {
      setBulkStatus(e instanceof Error ? e.message : 'Не удалось сбросить партию');
    } finally {
      bulkLock.current = false;
      setBulkRunning(false);
    }
  }
  async function runBulk(retryJobId?: string) {
    if (!admin || !session || bulkLock.current || print.pending || print.busy || (!retryJobId && !printerReady)) return;
    bulkLock.current = true;
    setBulkRunning(true);
    setBulkStatus('');
    const key = 'barmanager:bulk:v1:' + session.user.id;
    type Entry = { id: string; printer: string; label: PrintLabelData; copies: number; jobId?: string };
    type Batch = { entries: Entry[]; index: number };
    try {
      const raw = await AsyncStorage.getItem(key);
      let batch: Batch;
      if (raw) batch = JSON.parse(raw) as Batch;
      else {
        if (retryJobId) throw new Error('Сохранённая партия больше недоступна.');
        const entries: Entry[] = [];
        const date = madeAt;
        if (!date) throw new Error('Укажите дату изготовления');
        for (const id of bulkTargets) {
          const dest = (printContext ?? context)?.locations.find(l => l.id === id);
          for (const row of bulkRows) {
            const count = Number(bulkQty[row.key + ':' + id] || 0);
            if (!count) continue;
            if (!Number.isInteger(count) || count < 1 || count > 99) throw new Error('Количество от 1 до 99');
            if (!dest || dest.senior_names?.length !== 1) throw new Error('Уточните старшего бармена: ' + (dest?.name || id));
            const n = visibleNorms.find(n => n.id === normLinks[row.r.id]);
            const life = parseShelfLife(n?.shelf_life ?? null);
            const d = bulkDraft(row);
            const err = validateLabelDraft(row.v,d);
            const alc = row.v.items.some(i => (i.ingredient?.alcohol?.abv ?? 0) > 0);
            const prep = row.r.recipe_type === 'prep' || /^пф/i.test(row.r.name || '') || /полуфабрикат|заготовк/i.test(recipeSection(row.r));
            const strength = alc && prep ? calculateVariantAlcohol(row.v) : null;
            if (err || !n?.temperature?.trim() || !n?.storage_conditions?.trim() || !life || (alc && prep && strength === null)) throw new Error((row.r.name || '') + ': ' + bulkRowError(row));
            const expiry = calculateLabelExpiry(date,life);
            if (!expiry) throw new Error('Некорректный срок хранения');
            entries.push({ id: Crypto.randomUUID(), printer: locationId, copies: count, label: { targetLocationId: id, widthMm: 58, heightMm: labelHeight, name: labelProductName(row.r,row.v,d), composition: labelComposition(row.v,d), yieldText: String(d.yieldAmount) + ' ' + d.yieldUnit, alcoholStrength: strength === null ? undefined : formatAlcoholStrength(strength), temperature: n.temperature, conditions: n.storage_conditions, shelfLife: formatShelfLife(life), manufacturedAt: withoutDates ? '_______________' : formatLabelDate(date), expiresAt: withoutDates ? '_______________' : formatLabelDate(expiry), restaurant: dest.name, employee: dest.senior_names[0] } });
          }
        }
        if (!entries.length) throw new Error('Укажите количество');
        batch = { entries, index: 0 };
        await AsyncStorage.setItem(key,JSON.stringify(batch));
      }
      if (retryJobId) {
        const stopped = batch.entries[batch.index];
        if (stopped?.jobId !== retryJobId) throw new Error('Партия изменилась. Проверьте текущее задание.');
        await verifyPrintRetry(retryJobId);
        batch.entries[batch.index] = { ...stopped, id: retryJobId, jobId: undefined };
        await AsyncStorage.setItem(key, JSON.stringify(batch));
      }
      setBulkRetryJobId(null);
      while (batch.index < batch.entries.length) {
        const e = batch.entries[batch.index];
        setBulkStatus('Задание ' + (batch.index + 1) + ' из ' + batch.entries.length + ': ' + e.label.restaurant + ' · ' + e.label.name);
        let job = e.jobId ? await fetchPrintJob(e.jobId) : await enqueuePrint(e.id,e.printer,e.label,e.copies);
        e.jobId = job.job_id;
        await AsyncStorage.setItem(key,JSON.stringify(batch));
        while (job.status === 'queued' || job.status === 'processing') {
          await new Promise(resolve => setTimeout(resolve,2000));
          job = await fetchPrintJob(e.jobId);
        }
        if (job.status !== 'submitted') {
          if (canRetryPrint(job.status)) setBulkRetryJobId(job.job_id);
          throw new Error('Остановлено: ' + (job.error_message || printStatusText(job.status)));
        }
        batch.index++;
        await AsyncStorage.setItem(key,JSON.stringify(batch));
      }
      await AsyncStorage.removeItem(key);
      setBulkQty({});
      setBulkStatus('Все задания переданы Windows.');
    } catch (e) { setBulkStatus(e instanceof Error ? e.message : 'Ошибка массовой печати'); }
    finally { bulkLock.current = false; setBulkRunning(false); }
  }

  const panel = {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    gap: 10,
  };

  const inputStyle = {
    color: colors.text,
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 9,
    padding: 12,
    minHeight: 44,
  };

  const heading = {
    color: colors.text,
    fontSize: 16,
    fontWeight: '700' as const,
  };

  function chip(
    label: string,
    selected: boolean,
    onPress: () => void,
    key: string | number = label,
  ) {
    return (
      <Pressable
        key={key}
        accessibilityRole="button"
        accessibilityState={{ selected }}
        onPress={onPress}
        style={{
          padding: 10,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: selected
            ? colors.primary
            : colors.border,
          backgroundColor: selected
            ? colors.primary
            : colors.surface,
        }}
      >
        <Text style={{
          color: selected
            ? colors.onPrimary
            : colors.text,
        }}>
          {label}
        </Text>
      </Pressable>
    );
  }

  if (!ready) {
    return <ActivityIndicator />;
  }

  if (!allowed) {
    return <Redirect href="/home" />;
  }

  return (
    <SafeAreaView style={{
      flex: 1,
      backgroundColor: colors.background,
    }}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          padding: 16,
          gap: 16,
          width: '100%',
          maxWidth: bulk ? 1400 : 720,
          alignSelf: 'center',
        }}
      >
        <Pressable onPress={() => router.replace('/home')}>
          <Text style={{
            color: colors.primary,
            fontWeight: '900',
            fontSize: 23,
            textAlign: 'center',
          }}>
            KETCH UP
          </Text>
        </Pressable>

        <Text style={{
          ...heading,
          fontSize: 26,
        }}>
          Маркировка
        </Text>

        <Text style={{ color: colors.muted }}>
          Создание этикеток · 58 × {labelHeight} мм
        </Text>

        {admin && !loading && !error && (
          <View style={panel}>
            {chip('Настройки маркировки · Привязка норм хранения', linkSettings, () => setLinkSettings(v => !v))}
            {linkSettings && <>
              <Text style={heading}>Привязка норм хранения</Text>
              <Text style={{ color: colors.text }}>Сопоставлено: {recipes.filter(r => normLinks[r.id]).length} из {recipes.length}</Text>
              <TextInput value={linkSearch} onChangeText={setLinkSearch} placeholder="Поиск ТТК" placeholderTextColor={colors.muted} style={{ color: colors.text, padding: 10, borderWidth: 1, borderColor: colors.muted }} />
              {chip('Только без привязки', linkOnlyMissing, () => setLinkOnlyMissing(v => !v))}
              {recipes.filter(r => (!linkOnlyMissing || !normLinks[r.id]) && (r.name || '').toLowerCase().includes(linkSearch.toLowerCase())).map(r => (
                <View key={r.id} style={{ gap: 4 }}>
                  {chip((linkSelected.includes(r.id) ? '☑ ' : '☐ ') + (r.name || 'Без названия'), linkSelected.includes(r.id), () => setLinkSelected(prev => prev.includes(r.id) ? prev.filter(id => id !== r.id) : [...prev, r.id]))}
                  <Text style={{ color: colors.muted }}>{norms.find(n => n.id === normLinks[r.id])?.product_name || 'Не привязана'}</Text>
                </View>
              ))}
              <Text style={heading}>Выбрано ТТК: {linkSelected.length}</Text>
              {chip('Снять выбор', false, () => setLinkSelected([]))}
              <TextInput value={linkNormSearch} onChangeText={setLinkNormSearch} placeholder="Поиск нормы хранения" placeholderTextColor={colors.muted} style={{ color: colors.text, padding: 10, borderWidth: 1, borderColor: colors.muted }} />
              {visibleNorms.filter(n => (n.product_name || '').toLowerCase().includes(linkNormSearch.toLowerCase())).map(n => (
                <View key={n.id}>
                  {chip(n.product_name || 'Без названия', false, () => {
                    if (linkSaving || !linkSelected.length) return;
                    setLinkSaving(true);
                    setLinkError('');
                    void (async () => {
                      try {
                        const { error } = await supabase.from('recipe_label_storage_links').upsert(linkSelected.map(id => ({ recipe_id: id, norm_id: n.id })));
                        if (error) throw error;
                        setNormLinks(prev => ({ ...prev, ...Object.fromEntries(linkSelected.map(id => [id, n.id])) }));
                        setLinkSelected([]);
                      } catch (e) { setLinkError(e instanceof Error ? e.message : 'Не удалось сохранить привязку'); }
                      finally { setLinkSaving(false); }
                    })();
                  })}
                  <Text style={{ color: colors.muted }}>{n.temperature} · {n.shelf_life} · {n.storage_conditions}</Text>
                </View>
              ))}
              {!!linkError && <Text style={{ color: colors.error }}>{linkError}</Text>}
              {linkSaving && <ActivityIndicator />}
            </>}
          </View>
        )}
        {admin && !loading && !error && <View style={panel}>
          {chip('Массовая печать', bulk, () => { if (!bulkRunning && !print.pending) setBulk(v => !v); })}
          {bulk && <>
            <Text style={heading}>Принтер</Text>
            {context?.locations.map(l => chip(l.name,l.id === locationId,() => { if (!bulkRunning) chooseRestaurant(l.id,l.height_mm); },'bulk-printer-'+l.id))}
            <Text style={heading}>Формат</Text>
            {chip('58 × 35',labelHeight === 35,() => { if (!bulkRunning) setLabelHeight(35); })}
            {chip('58 × 60',labelHeight === 60,() => { if (!bulkRunning) setLabelHeight(60); })}
            <Text style={heading}>Рестораны назначения</Text>
            {chip('Выбрать все / снять все',false,() => { if (!bulkRunning) setBulkTargets(prev => prev.length === context?.locations.length ? [] : (context?.locations ?? []).map(l => l.id)); })}
            {context?.locations.map(l => chip((bulkTargets.includes(l.id) ? '☑ ' : '☐ ') + l.name,bulkTargets.includes(l.id),() => { if (!bulkRunning) setBulkTargets(prev => prev.includes(l.id) ? prev.filter(id => id !== l.id) : [...prev,l.id]); },'bulk-target-'+l.id))}
            {chip('Без дат для всех',withoutDates,() => { if (!bulkRunning) setBlankDates(v => !v); })}
            {!withoutDates && <View style={{gap: 6}}>
              <Text style={heading}>Дата и время изготовления</Text>
              <TextInput style={inputStyle} value={madeFields.date} editable={!bulkRunning} onChangeText={date => setMadeFields(prev => ({...prev,date}))}/>
              <TextInput style={inputStyle} value={madeFields.time} editable={!bulkRunning} onChangeText={time => setMadeFields(prev => ({...prev,time}))}/>
            </View>}
            <TextInput style={inputStyle} placeholder="Поиск позиции" placeholderTextColor={colors.muted} value={bulkSearch} onChangeText={setBulkSearch}/>
            <ScrollView horizontal>
              <View style={{gap: 6}}>
                <View style={{flexDirection:'row',gap: 6}}>
                  <Text style={{...heading,width: 180}}>ТТК</Text>
                  <Text style={{...heading,width:170}}>Выход порции</Text>
                  {bulkTargets.map(id => <Text key={id} style={{...heading,width: 85}}>{context?.locations.find(l => l.id === id)?.name}</Text>)}
                </View>
                {bulkRows.filter(row => matchesRecipe(row.r,bulkSearch)).map(row => <View key={row.key} style={{flexDirection:'row',gap:6,alignItems:'center'}}>
                  <View style={{width:180}}>
                    <Text style={{color:bulkInvalid.includes(row) ? colors.error : colors.text}}>{row.r.name}{row.r.variants.length > 1 ? ' · ' + row.v.name : ''}</Text>
                    {bulkInvalid.includes(row) && <Text style={{color:colors.error,fontSize:12}}>{bulkRowError(row)}</Text>}
                  </View>
                  <View style={{width:170,flexDirection:'row',gap:4}}>
                    <TextInput style={{...inputStyle,flex:1,minWidth:70}} keyboardType="decimal-pad" editable={!bulkRunning} placeholder="Выход" placeholderTextColor={colors.muted} value={bulkDraft(row).yieldAmount} onChangeText={amount => {setBulkStatus('');setBulkYield(prev => ({...prev,[row.key]:{amount,unit:bulkDraft(row).yieldUnit}}));}}/>
                    <TextInput style={{...inputStyle,width:65}} editable={!bulkRunning} placeholder="мл / г" placeholderTextColor={colors.muted} value={bulkDraft(row).yieldUnit} onChangeText={unit => {setBulkStatus('');setBulkYield(prev => ({...prev,[row.key]:{amount:bulkDraft(row).yieldAmount,unit}}));}}/>
                  </View>
                  {bulkTargets.map(id => <TextInput key={id} style={{...inputStyle,width:85,borderColor:bulkInvalid.includes(row) && Number(bulkQty[row.key+':'+id]) > 0 ? colors.error : colors.border}} keyboardType="number-pad" editable={!bulkRunning} placeholder="0" placeholderTextColor={colors.muted} value={bulkQty[row.key+':'+id] || ''} onChangeText={v => { if (/^\d{0,2}$/.test(v)) { setBulkStatus(''); setBulkQty(prev => ({...prev,[row.key+':'+id]:v})); } }}/>)}
                </View>)}
              </View>
            </ScrollView>
            <Text style={heading}>Всего: {bulkTotal} шт.</Text>

            <Text style={{color:colors.muted}}>Только ТТК с привязанными нормами. При ошибке партия останавливается.</Text>
          </>}
        </View>}
        {!bulk && !loading && !error && (
          <View style={panel}>
            <Text style={heading}>Где печатаем</Text>
            <Text style={{ color: colors.text }}>{context?.locations.find(l => l.id === locationId)?.name || 'Не выбран'}</Text>
            {context?.canChooseRestaurant && context.locations.map(l => chip(
              l.name, l.id === locationId,
              () => { if (!print.pending && !print.busy) chooseRestaurant(l.id, l.height_mm); }, l.id
            ))}
            {admin && <>
              <Text style={heading}>Для какого ресторана</Text>
              {context?.locations.map(l => chip(l.name, l.id === (targetId || locationId), () => { if (!print.pending && !print.busy) { setTargetId(l.id); setSelectedSenior(''); } }, `target-${l.id}`))}
              {chip(withoutDates ? '☑ Печать без дат' : '☐ Печать без дат', withoutDates, () => { if (!print.pending && !print.busy) setBlankDates(v => !v); })}
              {withoutDates && <Text style={{ color: colors.muted }}>Заполните обе даты вручную перед использованием.</Text>}
            </>}
            {crossRestaurant && seniorNames.length > 1 && seniorNames.map(n => chip(n, n === selectedSenior, () => setSelectedSenior(n)))}
            {crossRestaurant && !seniorNames.length && <Text style={{ color: colors.error }}>Старший бармен не назначен или не указано ФИО.</Text>}
            <Text style={{ color: colors.text }}>Сотрудник: {employee || 'Не указан'}</Text>
          </View>
        )}
        {!bulk && <View style={panel}>
          <Text style={heading}>Размер этикетки</Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {([60, 35] as const).map(h => chip(`58 × ${h} мм`, labelHeight === h, () => chooseLabelHeight(h)))}
          </View>
        </View>}

        {loading && <ActivityIndicator />}

        {!!error && (
          <Text style={{ color: colors.error }}>
            {error}
          </Text>
        )}

        {print.restoring && allowed && (
          <Text style={{ color: colors.muted }}>
            Восстановление заданий печати…
          </Text>
        )}

        {!print.pending && !!print.error && (
          <Text style={{ color: colors.error }}>
            {print.error}
          </Text>
        )}

        {!print.pending &&
          print.job?.status === 'submitted' && (
            <View style={panel}>
              <Text style={{ color: colors.text }}>
                Задание передано принтеру.
              </Text>
              <Text style={{ color: colors.muted }}>
                Проверьте выход этикеток.
                Можно отправить следующее задание.
              </Text>
            </View>
          )}

        {print.pending && (
          <View style={panel}>
            <Text style={heading}>Задание печати</Text>

            <Text style={{ color: colors.text }}>
              {print.job
                ? printStatusText(print.job.status)
                : 'Отправка не подтверждена. Проверьте исходное задание.'}
            </Text>

            {!!print.error && (
              <Text style={{ color: colors.error }}>
                {print.error}
              </Text>
            )}

            {!!print.job?.error_message && (
              <Text style={{ color: colors.error }}>
                {print.job.error_message}
              </Text>
            )}

            {print.job?.status === 'submitted' && (
              <Text style={{ color: colors.muted }}>
                Задание принято Windows.
                Проверьте выход этикеток.
              </Text>
            )}

            {print.job?.status === 'uncertain' && (
              <Text style={{ color: colors.error }}>
                Проверьте принтер перед повторной печатью.
              </Text>
            )}

            {chip(
              print.busy ? 'Проверка…' : (print.job ? 'Проверить задание' : 'Повторить исходную отправку'),
              false,
              () => void print.refresh()
            )}

            {admin && !print.busy && print.job && canRetryPrint(print.job.status) && (
              <PrintRetryButton key={print.job.job_id} onPress={() => void print.refresh(print.job?.job_id)} />
            )}

            {print.job &&
              !['queued', 'processing'].includes(print.job.status) &&
              chip('Завершить задание', false, () => {
                void print.reset();
              })}
          </View>
        )}

        {!loading && !error && <>
          <PrintDeviceStatus
            location={printer}
            loading={printerLoading}
            error={printerError}
            onRefresh={() => void refreshPrinter()}
          />

          {!bulk && <>
          <Text style={heading}>1. Раздел ТТК</Text>

          <LabelSectionControls
            sections={allSections}
            hidden={hiddenSections}
            onChanged={next => {
              setHiddenSections(next);

              if (next.includes(section)) {
                setSection('');
                setQuery('');
                setDraft(null);
                resetNorm();
              }
            }}
          />

          {!sections.length && (
            <Text style={{ color: colors.muted }}>
              Нет доступных разделов для маркировки.
            </Text>
          )}

          <View style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            gap: 8,
          }}>
            {sections.map(s => chip(
              s.name,
              section === s.name,
              () => {
                setSection(s.name);
                setQuery('');
                setDraft(null);
                resetNorm();
              }
            ))}
          </View>

          {!!section && (
            <View style={panel}>
              <Text style={heading}>2. Позиция</Text>

              <TextInput
                value={query}
                onChangeText={setQuery}
                placeholder="Поиск позиции"
                placeholderTextColor={colors.muted}
                style={inputStyle}
              />

              {recipe && (
                <Text style={{
                  color: colors.primary,
                  fontWeight: '700',
                }}>
                  Выбрано: {recipe.name}
                </Text>
              )}

              {shown.slice(0, 40).map(r => chip(
                r.name || 'Без названия',
                r.id === draft?.recipeId,
                () => selectRecipe(r),
                r.id
              ))}

              {shown.length > 40 && (
                <Text style={{ color: colors.muted }}>
                  Уточните поиск для остальных позиций.
                </Text>
              )}
            </View>
          )}

          {recipe && variant && draft && <>
            {recipe.variants.length > 1 && (
              <View style={panel}>
                <Text style={heading}>Вариант ТТК</Text>
                {recipe.variants.map(v => chip(
                  v.name,
                  v.id === variant.id,
                  () => updateDraft(
                    createLabelDraft(recipe, v)
                  ),
                  v.id
                ))}
              </View>
            )}

            <View style={panel}>
              <Text style={heading}>3. Состав</Text>

              {variant.items.map(item => {
                const checked =
                  !draft.excludedItemIds.includes(item.id);

                return (
                  <Pressable
                    key={item.id}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked }}
                    onPress={() => updateDraft(
                      toggleLabelIngredient(draft, item.id)
                    )}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 12,
                      paddingVertical: 9,
                    }}
                  >
                    <Text style={{
                      color: checked
                        ? colors.primary
                        : colors.muted,
                      fontSize: 23,
                    }}>
                      {checked ? '☑' : '☐'}
                    </Text>

                    <Text style={{
                      flex: 1,
                      color: checked
                        ? colors.text
                        : colors.muted,
                      textDecorationLine: checked
                        ? 'none'
                        : 'line-through',
                    }}>
                      {item.ingredient?.name || 'Без названия'}
                    </Text>
                  </Pressable>
                );
              })}

              <Text style={heading}>
                Выход одной порции
              </Text>

              <TextInput
                value={draft.yieldAmount}
                keyboardType="decimal-pad"
                placeholder="Количество"
                placeholderTextColor={colors.muted}
                onChangeText={value => updateDraft({
                  ...draft,
                  yieldAmount: value,
                })}
                style={inputStyle}
              />

              <View style={{
                flexDirection: 'row',
                flexWrap: 'wrap',
                gap: 8,
              }}>
                {Array.from(new Set([
                  'мл', 'л', 'г', 'кг', 'шт.',
                  draft.yieldUnit,
                ].filter(Boolean))).map(unit => chip(
                  unit,
                  draft.yieldUnit === unit,
                  () => updateDraft({
                    ...draft,
                    yieldUnit: unit,
                  })
                ))}
              </View>

              {modified && (
                <Text style={{
                  color: colors.primary,
                  fontWeight: '700',
                }}>
                  Этикетка: {name}
                </Text>
              )}

              {chip(
                'Сбросить изменения',
                false,
                () => updateDraft(
                  createLabelDraft(recipe, variant)
                )
              )}
            </View>

            <View style={panel}>
              <Text style={heading}>4. Нормы хранения</Text>

              <LabelNormControls
                norms={norms}
                hidden={hiddenNorms}
                onChanged={next => {
                  setHiddenNorms(next);
                  if (normId !== null && next.includes(normId)) {
                    resetNorm();
                  }
                }}
              />

              <Text style={{ color: colors.muted }}>
                Доступно норм: {visibleNorms.length}
              </Text>

              {!visibleNorms.length && (
                <Text style={{ color: colors.muted }}>
                  Нет доступных норм для маркировки.
                </Text>
              )}

              {canAddNorm && chip(
                '+ Добавить норму хранения',
                false,
                () => setNormEditorOpen(true)
              )}

              {chip(
                norm?.product_name || 'Выбрать норму',
                !!norm,
                () => setNormOpen(!normOpen)
              )}

              {normOpen && <>
                <TextInput
                  value={normQuery}
                  onChangeText={setNormQuery}
                  placeholder="Поиск нормы"
                  placeholderTextColor={colors.muted}
                  style={inputStyle}
                />

                {visibleNorms.filter(n =>
                  (n.product_name || '')
                    .toLowerCase()
                    .includes(normQuery.toLowerCase())
                ).slice(0, 40).map(n => chip(
                  `${n.product_name} · ${n.shelf_life || '—'}`,
                  n.id === normId,
                  () => {
                    setNormId(n.id);
                    setNormOpen(false);
                    setManual(false);
                    setDuration('');
                  },
                  n.id
                ))}
              </>}

              {norm && <>
                <Text style={{ color: colors.text }}>
                  Температура: {norm.temperature || '—'}
                </Text>
                <Text style={{ color: colors.text }}>
                  Хранение: {norm.storage_conditions || '—'}
                </Text>
                <Text style={{ color: colors.text }}>
                  Срок: {norm.shelf_life || '—'}
                </Text>
              </>}

              <View style={{
                flexDirection: 'row',
                flexWrap: 'wrap',
                gap: 8,
              }}>
                {chip(
                  'По норме',
                  !manual,
                  () => setManual(false)
                )}
                {chip(
                  'Вручную',
                  manual,
                  () => setManual(true)
                )}
              </View>

              {manual && <>
                <TextInput
                  value={duration}
                  onChangeText={setDuration}
                  keyboardType="decimal-pad"
                  placeholder="Срок хранения"
                  placeholderTextColor={colors.muted}
                  style={inputStyle}
                />

                <View style={{
                  flexDirection: 'row',
                  flexWrap: 'wrap',
                  gap: 8,
                }}>
                  {([
                    ['hours', 'Часы'],
                    ['days', 'Сутки'],
                    ['months', 'Месяцы'],
                  ] as const).map(([key, title]) => chip(
                    title,
                    lifeUnit === key,
                    () => setLifeUnit(key)
                  ))}
                </View>

                <Text style={{ color: colors.muted }}>
                  Ручной срок не должен превышать
                  утверждённую норму.
                </Text>
              </>}
            </View>

            <View style={panel}>
              <Text style={heading}>5. Данные сотрудника</Text>

              <Text style={{ color: colors.text }}>
                Сотрудник: {employee || 'Не указан'}
              </Text>

              <Text style={{ color: colors.text }}>
                Ресторан: {location?.name || 'Не выбран'}
              </Text>



              {!withoutDates && <>
              <Text style={{ color: colors.text }}>
                Дата изготовления
              </Text>

              <TextInput
                value={madeFields.date}
                onChangeText={date =>
                  setMadeFields(prev => ({ ...prev, date }))
                }
                placeholder="ДД.ММ.ГГГГ"
                placeholderTextColor={colors.muted}
                maxLength={10}
                style={inputStyle}
              />

              <Text style={{ color: colors.text }}>
                Время изготовления (МСК)
              </Text>

              <TextInput
                value={madeFields.time}
                onChangeText={time =>
                  setMadeFields(prev => ({ ...prev, time }))
                }
                placeholder="ЧЧ:ММ"
                placeholderTextColor={colors.muted}
                maxLength={5}
                style={inputStyle}
              />

              {!!madeAt && madeAt.getTime() > now && (
                <Text style={{ color: colors.muted }}>
                  Указана будущая дата изготовления.
                </Text>
              )}
              </>}
            </View>

            <Text style={heading}>
              Предпросмотр этикетки
            </Text>

            <LabelPreview
              widthMm={58}
              heightMm={labelHeight}
              data={{
              name,
              composition,
              yieldText,
              alcoholStrength,
              temperature: norm?.temperature || '',
              conditions: norm?.storage_conditions || '',
              shelfLife: life ? formatShelfLife(life) : '',
              manufacturedAt: withoutDates ? '_______________' : madeAt ? formatLabelDate(madeAt) : '',
              expiresAt: withoutDates ? '_______________' : expiry ? formatLabelDate(expiry) : '',
              restaurant: location?.name || '',
              employee,
            }}/>

            <View style={{
              ...panel,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}>
              <Text style={{ color: colors.text }}>
                Количество
              </Text>

              {chip('−', false, () =>
                setCopies(n => Math.max(1, n - 1))
              )}

              <Text style={heading}>{copies}</Text>

              {chip('+', false, () =>
                setCopies(n => Math.min(99, n + 1))
              )}
            </View>

            {!!validation && (
              <Text style={{ color: colors.error }}>
                {validation}
              </Text>
            )}

            <Pressable
              disabled={
                bulk || bulkRunning || !!validation ||
                !printerReady ||
                print.busy ||
                print.pending
              }
              onPress={() => {
                if (validation || !printerReady) return;

                void print.submit(locationId, {
                  ...(admin ? { targetLocationId: location?.id } : {}),
                  widthMm: 58,
                  heightMm: labelHeight,
                  name,
                  composition,
                  yieldText,
                  alcoholStrength,
                  temperature: norm?.temperature || '',
                  conditions: norm?.storage_conditions || '',
                  shelfLife: life ? formatShelfLife(life) : '',
                  manufacturedAt: withoutDates ? '_______________' : madeAt ? formatLabelDate(madeAt) : '',
                  expiresAt: withoutDates ? '_______________' : expiry ? formatLabelDate(expiry) : '',
                  restaurant: location?.name || '',
                  employee,
                }, copies);
              }}
              style={{
                backgroundColor: colors.primary,
                borderRadius: 12,
                padding: 16,
                alignItems: 'center',
                opacity:
                  validation || !printerReady ||
                  print.busy || print.pending ? 0.4 : 1,
              }}
            >
              <Text style={{
                color: colors.onPrimary,
                fontWeight: '800',
              }}>
                {print.busy
                  ? 'Обработка…'
                  : `Распечатать · ${copies} шт.`}
              </Text>
            </Pressable>

            <Text style={{
              color: colors.muted,
              textAlign: 'center',
              fontSize: 12,
            }}>
              {printerReady
                ? 'Печать на компьютере выбранного ресторана.'
                : 'Компьютер ресторана не подключён или не в сети.'}
            </Text>
          </>}
          </>}
        </>}
      </ScrollView>
      {bulk && admin && <View style={{...panel,margin:8}}>
        {!!bulkStatus && <Text style={{color:colors.text}}>{bulkStatus}</Text>}
        {!bulkRunning && !print.busy && !print.pending && bulkRetryJobId && !bulkResetConfirm && (
          <PrintRetryButton key={bulkRetryJobId} onPress={() => void runBulk(bulkRetryJobId)} />
        )}
        {!bulkRunning && (bulkResetConfirm ? <>
          <Text style={{color:colors.error}}>Сбросить сохранённую партию? Уже переданные Windows этикетки могут быть напечатаны. Проверьте их перед новой печатью.</Text>
          <Pressable accessibilityRole="button" onPress={() => void resetStoppedBulk()} style={{ padding: 10, borderRadius: 8, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface }}><Text style={{ color: colors.text }}>Подтвердить сброс</Text></Pressable>
          {chip('Назад', false, () => setBulkResetConfirm(false))}
        </> : chip('Сбросить остановленное задание', false, () => setBulkResetConfirm(true)))}
        {bulkInvalid.length > 0 && <Text style={{color:colors.error}}>Проверьте выбранные позиции: {bulkInvalid.length}</Text>}
        {!printerReady && <Text style={{color:colors.error}}>Принтер не подключён или не в сети</Text>}
        <Pressable accessibilityRole="button" disabled={bulkRunning || !printerReady || !!print.pending || print.busy} onPress={() => void runBulk()} style={{backgroundColor:colors.primary,padding:16,borderRadius:12,alignItems:'center',opacity:bulkRunning || !printerReady || print.pending || print.busy ? 0.5 : 1}}>
          <Text style={{color:colors.onPrimary,fontWeight:'800'}}>{bulkRunning ? 'Печать…' : bulkTotal ? `Напечатать ${bulkTotal} этикеток` : 'Продолжить сохранённую партию'}</Text>
        </Pressable>
      </View>}

      {normEditorOpen && canAddNorm && (
        <StorageEditor
          item={null}
          initialName={name}
          onClose={() => setNormEditorOpen(false)}
          onSaved={saved => {
            if (saved) {
              setNorms(previous => [
                ...previous.filter(n => n.id !== saved.id),
                saved,
              ]);
              setNormId(saved.id);
              setNormOpen(false);
              setManual(false);
              setDuration('');
            }
            setNormEditorOpen(false);
          }}
        />
      )}
    </SafeAreaView>
  );
}
