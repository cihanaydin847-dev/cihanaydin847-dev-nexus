import { router, useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { View } from 'react-native'
import { JOB_APPLICATION_STATUS_INFO, LISTING_STATUS_INFO, formatAkce, type EmployerReviewDto, type JobListingDto } from '@hanedan/shared'
import { EmployerLine, occIcon, occName } from '@/components/Career'
import { Badge, Banner, Button, Card, Divider, ErrorState, Field, Icon, Loading, Row, Screen, SectionHeader, T } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { formatDate, formatRelative } from '@/lib/format'
import { useApi, useRefreshOnFocus } from '@/lib/useApi'
import { colors, space } from '@/theme'

export default function ListingDetail() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { data: l, error, loading, refreshing, reload } = useApi<JobListingDto>(`/careers/listings/${id}`)
  const reviews = useApi<EmployerReviewDto[]>(l ? `/careers/reviews/${l.employer.type}/${l.employer.id}` : null)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [ok, setOk] = useState(false)
  useRefreshOnFocus(reload, !!l)

  if (loading && !l) return <Loading />
  if (error && !l) return <ErrorState message={error} onRetry={reload} />
  if (!l) return null

  async function apply() {
    setBusy(true)
    setErr(null)
    try {
      await api.post(`/careers/listings/${l!.id}/apply`, { message: message.trim() })
      setOk(true)
      setMessage('')
      void reload()
    } catch (e) {
      setErr(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const openApp = l.myApplication && (l.myApplication.status === 'PENDING' || l.myApplication.status === 'OFFERED')
  return (
    <Screen edges={['bottom']} testID="listing-screen" refreshing={refreshing} onRefresh={reload}>
      <Card gold>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
          <Icon name={occIcon(l.occupation)} size={28} color={colors.gold} />
          <View style={{ flex: 1 }}>
            <T variant="title" testID="listing-title">
              {l.title}
            </T>
            <T variant="caption">{occName(l.occupation)}</T>
          </View>
          <Badge text={LISTING_STATUS_INFO[l.status]} tone={l.status === 'OPEN' ? 'success' : 'muted'} />
        </View>
        <T variant="display" style={{ color: colors.goldBright, fontSize: 26 }} testID="listing-salary">
          {formatAkce(l.dailySalary)} <T variant="caption">/ gün</T>
        </T>
        {l.description ? <T variant="body" style={{ fontSize: 14, color: colors.textSecondary }}>{l.description}</T> : null}
      </Card>

      <Card>
        <EmployerLine e={l.employer} />
        <Divider />
        <Row label="Kadro" value={`${l.filled}/${l.openings}`} />
        <Row label="Sözleşme süresi" value={l.durationDays ? `${l.durationDays} gün` : 'Süresiz'} />
        <Row label="Yayın tarihi" value={formatDate(l.createdAt)} />
        {l.createdBy ? <Row label="İlanı açan" value={l.createdBy.username} /> : null}
      </Card>

      {l.canManage ? (
        <Button title={`Başvuruları yönet${l.pendingApplications ? ` (${l.pendingApplications})` : ''}`} onPress={() => router.push(`/ilan-yonet/${l.id}`)} testID="manage-listing" />
      ) : l.myApplication ? (
        <Card testID="my-application">
          <Row label="Başvurun" value={JOB_APPLICATION_STATUS_INFO[l.myApplication.status]} />
          {ok ? <Banner tone="success" text="Başvurun işverene iletildi." testID="apply-ok" /> : null}
          {openApp ? <Button title="Başvurularımı gör" variant="outline" onPress={() => router.push('/kariyer')} /> : null}
          {!openApp && l.status === 'OPEN' ? <ApplyForm message={message} setMessage={setMessage} busy={busy} onSubmit={apply} /> : null}
        </Card>
      ) : l.status === 'OPEN' ? (
        <Card>
          <T variant="heading">Başvur</T>
          {err ? <Banner text={err} testID="apply-error" /> : null}
          <ApplyForm message={message} setMessage={setMessage} busy={busy} onSubmit={apply} />
        </Card>
      ) : (
        <Banner tone="info" text="Bu ilan artık başvuru kabul etmiyor." />
      )}
      {err && l.myApplication ? <Banner text={err} /> : null}

      <SectionHeader title="İşveren değerlendirmeleri" />
      <Card>
        {reviews.data?.length ? (
          reviews.data.map((r, i) => (
            <View key={r.id}>
              {i > 0 ? <Divider /> : null}
              <T variant="body" style={{ fontSize: 14 }}>
                {'★'.repeat(r.rating)}
                {'☆'.repeat(5 - r.rating)} · {r.reviewer.username}
              </T>
              <T variant="caption">
                {r.title} · {formatRelative(r.createdAt)}
              </T>
              {r.comment ? <T variant="body" style={{ fontSize: 14, color: colors.textSecondary }}>{r.comment}</T> : null}
            </View>
          ))
        ) : (
          <T variant="caption">{reviews.error ?? 'Bu işveren henüz değerlendirilmedi.'}</T>
        )}
      </Card>
    </Screen>
  )
}

function ApplyForm({ message, setMessage, busy, onSubmit }: { message: string; setMessage: (v: string) => void; busy: boolean; onSubmit: () => void }) {
  return (
    <>
      <Field label="Başvuru mesajı (isteğe bağlı)" value={message} onChangeText={setMessage} maxLength={500} multiline placeholder="Kendini ve deneyimini kısaca anlat" testID="apply-message" />
      <Button title="Başvur" onPress={onSubmit} loading={busy} testID="apply-submit" />
    </>
  )
}
