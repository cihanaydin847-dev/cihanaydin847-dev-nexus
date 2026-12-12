import { useState } from 'react'
import { View } from 'react-native'
import { REPORT_REASON_INFO, type ModerationItemDto } from '@hanedan/shared'
import { Badge, Banner, Button, Card, Divider, EmptyState, ErrorState, Field, Loading, Screen, T } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { formatRelative } from '@/lib/format'
import { useApi, useRefreshOnFocus } from '@/lib/useApi'
import { useSession } from '@/lib/session'
import { space } from '@/theme'

const TYPE_NAME = { ARTICLE: 'Haber', COMMENT: 'Yorum', CHAT: 'Sohbet mesajı' } as const

export default function Moderation() {
  const { user } = useSession()
  const allowed = !!user && user.role !== 'PLAYER'
  const q = useApi<ModerationItemDto[]>(allowed ? '/moderation/queue' : null)
  useRefreshOnFocus(q.reload, !!q.data)
  if (!allowed) return <ErrorState message="Moderasyon kuyruğunu yalnızca moderatörler ve yöneticiler görebilir." onRetry={() => undefined} />
  if (q.loading && !q.data) return <Loading />
  if (q.error && !q.data) return <ErrorState message={q.error} onRetry={q.reload} />
  return (
    <Screen edges={['bottom']} testID="moderation-screen" refreshing={q.refreshing} onRefresh={() => void q.reload()}>
      <T variant="caption">Şikâyet edilen haber, yorum ve sohbet mesajları ile yazar itirazları. “Geri yayımla” içeriği görünür yapar ve şikâyetleri reddeder; “Gizle” şikâyetleri haklı bulur, itirazı reddeder. Her karar denetim kaydına yazılır ve yazara bildirilir.</T>
      {q.data!.length ? q.data!.map((it) => <Item key={`${it.type}-${it.id}`} it={it} onDone={q.reload} />) : <EmptyState icon="shield-check-outline" title="Kuyruk boş" text="İncelenecek şikâyet ya da itiraz yok." />}
    </Screen>
  )
}

function Item({ it, onDone }: { it: ModerationItemDto; onDone: () => Promise<void> }) {
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  async function decide(decision: 'RESTORE' | 'HIDE') {
    setBusy(decision)
    setError(null)
    try {
      await api.post(`/moderation/${it.type}/${it.id}/decide`, { decision, note })
      await onDone()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(null)
    }
  }
  return (
    <Card testID="moderation-item">
      <View style={{ flexDirection: 'row', gap: space.xs, flexWrap: 'wrap' }}>
        <Badge text={TYPE_NAME[it.type]} tone="muted" />
        {it.hidden ? <Badge text="Gizli" tone="crimson" /> : <Badge text="Görünür" tone="success" />}
        {it.appeal ? <Badge text="İtiraz var" /> : null}
      </View>
      <T variant="caption">
        {it.context} · yazar {it.author.username}
      </T>
      <T variant="body" numberOfLines={8}>
        {it.excerpt}
      </T>
      <Divider />
      {it.reports.map((r, i) => (
        <T key={i} variant="caption">
          {REPORT_REASON_INFO[r.reason]} · {r.reporter} · {formatRelative(r.createdAt)}
          {r.note ? ` — “${r.note}”` : ''}
        </T>
      ))}
      {it.appeal ? <T variant="caption">İtiraz ({formatRelative(it.appeal.createdAt)}): “{it.appeal.note}”</T> : null}
      <Field label="Karar notu (yazara iletilir)" value={note} onChangeText={setNote} maxLength={280} testID="moderation-note" />
      {error ? <Banner text={error} /> : null}
      <View style={{ flexDirection: 'row', gap: space.sm }}>
        <Button title="Geri yayımla" variant="outline" style={{ flex: 1 }} onPress={() => void decide('RESTORE')} loading={busy === 'RESTORE'} testID="moderation-restore" />
        <Button title="Gizle" variant="danger" style={{ flex: 1 }} onPress={() => void decide('HIDE')} loading={busy === 'HIDE'} testID="moderation-hide" />
      </View>
    </Card>
  )
}
