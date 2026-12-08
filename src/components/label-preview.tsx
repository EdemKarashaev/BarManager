import { StyleSheet, Text, View } from 'react-native';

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
}: {
  data: LabelPreviewData;
}) {
  return (
    <View style={s.container}>
      <View style={s.label}>
        <Text style={s.brand}>KETCH UP</Text>

        <Text style={s.subtitle}>
          ПРОДУКЦИЯ СОБСТВЕННОГО ПРИГОТОВЛЕНИЯ
        </Text>

        <View style={s.line}/>

        <Text style={s.name}>
          {data.name.toUpperCase()}
        </Text>

        <View style={s.line}/>

        <Text style={s.text}>
          <Text style={s.bold}>Состав: </Text>
          {data.composition || '—'}
        </Text>

        <Text style={s.text}>
          <Text style={s.bold}>Выход порции: </Text>
          {data.yieldText || '—'}
        </Text>

        {!!data.alcoholStrength && (
          <Text style={s.text}>
            <Text style={s.bold}>Крепость: </Text>
            {data.alcoholStrength}
          </Text>
        )}

        <Text style={s.text}>
          <Text style={s.bold}>Температура: </Text>
          {data.temperature || '—'}
        </Text>

        <Text style={s.text}>
          <Text style={s.bold}>Хранение: </Text>
          {data.conditions || '—'}
        </Text>

        <Text style={s.text}>
          <Text style={s.bold}>Срок хранения: </Text>
          {data.shelfLife || '—'}
        </Text>

        <View style={s.line}/>

        <Text style={s.date}>
          Изготовлено: {data.manufacturedAt || '—'}
        </Text>

        <Text style={s.expiry}>
          ГОДЕН ДО: {data.expiresAt || '—'}
        </Text>

        <View style={s.line}/>

        <Text style={s.text}>
          Ресторан: {data.restaurant || '—'}
        </Text>

        <Text style={s.text}>
          Сотрудник: {data.employee || '—'}
        </Text>

        <Text style={s.signature}>
          Подпись: __________________
        </Text>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  container: {
    width: '100%',
    maxWidth: 360,
    alignSelf: 'center',
    backgroundColor: '#FFFFFF',
    padding: 10,
    borderRadius: 4,
  },
  label: {
    minHeight: 340,
    borderWidth: 1.5,
    borderColor: '#000000',
    borderRadius: 6,
    padding: 12,
    gap: 5,
  },
  brand: {
    color: '#000000',
    fontSize: 28,
    fontWeight: '900',
    textAlign: 'center',
    letterSpacing: 1,
  },
  subtitle: {
    color: '#000000',
    fontSize: 8,
    fontWeight: '600',
    textAlign: 'center',
  },
  name: {
    color: '#000000',
    fontSize: 22,
    fontWeight: '900',
    textAlign: 'center',
  },
  line: {
    height: 1,
    backgroundColor: '#000000',
    marginVertical: 3,
  },
  text: {
    color: '#000000',
    fontSize: 12,
    lineHeight: 16,
  },
  bold: {
    fontWeight: '700',
  },
  date: {
    color: '#000000',
    fontSize: 12,
    fontWeight: '600',
  },
  expiry: {
    color: '#000000',
    fontSize: 14,
    fontWeight: '900',
  },
  signature: {
    color: '#000000',
    fontSize: 13,
    marginTop: 8,
    marginBottom: 4,
  },
});
