// Henüz geliştirilmemiş bölümleri, açılacakları aşamayla birlikte dürüstçe listeler. Tıklanamaz.
import { View } from 'react-native'
import { Card, Divider, Icon, PhaseBadge, T, type IconName } from './ui'
import { colors, space } from '@/theme'

export interface RoadmapItem {
  icon: IconName
  title: string
  text: string
  phase: number
}

export function Roadmap({ items }: { items: RoadmapItem[] }) {
  return (
    <Card>
      {items.map((it, i) => (
        <View key={it.title}>
          {i > 0 ? <Divider /> : null}
          <View style={{ flexDirection: 'row', gap: space.md, alignItems: 'center', paddingVertical: 6 }} accessibilityLabel={`${it.title}, Aşama ${it.phase} ile açılacak`}>
            <Icon name={it.icon} color={colors.textMuted} size={22} />
            <View style={{ flex: 1, gap: 2 }}>
              <T variant="body" style={{ fontSize: 14 }}>
                {it.title}
              </T>
              <T variant="caption">{it.text}</T>
            </View>
            <PhaseBadge phase={it.phase} />
          </View>
        </View>
      ))}
    </Card>
  )
}
