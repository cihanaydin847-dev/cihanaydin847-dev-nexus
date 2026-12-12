import { Cinzel_600SemiBold, Cinzel_700Bold } from '@expo-google-fonts/cinzel'
import { Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold } from '@expo-google-fonts/inter'
import { useFonts } from 'expo-font'
import { Stack } from 'expo-router'
import * as SplashScreen from 'expo-splash-screen'
import { StatusBar } from 'expo-status-bar'
import { useEffect } from 'react'
import { View } from 'react-native'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { SessionProvider, useSession } from '@/lib/session'
import { RealtimeProvider } from '@/lib/realtime'
import { colors, fonts } from '@/theme'

void SplashScreen.preventAutoHideAsync().catch(() => {})

function RootNavigator() {
  const { status, profile } = useSession()
  const signedIn = status === 'signedIn'

  useEffect(() => {
    if (status !== 'loading') void SplashScreen.hideAsync().catch(() => {})
  }, [status])

  if (status === 'loading') return <View style={{ flex: 1, backgroundColor: colors.bg }} />

  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: colors.bg },
        headerTintColor: colors.goldBright,
        headerTitleStyle: { fontFamily: fonts.semibold, color: colors.text },
        headerShadowVisible: false,
        headerBackButtonDisplayMode: 'minimal',
        contentStyle: { backgroundColor: colors.bg },
        animation: 'fade',
      }}
    >
      {/* Giriş yapmamış ziyaretçi */}
      <Stack.Protected guard={!signedIn}>
        <Stack.Screen name="(auth)" options={{ headerShown: false }} />
      </Stack.Protected>
      {/* Giriş yapmış ama henüz vatandaş değil */}
      <Stack.Protected guard={signedIn && !profile}>
        <Stack.Screen name="vatandaslik" options={{ headerShown: false }} />
      </Stack.Protected>
      {/* Vatandaş */}
      <Stack.Protected guard={signedIn && !!profile}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="profil-duzenle" options={{ title: 'Profili düzenle', presentation: 'modal' }} />
        <Stack.Screen name="bildirimler" options={{ title: 'Bildirimler' }} />
        <Stack.Screen name="oturumlar" options={{ title: 'Oturumlar' }} />
        <Stack.Screen name="hesap-dokumu" options={{ title: 'Hesap dökümü' }} />
        <Stack.Screen name="oyuncu/[id]" options={{ title: 'Vatandaş' }} />
        <Stack.Screen name="hanedan-kur" options={{ title: 'Hanedan kur', presentation: 'modal' }} />
        <Stack.Screen name="hanedanlar" options={{ title: 'Hanedanlar' }} />
        <Stack.Screen name="hanedan/[id]" options={{ title: 'Hanedan' }} />
        <Stack.Screen name="hanedan-uyeler" options={{ title: 'Üyeler ve hiyerarşi' }} />
        <Stack.Screen name="hanedan-kasa" options={{ title: 'Hanedan kasası' }} />
        <Stack.Screen name="hanedan-uyelik" options={{ title: 'Davet ve başvurular' }} />
        <Stack.Screen name="hanedan-ayarlar" options={{ title: 'Yönetmelik ve ayarlar' }} />
        <Stack.Screen name="hanedan-tarih" options={{ title: 'Hanedan tarihi' }} />
        <Stack.Screen name="kariyer" options={{ title: 'Kariyer' }} />
        <Stack.Screen name="is-ilanlari" options={{ title: 'İş ilanları' }} />
        <Stack.Screen name="is-ilani/[id]" options={{ title: 'İş ilanı' }} />
        <Stack.Screen name="isveren" options={{ title: 'İşveren paneli' }} />
        <Stack.Screen name="ilan-olustur" options={{ title: 'İş ilanı aç', presentation: 'modal' }} />
        <Stack.Screen name="ilan-yonet/[id]" options={{ title: 'İlanı yönet' }} />
        <Stack.Screen name="para-gonder" options={{ title: 'Para gönder' }} />
        <Stack.Screen name="birikim" options={{ title: 'Birikim hesabı' }} />
        <Stack.Screen name="islem/[id]" options={{ title: 'İşlem ayrıntısı' }} />
        <Stack.Screen name="krediler" options={{ title: 'Krediler' }} />
        <Stack.Screen name="kredi-talepleri" options={{ title: 'Kredi talepleri' }} />
        <Stack.Screen name="kredi-teklif" options={{ title: 'Kredi teklif et' }} />
        <Stack.Screen name="kredi/[id]" options={{ title: 'Kredi' }} />
        <Stack.Screen name="borclar" options={{ title: 'Borç ve alacaklar' }} />
        <Stack.Screen name="ekonomi-gostergeleri" options={{ title: 'Ekonomi göstergeleri' }} />
        <Stack.Screen name="sirketler" options={{ title: 'Şirketler' }} />
        <Stack.Screen name="sirket-kur" options={{ title: 'Şirket kur', presentation: 'modal' }} />
        <Stack.Screen name="sirket/[id]" options={{ title: 'Şirket' }} />
        <Stack.Screen name="sirket-yonet/[id]" options={{ title: 'Şirketi yönet' }} />
        <Stack.Screen name="sirket-kararlar/[id]" options={{ title: 'Ortaklar kurulu' }} />
        <Stack.Screen name="sirket-rapor/[id]" options={{ title: 'Kasa ve rapor' }} />
        <Stack.Screen name="borsa" options={{ title: 'Hisse piyasası' }} />
        <Stack.Screen name="hisse/[id]" options={{ title: 'Hisse' }} />
        <Stack.Screen name="sozlesmeler" options={{ title: 'Ticari sözleşmeler' }} />
        <Stack.Screen name="sozlesme-yeni" options={{ title: 'Sözleşme teklif et' }} />
        <Stack.Screen name="sozlesme/[id]" options={{ title: 'Sözleşme' }} />
        <Stack.Screen name="sohbetler" options={{ title: 'Sohbetler' }} />
        <Stack.Screen name="sohbet/[key]" options={{ title: 'Sohbet' }} />
        <Stack.Screen name="engellenenler" options={{ title: 'Engellenen oyuncular' }} />
        <Stack.Screen name="medya" options={{ title: 'Medya' }} />
        <Stack.Screen name="medya-kur" options={{ title: 'Yayın kuruluşu kur', presentation: 'modal' }} />
        <Stack.Screen name="medya/[id]" options={{ title: 'Yayın kuruluşu' }} />
        <Stack.Screen name="medya-yonet/[id]" options={{ title: 'Kuruluşu yönet' }} />
        <Stack.Screen name="haber-yaz" options={{ title: 'Haber yaz' }} />
        <Stack.Screen name="haber/[id]" options={{ title: 'Haber' }} />
        <Stack.Screen name="moderasyon" options={{ title: 'Moderasyon' }} />
        <Stack.Screen name="spor" options={{ title: 'Spor' }} />
        <Stack.Screen name="kulup-kur" options={{ title: 'Kulüp kur', presentation: 'modal' }} />
        <Stack.Screen name="kulup/[id]" options={{ title: 'Kulüp' }} />
        <Stack.Screen name="kulup-yonet/[id]" options={{ title: 'Kulübü yönet' }} />
        <Stack.Screen name="transferler" options={{ title: 'Transferler' }} />
        <Stack.Screen name="lig/[id]" options={{ title: 'Lig' }} />
        <Stack.Screen name="siyaset" options={{ title: 'Siyaset' }} />
        <Stack.Screen name="parti-kur" options={{ title: 'Parti kur', presentation: 'modal' }} />
        <Stack.Screen name="parti/[id]" options={{ title: 'Parti' }} />
        <Stack.Screen name="parti-yonet/[id]" options={{ title: 'Partiyi yönet' }} />
        <Stack.Screen name="secim/[id]" options={{ title: 'Seçim' }} />
        <Stack.Screen name="meclis" options={{ title: 'Meclis' }} />
        <Stack.Screen name="kanun-teklif" options={{ title: 'Teklif ver' }} />
        <Stack.Screen name="kanun/[id]" options={{ title: 'Kanun teklifi' }} />
        <Stack.Screen name="hukumet" options={{ title: 'Devlet ve hükümet' }} />
        <Stack.Screen name="butce/[holder]" options={{ title: 'Bütçe' }} />
      </Stack.Protected>
    </Stack>
  )
}

export default function RootLayout() {
  const [loaded, error] = useFonts({
    Cinzel_600SemiBold,
    Cinzel_700Bold,
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
  })
  // Yazı tipi yüklenemese bile uygulama sistem yazı tipiyle açılır
  if (!loaded && !error) return null
  return (
    <SafeAreaProvider>
      <SessionProvider>
        <StatusBar style="light" />
        <RealtimeProvider>
          <RootNavigator />
        </RealtimeProvider>
      </SessionProvider>
    </SafeAreaProvider>
  )
}
