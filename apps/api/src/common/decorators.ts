import { createParamDecorator, type ExecutionContext, SetMetadata } from '@nestjs/common'
import type { Role } from '@hanedan/shared'
import type { AuthContext, AppRequest } from './request.js'

export const IS_PUBLIC = 'hanedan:public'
/** Kimlik doğrulaması gerektirmeyen uç. */
export const Public = () => SetMetadata(IS_PUBLIC, true)

export const ROLES_KEY = 'hanedan:roles'
/** Yalnızca belirtilen rol ve üstündekilerin erişebileceği uç. */
export const MinRole = (role: Role) => SetMetadata(ROLES_KEY, role)

/** Doğrulanmış oturum bilgisini verir. */
export const Auth = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthContext => {
  const req = ctx.switchToHttp().getRequest<AppRequest>()
  return req.auth!
})
