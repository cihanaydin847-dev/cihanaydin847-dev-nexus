import { router } from 'expo-router'
import { Pressable, StyleSheet, View } from 'react-native'
import {
  ELECTION_PHASE_INFO,
  LAW_KIND_INFO,
  LAW_STATUS_INFO,
  OFFICE_INFO,
  type ElectionBriefDto,
  type LawBriefDto,
  type OfficeHolderDto,
  type PartyBriefDto,
  type PlayerRef,
} from '@hanedan/shared'
import { Badge, Icon, T, type IconName } from './ui'
import { formatDateTime, formatRelative } from '@/lib/format'
import { colors, radius, space } from '@/theme'

/** Parti rozeti: kısaltma, parti renginde */
export function PartyChip({ p }: { p: { abbreviation: string; color: string } | null }) {
  if (!p) return <Badge text="Partisiz" tone="muted" />
  return (
    <View style={[s.chip, { borderColor: p.color, backgroundColor: `${p.color}26` }]}>
      <T variant="label" style={{ color: colors.text }}>
        {p.abbreviation}
      </T>
    </View>
  )
}

export function PlayerLink({ p, testID }: { p: PlayerRef; testID?: string }) {
  return (
    <Pressable onPress={() => router.push(`/oyuncu/${p.id}`)} accessibilityRole="link" testID={testID}>
      <T variant="body" style={{ color: colors.goldBright }}>
        {p.username}
      </T>
    </Pressable>
  )
}

export function PartyRow({ p, testID }: { p: PartyBriefDto; testID?: string }) {
  return (
    <Pressable onPress={() => router.push(`/parti/${p.id}`)} style={s.row} accessibilityRole="button" testID={testID ?? 'party-row'}>
      <View style={[s.dot, { backgroundColor: p.color }]} />
      <View style={{ flex: 1, gap: 2 }}>
        <T variant="heading" numberOfLines={1}>
          {p.name} ({p.abbreviation})
        </T>
        <T variant="caption" numberOfLines={1}>
          {p.ideology ? `${p.ideology} · ` : ''}
          {p.members} üye · {p.seats} sandalye · genel başkan {p.chair.username}
        </T>
      </View>
      <Icon name="chevron-right" color={colors.textMuted} />
    </Pressable>
  )
}

export function electionPhaseText(e: ElectionBriefDto) {
  switch (e.phase) {
    case 'SCHEDULED':
      return `Adaylık ${formatRelative(e.candidacyOpensAt)} açılır (${formatDateTime(e.candidacyOpensAt)})`
    case 'CANDIDACY':
      return `Adaylık sürüyor · oy verme ${formatDateTime(e.votingOpensAt)}`
    case 'VOTING':
      return `Oy verme sürüyor · ${formatDateTime(e.votingClosesAt)} kapanır · katılım ${e.turnout}`
    case 'COUNTING':
      return 'Oy verme bitti, sayım bekleniyor'
    default:
      return `Sonuçlandı · katılım ${e.turnout}`
  }
}

export function ElectionRow({ e, testID }: { e: ElectionBriefDto; testID?: string }) {
  const live = e.phase === 'VOTING' || e.phase === 'CANDIDACY'
  return (
    <Pressable onPress={() => router.push(`/secim/${e.id}`)} style={s.row} accessibilityRole="button" testID={testID ?? `election-${e.kind}`}>
      <View style={s.iconBox}>
        <Icon name={e.kind === 'PARLIAMENT' ? 'account-group-outline' : e.kind === 'GOVERNOR' ? 'city-variant-outline' : 'bank-outline'} size={18} color={colors.gold} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <T variant="heading" numberOfLines={2}>
          {e.name}
        </T>
        <T variant="caption">{electionPhaseText(e)}</T>
        <T variant="caption">{e.candidates} aday</T>
      </View>
      <Badge text={ELECTION_PHASE_INFO[e.phase]} tone={live ? 'gold' : e.phase === 'COUNTED' ? 'success' : 'muted'} />
    </Pressable>
  )
}

export function LawRow({ l, testID }: { l: LawBriefDto; testID?: string }) {
  return (
    <Pressable onPress={() => router.push(`/kanun/${l.id}`)} style={s.row} accessibilityRole="button" testID={testID ?? 'law-row'}>
      <View style={s.iconBox}>
        <Icon name={LAW_KIND_INFO[l.kind].icon as IconName} size={18} color={colors.gold} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <T variant="heading" numberOfLines={2}>
          {l.number}. {l.title}
        </T>
        <T variant="caption">
          {LAW_KIND_INFO[l.kind].name} · {l.proposer.username} · kabul {l.yes} · ret {l.no} · çekimser {l.abstain}
        </T>
        <T variant="caption">{l.status === 'VOTING' ? `Oylama ${formatDateTime(l.votingEndsAt)} biter` : `${LAW_STATUS_INFO[l.status]} · ${formatRelative(l.decidedAt!)}`}</T>
      </View>
      <Badge text={LAW_STATUS_INFO[l.status]} tone={l.status === 'VOTING' ? 'gold' : l.status === 'PASSED' ? 'success' : 'muted'} />
    </Pressable>
  )
}

export function OfficeRow({ o, testID }: { o: OfficeHolderDto; testID?: string }) {
  const info = OFFICE_INFO[o.office]
  return (
    <View style={s.row} testID={testID ?? `office-${o.office}`}>
      <View style={s.iconBox}>
        <Icon name={info.icon as IconName} size={18} color={colors.gold} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <T variant="heading">{info.name}</T>
        {o.holder ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' }}>
            <PlayerLink p={o.holder} />
            {o.party ? <PartyChip p={o.party} /> : null}
            {o.since ? <T variant="caption">· {formatRelative(o.since)}</T> : null}
          </View>
        ) : (
          <T variant="caption">Boş — {info.method.toLocaleLowerCase('tr-TR')}</T>
        )}
      </View>
    </View>
  )
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: 8 },
  iconBox: { width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.goldDim },
  dot: { width: 14, height: 14, borderRadius: 7 },
  chip: { borderWidth: 1, borderRadius: radius.sm, paddingHorizontal: 6, paddingVertical: 1 },
})
