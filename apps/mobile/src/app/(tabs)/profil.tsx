import { router } from 'expo-router'
import { useState } from 'react'
import { View } from 'react-native'
import { ROADMAP } from '@hanedan/shared'
import { ProfileCard } from '@/components/ProfileCard'
import { Roadmap } from '@/components/Roadmap'
import { Banner, Button, Screen, SectionHeader, T } from '@/components/ui'
import { errorMessage } from '@/lib/api'
import { confirm } from '@/lib/confirm'
import { useSession } from '@/lib/session'
import { space } from '@/theme'

export default function Profile() {
  const { profile, user, logout, logoutAll, reload } = useSession()
  const [error, setError] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  if (!profile || !user) return null

  return (
    <Screen
      testID="profile-screen"
      refreshing={refreshing}
      onRefresh={async () => {
        setRefreshing(true)
        await reload().catch((e) => setError(errorMessage(e)))
        setRefreshing(false)
      }}
    >
      <T variant="title" style={{ paddingTop: space.sm }}>
        Profil
      </T>
      {error ? <Banner text={error} /> : null}
      <ProfileCard p={profile} email={user.email} />
      <Button title="Profili düzenle" icon="pencil-outline" variant="outline" onPress={() => router.push('/profil-duzenle')} testID="edit-profile" />

      <Button title="Kariyerim" icon="briefcase-outline" variant="ghost" onPress={() => router.push('/kariyer')} testID="profile-career" />

      <SectionHeader title="Gelecek özellikler" />
      <Roadmap
        items={[
          { icon: 'trophy-outline', title: 'Başarımlar', text: 'Kalıcı başarımlar ve sezon ödülleri.', phase: ROADMAP.seasons! },
        ]}
      />

      <SectionHeader title="Hesap ve güvenlik" />
      <View style={{ gap: space.md }}>
        <Button title="Oturumlar ve cihazlar" icon="devices" variant="ghost" onPress={() => router.push('/oturumlar')} testID="sessions-link" />
        <Button
          title="Çıkış yap"
          icon="logout"
          variant="ghost"
          testID="logout"
          onPress={async () => {
            if (await confirm('Çıkış yap', 'Bu cihazdaki oturumun kapatılacak.', 'Evet')) await logout()
          }}
        />
        <Button
          title="Tüm cihazlardan çıkış yap"
          variant="danger"
          onPress={async () => {
            if (!(await confirm('Tüm cihazlardan çıkış', 'Hesabının açık olduğu tüm cihazlardaki oturumlar kapatılacak.', 'Evet'))) return
            try {
              await logoutAll()
            } catch (e) {
              setError(errorMessage(e))
            }
          }}
        />
      </View>
    </Screen>
  )
}
