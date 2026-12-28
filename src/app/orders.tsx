import { compareSourceOrder, sourceCategoryIndex, normalizeOrderName } from "../lib/order-source-sort";
import { OrderCyclesList } from "@/components/order-cycles-list";
import { palettes, useAppTheme } from '@/providers/theme';
import { usePreventRemove } from "expo-router";
import { mergeOrderQuantities } from "@/lib/order-merge";
import { Modal } from "react-native";
import { blockUpdates } from '@/lib/update-guard';
/* eslint-disable react-hooks/set-state-in-effect -- Reset remote data immediately when account or reporting period changes; stale data must not remain editable. */
import {
  emptyFilters,
  OButton,
  OrderFilters,
  getThemeos,
  type Filters,
} from "@/components/order-ui";
import { OrderCycleHistory } from "@/components/order-cycle-history";
import { OrdersAdmin } from "@/components/orders-admin";
import {
  decimalUnits,
  evaluateOrder,
  filterProducts,
  lineAmount,
  sumMoney,
} from "@/lib/order-rules";
import {
  monday,
  orderError,
  ordersRpc,
  orderStatus,
  type Catalog,
  type Order,
  type OrderContext,
  type OrderItem,
} from "@/lib/orders-api";
import { useAuth } from "@/providers/auth";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { router, useLocalSearchParams } from "expo-router";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Platform,
  FlatList,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
// Исходная последовательность из листа «ЗаказОбщий».

type ProductRowProps = {
  product: { id: string; name: string; price: string | null; supplierId: string | null };
  supplierName: string;
  quantity: string;
  editable: boolean;
  busy: boolean;
  onChange: (id: string, value: string) => void;
  onStep: (id: string, direction: -1 | 1) => void;
};

const ProductRow = memo(function ProductRow({ product: p, supplierName, quantity, editable, busy, onChange, onStep }: ProductRowProps) {
  const { appearance: bmMode } = useAppTheme();
  const os = getThemeos(bmMode);

  return (
    <View style={[os.card, { padding: 9, marginBottom: 5, gap: 3 }]}>
      <Text style={[os.heading, { fontSize: 14 }]}>{p.name}</Text>
      <Text style={[os.muted, { fontSize: 11 }]}>{supplierName}</Text>
      <View style={[os.row, { gap: 8 }]}>
        <Text style={[os.text, { flex: 1, fontSize: 13 }]}>{p.price === null ? 'Цена не задана' : `${p.price} ₽`}</Text>
        <Text style={[os.muted, { fontSize: 12 }]}>{lineAmount(p.price, quantity || '0') ?? '—'} ₽</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: (bmMode === 'winter' ? palettes.winter.border : bmMode === 'light' ? '#DDDDDD' : '#5d5358'), borderRadius: 7, overflow: 'hidden' }}>
          <Pressable accessibilityRole="button" accessibilityLabel={`Уменьшить количество: ${p.name}`}
            disabled={!editable || busy} onPress={() => onStep(p.id, -1)}
            style={{ width: 32, height: 34, justifyContent: 'center', alignItems: 'center', backgroundColor: (bmMode === 'winter' ? palettes.winter.input : bmMode === 'light' ? '#F5F5F5' : '#303035') }}>
            <Text style={{ color: (bmMode === 'light' ? '#111111' : '#fff'), fontSize: 21 }}>−</Text>
          </Pressable>
          <TextInput accessibilityLabel={`Количество: ${p.name}`} editable={editable && !busy}
            keyboardType="decimal-pad" maxLength={12} selectTextOnFocus placeholder="0"
            placeholderTextColor={(bmMode === 'winter' ? palettes.winter.muted : bmMode === 'light' ? '#666666' : "#aaa")} value={quantity} onChangeText={(q) => onChange(p.id, q)}
            style={{ width: 43, height: 34, padding: 0, color: (bmMode === 'light' ? '#111111' : '#fff'), textAlign: 'center', fontSize: 14 }} />
          <Pressable accessibilityRole="button" accessibilityLabel={`Увеличить количество: ${p.name}`}
            disabled={!editable || busy} onPress={() => onStep(p.id, 1)}
            style={{ width: 32, height: 34, justifyContent: 'center', alignItems: 'center', backgroundColor: (bmMode === 'winter' ? palettes.winter.primary : bmMode === 'light' ? '#FCE7E9' : '#D71920') }}>
            <Text style={{ color: (bmMode === 'light' ? '#111111' : '#fff'), fontSize: 21 }}>+</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
});

