import { Inject, Injectable } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import { createHash, randomBytes } from 'node:crypto'
import type { AuthTokens, Role } from '@hanedan/shared'
import { ENV, type Env } from '../config/env.js'

export interface AccessPayload {
  sub: string
  sid: string
  role: Role
}

export const JWT_ISSUER = 'hanedan-online'
export const JWT_AUDIENCE = 'hanedan-app'

@Injectable()
export class TokenService {
  constructor(
    private readonly jwt: JwtService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Yenileme token'ı: 256 bit rastgele değer. Veritabanında yalnızca SHA-256 özeti tutulur. */
  newRefreshToken() {
    const token = randomBytes(32).toString('base64url')
    return { token, hash: TokenService.hash(token) }
  }

  static hash(token: string) {
    return createHash('sha256').update(token).digest('hex')
  }

  refreshExpiry() {
    return new Date(Date.now() + this.env.REFRESH_TOKEN_TTL_DAYS * 86_400_000)
  }

  async issue(payload: AccessPayload, refreshToken: string): Promise<AuthTokens> {
    const ttl = this.env.ACCESS_TOKEN_TTL_SECONDS
    const accessToken = await this.jwt.signAsync(payload, {
      secret: this.env.JWT_ACCESS_SECRET,
      expiresIn: ttl,
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
      algorithm: 'HS256',
    })
    return { accessToken, refreshToken, accessExpiresAt: new Date(Date.now() + ttl * 1000).toISOString() }
  }

  async verifyAccess(token: string): Promise<AccessPayload> {
    return this.jwt.verifyAsync<AccessPayload>(token, {
      secret: this.env.JWT_ACCESS_SECRET,
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
      algorithms: ['HS256'],
    })
  }
}
