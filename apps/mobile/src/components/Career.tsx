// Kariyer ekranlarında ortak bileşenler: ilan satırı, işveren kimliği, sözleşme kartı, başvuru kartları, kariyer geçmişi.
import { router } from 'expo-router'
import { useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import {
  CONTRACT_END_INFO,
  JOB_APPLICATION_STATUS_INFO,
  LISTING_STATUS_INFO,
  OCCUPATIONS,
  OCCUPATION_INFO,
  formatAkce,
  type ContractDto,
  type EmployerRefDto,
  type JobApplicationDto,
  type JobListingDto,
  type Occupation,
  type PublicCareerDto,
} from '@hanedan/shared'
import { Emblem } from './Emblem'
import { Badge, Banner, Button, Card, Divider, Field, Icon, Row, T, type IconName } from './ui'
import { api, errorMessage } from '@/lib/api'
import { confirm } from '@/lib/confirm'
import { formatDate, formatRelative, formatRemaining } from '@/lib/format'
import { useApi } from '@/lib/useApi'
import { colors, radius, space } from '@/theme'

export const occName = (o: Occupation) => OCCUPATION_INFO[o].name
export const occIcon = (o: Occupation) => OCCUPATION_INFO[o].icon as IconName
export const OCCUPATION_OPTIONS = OCCUPATIONS.map((o) => ({ value: o, label: OCCUPATION_INFO[o].name }))

export function Stars({ rating, count }: { rating: number | null; count: number }) {
  if (rating === null) return <T variant="caption">Henüz puan yok</T>
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
      <Icon name="star" size={14} color={colors.gold} />
      <T variant="caption" style={{ color: colors.goldBright }}>
        {rating.toFixed(1)} ({count})
      </T>
    </View>
  )
}

/** İşveren adı + türü; oyuncuya ya da hanedana bağlantı verir. */
export function EmployerLine({ e }: { e: EmployerRefDto }) {
  const go = () => router.push(e.type === 'PLAYER' ? `/oyuncu/${e.id}` : e.type === 'DYNASTY' ? `/hanedan/${e.id}` : `/sirket/${e.id}`)
  return (
    <Pressable onPress={go} style={s.row} accessibilityRole="link">
      <Emblem index={e.emblem} size={32} />
      <View style={{ flex: 1, gap: 2 }}>
        <T variant="body" style={{ fontSize: 14 }} numberOfLines={1}>
          {e.name}
        </T>
        <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'center' }}>
          <T variant="caption">{e.type === 'PLAYER' ? 'Bireysel işveren' : e.type === 'DYNASTY' ? 'Hanedan' : 'Şirket'}</T>
          <Stars rating={e.rating} count={e.reviewCount} />
        </View>
      </View>
    </Pressable>
  )
}

export function ListingRow({ l, onPress }: { l: JobListingDto; onPress?: () => void }) {
  return (
    <Pressable onPress={onPress ?? (() => router.push(`/is-ilani/${l.id}`))} style={s.row} accessibilityRole="button" testID="listing-row">
      <View style={s.iconBox}>
        <Icon name={occIcon(l.occupation)} size={18} color={colors.gold} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <T variant="heading" numberOfLines={1}>
          {l.title}
        </T>
        <T variant="caption" numberOfLines={1}>
          {occName(l.occupation)} · {l.employer.name} · {l.filled}/{l.openings} kadro
        </T>
      </View>
      <View style={{ alignItems: 'flex-end', gap: 2 }}>
        <T variant="body" style={{ color: colors.goldBright, fontSize: 14 }}>
          {formatAkce(l.dailySalary)}
        </T>
        <T variant="caption">{l.status === 'OPEN' ? 'günlük' : LISTING_STATUS_INFO[l.status]}</T>
      </View>
      {l.pendingApplications ? <Badge text={String(l.pendingApplications)} tone="crimson" /> : null}
    </Pressable>
  )
}

