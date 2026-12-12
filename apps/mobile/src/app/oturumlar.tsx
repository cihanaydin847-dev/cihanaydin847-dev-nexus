import { useState } from 'react'
import { View } from 'react-native'
import { Badge, Banner, Button, Card, Divider, ErrorState, Icon, Loading, Screen, T } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { formatDateTime } from '@/lib/format'
import { useApi } from '@/lib/useApi'
import { colors, space } from '@/theme'

interface SessionRow {
  id: string
  current: boolean
  userAgent: string | null
  ip: string | null
  createdAt: string
  lastUsedAt: string
}

function deviceName(ua: string | null) {
  if (!ua) return 'Bilinmeyen cihaz'
  if (/iPhone|iPad|iOS/i.test(ua)) return 'iPhone / iPad'
  if (/Android/i.test(ua)) return 'Android'
  if (/Expo|okhttp|CFNetwork/i.test(ua)) return 'Mobil uygulama'
  if (/Windows|Macintosh|Linux/i.test(ua)) return 'Tarayıcı'
  return 'Cihaz'
}

export default function Sessions() {
  const { data, setData, error, loading, refreshing, reload } = useApi<SessionRow[]>('/auth/sessions')
  const [busyId, setBusyId] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  async function revoke(id: string) {
    setBusyId(id)
    try {
      await api.del(`/auth/sessions/${id}`)
      setData((data ?? []).filter((s) => s.id !== id))
    } catch (e) {
      setActionError(errorMessage(e))
    } finally {
      setBusyId(null)
    }
  }

  if (loading && !data) return <Screen edges={['bottom']} scroll={false}><Loading /></Screen>
  if (error && !data) return <Screen edges={['bottom']} scroll={false}><ErrorState message={error} onRetry={reload} /></Screen>
  return (
    <Screen edges={['bottom']} refreshing={refreshing} onRefresh={reload} testID="sessions-screen">
      <T variant="caption">Hesabının açık olduğu cihazlar. Tanımadığın bir oturum görürsen kapat ve şifreni değiştir.</T>
      {actionError ? <Banner text={actionError} /> : null}
      <Card>
        {(data ?? []).map((s, i) => (
          <View key={s.id} style={{ gap: space.sm }}>
            {i > 0 ? <Divider /> : null}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingTop: i > 0 ? space.sm : 0 }}>
              <Icon name={/Tarayıcı/.test(deviceName(s.userAgent)) ? 'monitor' : 'cellphone'} size={24} color={colors.textSecondary} />
              <View style={{ flex: 1, gap: 2 }}>
                <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
                  <T variant="body" style={{ fontSize: 14 }}>{deviceName(s.userAgent)}</T>
                  {s.current ? <Badge text="Bu cihaz" tone="success" /> : null}
                </View>
                <T variant="caption">Açılış {formatDateTime(s.createdAt)} · Son kullanım {formatDateTime(s.lastUsedAt)}</T>
              </View>
            </View>
            {!s.current ? <Button title="Oturumu kapat" variant="danger" onPress={() => void revoke(s.id)} loading={busyId === s.id} testID="revoke-session" /> : null}
          </View>
        ))}
      </Card>
    </Screen>
  )
}
