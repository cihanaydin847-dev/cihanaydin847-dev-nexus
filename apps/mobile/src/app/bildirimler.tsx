import { View } from 'react-native'
import { useState } from 'react'
import type { NotificationDto } from '@hanedan/shared'
import { NotificationRow } from '@/components/Lists'
import { Banner, Button, Card, Divider, EmptyState, ErrorState, Loading, Screen } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import { useRealtime, useRealtimeEvent } from '@/lib/realtime'

export default function Notifications() {
  const { data, setData, error, loading, refreshing, reload } = useApi<{ items: NotificationDto[]; unread: number }>('/notifications?limit=50')
  const [actionError, setActionError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const rt = useRealtime()
  // Yeni bildirim canlı olarak listenin başına eklenir
  useRealtimeEvent('notification:new', (p) => {
    setData((d) => (d && !d.items.some((x) => x.id === p.notification.id) ? { unread: p.unread, items: [p.notification, ...d.items] } : d))
  })

  async function markRead(n: NotificationDto) {
    if (n.readAt || !data) return
    try {
      await api.post(`/notifications/${n.id}/read`)
      rt.setUnread(Math.max(0, data.unread - 1))
      setData({ unread: Math.max(0, data.unread - 1), items: data.items.map((x) => (x.id === n.id ? { ...x, readAt: new Date().toISOString() } : x)) })
    } catch (e) {
      setActionError(errorMessage(e))
    }
  }
  async function markAll() {
    if (!data) return
    setBusy(true)
    try {
      await api.post('/notifications/read-all')
      const now = new Date().toISOString()
      rt.setUnread(0)
      setData({ unread: 0, items: data.items.map((x) => ({ ...x, readAt: x.readAt ?? now })) })
    } catch (e) {
      setActionError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  if (loading && !data) return <Screen edges={['bottom']} scroll={false}><Loading /></Screen>
  if (error && !data) return <Screen edges={['bottom']} scroll={false}><ErrorState message={error} onRetry={reload} /></Screen>
  return (
    <Screen edges={['bottom']} refreshing={refreshing} onRefresh={reload} testID="notifications-screen">
      {actionError ? <Banner text={actionError} /> : null}
      {data && data.unread > 0 ? <Button title={`Tümünü okundu say (${data.unread})`} variant="ghost" icon="check-circle" onPress={markAll} loading={busy} testID="read-all" /> : null}
      <Card>
        {!data || data.items.length === 0 ? (
          <EmptyState icon="bell-outline" title="Bildirim yok" />
        ) : (
          data.items.map((n, i) => (
            <View key={n.id}>
              {i > 0 ? <Divider /> : null}
              <NotificationRow n={n} onPress={n.readAt ? undefined : () => void markRead(n)} />
            </View>
          ))
        )}
      </Card>
    </Screen>
  )
}
