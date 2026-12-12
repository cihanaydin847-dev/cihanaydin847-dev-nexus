# HANEDAN ONLINE API — üretim imajı (monorepo kökünden derlenir: docker build -t hanedan-api .)
ARG NODE_IMAGE=node:24-bookworm-slim
FROM ${NODE_IMAGE} AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/mobile/package.json apps/mobile/
# İsteğe bağlı kurumsal kök sertifika (yalnızca kurum vekil sunucusu arkasında derlerken): --secret id=ca,src=<dosya>
RUN --mount=type=secret,id=ca,required=false sh -c '[ -f /run/secrets/ca ] && export NODE_EXTRA_CA_CERTS=/run/secrets/ca; npm ci --workspace @hanedan/shared --workspace @hanedan/api --include-workspace-root'
COPY packages/shared packages/shared
COPY apps/api apps/api
# prisma generate yapılandırmayı okur; derlemede veritabanına bağlanılmaz, yer tutucu adres yeterli
RUN export DATABASE_URL=postgresql://build:build@localhost:5432/build && npm run build -w @hanedan/shared && npm run build -w @hanedan/api

FROM ${NODE_IMAGE}
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/package.json package.json
COPY --from=build /app/packages/shared packages/shared
COPY --from=build /app/apps/api/package.json apps/api/package.json
COPY --from=build /app/apps/api/prisma apps/api/prisma
COPY --from=build /app/apps/api/prisma.config.ts apps/api/prisma.config.ts
COPY --from=build /app/apps/api/dist apps/api/dist
WORKDIR /app/apps/api
USER node
EXPOSE 3000
# Önce bekleyen göçler uygulanır (prisma migrate deploy veriyi silmez), sonra API açılır
CMD ["sh", "-c", "npx prisma migrate deploy && node dist/main.js"]
