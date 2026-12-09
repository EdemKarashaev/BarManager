import { useEffect, useState } from 'react';
import {
  Pressable,
  Text,
  TextInput,
  View,
} from 'react-native';

import { useAppTheme } from '@/providers/theme';
import { supabase } from '@/lib/supabase';

type Props = {
  locationId: string;
};

export function LabelSizeSettings({
  locationId,
}: Props) {
  const { colors } = useAppTheme();

  const [width, setWidth] = useState('');
  const [height, setHeight] = useState('');
  const [saved, setSaved] = useState('');
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState('');
  const [error, setError] = useState(false);

  useEffect(() => {
    let active = true;

    async function load() {
      setBusy(true);
      setMessage('');

      try {
        const { data, error } = await supabase
          .from('print_label_sizes')
          .select('width_mm,height_mm')
          .eq('location_id', locationId)
          .maybeSingle();

        if (error) throw error;
        if (!active) return;

        setWidth(data ? String(data.width_mm) : '');
        setHeight(data ? String(data.height_mm) : '');

        setSaved(data
          ? `${data.width_mm} × ${data.height_mm} мм`
          : 'Не настроен');
      } catch {
        if (!active) return;
        setError(true);
        setMessage('Не удалось загрузить размеры.');
      } finally {
        if (active) setBusy(false);
      }
    }

    void load();

    return () => {
      active = false;
    };
  }, [locationId]);

  const w = Number(width);
  const h = Number(height);

  const valid =
    /^\d+$/.test(width) &&
    /^\d+$/.test(height) &&
    Number.isInteger(w) &&
    Number.isInteger(h) &&
    w >= 25 && w <= 110 &&
    h >= 25 && h <= 200;

  async function save() {
    if (!valid || busy) return;

    setBusy(true);
    setMessage('');
    setError(false);

    try {
      const { error } = await supabase
        .from('print_label_sizes')
        .upsert({
          location_id: locationId,
          width_mm: w,
          height_mm: h,
          updated_at: new Date().toISOString(),
        }, {
          onConflict: 'location_id',
        })
        .select('width_mm,height_mm')
        .single();

      if (error) throw error;

      setSaved(`${w} × ${h} мм`);
      setMessage('Размер сохранён.');
    } catch (e) {
      setError(true);
      setMessage(
        e instanceof Error
          ? e.message
          : 'Не удалось сохранить размер.'
      );
    } finally {
      setBusy(false);
    }
  }

  const scale = valid
    ? Math.min(140 / w, 150 / h)
    : 1;

  return (
    <View style={{
      borderTopWidth: 1,
      borderColor: colors.border,
      paddingTop: 12,
      gap: 10,
    }}>
      <Text style={{
        color: colors.text,
        fontWeight: '700',
      }}>
        Размер этикетки
      </Text>

      <Text style={{
        color: colors.muted,
        fontSize: 12,
      }}>
        Сохранённый формат: {saved || 'Загрузка...'}
      </Text>

      <View style={{
        flexDirection: 'row',
        gap: 12,
      }}>
        {[
          {
            label: 'Ширина, мм',
            value: width,
            change: setWidth,
          },
          {
            label: 'Высота, мм',
            value: height,
            change: setHeight,
          },
        ].map(field => (
          <View key={field.label} style={{
            flex: 1,
            gap: 5,
          }}>
            <Text style={{ color: colors.muted }}>
              {field.label}
            </Text>

            <TextInput
              value={field.value}
              onChangeText={field.change}
              editable={!busy}
              keyboardType="number-pad"
              maxLength={3}
              placeholder="мм"
              placeholderTextColor={colors.muted}
              style={{
                color: colors.text,
                borderWidth: 1,
                borderColor: colors.border,
                borderRadius: 8,
                padding: 10,
                fontSize: 16,
              }}
            />
          </View>
        ))}
      </View>

      <View style={{
        flexDirection: 'row',
        gap: 8,
      }}>
        {[35, 60].map(size => (
          <Pressable
            key={size}
            disabled={busy}
            onPress={() => {
              setWidth('58');
              setHeight(String(size));
            }}
            style={{
              flex: 1,
              padding: 9,
              borderWidth: 1,
              borderColor: colors.border,
              borderRadius: 8,
              alignItems: 'center',
            }}
          >
            <Text style={{ color: colors.primary }}>
              58 × {size}
            </Text>
          </Pressable>
        ))}
      </View>

      {valid && (
        <View style={{
          alignItems: 'center',
          padding: 8,
          gap: 5,
        }}>
          <View style={{
            width: w * scale,
            height: h * scale,
            backgroundColor: '#FFFFFF',
            borderColor: '#000000',
            borderWidth: 1,
            borderRadius: 5,
            justifyContent: 'center',
            alignItems: 'center',
            padding: 4,
          }}>
            <Text style={{
              color: '#000000',
              fontSize: 14,
              fontWeight: '800',
            }}>
              KETCH UP
            </Text>
            <Text style={{
              color: '#000000',
              fontSize: 10,
            }}>
              {w} × {h} мм
            </Text>
          </View>

          <Text style={{
            color: colors.muted,
            fontSize: 11,
          }}>
            Пропорции этикетки
          </Text>
        </View>
      )}

      <Pressable
        disabled={!valid || busy}
        onPress={() => void save()}
        style={{
          backgroundColor: colors.primary,
          borderRadius: 8,
          padding: 11,
          alignItems: 'center',
          opacity: !valid || busy ? 0.4 : 1,
        }}
      >
        <Text style={{
          color: '#FFFFFF',
          fontWeight: '700',
        }}>
          {busy ? 'Подождите...' : 'Сохранить размер'}
        </Text>
      </Pressable>

      {!!message && (
        <Text style={{
          color: error ? colors.error : '#4CAF78',
          fontSize: 12,
        }}>
          {message}
        </Text>
      )}
    </View>
  );
}
