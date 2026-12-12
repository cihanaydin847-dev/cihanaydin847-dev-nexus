import { Tabs } from 'expo-router/js-tabs'
import { Icon, type IconName } from '@/components/ui'
import { colors, fonts } from '@/theme'

const TABS: Array<{ name: string; title: string; icon: IconName }> = [
  { name: 'index', title: 'Ana Sayfa', icon: 'home-variant' },
  { name: 'hanedan', title: 'Hanedan', icon: 'shield-crown' },
  { name: 'dunya', title: 'Dünya', icon: 'earth' },
  { name: 'ekonomi', title: 'Ekonomi', icon: 'bank' },
  { name: 'profil', title: 'Profil', icon: 'account-circle' },
]

export default function TabsLayout() {
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor: colors.bg },
        tabBarActiveTintColor: colors.goldBright,
        tabBarInactiveTintColor: colors.textMuted,
        tabBarStyle: { backgroundColor: colors.bgElevated, borderTopColor: colors.border, borderTopWidth: 1, minHeight: 60 },
        tabBarLabelStyle: { fontFamily: fonts.medium, fontSize: 11 },
      }}
    >
      {TABS.map((t) => (
        <Tabs.Screen
          key={t.name}
          name={t.name}
          options={{
            title: t.title,
            tabBarButtonTestID: `tab-${t.name}`,
            tabBarIcon: ({ color, size }) => <Icon name={t.icon} size={size} color={typeof color === "string" ? color : undefined} />,
          }}
        />
      ))}
    </Tabs>
  )
}