/** Etkin ya da sona ermiş sözleşmenin özeti. */
export function ContractSummary({ c }: { c: ContractDto }) {
  return (
    <>
      <EmployerLine e={c.employer} />
      <Divider />
      <Row label="Pozisyon" value={`${c.title} (${occName(c.occupation)})`} testID="contract-title" />
      <Row label="Günlük maaş" value={formatAkce(c.dailySalary)} testID="contract-salary" />
      <Row label="Başlangıç" value={formatDate(c.startedAt)} />
      {c.status === 'ACTIVE' ? (
        <>
          {c.nextPayAt ? <Row label="Sonraki maaş" value={formatRemaining(new Date(c.nextPayAt).getTime() - Date.now())} testID="contract-next-pay" /> : null}
          <Row label="Sözleşme sonu" value={c.endsAt ? formatDate(c.endsAt) : 'Süresiz'} />
        </>
      ) : (
        <Row label="Bitiş" value={`${c.endedAt ? formatDate(c.endedAt) : ''} · ${c.endReason ? CONTRACT_END_INFO[c.endReason] : ''}`} />
      )}
      <Row label="Toplam alınan" value={formatAkce(c.totalPaid)} testID="contract-total-paid" />
      {c.owed !== '0' ? <Row label="Ödenmemiş alacak" value={<T variant="body" style={{ color: colors.danger }}>{formatAkce(c.owed)}</T>} /> : null}
    </>
  )
}

/** Oyuncunun kendi başvurusu: teklifi kabul/ret, başvuruyu geri çekme. */
export function MyApplicationCard({ a, onDone }: { a: JobApplicationDto; onDone: () => void }) {
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  async function act(kind: 'accept' | 'decline' | 'withdraw') {
    if (kind === 'accept') {
      const ok = await confirm('Teklifi kabul et', `${a.listing.employer.name} bünyesinde ${a.listing.title} olarak işe başlayacaksın. Mevcut bir işin varsa o sözleşme sona erer.`, 'Kabul et', false)
      if (!ok) return
    }
    setBusy(kind)
    setError(null)
    try {
      if (kind === 'withdraw') await api.del(`/careers/applications/${a.id}`)
      else await api.post(`/careers/applications/${a.id}/${kind}`, {})
      onDone()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(null)
    }
  }
  const open = a.status === 'PENDING' || a.status === 'OFFERED'
  return (
    <View style={s.box} testID={`my-application-${a.status}`}>
      <Pressable onPress={() => router.push(`/is-ilani/${a.listing.id}`)} accessibilityRole="link">
        <T variant="heading">{a.listing.title}</T>
        <T variant="caption">
          {a.listing.employer.name} · {formatAkce(a.listing.dailySalary)}/gün · {formatRelative(a.createdAt)}
        </T>
      </Pressable>
      <Badge text={JOB_APPLICATION_STATUS_INFO[a.status]} tone={a.status === 'OFFERED' ? 'success' : open ? 'gold' : 'muted'} />
      {a.status === 'OFFERED' ? (
        <>
          {a.offerNote ? <T variant="body" style={{ fontSize: 14 }}>“{a.offerNote}”</T> : null}
          {a.offerExpiresAt ? <T variant="caption">Teklifin geçerlilik süresi: {formatRemaining(new Date(a.offerExpiresAt).getTime() - Date.now())}</T> : null}
        </>
      ) : null}
      {error ? <Banner text={error} /> : null}
      {a.status === 'OFFERED' ? (
        <View style={s.actions}>
          <Button title="Kabul et" onPress={() => act('accept')} loading={busy === 'accept'} style={{ flex: 1 }} testID="offer-accept" />
          <Button title="Reddet" variant="ghost" onPress={() => act('decline')} loading={busy === 'decline'} style={{ flex: 1 }} testID="offer-decline" />
        </View>
      ) : a.status === 'PENDING' ? (
        <Button title="Başvuruyu geri çek" variant="ghost" onPress={() => act('withdraw')} loading={busy === 'withdraw'} testID="application-withdraw" />
      ) : null}
    </View>
  )
}

