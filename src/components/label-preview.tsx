import { useState } from 'react';
import { Text, View } from 'react-native';

export type LabelPreviewData = {
  name: string;
  composition: string;
  yieldText: string;
  alcoholStrength?: string;
  temperature: string;
  conditions: string;
  shelfLife: string;
  manufacturedAt: string;
  expiresAt: string;
  restaurant: string;
  employee: string;
};

export function LabelPreview({
  data,
  widthMm = 58,
  heightMm = 60,
}: {
  data: LabelPreviewData;
  widthMm?: number;
  heightMm?: number;
}) {
  const [availableWidth, setAvailableWidth] = useState(280);
  const [contentHeight, setContentHeight] = useState(0);

  const width = Math.min(availableWidth, 480);
  const height = width * heightMm / widthMm;
  const unit = width / widthMm;
  const compact = heightMm < 50;

  const padding = unit * (compact ? 2.8 : 3.8);
  const innerWidth = Math.max(1, width - padding * 2);
  const innerHeight = Math.max(1, height - padding * 2);

  const fit = contentHeight > 0
    ? Math.min(1, innerHeight / contentHeight)
    : 1;

  const base = unit * 0.352778 * (compact ? 0.62 : 0.9);

  const body = {
    color: '#000000',
    fontSize: 7 * base,
    lineHeight: 8.2 * base,
  };

  const small = {
    ...body,
    fontSize: 6.5 * base,
    lineHeight: 7.6 * base,
  };

  const bold = {
    fontWeight: '700' as const,
  };

  const gap = unit * (compact ? 0.16 : 0.65);

  function line() {
    return (
      <View style={{
        height: Math.max(0.7, unit * 0.2),
        backgroundColor: '#000000',
        marginVertical: gap,
      }}/>
    );
  }

  return (
    <View
      style={{
        width: '100%',
        maxWidth: 480,
        alignSelf: 'center',
        gap: 8,
      }}
      onLayout={e => {
        setAvailableWidth(e.nativeEvent.layout.width);
      }}
    >
      <View style={{
        width,
        height,
        alignSelf: 'center',
        backgroundColor: '#FFFFFF',
      }}>
        <View style={{
          position: 'absolute',
          top: unit * 2,
          bottom: unit * 2,
          left: unit * 2,
          right: unit * 2,
          borderWidth: Math.max(1, unit * 0.32),
          borderColor: '#000000',
          borderRadius: unit * 1.8,
        }}/>

        <View style={{
          position: 'absolute',
          left: padding,
          top: padding,
          width: innerWidth,
          height: innerHeight,
          overflow: 'hidden',
        }}>
          <View
            onLayout={e => {
              setContentHeight(
                e.nativeEvent.layout.height
              );
            }}
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: innerWidth,
              gap,
              transformOrigin: 'top left',
              transform: [{ scale: fit }],
            }}
          >
            <Text style={{
              ...bold,
              color: '#000000',
              fontSize: (compact ? 12 : 14) * base,
              textAlign: 'center',
            }}>
              KETCH UP
            </Text>

            {line()}

            <Text style={{
              color: '#000000',
              fontSize: 5.2 * base,
              textAlign: 'center',
            }}>
              ПРОДУКЦИЯ СОБСТВЕННОГО ПРИГОТОВЛЕНИЯ
            </Text>

            <Text style={{
              ...bold,
              color: '#000000',
              fontSize: (compact ? 10 : 11) * base,
              textAlign: 'center',
            }}>
              {data.name.toUpperCase()}
            </Text>

            {line()}

            <View style={{ flexDirection: compact ? 'row' : 'column', gap: unit }}>
            <View style={{ flex: compact ? 1.2 : undefined, gap }}>
            <Text style={body}>
              <Text style={bold}>Состав: </Text>
              {data.composition || '—'}
            </Text>

            <Text style={body}>
              <Text style={bold}>Выход порции: </Text>
              {data.yieldText || '—'}
            </Text>

            {!!data.alcoholStrength && (
              <Text style={{ ...body, ...bold }}>
                Крепость: {data.alcoholStrength}
              </Text>
            )}

            </View>
            <View style={{ flex: compact ? 1 : undefined, gap }}>
            <Text style={small}>
              Температура: {data.temperature || '—'}
            </Text>

            <Text style={small}>
              Хранение: {data.conditions || '—'}
            </Text>

            <Text style={small}>
              Срок хранения: {data.shelfLife || '—'}
            </Text>
            {compact && <Text style={small}>Ресторан: {data.restaurant || '—'}</Text>}
            </View>
            </View>

            {line()}

            <View style={{
              flexDirection: 'row',
              gap: unit * 2,
            }}>
              <View style={{ flex: 1, gap }}>
                <Text style={{ ...body, ...bold }}>
                  ИЗГОТОВЛЕНО
                </Text>
                <Text style={small}>
                  {data.manufacturedAt || '—'}
                </Text>
              </View>

              <View style={{ flex: 1, gap }}>
                <Text style={{ ...body, ...bold }}>
                  ГОДЕН ДО
                </Text>
                <Text style={{ ...body, ...bold }}>
                  {data.expiresAt || '—'}
                </Text>
              </View>
            </View>

            {line()}

            {!compact && <Text style={small}>
              Ресторан: {data.restaurant || '—'}
            </Text>}

            <Text style={small}>
              Сотрудник: {data.employee || '—'}
            </Text>

            <Text style={body}>
              Подпись: {'_'.repeat(
                Math.min(22, Math.max(5,
                  Math.floor((widthMm - 7.6) / 2)
                ))
              )}
            </Text>
          </View>
        </View>
      </View>

      <Text style={{
        color: '#888888',
        fontSize: 12,
        textAlign: 'center',
      }}>
        {widthMm} × {heightMm} мм
      </Text>

      {fit < 1 && (
        <Text style={{
          color: '#C77A30',
          fontSize: 12,
          textAlign: 'center',
        }}>
          Много текста для выбранного размера.
          Проверьте читаемость при тестовой печати.
        </Text>
      )}
    </View>
  );
}
