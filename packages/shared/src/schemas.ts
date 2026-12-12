// İstemci ve sunucunun ortak kullandığı girdi doğrulama şemaları.
// Sunucu her isteği bu şemalarla yeniden doğrular; istemci doğrulaması yalnızca kullanıcı deneyimi içindir.
import { z } from 'zod'
import { AVATAR_COUNT } from './game.js'

export const emailSchema = z
  .string({ error: 'E-posta gerekli' })
  .trim()
  .toLowerCase()
  .max(254, 'E-posta çok uzun')
  .email('Geçerli bir e-posta adresi girin')

export const passwordSchema = z
  .string({ error: 'Şifre gerekli' })
  .min(8, 'Şifre en az 8 karakter olmalı')
  .max(72, 'Şifre en fazla 72 karakter olabilir')
  .regex(/[A-Za-zÇĞİÖŞÜçğıöşü]/, 'Şifre en az bir harf içermeli')
  .regex(/\d/, 'Şifre en az bir rakam içermeli')

export const registerSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
})
export type RegisterInput = z.infer<typeof registerSchema>

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string({ error: 'Şifre gerekli' }).min(1, 'Şifre gerekli').max(72, 'Şifre en fazla 72 karakter olabilir'),
})
export type LoginInput = z.infer<typeof loginSchema>

export const refreshSchema = z.object({
  refreshToken: z.string().min(20).max(200),
})

/** Oyuncu adı: 3-20 karakter, harf/rakam/alt çizgi; Türkçe harfler serbest. */
export const usernameSchema = z
  .string({ error: 'Oyuncu adı gerekli' })
  .trim()
  .min(3, 'Oyuncu adı en az 3 karakter olmalı')
  .max(20, 'Oyuncu adı en fazla 20 karakter olabilir')
  .regex(/^[A-Za-z0-9_ÇĞİÖŞÜçğıöşü]+$/, 'Oyuncu adında yalnızca harf, rakam ve _ kullanılabilir')
  .refine((v) => !/^_|_$/.test(v), 'Oyuncu adı _ ile başlayamaz veya bitemez')

export const bioSchema = z.string().trim().max(280, 'Biyografi en fazla 280 karakter olabilir')

export const avatarSchema = z
  .number({ error: 'Arma seçin' })
  .int()
  .min(0)
  .max(AVATAR_COUNT - 1)

export const createCitizenSchema = z.object({
  username: usernameSchema,
  avatar: avatarSchema,
  bio: bioSchema.optional().default(''),
})
export type CreateCitizenInput = z.input<typeof createCitizenSchema>

export const updateProfileSchema = z
  .object({
    avatar: avatarSchema.optional(),
    bio: bioSchema.optional(),
  })
  .refine((v) => v.avatar !== undefined || v.bio !== undefined, 'Değiştirilecek bir alan yok')
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>

export const paginationSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  before: z.string().max(64).optional(),
})

/** Zod hatasını { alan: mesaj } biçimine çevirir. */
export function fieldErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {}
  for (const issue of error.issues) {
    const key = issue.path.join('.') || '_'
    if (!out[key]) out[key] = issue.message
  }
  return out
}