/** İşverenin değerlendirdiği başvuru: teklif ver / reddet. */
export function ApplicantCard({ a, onDone }: { a: JobApplicationDto; onDone: () => void }) {
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  async function act(kind: 'offer' | 'reject') {
    setBusy(kind)
    setError(null)
    try {
      await api.post(`/careers/applications/${a.id}/${kind}`, kind === 'offer' ? { note: note.trim() } : {})
      onDone()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(null)
    }
  }
  return (
    <View style={s.box} testID="applicant-card">
      <Pressable onPress={() => router.push(`/oyuncu/${a.applicant.id}`)} style={s.row} accessibilityRole="link">
        <Emblem index={a.applicant.avatar} size={36} />
        <View style={{ flex: 1, gap: 2 }}>
          <T variant="heading">{a.applicant.username}</T>
          <T variant="caption">
            İtibar {a.applicant.reputation} · {a.applicant.experienceDays} gün iş deneyimi · {formatRelative(a.createdAt)}
          </T>
        </View>
        <Badge text={JOB_APPLICATION_STATUS_INFO[a.status]} tone={a.status === 'PENDING' ? 'gold' : 'muted'} />
      </Pressable>
      {a.message ? <T variant="body" style={{ fontSize: 14 }}>“{a.message}”</T> : null}
      {error ? <Banner text={error} /> : null}
      {a.status === 'PENDING' ? (
        <>
          <Field label="Teklif notu (isteğe bağlı)" value={note} onChangeText={setNote} maxLength={280} placeholder="ör. Yarın başlayabilirsin" testID="offer-note" />
          <View style={s.actions}>
            <Button title="İş teklif et" onPress={() => act('offer')} loading={busy === 'offer'} style={{ flex: 1 }} testID="applicant-offer" />
            <Button title="Reddet" variant="ghost" onPress={() => act('reject')} loading={busy === 'reject'} style={{ flex: 1 }} testID="applicant-reject" />
          </View>
        </>
      ) : a.status === 'OFFERED' ? (
        <>
          <T variant="caption">Teklif verildi; adayın yanıtı bekleniyor.</T>
          <Button title="Teklifi geri al" variant="ghost" onPress={() => act('reject')} loading={busy === 'reject'} />
        </>
      ) : null}
    </View>
  )
}

const END_ICON: Record<string, IconName> = { RESIGNED: 'exit-run', FIRED: 'account-remove-outline', EXPIRED: 'calendar-check-outline', UNPAID: 'cash-remove', EMPLOYER_DISSOLVED: 'flag-remove-outline', REPLACED: 'swap-horizontal' }

/** Herkese açık kariyer geçmişi: şu anki iş, önceki işler ve meslek başına deneyim (maaşlar gizli). */
export function CareerHistory({ profileId }: { profileId: string }) {
  const { data, error } = useApi<PublicCareerDto>(`/careers/profile/${profileId}`)
  const entries = data ? [...(data.current ? [data.current] : []), ...data.history] : []
  return (
    <Card testID="career-history">
      {error ? <T variant="caption">{error}</T> : null}
      {data && entries.length === 0 ? <T variant="caption">Henüz hiçbir işte çalışmadı.</T> : null}
      {data?.experience.length ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {data.experience.map((e) => (
            <Badge key={e.occupation} text={`${occName(e.occupation)} · ${e.days} gün`} tone="muted" />
          ))}
        </View>
      ) : null}
      {entries.map((e, i) => (
        <View key={`${e.employer.id}-${e.startedAt}`}>
          {i > 0 || data?.experience.length ? <Divider /> : null}
          <View style={s.row}>
            <View style={s.iconBox}>
              <Icon name={e.endedAt ? (END_ICON[e.endReason ?? ''] ?? 'briefcase-outline') : occIcon(e.occupation)} size={16} color={colors.gold} />
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <T variant="body" style={{ fontSize: 14 }} numberOfLines={1}>
                {e.title} · {e.employer.name}
              </T>
              <T variant="caption">
                {occName(e.occupation)} · {formatDate(e.startedAt)}
                {e.endedAt ? ` – ${formatDate(e.endedAt)} (${e.endReason ? CONTRACT_END_INFO[e.endReason] : 'Bitti'})` : ' – bugün'}
              </T>
            </View>
          </View>
        </View>
      ))}
    </Card>
  )
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: 8 },
  iconBox: { width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.goldDim },
  box: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: space.md, gap: space.sm, backgroundColor: colors.surfaceHigh },
  actions: { flexDirection: 'row', gap: space.sm },
})
