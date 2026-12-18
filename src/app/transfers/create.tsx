import { palettes, useAppTheme, type Appearance } from '@/providers/theme';

import { supabase } from '@/lib/supabase';
import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    Platform,
    Pressable,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

type Restaurant = {
  id: string;
  name: string;
};

type Product = {
  id: string;
  code: string;
  name: string;
  unit: string;
  category: string | null;
};

type CartItem = {
  product: Product;
  quantity: number;
};

const makeThemeC = (bmMode: Appearance) => ({
  bg: (bmMode === 'winter' ? palettes.winter.background : bmMode === 'light' ? '#FFFFFF' : '#080809'),
  card: (bmMode === 'winter' ? palettes.winter.surface : bmMode === 'light' ? '#F5F5F5' : '#242428'),
  red: (bmMode === 'winter' ? palettes.winter.primary : bmMode === 'light' ? '#B00020' : '#CC0014'),
  white: (bmMode === 'light' ? '#111111' : '#FFFFFF'),
  muted: (bmMode === 'winter' ? palettes.winter.muted : bmMode === 'light' ? '#666666' : '#AAAAAA'),
  green: (bmMode === 'light' ? '#187747' : '#79D5A4'),
});
const themeCacheC = { dark: makeThemeC('dark'), light: makeThemeC('light'), winter: makeThemeC('winter') };
const getThemeC = (mode: Appearance) => themeCacheC[mode];


