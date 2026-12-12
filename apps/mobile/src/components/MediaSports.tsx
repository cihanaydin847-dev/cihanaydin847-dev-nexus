import { router } from 'expo-router'
import { useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import {
  ARTICLE_CATEGORY_INFO,
  ARTICLE_STATUS_INFO,
  MEDIA_TYPES,
  MEDIA_TYPE_INFO,
  REPORT_REASONS,
  REPORT_REASON_INFO,
  SPORTS,
  SPORT_INFO,
  type ArticleBriefDto,
  type ClubBriefDto,
  type MatchDto,
  type MediaType,
  type OutletBriefDto,
  type ReportReason,
  type Sport,
  type StandingDto,
} from '@hanedan/shared'
import { Choice } from './Dynasty'
import { Badge, Banner, Button, Field, Icon, T, type IconName } from './ui'
import { api, errorMessage } from '@/lib/api'
import { formatRelative } from '@/lib/format'
import { colors, radius, space } from '@/theme'

export const MEDIA_TYPE_OPTIONS = MEDIA_TYPES.map((t) => ({ value: t, label: MEDIA_TYPE_INFO[t].name }))
export const SPORT_OPTIONS = SPORTS.map((s) => ({ value: s, label: SPORT_INFO[s].name }))

function IconBox({ icon, size = 40 }: { icon: string; size?: number }) {
  return (
    <View style={[s.iconBox, { width: size, height: size, borderRadius: size / 3 }]}>
      <Icon name={icon as IconName} size={size * 0.5} color={colors.gold} />
    </View>
  )
}

export function MediaTypeIcon({ type, size }: { type: MediaType; size?: number }) {
  return <IconBox icon={MEDIA_TYPE_INFO[type].icon} size={size} />
}

export function SportIcon({ sport, size }: { sport: Sport; size?: number }) {
  return <IconBox icon={SPORT_INFO[sport].icon} size={size} />
}

/** Yayın kuruluşu satırı (sıralama listesi). */
export function OutletRow({ o, rank, right, testID }: { o: OutletBriefDto; rank?: number; right?: string; testID?: string }) {
  return (
    <Pressable onPress={() => router.push(`/medya/${o.id}`)} style={s.row} accessibilityRole="button" testID={testID ?? 'outlet-row'}>
      {rank ? (
        <T variant="number" style={{ width: 22, textAlign: 'center', color: colors.textMuted }}>
          {rank}
        </T>
      ) : null}
      <MediaTypeIcon type={o.type} />
      <View style={{ flex: 1, gap: 2 }}>
        <T variant="heading" numberOfLines={1}>
          {o.name}
        </T>
        <T variant="caption" numberOfLines={1}>
          {MEDIA_TYPE_INFO[o.type].name} · itibar {o.reputation} · {o.subscribers} abone · {o.articles} haber
        </T>
      </View>
      <View style={{ alignItems: 'flex-end', gap: 2 }}>
        {right ? <Badge text={right} /> : null}
        <T variant="caption">etki {o.influence}</T>
      </View>
    </Pressable>
  )
}

/** Haber satırı (akış, kuruluş sayfası, ana sayfa). */
export function ArticleRow({ a, showStatus, testID }: { a: ArticleBriefDto; showStatus?: boolean; testID?: string }) {
  const total = a.reactions.LIKE + a.reactions.DISLIKE + a.reactions.WOW + a.reactions.ANGRY
  return (
    <Pressable onPress={() => router.push(`/haber/${a.id}`)} style={s.article} accessibilityRole="button" testID={testID ?? 'article-row'}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs, flexWrap: 'wrap' }}>
        {a.headline ? <Badge text="Manşet" tone="crimson" /> : null}
        <Badge text={ARTICLE_CATEGORY_INFO[a.category]} tone="muted" />
        {a.subscribersOnly ? <Badge text="Abonelere özel" /> : null}
        {showStatus && a.status !== 'PUBLISHED' ? <Badge text={ARTICLE_STATUS_INFO[a.status]} tone={a.status === 'HIDDEN' || a.status === 'REJECTED' ? 'crimson' : 'muted'} /> : null}
      </View>
      <T variant="heading" numberOfLines={2}>
        {a.title}
      </T>
      {a.summary ? (
        <T variant="caption" numberOfLines={2}>
          {a.summary}
        </T>
      ) : null}
      <T variant="caption" numberOfLines={1}>
        {a.outlet.name} · {a.author.username} · {a.publishedAt ? formatRelative(a.publishedAt) : formatRelative(a.createdAt)} · {a.reads} okunma · {total} tepki · {a.comments} yorum
      </T>
    </Pressable>
  )
}

/** Spor kulübü satırı. Kadro eksikliği açıkça gösterilir. */
export function ClubRow({ c, right, testID }: { c: ClubBriefDto; right?: string; testID?: string }) {
  const missing = Math.max(0, c.squadTarget - c.athletes)
  return (
    <Pressable onPress={() => router.push(`/kulup/${c.id}`)} style={s.row} accessibilityRole="button" testID={testID ?? 'club-row'}>
      <SportIcon sport={c.sport} />
      <View style={{ flex: 1, gap: 2 }}>
        <T variant="heading" numberOfLines={1}>
          {c.name}
        </T>
        <T variant="caption" numberOfLines={1}>
          {SPORT_INFO[c.sport].name} · kadro {c.athletes}/{c.squadTarget}
          {missing ? ` (${missing} boş)` : ''} · {c.fans} taraftar · prestij {c.prestige}
        </T>
      </View>
      <View style={{ alignItems: 'flex-end', gap: 2 }}>
        {right ? <Badge text={right} /> : null}
        {c.championships ? <Badge text={`${c.championships} şampiyonluk`} tone="success" /> : null}
        <T variant="caption">güç {c.strength}</T>
      </View>
    </Pressable>
  )
}

