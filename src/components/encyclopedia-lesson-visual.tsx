import { Image } from 'expo-image';
import { StyleSheet, Text, View } from 'react-native';
import type { Article } from '@/lib/encyclopedia';
import { useAppTheme } from '@/providers/theme';

const photos = {
  shake: require('../../assets/encyclopedia/lessons/shake.jpg'),
  ice: require('../../assets/encyclopedia/lessons/ice.jpg'),
  garden: require('../../assets/encyclopedia/lessons/garden.jpg'),
  aperitif: require('../../assets/encyclopedia/lessons/aperitif.jpg'),
  infusion: require('../../assets/encyclopedia/lessons/infusion.jpg'),
  milk: require('../../assets/encyclopedia/lessons/milk.jpg'),
  coffee: require('../../assets/encyclopedia/lessons/coffee.jpg'),
  wine: require('../../assets/encyclopedia/lessons/wine.jpg'),
  measure: require('../../assets/encyclopedia/lessons/measure.jpg'),
  citrus: require('../../assets/encyclopedia/lessons/citrus.jpg'),
  cordial: require('../../assets/encyclopedia/lessons/cordial.jpg'),
  glass: require('../../assets/encyclopedia/lessons/glass.jpg'),
  hot: require('../../assets/encyclopedia/lessons/hot.jpg'),
  station: require('../../assets/encyclopedia/lessons/station.jpg'),
  gin: require('../../assets/encyclopedia/lessons/gin.jpg'),
  negroni: require('../../assets/encyclopedia/lessons/negroni.jpg'),
  fermentation: require('../../assets/encyclopedia/lessons/fermentation.jpg'),
  guest: require('../../assets/encyclopedia/lessons/guest.jpg'),
  espresso: require('../../assets/encyclopedia/lessons/espresso.jpg'),
  strain: require('../../assets/encyclopedia/lessons/strain.jpg'),
  'milk-foam': require('../../assets/encyclopedia/lessons/milk-foam.jpg'),
  'syrup': require('../../assets/encyclopedia/lessons/syrup.jpg'),
  'puree': require('../../assets/encyclopedia/lessons/puree.jpg'),
  'cold-coffee': require('../../assets/encyclopedia/lessons/cold-coffee.jpg'),
  'prep': require('../../assets/encyclopedia/lessons/prep.jpg'),
  'matcha': require('../../assets/encyclopedia/lessons/matcha.jpg'),
  'wine-grapes': require('../../assets/encyclopedia/lessons/wine-grapes.jpg'),
  'wine-pairing': require('../../assets/encyclopedia/lessons/wine-pairing.jpg'),
  'wine-service': require('../../assets/encyclopedia/lessons/wine-service.jpg'),
  'ice-station': require('../../assets/encyclopedia/lessons/ice-station.jpg'),
  'ice-lab': require('../../assets/encyclopedia/lessons/ice-lab.jpg'),
  'sparkling': require('../../assets/encyclopedia/lessons/sparkling.jpg'),
  'classic-mai-tai': require('../../assets/encyclopedia/lessons/classic-mai-tai.jpg'),
  'classic-mojito': require('../../assets/encyclopedia/lessons/classic-mojito.jpg'),
  'classic-pina-colada': require('../../assets/encyclopedia/lessons/classic-pina-colada.jpg'),
  'classic-singapore-sling': require('../../assets/encyclopedia/lessons/classic-singapore-sling.jpg'),
  'classic-aperol-spritz': require('../../assets/encyclopedia/lessons/classic-aperol-spritz.jpg'),
  'classic-paloma': require('../../assets/encyclopedia/lessons/classic-paloma.jpg'),
  'classic-negroni': require('../../assets/encyclopedia/lessons/classic-negroni.jpg'),
  'classic-margarita': require('../../assets/encyclopedia/lessons/classic-margarita.jpg'),
  'classic-daiquiri': require('../../assets/encyclopedia/lessons/classic-daiquiri.jpg'),
  'classic-moscow-mule': require('../../assets/encyclopedia/lessons/classic-moscow-mule.jpg'),
  'classic-white-russian': require('../../assets/encyclopedia/lessons/classic-white-russian.jpg'),
  'classic-el-presidente': require('../../assets/encyclopedia/lessons/classic-el-presidente.jpg'),
  'classic-gin-basil-smash': require('../../assets/encyclopedia/lessons/classic-gin-basil-smash.jpg'),
  'classic-cuba-libre': require('../../assets/encyclopedia/lessons/classic-cuba-libre.jpg'),
  'classic-bloody-mary': require('../../assets/encyclopedia/lessons/classic-bloody-mary.jpg'),
  'classic-sangria-pitcher': require('../../assets/encyclopedia/lessons/classic-sangria-pitcher.jpg'),
  'classic-sangria': require('../../assets/encyclopedia/lessons/classic-sangria.jpg'),
  'classic-campari-spritz': require('../../assets/encyclopedia/lessons/classic-campari-spritz.jpg'),
} as const;
type Visual = NonNullable<Article['visual']>;
const palette = [
  { bg: '#FCE8C7', ink: '#63390C' },
  { bg: '#DCEDE5', ink: '#21503A' },
  { bg: '#F4DDE4', ink: '#70283E' },
];