export default function CreateTransferScreen() {
  const { appearance: bmMode } = useAppTheme();
  const C = getThemeC(bmMode);
  const styles = getThemestyles(bmMode);

  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [restaurantId, setRestaurantId] = useState<string | null>(null);
  const [fromRestaurantId, setFromRestaurantId] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [step, setStep] = useState<'restaurant' | 'products'>('restaurant');

  const [search, setSearch] = useState('');
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [quantity, setQuantity] = useState('');
  const [cart, setCart] = useState<CartItem[]>([]);
  const [comment, setComment] = useState('');

  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;

    async function load() {
      try {
        const [adminResult, productsResult] = await Promise.all([
          supabase.rpc('bm_is_admin'),
          supabase
            .from('inventory_nomenclature')
            .select('id,code,name,unit,category')
            .eq('is_active', true)
            .order('name')
            .limit(1000),
        ]);

        if (!active) return;

        if (adminResult.error) throw adminResult.error;
        const admin = adminResult.data === true;
        const locationsResult = admin
          ? await supabase.from('order_locations').select('id,name').eq('is_active', true).order('name')
          : await supabase.rpc('get_inventory_destinations');

        if (locationsResult.error) throw locationsResult.error;

        if (productsResult.error) {
          throw productsResult.error;
        }

        setIsAdmin(admin);
        setRestaurants(locationsResult.data ?? []);
        setProducts(productsResult.data ?? []);
      } catch (e) {
        if (active) {
          const cause = e as { message?: string; details?: string; hint?: string };
          setError(cause?.message || cause?.details || cause?.hint || 'Не удалось загрузить данные');
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    void load();

    return () => {
      active = false;
    };
  }, []);

  const filteredProducts = useMemo(() => {
    const query = search.trim().toLocaleLowerCase('ru').replace(/ё/g, 'е');

    if (!query) return [];

    return products
      .filter((product) => {
        const text = `${product.name} ${product.code}`
          .toLocaleLowerCase('ru')
          .replace(/ё/g, 'е');

        return text.includes(query);
      })
      .slice(0, 40);
  }, [products, search]);

  const restaurant = restaurants.find(
    (item) => item.id === restaurantId
  );
  const fromRestaurant = restaurants.find(
    (item) => item.id === fromRestaurantId
  );
  const canContinue = Boolean(restaurantId && (!isAdmin || (fromRestaurantId && fromRestaurantId !== restaurantId)));

  function addProduct() {
    if (!selectedProduct) return;

    const normalized = quantity.trim().replace(',', '.');
    const value = Number(normalized);

    if (
      !/^\d+([.,]\d{1,3})?$/.test(quantity.trim()) ||
      !Number.isFinite(value) ||
      value <= 0
    ) {
      Alert.alert(
        'Некорректное количество',
        'Введите число больше нуля, максимум 3 знака после запятой.'
      );
      return;
    }

    setCart((previous) => {
      const existing = previous.find(
        (item) => item.product.id === selectedProduct.id
      );

      if (existing) {
        return previous.map((item) =>
          item.product.id === selectedProduct.id
            ? { ...item, quantity: value }
            : item
        );
      }

      return [...previous, { product: selectedProduct, quantity: value }];
    });

    setSelectedProduct(null);
    setQuantity('');
    setSearch('');
  }

  async function sendTransfer() {
    if (!canContinue || cart.length === 0 || sending) return;

    setSending(true);
    setSendError('');
    let draftId: string | null = null;

    try {
      const senderComment = comment.trim();
      const created = isAdmin
        ? await supabase.rpc('create_admin_inventory_transfer', {
            p_from_location_id: fromRestaurantId,
            p_to_location_id: restaurantId,
            p_comment: senderComment || null,
          })
        : senderComment
          ? await supabase.rpc('create_inventory_transfer_with_comment', {
              p_to_location_id: restaurantId,
              p_comment: senderComment,
            })
          : await supabase.rpc('create_inventory_transfer', {
              p_to_location_id: restaurantId,
            });

      if (created.error) throw created.error;
      if (!created.data) throw new Error('Не получен ID перемещения');

      draftId = created.data as string;

      for (const item of cart) {
        const result = await supabase.rpc('add_inventory_transfer_item', {
          p_transfer_id: draftId,
          p_nomenclature_id: item.product.id,
          p_quantity: item.quantity,
        });

        if (result.error) throw result.error;
      }

      const sent = await supabase.rpc('send_inventory_transfer', {
        p_transfer_id: draftId,
      });

      if (sent.error) throw sent.error;

      if (Platform.OS === 'web') {
        router.replace('/transfers');
        return;
      }

      Alert.alert(
        'Перемещение отправлено',
        `Документ отправлен в ресторан «${restaurant?.name}».`,
        [{ text: 'Готово', onPress: () => router.replace('/transfers') }]
      );
    } catch (e) {
      const cause = e as { message?: string; details?: string; hint?: string };
      const message = cause?.message || cause?.details || cause?.hint || 'Не удалось отправить перемещение';

      const errorMessage = draftId
        ? `В базе мог сохраниться черновик ${draftId}. Проверьте его перед повторной отправкой.\n\n${message}`
        : message;

      if (Platform.OS === 'web') {
        setSendError(errorMessage);
      } else {
        Alert.alert('Не удалось завершить отправку', errorMessage);
      }
    } finally {
      setSending(false);
    }
  }

  function confirmSend() {
    if (!canContinue || cart.length === 0 || sending) return;

    const message = `Откуда: ${isAdmin ? fromRestaurant?.name : 'Мой ресторан'}\nКуда: ${restaurant?.name}\nПозиций: ${cart.length}`;

    if (Platform.OS === 'web') {
      if (window.confirm(message)) void sendTransfer();
      return;
    }

    Alert.alert(
      'Подтвердить отправку?',
      message,
      [
        { text: 'Отмена', style: 'cancel' },
        { text: 'Отправить', onPress: () => void sendTransfer() },
      ]
    );
  }

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={C.red} size="large" />
        <Text style={styles.muted}>Загружаем данные…</Text>
      </View>
    );
  }

  if (error) {
    return (
      <SafeAreaView style={styles.screen}>
        <Pressable onPress={() => router.back()}>
          <Text style={styles.back}>← Назад</Text>
        </Pressable>
        <Text style={styles.error}>{error}</Text>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.screen}>
      <Pressable
        onPress={() => {
          if (step === 'products') {
            setStep('restaurant');
          } else {
            router.back();
          }
        }}
      >
        <Text style={styles.back}>← Назад</Text>
      </Pressable>

      <Text style={styles.title}>Новое перемещение</Text>

      {step === 'restaurant' ? (
        <>
          <Text style={styles.subtitle}>
            {isAdmin ? 'Выберите ресторан-отправитель и получатель' : 'Выберите ресторан-получатель'}
          </Text>

          <ScrollView style={styles.scroll}>
            {isAdmin && (
              <>
                <Text style={styles.sectionTitle}>Откуда отправляем</Text>
                {restaurants.map((item) => (
                  <Pressable
                    key={item.id}
                    onPress={() => {
                      setFromRestaurantId(item.id);
                      if (restaurantId === item.id) setRestaurantId(null);
                    }}
                    style={[styles.card, fromRestaurantId === item.id && styles.selectedCard]}
                  >
                    <Text style={styles.cardTitle}>{item.name}</Text>
                    <Text style={styles.check}>{fromRestaurantId === item.id ? '✓' : '○'}</Text>
                  </Pressable>
                ))}
              </>
            )}
            <Text style={styles.sectionTitle}>Куда отправляем</Text>
            {restaurants.filter((item) => !isAdmin || item.id !== fromRestaurantId).map((item) => (
              <Pressable
                key={item.id}
                onPress={() => setRestaurantId(item.id)}
                style={[
                  styles.card,
                  restaurantId === item.id && styles.selectedCard,
                ]}
              >
                <Text style={styles.cardTitle}>{item.name}</Text>
                <Text style={styles.check}>
                  {restaurantId === item.id ? '✓' : '○'}
                </Text>
              </Pressable>
            ))}
          </ScrollView>

          <Pressable
            disabled={!canContinue}
            style={[
              styles.button,
              !canContinue && styles.disabled,
            ]}
            onPress={() => setStep('products')}
          >
            <Text style={styles.buttonText}>Продолжить</Text>
          </Pressable>
        </>
      ) : (
        <>
          <Text style={styles.subtitle}>
            {isAdmin ? `Отправитель: ${fromRestaurant?.name} → ` : ''}Получатель: {restaurant?.name}
          </Text>

          <Text style={styles.count}>
            Номенклатура: {products.length} позиций
          </Text>

          <ScrollView
            style={styles.scroll}
            keyboardShouldPersistTaps="handled"
          >
            <Text style={styles.label}>ПОИСК ТОВАРА</Text>

            <TextInput
              style={styles.input}
              placeholder="Название или код"
              placeholderTextColor={(bmMode === 'winter' ? palettes.winter.muted : bmMode === 'light' ? '#666666' : "#777777")}
              value={search}
              onChangeText={(text) => {
                setSearch(text);
                setSelectedProduct(null);
              }}
            />

            {filteredProducts.map((product) => (
              <Pressable
                key={product.id}
                style={[
                  styles.product,
                  selectedProduct?.id === product.id &&
                    styles.selectedCard,
                ]}
                onPress={() => {
                  setSelectedProduct(product);
                  setQuantity(
                    cart.find((item) => item.product.id === product.id)
                      ?.quantity.toString() ?? ''
                  );
                }}
              >
                <View style={{ flex: 1 }}>
                  <Text style={styles.productName}>{product.name}</Text>
                  <Text style={styles.productInfo}>
                    {product.code} · {product.unit}
                  </Text>
                </View>
                <Text style={styles.check}>
                  {selectedProduct?.id === product.id ? '✓' : '+'}
                </Text>
              </Pressable>
            ))}

            {search.trim() && filteredProducts.length === 0 && (
              <Text style={styles.muted}>Ничего не найдено</Text>
            )}

            {selectedProduct && (
              <View style={styles.editor}>
                <Text style={styles.cardTitle}>
                  {selectedProduct.name}
                </Text>

                <Text style={styles.muted}>
                  Количество ({selectedProduct.unit})
                </Text>

                <TextInput
                  style={styles.input}
                  keyboardType="decimal-pad"
                  placeholder="Например, 1,250"
                  placeholderTextColor={(bmMode === 'winter' ? palettes.winter.muted : bmMode === 'light' ? '#666666' : "#777777")}
                  value={quantity}
                  onChangeText={setQuantity}
                />

                <Pressable
                  style={styles.button}
                  onPress={addProduct}
                >
                  <Text style={styles.buttonText}>
                    + Добавить товар
                  </Text>
                </Pressable>
              </View>
            )}

            <Text style={styles.sectionTitle}>
              Добавленные товары ({cart.length})
            </Text>

            {cart.length === 0 ? (
              <Text style={styles.muted}>
                Пока нет добавленных товаров
              </Text>
            ) : (
              cart.map((item) => (
                <View key={item.product.id} style={styles.cartItem}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.productName}>
                      {item.product.name}
                    </Text>
                    <Text style={styles.productInfo}>
                      {item.quantity} {item.product.unit}
                    </Text>
                  </View>

                  <Pressable
                    onPress={() =>
                      setCart((previous) =>
                        previous.filter(
                          (row) => row.product.id !== item.product.id
                        )
                      )
                    }
                  >
                    <Text style={styles.remove}>Удалить</Text>
                  </Pressable>
                </View>
              ))
            )}

            <Text style={styles.sectionTitle}>Комментарий к перемещению</Text>
            <TextInput
              accessibilityLabel="Комментарий к перемещению"
              style={[styles.input, { minHeight: 76, textAlignVertical: 'top' }]}
              multiline
              maxLength={500}
              editable={!sending}
              placeholder="Необязательно"
              placeholderTextColor={C.muted}
              value={comment}
              onChangeText={setComment}
            />
          </ScrollView>

          {sendError ? <Text accessibilityRole="alert" style={styles.error}>{sendError}</Text> : null}
          <Pressable
            disabled={!canContinue || cart.length === 0 || sending}
            style={[
              styles.button,
              (!canContinue || cart.length === 0 || sending) && styles.disabled,
            ]}
            onPress={confirmSend}
          >
            {sending ? (
              <ActivityIndicator color={(bmMode === 'light' ? '#111111' : "#FFFFFF")} />
            ) : (
              <Text style={styles.buttonText}>
                Отправить перемещение · {cart.length}
              </Text>
            )}
          </Pressable>
        </>
      )}
    </SafeAreaView>
  );
}

