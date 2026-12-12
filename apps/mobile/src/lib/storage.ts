// Yenileme token'ı saklama: iOS/Android'de şifreli SecureStore (Keychain/Keystore).
// Web yalnızca geliştirme ve test içindir; tarayıcıda localStorage kullanılır.
import { Platform } from 'react-native'
import * as SecureStore from 'expo-secure-store'

const KEY = 'hanedan.refreshToken'

export async function getRefreshToken(): Promise<string | null> {
  if (Platform.OS === 'web') return globalThis.localStorage?.getItem(KEY) ?? null
  return SecureStore.getItemAsync(KEY)
}

export async function setRefreshToken(token: string | null) {
  if (Platform.OS === 'web') {
    if (token) globalThis.localStorage?.setItem(KEY, token)
    else globalThis.localStorage?.removeItem(KEY)
    return
  }
  if (token) await SecureStore.setItemAsync(KEY, token, { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK })
  else await SecureStore.deleteItemAsync(KEY)
}