export function LessonPhoto({ visual, thumb = false }: { visual: Pick<Visual, 'image' | 'caption'>; thumb?: boolean }) {
  const { colors } = useAppTheme();
  return <View style={thumb ? styles.thumbnail : styles.photoWrap}>
    <Image source={photos[visual.image]} contentFit={thumb ? 'cover' : 'contain'} style={thumb ? styles.thumbImage : styles.photo}
      accessibilityLabel={visual.caption} />
    {!thumb && <Text style={{ color: colors.muted, fontSize: 12, lineHeight: 18 }}>{visual.caption} · Учебная иллюстрация</Text>}
  </View>;
}

export function LessonReferenceCards({ visual }: { visual: Visual }) {
  return <View style={styles.cards} accessibilityLabel="Ключевые ориентиры">
    {visual.cards.map((card, index) => {
      const color = palette[index % palette.length];
      return <View key={card.label} style={[styles.fact, { backgroundColor: color.bg }]}>
        <Text style={[styles.factLabel, { color: color.ink }]}>{card.label}</Text>
        <Text style={[styles.factValue, { color: color.ink }]}>{card.value}</Text>
        <Text style={[styles.factDetail, { color: color.ink }]}>{card.detail}</Text>
      </View>;
    })}
  </View>;
}

export function LessonFlow({ visual }: { visual: Visual }) {
  const { colors } = useAppTheme();
  return <View style={[styles.flow, { backgroundColor: colors.surface, borderColor: colors.border }]}>
    <Text accessibilityRole="header" style={{ color: colors.text, fontSize: 18, fontWeight: '700' }}>Рабочая последовательность</Text>
    {visual.flow.map((step, index) => <View key={step} style={styles.stepRow}>
      <View style={styles.marker}>
        <Text style={{ color: '#36220B', fontWeight: '800', fontSize: 13 }}>{index + 1}</Text>
      </View>
      <Text style={{ color: colors.text, fontSize: 15, lineHeight: 22, flex: 1 }}>{step}</Text>
    </View>)}
    <Text style={{ color: colors.muted, fontSize: 12, lineHeight: 18 }}>Учебная схема: точные параметры и порядок — в действующей ТТК.</Text>
  </View>;
}

const styles = StyleSheet.create({
  photoWrap: { gap: 5 },
  photo: { aspectRatio: 1.25, width: '100%', borderRadius: 14, backgroundColor: '#19140F' },
  thumbnail: { width: 82, height: 82 },
  thumbImage: { width: '100%', height: '100%', borderRadius: 10, backgroundColor: '#433321' },
  cards: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  fact: { flexGrow: 1, flexBasis: 135, borderRadius: 12, padding: 12, gap: 4, minWidth: 130 },
  factLabel: { fontSize: 11, letterSpacing: 0.6, fontWeight: '800' },
  factValue: { fontSize: 23, lineHeight: 29, fontWeight: '800' },
  factDetail: { fontSize: 13, lineHeight: 18 },
  flow: { borderWidth: 1, borderRadius: 14, padding: 15, gap: 10 },
  stepRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  marker: { width: 30, height: 30, borderRadius: 15, backgroundColor: '#E8B96E', alignItems: 'center', justifyContent: 'center' },
});
