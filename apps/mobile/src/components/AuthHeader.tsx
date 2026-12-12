import { router } from 'expo-router'
import { Pressable, View } from 'react-native'
import { Icon, T } from './ui'
import { colors, space } from '@/theme'

export function AuthHeader({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <View style={{ gap: space.md, paddingTop: space.sm }}>
      {router.canGoBack() ? (
        <Pressable onPress={() => router.back()} hitSlop={12} accessibilityRole="button" accessibilityLabel="Geri" style={{ alignSelf: 'flex-start' }}>
          <Icon name="arrow-left" size={24} color={colors.text} />
        </Pressable>
      ) : null}
      <T variant="title">{title}</T>
      <T variant="body" style={{ color: colors.textSecondary }}>
        {subtitle}
      </T>
    </View>
  )
}
