import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common'
import { Throttle } from '@nestjs/throttler'
import { loginSchema, refreshSchema, registerSchema, type LoginInput, type RegisterInput } from '@hanedan/shared'
import { Auth, Public } from '../common/decorators.js'
import { ZodPipe } from '../common/zod.pipe.js'
import { clientInfo, type AppRequest, type AuthContext } from '../common/request.js'
import { loadEnv } from '../config/env.js'
import { AuthService } from './auth.service.js'

const authLimit = () => ({ default: { limit: loadEnv().AUTH_RATE_LIMIT_PER_MINUTE, ttl: 60_000 } })

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Throttle(authLimit())
  @Post('register')
  register(@Body(new ZodPipe(registerSchema)) body: RegisterInput, @Req() req: AppRequest) {
    return this.auth.register(body, clientInfo(req))
  }

  @Public()
  @Throttle(authLimit())
  @Post('login')
  @HttpCode(200)
  login(@Body(new ZodPipe(loginSchema)) body: LoginInput, @Req() req: AppRequest) {
    return this.auth.login(body, clientInfo(req))
  }

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('refresh')
  @HttpCode(200)
  refresh(@Body(new ZodPipe(refreshSchema)) body: { refreshToken: string }, @Req() req: AppRequest) {
    return this.auth.refresh(body.refreshToken, clientInfo(req))
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@Auth() auth: AuthContext, @Req() req: AppRequest) {
    await this.auth.logout(auth.userId, auth.sessionId, clientInfo(req))
  }

  @Post('logout-all')
  @HttpCode(200)
  async logoutAll(@Auth() auth: AuthContext, @Req() req: AppRequest) {
    return { revoked: await this.auth.logoutAll(auth.userId, clientInfo(req)) }
  }

  @Get('sessions')
  sessions(@Auth() auth: AuthContext) {
    return this.auth.listSessions(auth.userId, auth.sessionId)
  }

  @Delete('sessions/:id')
  @HttpCode(204)
  async revoke(@Auth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Req() req: AppRequest) {
    await this.auth.revokeSession(auth.userId, id, clientInfo(req))
  }
}