export default function OrdersScreen() {
  const { appearance: bmMode } = useAppTheme();
  const os = getThemeos(bmMode);

  const { session } = useAuth();
  useEffect(() => blockUpdates(), []);
  const params = useLocalSearchParams<{
    cycleId?: string;
    cycleWeek?: string;
  }>();

  const initialCycleId =
    typeof params.cycleId === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(params.cycleId) &&
    typeof params.cycleWeek === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(params.cycleWeek)
      ? params.cycleId
      : null;

  const [week, setWeek] = useState(
    initialCycleId ? params.cycleWeek! : monday()
  );
  const [historyOpen, setHistoryOpen] = useState(false);
  const [context, setContext] = useState<OrderContext | null>(null);
  const [catalog, setCatalog] = useState<Catalog>({
    products: [],
    suppliers: [],
  });
  const [orderItems, setOrderItems] = useState<OrderItem[]>([]);
  const [order, setOrder] = useState<Order | null>(null);
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [filters, setFilters] = useState<Filters>(emptyFilters);
  const [selectedOnly, setSelectedOnly] = useState(false);
  const [loading, setLoading] = useState(true);
  const [sharedMode, setSharedMode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [dirty, setDirty] = useState(false);
  const [exitOpen, setExitOpen] = useState(false);
  const [exitAfterSave, setExitAfterSave] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [commentOpen, setCommentOpen] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [reload, setReload] = useState(0);
  const [conflict, setConflict] = useState<{
    order: Order;
    remote: Record<string, string>;
    local: Record<string, string>;
    merged: Record<string, string>;
    ids: string[];
  } | null>(null);
  const [choices, setChoices] = useState<
    Record<string, "local" | "remote">
  >({});
  const live = useRef(0);
  const working = useRef(false);
  const localWrites = useRef(Promise.resolve());
  const draftTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const quantitiesRef = useRef<Record<string, string>>({});
  const updateBlocked = useRef(false);
  const baseQuantitiesRef = useRef<Record<string, string>>({});

  usePreventRemove(dirty || busy || loading, () => {
    if (working.current || busy || loading) {
      setNotice("Дождитесь завершения операции.");
      return;
    }
    setExitOpen(true);
  });

  useEffect(() => {
    if (exitAfterSave && !dirty && !busy && !loading && !conflict) {
      setExitAfterSave(false);
      router.dismissTo("/home");
    }
  }, [exitAfterSave, dirty, busy, loading, conflict]);

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const guard = (event: Event) => {
      if (updateBlocked.current || working.current || dirty || busy) event.preventDefault();
    };
    const unload = (event: BeforeUnloadEvent) => {
      if (updateBlocked.current || working.current || dirty || busy) {
        event.preventDefault();
        event.returnValue = '';
      }
    };
    window.addEventListener('bm:before-update', guard);
    window.addEventListener('beforeunload', unload);
    return () => {
      window.removeEventListener('bm:before-update', guard);
      window.removeEventListener('beforeunload', unload);
    };
  }, [dirty, busy]);
  const [activeCycleId, setActiveCycleId] =
    useState<string | null>(initialCycleId);

  const draftKey = activeCycleId
    ? `bm:order-draft:${session?.user.id}:cycle:${activeCycleId}`
    : `bm:order-draft:${session?.user.id}:${week}`;
  // Clear the previous account/week before fetching so stale orders cannot be edited.
  useEffect(() => {
    let active = true;
    const generation = ++live.current;
    setLoading(true);
    setBusy(false);
    setContext(null);
    setOrder(null);
    setSharedMode(false);
    if (draftTimer.current) clearTimeout(draftTimer.current);
    draftTimer.current = null;
    quantitiesRef.current = {};
    baseQuantitiesRef.current = {};
    setConflict(null);
    setChoices({});
    setQuantities({});
    updateBlocked.current = false;
    setDirty(false);
    setError("");
    setNotice("");
    (async () => {
      const [ctx, cat] = await Promise.all([
        ordersRpc<OrderContext>("bm_orders_context"),
        ordersRpc<Catalog>("bm_orders_catalog"),
      ]);
      if (!active || generation !== live.current) return;
      setContext(ctx);
      setCatalog(cat);
      if (!ctx.isAdmin) {
        const result = await ordersRpc<{ order: Order; items: OrderItem[] }>(
          activeCycleId
          ? "bm_orders_open_cycle"
          : "bm_orders_open",
        activeCycleId
          ? { p_cycle_id: activeCycleId }
          : { p_week: week },
        );
        if (!active) return;

        const cycleId = result.order.cycle_id ?? activeCycleId;

        if (!cycleId) {
          throw new Error("Не удалось определить период заказа.");
        }

        const mode = await ordersRpc<boolean>(
          "bm_orders_shared_mode",
          { p_cycle_id: cycleId }
        );

        if (!active || generation !== live.current) return;
        setSharedMode(mode === true);

        const q = Object.fromEntries(
          result.items.map((i) => [i.product_id, i.quantity]),
        );
        setOrder(result.order);
        setOrderItems(result.items);
        baseQuantitiesRef.current = { ...q };
        quantitiesRef.current = q;
        setQuantities(q);
        try {
          const raw = await AsyncStorage.getItem(draftKey);
          if (!active) return;
          if (
            raw &&
            ["draft", "revision_requested"].includes(result.order.status)
          ) {
            const local = JSON.parse(raw) as {
              orderId: string;
              revision: number;
              baseQuantities?: Record<string, string>;
              quantities: Record<string, string>;
            };
            if (
              local.orderId === result.order.id &&
              local.revision === result.order.revision &&
              local.quantities &&
              typeof local.quantities === "object" &&
              Object.values(local.quantities).every(
                (v) => typeof v === "string" && v.length <= 12,
              )
            ) {
              quantitiesRef.current = local.quantities;
              setQuantities(local.quantities);
              updateBlocked.current = true;
    setDirty(true);
              setNotice(
                "Восстановлены несохранённые изменения на этом устройстве.",
              );
            } else {
              const validQuantities = (value: unknown):
                value is Record<string, string> =>
                !!value &&
                typeof value === "object" &&
                !Array.isArray(value) &&
                Object.values(value).every(
                  (v) => typeof v === "string" && v.length <= 12
                );

              if (
                local.orderId === result.order.id &&
                validQuantities(local.baseQuantities) &&
                validQuantities(local.quantities)
              ) {
                const merged = mergeOrderQuantities(
                  local.baseQuantities,
                  local.quantities,
                  q
                );

                if (merged.conflicts.length === 0) {
                  await AsyncStorage.setItem(
                    draftKey,
                    JSON.stringify({
                      orderId: result.order.id,
                      revision: result.order.revision,
                      baseQuantities: q,
                      quantities: merged.quantities,
                    })
                  );

                  if (!active) return;

                  baseQuantitiesRef.current = { ...q };
                  quantitiesRef.current = merged.quantities;
                  setQuantities(merged.quantities);
                  updateBlocked.current = true;
                  setDirty(true);
                  setNotice(
                    "Черновик восстановлен. Изменения администратора добавлены."
                  );
                } else {
                  baseQuantitiesRef.current = {
                    ...local.baseQuantities
                  };
                  quantitiesRef.current = local.quantities;
                  setQuantities(local.quantities);
                  updateBlocked.current = true;
                  setDirty(true);

                  setConflict({
                    order: result.order,
                    remote: q,
                    local: local.quantities,
                    merged: merged.quantities,
                    ids: merged.conflicts,
                  });
                  setChoices({});
                  setNotice("Выберите количество для спорных товаров.");
                }
              } else {
                await AsyncStorage.setItem(
                  draftKey + ":recovery",
                  raw
                );

                if (!active) return;

                setNotice(
                  "Старый черновик сохранён в резервной копии. " +
                  "Загружена актуальная версия заказа."
                );
              }
            }
          }
        } catch {
          if (active)
            setNotice(
              "Локальный черновик недоступен. Сохраняйте заказ кнопкой ниже.",
            );
        }
      }
    })()
      .catch((e) => {
        if (active) setError(orderError(e));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      if (draftTimer.current) clearTimeout(draftTimer.current);
      draftTimer.current = null;
      live.current = generation + 1;
    };
  }, [week, session?.user.id, reload, draftKey]);
  // Synchronize administrator changes without reloading the screen.
  useEffect(() => {
    const cycleId = order?.cycle_id ?? activeCycleId;

    if (
      !session?.user.id ||
      !context ||
      context.isAdmin ||
      !order ||
      !cycleId ||
      loading ||
      busy ||
      conflict ||
      historyOpen ||
      dirty
    ) return;

    let active = true;
    let checking = false;
    const generation = live.current;

    async function syncRemoteOrder() {
      if (
        !active ||
        checking ||
        working.current ||
        updateBlocked.current
      ) return;

      checking = true;

      try {
        const remote = await ordersRpc<{
          order: Order;
          items: OrderItem[];
        } | null>("bm_orders_get_cycle", {
          p_cycle_id: cycleId,
        });

        if (
          !active ||
          generation !== live.current ||
          working.current ||
          updateBlocked.current ||
          !remote ||
          remote.order.id !== order?.id ||
          remote.order.revision <= order.revision
        ) return;

        const next = Object.fromEntries(
          remote.items.map(i => [
            i.product_id,
            String(i.quantity)
          ])
        );

        baseQuantitiesRef.current = { ...next };
        quantitiesRef.current = next;

        setOrder(remote.order);
        setOrderItems(remote.items);
        setQuantities(next);
        setNotice("Заказ обновлён с сервера.");
      } catch {
        // Keep the current order when the network is unavailable.
      } finally {
        checking = false;
      }
    }

    void syncRemoteOrder();

    const timer = setInterval(
      () => void syncRemoteOrder(),
      5000
    );

    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [
    session?.user.id,
    context,
    order,
    activeCycleId,
    loading,
    busy,
    conflict,
    historyOpen,
    dirty,
  ]);

  const editable =
    !!order && !conflict &&
    ["draft", "revision_requested"].includes(order.status);
  const currentProducts = useMemo(() => catalog.products
    .filter((p) => p.is_active)
    .map((p) => ({
      id: p.id,
      name: p.name,
      category: p.category || "Без раздела",
      supplierId: p.supplier_id,
      price: p.unit_price,
    })), [catalog.products]);
  const currentVendors = useMemo(() => catalog.suppliers.map((s) => ({
    id: s.id,
    name: s.name,
    minimum: s.minimum_order_amount,
    isShared: sharedMode && s.minimum_is_shared === true,
  })), [catalog.suppliers, sharedMode]);
  const products = useMemo(() => editable
    ? currentProducts
    : orderItems.map((i) => ({
        id: i.product_id,
        name: i.product_name_snapshot,
        category: i.category_snapshot || "Без раздела",
        supplierId: i.supplier_id_snapshot,
        price: i.unit_price_snapshot,
      })), [editable, currentProducts, orderItems]);
  const vendors = useMemo(() => editable
    ? currentVendors
    : [
        ...new Map(
          orderItems
            .filter((i) => i.supplier_id_snapshot)
            .map((i) => [
              i.supplier_id_snapshot!,
              {
                id: i.supplier_id_snapshot!,
                name: i.supplier_name_snapshot || "Не указан",
                minimum:
                  i.minimum_snapshot === null
                    ? null
                    : String(i.minimum_snapshot),
              },
            ]),
        ).values(),
      ], [editable, currentVendors, orderItems]);
  const supplierNames = useMemo(() => new Map(vendors.map(v => [v.id, v.name])), [vendors]);
  const categories = useMemo(() => [...new Set(products.map(p => p.category))].sort((a, b) =>
    (sourceCategoryIndex.get(normalizeOrderName(a)) ?? 9999) - (sourceCategoryIndex.get(normalizeOrderName(b)) ?? 9999)
  ), [products]);
  const check = useMemo(() => evaluateOrder(products, vendors, quantities), [products, vendors, quantities]);
  const unavailable = Object.entries(quantities).some(
    ([id, q]) =>
      Number(q.replace(",", ".")) > 0 &&
      (!catalog.products.find((p) => p.id === id)?.is_active ||
        !catalog.suppliers.find(
          (s) =>
            s.id === catalog.products.find((p) => p.id === id)?.supplier_id,
        )?.is_active),
  );
  // Keep the catalog list stable when quantities change and neither dynamic filter is enabled.
  const dynamicSupplierTotals = filters.insufficientOnly ? check.supplierTotals : null;
  const selectedQuantities = selectedOnly ? quantities : null;
  const shown = useMemo(() => filterProducts(products, dynamicSupplierTotals ?? [], filters).filter(
    (p) =>
      p.name.toLocaleLowerCase("ru").includes(filters.query.toLocaleLowerCase("ru")) &&
      (!selectedOnly || Number((selectedQuantities?.[p.id] || "0").replace(",", ".")) > 0),
  ), [products, filters, dynamicSupplierTotals, selectedOnly, selectedQuantities]);
  const sortedShown = useMemo(() => {
    if (filters.sort === "price_asc" ||
        filters.sort === "price_desc") {
      return shown;
    }

    return [...shown].sort(compareSourceOrder);
  }, [shown, filters.sort]);
  const listEntries = useMemo((): Array<
    | { kind: 'section'; id: string; title: string; count: number }
    | { kind: 'product'; id: string; product: (typeof sortedShown)[number] }
  > => { const entries: Array<
    | { kind: 'section'; id: string; title: string; count: number }
    | { kind: 'product'; id: string; product: (typeof sortedShown)[number] }
  > = [];
  let lastSection = '';
  for (const product of sortedShown) {
    if (
      (!filters.sort || filters.sort === "sections") &&
      product.category !== lastSection
    ) {
      lastSection = product.category;
      entries.push({
        kind: 'section', id: `section:${lastSection}`, title: lastSection,
        count: sortedShown.filter(p => p.category === lastSection).length,
      });
    }
    entries.push({ kind: 'product', id: `product:${product.id}`, product });
  }
  return entries;
  }, [sortedShown, filters.sort]);

  const missing = Object.keys(quantities).filter(
    (id) =>
      !products.some((p) => p.id === id) &&
      Number(quantities[id].replace(",", ".")) > 0,
  );
  const change = useCallback((id: string, q: string) => {
    if (working.current || conflict) return;
    const next = { ...quantitiesRef.current, [id]: q };
    quantitiesRef.current = next;
    setQuantities(next);
    updateBlocked.current = true;
    setDirty(true);
    setNotice('Есть изменения, не сохранённые на сервере.');
    // Queue a snapshot immediately without blocking the UI.
    const data = JSON.stringify({
      orderId: order?.id,
      revision: order?.revision,
      baseQuantities: { ...baseQuantitiesRef.current },
      quantities: next,
    });

    localWrites.current = localWrites.current
      .then(() => AsyncStorage.setItem(draftKey, data))
      .catch(() => {
        setNotice('Не удалось сохранить локальную копию. Сохраните черновик на сервер.');
      });
  }, [order?.id, order?.revision, draftKey, conflict]);

  const stepQuantity = useCallback((id: string, direction: -1 | 1) => {
    if (!editable || busy || working.current) return;
    const raw = (quantitiesRef.current[id] || '0').replace(',', '.');
    const current = Number(raw);
    const safe = Number.isFinite(current) && current >= 0 ? current : 0;
    change(id, String(Math.max(0, Math.round((safe + direction) * 1000) / 1000)));
  }, [editable, busy, change]);

  async function flushDraft() {
    if (draftTimer.current) {
      clearTimeout(draftTimer.current);
      draftTimer.current = null;
      const data = JSON.stringify({ orderId: order?.id, revision: order?.revision,
        baseQuantities: { ...baseQuantitiesRef.current },
        quantities: quantitiesRef.current });
      localWrites.current = localWrites.current.then(() => AsyncStorage.setItem(draftKey, data));
    }
    await localWrites.current;
  }

  async function save(
    submit = false,
    replacement?: Record<string, string>,
    leaveAfterSave = false
  ) {
    if (!order || working.current || conflict) return;
    working.current = true;
    setBusy(true);
    setError("");
    const generation = live.current;
    try {
      await flushDraft();

      const remote = await ordersRpc<{
        order: Order;
        items: OrderItem[];
      }>(activeCycleId
          ? "bm_orders_open_cycle"
          : "bm_orders_open",
        activeCycleId
          ? { p_cycle_id: activeCycleId }
          : { p_week: week });

      if (generation !== live.current) return;

      if (
        remote.order.id !== order.id ||
        !["draft", "revision_requested"].includes(remote.order.status)
      ) {
        throw Error("Статус заказа изменился. Проверьте актуальный заказ.");
      }

      const remoteQuantities = Object.fromEntries(
        remote.items.map((i) => [i.product_id, i.quantity])
      );

      if (replacement && remote.order.revision !== order.revision) {
        throw Error(
          "Заказ изменён другим сотрудником. Очистка отменена."
        );
      }

      const merged = mergeOrderQuantities(
        baseQuantitiesRef.current,
        replacement ?? quantitiesRef.current,
        remoteQuantities
      );

      if (merged.conflicts.length) {
        setConflict({
          order: remote.order,
          remote: remoteQuantities,
          local: { ...quantitiesRef.current },
          merged: merged.quantities,
          ids: merged.conflicts,
        });
        setChoices({});
        updateBlocked.current = true;
        setDirty(true);
        setNotice("Выберите количество для спорных товаров.");
        return;
      }

      const nextQuantities = merged.quantities;
      const items = [];

      for (const [id, input] of Object.entries(nextQuantities)) {
        if (!input.trim()) continue;
        const q = decimalUnits(input, 3);
        if (q === null)
          throw Error(
            "Исправьте некорректное количество. Допустимы до трёх знаков после запятой.",
          );
        if (q > 0n) {
          const p = catalog.products.find((p) => p.id === id);
          const supplier = catalog.suppliers.find(
            (s) => s.id === p?.supplier_id,
          );
          items.push({
            product_id: id,
            quantity: input.trim().replace(",", "."),
            expected_price: p?.unit_price ?? null,
            expected_supplier: p?.supplier_id ?? null,
            expected_minimum: supplier?.minimum_order_amount ?? null,
          });
        }
      }
      const result = await ordersRpc<{
        revision: number;
        catalogChanged: boolean;
      }>("bm_orders_save", {
        p_order: order.id,
        p_revision: remote.order.revision,
        p_items: items,
      });
      if (generation !== live.current) return;
      setOrder({ ...remote.order, revision: result.revision });
      baseQuantitiesRef.current = { ...nextQuantities };
      quantitiesRef.current = nextQuantities;
      setQuantities(nextQuantities);
      updateBlocked.current = false;
    setDirty(false);
      
      await flushDraft();
      await AsyncStorage.removeItem(draftKey).catch(() => {});
      if (submit && result.catalogChanged) {
        setCatalog(await ordersRpc<Catalog>("bm_orders_catalog"));
        setNotice(
          "Цены или минимумы изменились. Черновик сохранён. Проверьте новые суммы и нажмите отправку повторно.",
        );
        return;
      }
      if (submit) {
        const sent = await ordersRpc<{
          ok: boolean;
          issues?: string[];
          status?: string;
          returned?: boolean;
        }>(
          "bm_orders_submit",
          { p_order: order.id, p_revision: result.revision },
        );
        if (generation !== live.current) return;

        if (!sent.ok) {
          setError((sent.issues || []).join("\n"));

          if (sent.returned) {
            setNotice("Заказ возвращён на доработку. Проверьте общие минимумы поставщиков.");
            setReload((n) => n + 1);
          } else {
            setCatalog(await ordersRpc<Catalog>("bm_orders_catalog"));
            setNotice("Черновик сохранён. Проверьте причины блокировки.");
          }
        } else {
          setReload((n) => n + 1);
        }
      } else {
        if (leaveAfterSave) {
          setExitAfterSave(true);
        } else {
          setCatalog(await ordersRpc<Catalog>("bm_orders_catalog"));
        }
        setNotice(replacement ? "Заказ очищен и сохранён на сервере." : "Черновик сохранён на сервере.");
      }
    } catch (e) {
      if (generation === live.current) setError(orderError(e));
    } finally {
      working.current = false;
      if (generation === live.current) setBusy(false);
    }
  }
  async function reopenForEditing() {
    if (!order || !["submitted", "approved"].includes(order.status) || working.current || dirty) return;
    working.current = true;
    setBusy(true);
    setError("");
    const generation = live.current;
    try {
      await ordersRpc<number>("bm_orders_reopen", {
        p_order: order.id,
        p_revision: order.revision,
      });
      await flushDraft();
      await AsyncStorage.removeItem(draftKey);
      if (generation === live.current) setReload((n) => n + 1);
    } catch (e) {
      if (generation === live.current) setError(orderError(e));
    } finally {
      working.current = false;
      if (generation === live.current) setBusy(false);
    }
  }

  async function resolveConflicts() {
    if (!conflict || working.current ||
        conflict.ids.some((id) => !choices[id])) return;

    working.current = true;
    setBusy(true);
    const generation = live.current;

    try {
      const next = { ...conflict.merged };

      for (const id of conflict.ids) {
        const source = choices[id] === "local"
          ? conflict.local
          : conflict.remote;

        next[id] = source[id] ?? "0";
      }

      await localWrites.current;

      await AsyncStorage.setItem(
        draftKey,
        JSON.stringify({
          orderId: conflict.order.id,
          revision: conflict.order.revision,
          baseQuantities: conflict.remote,
          quantities: next,
        })
      );

      if (generation !== live.current) return;

      baseQuantitiesRef.current = { ...conflict.remote };
      quantitiesRef.current = next;
      setQuantities(next);
      setOrder(conflict.order);
      setConflict(null);
      setChoices({});
      setError("");
      setDirty(true);
      updateBlocked.current = true;
      setNotice(
        "Изменения объединены. Проверьте заказ и нажмите «Сохранить»."
      );
    } catch (e) {
      if (generation === live.current) setError(orderError(e));
    } finally {
      working.current = false;
      if (generation === live.current) setBusy(false);
    }
  }

  async function clearOrder() {
    setConfirmClear(false);
    if (!editable || busy || !order) return;
    // Save an empty item set atomically; do not erase the UI before the server confirms.
    await save(false, {});
  }

  return (
    <SafeAreaView style={os.screen}>
      <Modal
        visible={exitOpen}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!busy) setExitOpen(false);
        }}
      >
        <View style={{
          flex: 1,
          justifyContent: "center",
          alignItems: "center",
          backgroundColor: "rgba(0,0,0,0.75)",
          padding: 20,
        }}>
          <View style={{
            width: "100%",
            maxWidth: 420,
            backgroundColor: (bmMode === 'winter' ? palettes.winter.surface : bmMode === 'light' ? '#F5F5F5' : "#202226"),
            borderRadius: 14,
            borderWidth: 1,
            borderColor: (bmMode === 'winter' ? palettes.winter.border : bmMode === 'light' ? '#DDDDDD' : "#36363B"),
            padding: 20,
            gap: 14,
          }}>
            <Text style={[os.heading, { fontSize: 21 }]}>
              Сохранить заказ?
            </Text>

            <Text style={os.muted}>
              {conflict
                ? "Сначала разрешите конфликт количества товаров."
                : "В заказе есть несохранённые изменения. Сохраните черновик перед переходом на главную."}
            </Text>

            <OButton
              title="Сохранить и выйти"
              disabled={busy || !!conflict || !order}
              onPress={() => {
                if (working.current || conflict || !order) return;
                setExitOpen(false);
                void save(false, undefined, true);
              }}
            />

            <OButton
              title="Продолжить заполнение"
              disabled={busy}
              onPress={() => setExitOpen(false)}
            />
          </View>
        </View>
      </Modal>
       <View style={{ paddingHorizontal: 10, paddingTop: 4, paddingBottom: 5, gap: 5 }}>
         <View style={[os.row, { justifyContent: "space-between" }]}>
           <Pressable onPress={() => {
               if (working.current || busy || loading) return;
                if (historyOpen) {
                  setHistoryOpen(false);
                  return;
                }
               if (dirty || updateBlocked.current) {
                 setExitOpen(true);
               } else {
                 router.dismissTo("/home");
               }
             }} disabled={busy || loading || exitAfterSave} style={{ paddingVertical: 5, paddingHorizontal: 8, borderRadius: 7, backgroundColor: (bmMode === 'winter' ? palettes.winter.primary : bmMode === 'light' ? '#FCE7E9' : "#D71920") }}>
             <Text style={{ color: (bmMode === 'light' ? '#111111' : "#fff"), fontSize: 13 }}>{historyOpen ? "‹ Назад" : "‹ Главная"}</Text>
           </Pressable>
           <Text style={[os.title, { fontSize: 20 }]}>{historyOpen ? "История заказов" : "Заказы"}</Text>
           <Pressable
            disabled={historyOpen || busy || loading || dirty || !!conflict}
            onPress={() => {
              if (working.current || updateBlocked.current) return;
              setHistoryOpen(v => !v);
            }}
            style={{ padding: 5 }}
          >
            <Text style={os.text}>
              {historyOpen ? "" : "История"}
            </Text>
          </Pressable>
         </View>
         {!historyOpen && (
            <>
              {context && !context.isAdmin && (
                <OrderCyclesList
                  selectedId={activeCycleId}
                  selectedWeek={week}
                  disabled={
                    loading || busy || dirty || !!conflict
                  }
                  onSelect={(cycle) => {
                    if (
                      loading || busy || dirty || conflict ||
                      working.current || updateBlocked.current
                    ) return;

                    if (
                      cycle.status !== "open"
                    ) {
                      setNotice(
                        "Этот период доступен в истории."
                      );
                      return;
                    }

                    setActiveCycleId(cycle.id);
                    setWeek(cycle.week_start);
                  }}
                />
              )}
              
            </>
          )}
         {!!error && (
           <View>
             <Text accessibilityRole="alert" style={os.error}>{error}</Text>
             {!conflict && <OButton title="Загрузить серверную версию вместо текущих изменений" disabled={busy}
               onPress={() => {
                 void localWrites.current.then(() => AsyncStorage.removeItem(draftKey))
                   .then(() => setReload((n) => n + 1))
                   .catch((e) => setError(orderError(e)));
               }} />}
           </View>
         )}
         {!!notice && <Text style={[os.muted, { fontSize: 11 }]}>{notice}</Text>}
       </View>
      {loading ? (
        <ActivityIndicator color={(bmMode === 'light' ? '#B00020' : "#EE9EA4")} />
      ) : !context ? (
        <View style={os.content}>
          <OButton title="Повторить" onPress={() => setReload((n) => n + 1)} />
        </View>
      ) : historyOpen ? (
        <OrderCycleHistory
          isAdmin={context.isAdmin}
          locations={context.locations}
        />
      ) : context.isAdmin ? (
        <OrdersAdmin
          context={context}
          catalog={catalog}
          setCatalog={setCatalog}
          week={week}
        />
      ) : conflict ? (
        <ScrollView contentContainerStyle={{ padding: 12, gap: 10 }}>
          <Text style={[os.heading, { fontSize: 20 }]}>
            Заказ изменён
          </Text>
          <Text style={os.muted}>
            Выберите количество для каждой спорной позиции.
            Остальные изменения будут объединены автоматически.
          </Text>

          {conflict.ids.map((id) => (
            <View key={id} style={[os.card, { gap: 10 }]}>
              <Text style={os.heading}>
                {catalog.products.find((p) => p.id === id)?.name ?? id}
              </Text>

              <View style={{ flexDirection: "row", gap: 8 }}>
                {(["local", "remote"] as const).map((side) => (
                  <Pressable
                    key={side}
                    disabled={busy}
                    accessibilityRole="radio"
                    accessibilityState={{
                      checked: choices[id] === side
                    }}
                    onPress={() => setChoices((prev) => ({
                      ...prev, [id]: side
                    }))}
                    style={{
                      flex: 1,
                      padding: 12,
                      borderRadius: 8,
                      borderWidth: 2,
                      borderColor: choices[id] === side
                        ? "#C7A56B" : "#36363B",
                      backgroundColor: (bmMode === 'winter' ? palettes.winter.input : bmMode === 'light' ? '#F5F5F5' : "#292B2E"),
                    }}
                  >
                    <Text style={os.muted}>
                      {side === "local" ? "Моё количество" : "На сервере"}
                    </Text>
                    <Text style={{
                      color: choices[id] === side
                        ? "#C7A56B" : "#FFFFFF",
                      fontSize: 24,
                      fontWeight: "700",
                    }}>
                      {(side === "local"
                        ? conflict.local[id]
                        : conflict.remote[id]) || "0"}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>
          ))}

          <OButton
            title="Применить выбранные количества"
            disabled={busy || conflict.ids.some((id) => !choices[id])}
            onPress={() => void resolveConflicts()}
          />
        </ScrollView>
      ) : !order ? (
        <View style={os.content}>
          <OButton
            title="Повторить загрузку заказа"
            onPress={() => setReload((n) => n + 1)}
          />
        </View>
      ) : (
        <>
          <FlatList
            data={listEntries}
            keyExtractor={(entry) => entry.id}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ paddingHorizontal: 9, paddingBottom: 8 }}
            ListHeaderComponent={
               <View style={{ gap: 5, paddingBottom: 5 }}>
                 <View style={[os.row, { justifyContent: "space-between", alignItems: "center" }]}>
                   <Text style={[os.heading, { fontSize: 14, flexShrink: 1 }]} numberOfLines={1}>
                     {context.locations[0]?.name} · {orderStatus[order.status]}
                   </Text>
                   <Pressable disabled={!editable || busy} onPress={() => setConfirmClear(true)} style={{ padding: 5, opacity: editable && !busy ? 1 : 0.45 }}>
                     <Text style={{ color: (bmMode === 'light' ? '#B00020' : "#EE9EA4"), fontSize: 12 }}>Очистить заказ</Text>
                   </Pressable>
                 </View>
                 {confirmClear && editable && (
                   <View style={[os.card, { padding: 12, gap: 9, borderWidth: 1, borderColor: (bmMode === 'winter' ? palettes.winter.primary : bmMode === 'light' ? '#D99BA1' : "#D71920") }]}>
                     <Text style={os.heading}>Очистить заказ?</Text>
                     <Text style={os.muted}>Все количества товаров в заказе этого ресторана за выбранную неделю будут удалены. Действие нельзя отменить автоматически.</Text>
                     <View style={{ flexDirection: "row", gap: 8 }}>
                       <Pressable onPress={() => setConfirmClear(false)} disabled={busy} style={{ flex: 1, padding: 10, backgroundColor: (bmMode === 'winter' ? palettes.winter.input : bmMode === 'light' ? '#F5F5F5' : "#303035"), borderRadius: 8, alignItems: "center" }}>
                         <Text style={os.text}>Отмена</Text>
                       </Pressable>
                       <Pressable onPress={() => void clearOrder()} disabled={busy} style={{ flex: 1, padding: 10, backgroundColor: (bmMode === 'winter' ? palettes.winter.primary : bmMode === 'light' ? '#FCE7E9' : "#D71920"), borderRadius: 8, alignItems: "center" }}>
                         <Text style={os.text}>Да, очистить</Text>
                       </Pressable>
                     </View>
                   </View>
                 )}
                 {!!order.manager_comment && (
                   <Pressable onPress={() => setCommentOpen(!commentOpen)}>
                     <Text style={[os.error, { fontSize: 12 }]} numberOfLines={commentOpen ? undefined : 1}>
                       Комментарий: {order.manager_comment} {commentOpen ? "⌃" : "⌄"}
                     </Text>
                   </Pressable>
                 )}
                 <OrderFilters
                   filters={filters}
                   onChange={setFilters}
                   suppliers={vendors}
                   categories={categories}
                 />
                 {missing.map((id) => (
                   <View key={id} style={os.card}>
                     <Text style={os.error}>Недоступный товар в черновике: {id}</Text>
                     <OButton title="Убрать из заказа" disabled={!editable || busy} onPress={() => change(id, "0")} />
                   </View>
                 ))}
                 <Text style={[os.muted, { fontSize: 10 }]}>Товаров: {shown.length} · Цена за единицу</Text>
               </View>
             }
            ListEmptyComponent={
              <Text style={os.muted}>Товары не найдены. Измените фильтры.</Text>
            }
                         renderItem={({ item: entry }) => {
               if (entry.kind === 'section') {
                 return (
                   <View style={{ backgroundColor: (bmMode === 'winter' ? palettes.winter.input : bmMode === 'light' ? '#F5F5F5' : '#292B2E'), borderLeftWidth: 3,
                     borderLeftColor: (bmMode === 'winter' ? palettes.winter.accent : bmMode === 'light' ? '#DDDDDD' : '#C7A56B'), paddingHorizontal: 12,
                     paddingVertical: 8, marginTop: 10, marginBottom: 4 }}>
                     <Text style={{ color: (bmMode === 'winter' ? palettes.winter.accent : bmMode === 'light' ? '#B00020' : '#C7A56B'), fontWeight: '700', fontSize: 13 }}>
                       {entry.title.toUpperCase()} · {entry.count} поз.
                     </Text>
                   </View>
                 );
               }
               const p = entry.product;
               return <ProductRow product={p} supplierName={supplierNames.get(p.supplierId || '') || 'Поставщик не указан'}
                 quantity={quantities[p.id] || ''} editable={editable} busy={busy} onChange={change} onStep={stepQuantity} />;
             }}
          />
                     <View style={[os.footer, { paddingHorizontal: 10, paddingVertical: 7, gap: 5 }]}>
             <Pressable onPress={() => setDetailsOpen(!detailsOpen)} style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
               <Text style={[os.heading, { fontSize: 16 }]}>
                 Итого: {sumMoney(check.supplierTotals.map((t) => t.amount))} ₽
                 {check.supplierTotals.some((t) => t.incomplete) ? " *" : ""}
               </Text>
               <Text style={[os.muted, { fontSize: 12 }]}>Поставщики {detailsOpen ? "⌃" : "⌄"}</Text>
             </Pressable>
             {detailsOpen && (
               <ScrollView style={{ maxHeight: 115 }} nestedScrollEnabled>
                 {check.supplierTotals.map((t) => (
                   <Text key={t.id} style={[t.shortfall && Number(t.shortfall) > 0 ? os.error : os.muted, { fontSize: 12 }]}>
                     {t.name}: {t.amount} ₽
                     {t.isShared
                       ? ` · Общий минимум: ${t.minimum ?? "не задан"} ₽`
                       : ` / ${t.minimum ?? "минимум не задан"} ₽`}
                     {t.shortfall && Number(t.shortfall) > 0 ? ` · не хватает ${t.shortfall} ₽` : ""}
                   </Text>
                 ))}
                 {editable && unavailable && <Text style={os.error}>В заказе есть недоступный товар или поставщик.</Text>}
               </ScrollView>
             )}
             {editable ? (
               <View style={{ flexDirection: "row", gap: 7 }}>
                 <Pressable disabled={busy} onPress={() => void save()}
                   style={{ flex: 1, backgroundColor: (bmMode === 'winter' ? palettes.winter.primary : bmMode === 'light' ? '#FCE7E9' : "#D71920"), paddingVertical: 10, borderRadius: 8, alignItems: "center" }}>
                   <Text style={{ color: (bmMode === 'light' ? '#111111' : "#fff"), fontSize: 12, fontWeight: "600" }}>{busy ? "Сохраняем…" : "Сохранить"}</Text>
                 </Pressable>
                 <Pressable disabled={busy || !check.canSubmit || unavailable} onPress={() => void save(true)}
                   style={{ flex: 1.5, backgroundColor: busy || !check.canSubmit || unavailable ? "#51494d" : "#D71920", paddingVertical: 10, borderRadius: 8, alignItems: "center" }}>
                   <Text style={{ color: (bmMode === 'light' ? '#111111' : "#fff"), fontSize: 12, fontWeight: "600" }}>Отправить администратору</Text>
                 </Pressable>
               </View>
             ) : (
               <View style={{ gap: 5 }}>
                 <Text style={[os.success, { fontSize: 12 }]}>Заказ доступен администратору.</Text>
                 {["submitted", "approved"].includes(order.status) && (
                   <OButton title={order.status === "approved" ? "Вернуть на доработку" : "Редактировать заказ"} disabled={busy || dirty} onPress={() => void reopenForEditing()} />
                 )}
               </View>
             )}
           </View>
        </>
      )}
    </SafeAreaView>
  );
}