export function MatchRow({ m, testID }: { m: MatchDto; testID?: string }) {
  return (
    <View style={s.match} testID={testID ?? 'match-row'}>
      <T variant="caption" style={{ width: 44 }}>
        {m.round}. hf
      </T>
      <Pressable style={{ flex: 1 }} onPress={() => router.push(`/kulup/${m.home.id}`)}>
        <T variant="body" numberOfLines={1} style={{ textAlign: 'right' }}>
          {m.home.name}
        </T>
      </Pressable>
      <T variant="number" style={{ minWidth: 64, textAlign: 'center' }}>
        {m.homeScore} – {m.awayScore}
      </T>
      <Pressable style={{ flex: 1 }} onPress={() => router.push(`/kulup/${m.away.id}`)}>
        <T variant="body" numberOfLines={1}>
          {m.away.name}
        </T>
      </Pressable>
      {m.forfeit ? <Badge text="Hükmen" tone="crimson" /> : null}
    </View>
  )
}

export function StandingsTable({ rows, testID }: { rows: StandingDto[]; testID?: string }) {
  const head = ['O', 'G', 'B', 'M', 'A', 'P']
  return (
    <View testID={testID ?? 'standings'}>
      <View style={s.standRow}>
        <T variant="caption" style={{ flex: 1 }}>
          Kulüp
        </T>
        {head.map((h) => (
          <T key={h} variant="caption" style={s.cell}>
            {h}
          </T>
        ))}
      </View>
      {rows.map((r, i) => (
        <Pressable key={r.club.id} style={s.standRow} onPress={() => router.push(`/kulup/${r.club.id}`)} testID="standing-row">
          <T variant="body" numberOfLines={1} style={{ flex: 1 }}>
            {i + 1}. {r.club.name}
          </T>
          {[r.played, r.won, r.drawn, r.lost, r.goalsFor - r.goalsAgainst, r.points].map((v, j) => (
            <T key={j} variant={j === 5 ? 'heading' : 'body'} style={s.cell}>
              {String(v)}
            </T>
          ))}
        </Pressable>
      ))}
      <T variant="caption">O: oynanan · G/B/M: galibiyet/beraberlik/mağlubiyet · A: averaj · P: puan (galibiyet 3, beraberlik 1)</T>
    </View>
  )
}

/** Haber/yorum şikâyet formu. */
export function ReportForm({ path, onDone, testIDPrefix = 'content' }: { path: string; onDone: (hidden: boolean) => void; testIDPrefix?: string }) {
  const [reason, setReason] = useState<ReportReason>('ABUSE')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function send() {
    setBusy(true)
    setError(null)
    try {
      const r = await api.post<{ hidden: boolean }>(path, { reason, note })
      onDone(r.hidden)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <View style={s.report} testID={`${testIDPrefix}-report-form`}>
      <Choice options={REPORT_REASONS.map((r) => ({ value: r, label: REPORT_REASON_INFO[r] }))} value={reason} onChange={setReason} testIDPrefix={`${testIDPrefix}-report-reason`} />
      <Field label="Not (isteğe bağlı)" value={note} onChangeText={setNote} maxLength={280} testID={`${testIDPrefix}-report-note`} />
      <T variant="caption">Şikâyetler kaydedilir. Birden çok oyuncu şikâyet ederse içerik moderatör kararına kadar gizlenir; yazar itiraz edebilir.</T>
      {error ? <Banner text={error} /> : null}
      <Button title="Şikâyeti gönder" variant="danger" onPress={send} loading={busy} testID={`${testIDPrefix}-report-submit`} />
    </View>
  )
}

/** Gizlenen içerik için itiraz formu. */
export function AppealForm({ path, onDone, testIDPrefix = 'content' }: { path: string; onDone: () => void; testIDPrefix?: string }) {
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function send() {
    setBusy(true)
    setError(null)
    try {
      await api.post(path, { note })
      onDone()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <View style={s.report} testID={`${testIDPrefix}-appeal-form`}>
      <Field label="İtiraz gerekçesi" value={note} onChangeText={setNote} maxLength={500} multiline hint="Her içerik için bir kez itiraz edilebilir; moderatör karar verir." testID={`${testIDPrefix}-appeal-note`} />
      {error ? <Banner text={error} /> : null}
      <Button title="İtiraz et" onPress={send} loading={busy} testID={`${testIDPrefix}-appeal-submit`} />
    </View>
  )
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: 8 },
  article: { gap: 4, paddingVertical: 8 },
  iconBox: { alignItems: 'center', justifyContent: 'center', backgroundColor: colors.goldDim },
  match: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: 6 },
  standRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 5, gap: 4 },
  cell: { width: 28, textAlign: 'center' },
  report: { gap: space.sm, padding: space.md, borderRadius: radius.md, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
})
