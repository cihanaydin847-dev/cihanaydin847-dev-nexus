import { useEffect, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { SEASON_LENGTH_DAYS, SEASON_PHASES, type SeasonDto } from '@hanedan/shared'
import { Card, Icon, T } from './ui'
import { formatRemaining } from '@/lib/format'
import { colors, fonts, radius, space } from '@/theme'

/** Sezon geri sayımı ve 30 günlük aşama çizelgesi. */
export function SeasonCard({ season }: { season: SeasonDto }) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(t)
  }, [])
  const remaining = new Date(season.endsAt).getTime() - now
  return (
    <Card testID="season-card">
      <View style={s.top}>
        <View style={{ gap: 2, flex: 1 }}>
          <T variant="label" style={{ color: colors.gold, letterSpacing: 1.2 }}>
            SEZON {season.number} · GÜN {season.day}/{SEASON_LENGTH_DAYS}
          </T>
          <T variant="title" style={{ fontSize: 20 }}>
            {season.phase.name}
          </T>
        </View>
        <View style={s.timer}>
          <Icon name="timer-sand" size={16} color={colors.goldBright} />
          <T variant="body" style={{ fontFamily: fonts.semibold, fontSize: 14, color: colors.goldBright }} testID="season-remaining">
            {formatRemaining(remaining)}
          </T>
        </View>
      </View>
      <T variant="caption" style={{ color: colors.textSecondary }}>
        {season.phase.text}
      </T>
      <View style={s.track}>
        {SEASON_PHASES.map((p) => {
          const len = p.toDay - p.fromDay + 1
          const filled = Math.min(Math.max(season.day - p.fromDay + 1, 0), len) / len
          return (
            <View key={p.id} style={[s.segment, { flex: len }]}>
              <View style={[s.fill, { width: `${filled * 100}%` }, p.id === season.phase.id && { backgroundColor: colors.goldBright }]} />
            </View>
          )
        })}
      </View>
      <View style={s.legend}>
        {SEASON_PHASES.map((p) => (
          <T key={p.id} variant="caption" style={[s.legendItem, p.id === season.phase.id && { color: colors.goldBright }]} numberOfLines={1}>
            {p.name.split(' ')[0]}
          </T>
        ))}
      </View>
    </Card>
  )
}

const s = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  timer: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: colors.goldDim, borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 6 },
  track: { flexDirection: 'row', gap: 3, height: 6 },
  segment: { backgroundColor: 'rgba(255,255,255,0.06)', borderRadius: 3, overflow: 'hidden' },
  fill: { height: '100%', backgroundColor: colors.gold },
  legend: { flexDirection: 'row', justifyContent: 'space-between' },
  legendItem: { fontSize: 10, flex: 1, textAlign: 'center' },
})
