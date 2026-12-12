// Hanedan arması: profil fotoğrafı yükleme gelene kadar 12 hazır armadan biri seçilir.
import { MaterialCommunityIcons } from '@expo/vector-icons'
import { Pressable, StyleSheet, View } from 'react-native'
import { AVATAR_COUNT } from '@hanedan/shared'
import { colors } from '@/theme'
import type { IconName } from './ui'

export const EMBLEMS: Array<{ icon: IconName; bg: string; name: string }> = [
  { icon: 'crown', bg: '#3A2B10', name: 'Taç' },
  { icon: 'shield-crown', bg: '#2A1A22', name: 'Kalkan' },
  { icon: 'sword-cross', bg: '#1B2433', name: 'Kılıçlar' },
  { icon: 'chess-rook', bg: '#222A1E', name: 'Kale' },
  { icon: 'castle', bg: '#2B2118', name: 'Hisar' },
  { icon: 'chess-knight', bg: '#1E2230', name: 'Süvari' },
  { icon: 'feather', bg: '#2A2414', name: 'Tüy' },
  { icon: 'anchor', bg: '#13262B', name: 'Çapa' },
  { icon: 'star-four-points', bg: '#2C1D12', name: 'Yıldız' },
  { icon: 'leaf', bg: '#18291D', name: 'Yaprak' },
  { icon: 'fire', bg: '#331611', name: 'Ateş' },
  { icon: 'diamond-stone', bg: '#1A1F33', name: 'Elmas' },
]
if (EMBLEMS.length !== AVATAR_COUNT) throw new Error('Arma sayısı AVATAR_COUNT ile aynı olmalı')

export function Emblem({ index, size = 48 }: { index: number; size?: number }) {
  const e = EMBLEMS[index] ?? EMBLEMS[0]!
  return (
    <View
      style={[
        styles.emblem,
        { width: size, height: size, borderRadius: size * 0.32, backgroundColor: e.bg, borderWidth: size > 60 ? 2 : 1 },
      ]}
      accessibilityLabel={`${e.name} arması`}
    >
      <MaterialCommunityIcons name={e.icon} size={size * 0.5} color={colors.goldBright} />
    </View>
  )
}

export function EmblemPicker({ value, onChange }: { value: number; onChange: (i: number) => void }) {
  return (
    <View style={styles.grid} accessibilityRole="radiogroup" accessibilityLabel="Arma seçimi">
      {EMBLEMS.map((e, i) => (
        <Pressable
          key={e.name}
          onPress={() => onChange(i)}
          accessibilityRole="radio"
          accessibilityState={{ checked: value === i }}
          accessibilityLabel={e.name}
          testID={`emblem-${i}`}
          style={[styles.option, value === i && styles.optionActive]}
        >
          <Emblem index={i} size={46} />
        </Pressable>
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  emblem: { alignItems: 'center', justifyContent: 'center', borderColor: colors.borderStrong },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, justifyContent: 'center' },
  option: { padding: 4, borderRadius: 18, borderWidth: 2, borderColor: 'transparent' },
  optionActive: { borderColor: colors.gold, backgroundColor: colors.goldDim },
})
