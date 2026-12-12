import { router } from 'expo-router'
import { useRef } from 'react'
import { View } from 'react-native'
import type { ChatChannelDto } from '@hanedan/shared'
import { ChannelRow } from '@/components/Chat'
import { Button, Card, Divider, EmptyState, ErrorState, Loading, Screen, SectionHeader, T } from '@/components/ui'
import { useApi, useRefreshOnFocus } from '@/lib/useApi'
import { useRealtimeEvent } from '@/lib/realtime'

export default function Chats() {
  const list = useApi<ChatChannelDto[]>('/chat/channels')
  useRefreshOnFocus(list.reload, !!list.data)
  const t = useRef<ReturnType<typeof setTimeout> | null>(null)
  useRealtimeEvent('chat:new_message', () => {
    if (t.current) return
    t.current = setTimeout(() => {
      t.current = null
      void list.reload()
    }, 500)
  })
  if (list.loading && !list.data) return <Loading />
  if (list.error && !list.data) return <ErrorState message={list.error} onRetry={list.reload} />
  const rows = list.data ?? []
  const groups = rows.filter((c) => c.kind !== 'DIRECT')
  const dms = rows.filter((c) => c.kind === 'DIRECT')

  return (
    <Screen edges={['bottom']} testID="chats-screen" refreshing={list.refreshing} onRefresh={list.reload}>
      <SectionHeader title="Kanallar" />
      <Card testID="group-channels">
        {groups.map((c, i) => (
          <View key={c.key}>
            {i > 0 ? <Divider /> : null}
            <ChannelRow c={c} />
          </View>
        ))}
      </Card>
      <T variant="caption">Hanedan sohbeti hanedan üyelerine, şirket sohbeti yöneticilere, ortaklara ve çalışanlara açıktır. Erişim her mesajda sunucuda denetlenir.</T>
      <SectionHeader title="Özel mesajlar" />
      <Card testID="dm-channels">
        {dms.length ? (
          dms.map((c, i) => (
            <View key={c.key}>
              {i > 0 ? <Divider /> : null}
              <ChannelRow c={c} />
            </View>
          ))
        ) : (
          <EmptyState icon="message-text-outline" title="Özel mesajın yok" text="Bir oyuncunun profilinden “Mesaj gönder” ile başlayabilirsin." />
        )}
      </Card>
      <Button title="Engellediğim oyuncular" variant="ghost" icon="account-cancel-outline" onPress={() => router.push('/engellenenler')} testID="nav-blocks" />
    </Screen>
  )
}
