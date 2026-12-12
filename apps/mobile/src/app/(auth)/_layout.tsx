import { Stack } from 'expo-router'
import { colors } from '@/theme'

// Oturum açmamış kullanıcı her zaman karşılama ekranından başlar
export const unstable_settings = { initialRouteName: 'hosgeldin' }

export default function AuthLayout() {
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg }, animation: 'slide_from_right' }}>
      <Stack.Screen name="hosgeldin" />
      <Stack.Screen name="kayit" />
      <Stack.Screen name="giris" />
    </Stack>
  )
}