const makeThemestyles = (bmMode: Appearance) => StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: getThemeC(bmMode).bg,
    padding: 20,
  },
  center: {
    flex: 1,
    backgroundColor: getThemeC(bmMode).bg,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 16,
  },
  scroll: {
    flex: 1,
    marginTop: 14,
  },
  back: {
    color: getThemeC(bmMode).red,
    fontSize: 15,
    marginBottom: 24,
    fontWeight: '600',
  },
  title: {
    color: getThemeC(bmMode).white,
    fontSize: 27,
    fontWeight: '800',
  },
  subtitle: {
    color: getThemeC(bmMode).muted,
    fontSize: 14,
    marginTop: 8,
  },
  count: {
    color: getThemeC(bmMode).green,
    fontSize: 13,
    marginTop: 10,
  },
  label: {
    color: getThemeC(bmMode).muted,
    fontSize: 11,
    fontWeight: '700',
    marginBottom: 10,
    letterSpacing: 1,
  },
  card: {
    backgroundColor: getThemeC(bmMode).card,
    padding: 18,
    borderRadius: 12,
    marginBottom: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  selectedCard: {
    borderWidth: 1.5,
    borderColor: getThemeC(bmMode).red,
  },
  cardTitle: {
    color: getThemeC(bmMode).white,
    fontSize: 16,
    fontWeight: '700',
  },
  check: {
    color: getThemeC(bmMode).red,
    fontSize: 22,
    marginLeft: 12,
  },
  input: {
    backgroundColor: getThemeC(bmMode).card,
    color: getThemeC(bmMode).white,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
    fontSize: 16,
    marginBottom: 12,
  },
  product: {
    backgroundColor: getThemeC(bmMode).card,
    borderRadius: 10,
    padding: 14,
    marginBottom: 8,
    flexDirection: 'row',
    alignItems: 'center',
  },
  productName: {
    color: getThemeC(bmMode).white,
    fontSize: 14,
    fontWeight: '600',
  },
  productInfo: {
    color: getThemeC(bmMode).muted,
    fontSize: 12,
    marginTop: 5,
  },
  editor: {
    backgroundColor: (bmMode === 'winter' ? palettes.winter.input : bmMode === 'light' ? '#F5F5F5' : '#303035'),
    borderRadius: 14,
    padding: 16,
    marginTop: 14,
    gap: 8,
  },
  sectionTitle: {
    color: getThemeC(bmMode).white,
    fontSize: 19,
    fontWeight: '800',
    marginTop: 28,
    marginBottom: 14,
  },
  cartItem: {
    backgroundColor: getThemeC(bmMode).card,
    borderRadius: 10,
    padding: 15,
    marginBottom: 8,
    flexDirection: 'row',
    alignItems: 'center',
  },
  remove: {
    color: (bmMode === 'light' ? '#B00020' : '#FF8B8B'),
    fontSize: 13,
    fontWeight: '700',
    marginLeft: 10,
  },
  button: {
    backgroundColor: getThemeC(bmMode).red,
    borderRadius: 12,
    padding: 17,
    alignItems: 'center',
    marginTop: 12,
    marginBottom: 8,
  },
  buttonText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
  disabled: {
    opacity: 0.4,
  },
  muted: {
    color: getThemeC(bmMode).muted,
    fontSize: 14,
    marginTop: 8,
  },
  error: {
    color: (bmMode === 'light' ? '#B00020' : '#FF8B8B'),
    fontSize: 14,
    marginTop: 20,
  },
});
const themeCachestyles = { dark: makeThemestyles('dark'), light: makeThemestyles('light'), winter: makeThemestyles('winter') };
const getThemestyles = (mode: Appearance) => themeCachestyles[mode];

