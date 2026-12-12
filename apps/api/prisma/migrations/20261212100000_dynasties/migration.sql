-- CreateEnum
CREATE TYPE "DynastyStatus" AS ENUM ('ACTIVE', 'DISSOLVED');

-- CreateEnum
CREATE TYPE "JoinPolicy" AS ENUM ('OPEN', 'APPLICATION', 'INVITE_ONLY');

-- CreateEnum
CREATE TYPE "DynastyRole" AS ENUM ('HEAD', 'CONSUL', 'ECONOMY_MINISTER', 'MEDIA_MINISTER', 'OPERATIONS_CHIEF', 'DIPLOMACY_CHIEF', 'BANNER_LORD', 'MEMBER');

-- CreateEnum
CREATE TYPE "JoinedVia" AS ENUM ('FOUNDER', 'INVITE', 'APPLICATION', 'OPEN', 'TRANSFER');

-- CreateEnum
CREATE TYPE "LeaveReason" AS ENUM ('LEFT', 'KICKED', 'TRANSFERRED', 'DISSOLVED');

-- CreateEnum
CREATE TYPE "RequestStatus" AS ENUM ('PENDING', 'ACCEPTED', 'DECLINED', 'REVOKED', 'EXPIRED', 'CANCELLED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "LedgerTxType" ADD VALUE 'DYNASTY_FOUNDING_FEE';
ALTER TYPE "LedgerTxType" ADD VALUE 'DYNASTY_DEPOSIT';
ALTER TYPE "LedgerTxType" ADD VALUE 'DYNASTY_PAYOUT';
ALTER TYPE "LedgerTxType" ADD VALUE 'DYNASTY_BONUS';
ALTER TYPE "LedgerTxType" ADD VALUE 'DYNASTY_DISSOLUTION';

-- AlterTable
ALTER TABLE "accounts" ADD COLUMN     "dynasty_id" UUID;

-- AlterTable
ALTER TABLE "history_events" ADD COLUMN     "dynasty_id" UUID,
ADD COLUMN     "is_public" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "dynasties" (
    "id" UUID NOT NULL,
    "name" VARCHAR(32) NOT NULL,
    "name_key" VARCHAR(32) NOT NULL,
    "emblem" SMALLINT NOT NULL,
    "motto" VARCHAR(80) NOT NULL DEFAULT '',
    "description" VARCHAR(500) NOT NULL DEFAULT '',
    "charter" VARCHAR(2000) NOT NULL DEFAULT '',
    "join_policy" "JoinPolicy" NOT NULL DEFAULT 'APPLICATION',
    "status" "DynastyStatus" NOT NULL DEFAULT 'ACTIVE',
    "prestige" INTEGER NOT NULL DEFAULT 0,
    "founder_profile_id" UUID,
    "founded_season_id" UUID,
    "founded_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "dissolved_at" TIMESTAMPTZ(3),
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "dynasties_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dynasty_members" (
    "id" UUID NOT NULL,
    "dynasty_id" UUID NOT NULL,
    "player_id" UUID NOT NULL,
    "role" "DynastyRole" NOT NULL DEFAULT 'MEMBER',
    "joined_via" "JoinedVia" NOT NULL,
    "joined_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "left_at" TIMESTAMPTZ(3),
    "leave_reason" "LeaveReason",

    CONSTRAINT "dynasty_members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dynasty_invites" (
    "id" UUID NOT NULL,
    "dynasty_id" UUID NOT NULL,
    "invitee_id" UUID NOT NULL,
    "invited_by_id" UUID,
    "role" "DynastyRole" NOT NULL DEFAULT 'MEMBER',
    "bonus" BIGINT NOT NULL DEFAULT 0,
    "message" VARCHAR(280) NOT NULL DEFAULT '',
    "status" "RequestStatus" NOT NULL DEFAULT 'PENDING',
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_at" TIMESTAMPTZ(3),

    CONSTRAINT "dynasty_invites_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dynasty_applications" (
    "id" UUID NOT NULL,
    "dynasty_id" UUID NOT NULL,
    "applicant_id" UUID NOT NULL,
    "message" VARCHAR(280) NOT NULL DEFAULT '',
    "status" "RequestStatus" NOT NULL DEFAULT 'PENDING',
    "decided_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_at" TIMESTAMPTZ(3),

    CONSTRAINT "dynasty_applications_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "dynasties_name_key_key" ON "dynasties"("name_key");

-- CreateIndex
CREATE INDEX "dynasties_status_prestige_idx" ON "dynasties"("status", "prestige" DESC);

-- CreateIndex
CREATE INDEX "dynasty_members_dynasty_id_left_at_idx" ON "dynasty_members"("dynasty_id", "left_at");

-- CreateIndex
CREATE INDEX "dynasty_members_player_id_joined_at_idx" ON "dynasty_members"("player_id", "joined_at" DESC);

-- CreateIndex
CREATE INDEX "dynasty_invites_invitee_id_status_idx" ON "dynasty_invites"("invitee_id", "status");

-- CreateIndex
CREATE INDEX "dynasty_invites_dynasty_id_status_idx" ON "dynasty_invites"("dynasty_id", "status");

-- CreateIndex
CREATE INDEX "dynasty_applications_dynasty_id_status_idx" ON "dynasty_applications"("dynasty_id", "status");

-- CreateIndex
CREATE INDEX "dynasty_applications_applicant_id_status_idx" ON "dynasty_applications"("applicant_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "accounts_dynasty_id_kind_key" ON "accounts"("dynasty_id", "kind");

-- CreateIndex
CREATE INDEX "history_events_dynasty_id_id_idx" ON "history_events"("dynasty_id", "id" DESC);

-- AddForeignKey
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_dynasty_id_fkey" FOREIGN KEY ("dynasty_id") REFERENCES "dynasties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "history_events" ADD CONSTRAINT "history_events_dynasty_id_fkey" FOREIGN KEY ("dynasty_id") REFERENCES "dynasties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dynasties" ADD CONSTRAINT "dynasties_founder_profile_id_fkey" FOREIGN KEY ("founder_profile_id") REFERENCES "player_profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dynasty_members" ADD CONSTRAINT "dynasty_members_dynasty_id_fkey" FOREIGN KEY ("dynasty_id") REFERENCES "dynasties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dynasty_members" ADD CONSTRAINT "dynasty_members_player_id_fkey" FOREIGN KEY ("player_id") REFERENCES "player_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dynasty_invites" ADD CONSTRAINT "dynasty_invites_dynasty_id_fkey" FOREIGN KEY ("dynasty_id") REFERENCES "dynasties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dynasty_invites" ADD CONSTRAINT "dynasty_invites_invitee_id_fkey" FOREIGN KEY ("invitee_id") REFERENCES "player_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dynasty_invites" ADD CONSTRAINT "dynasty_invites_invited_by_id_fkey" FOREIGN KEY ("invited_by_id") REFERENCES "player_profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dynasty_applications" ADD CONSTRAINT "dynasty_applications_dynasty_id_fkey" FOREIGN KEY ("dynasty_id") REFERENCES "dynasties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dynasty_applications" ADD CONSTRAINT "dynasty_applications_applicant_id_fkey" FOREIGN KEY ("applicant_id") REFERENCES "player_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dynasty_applications" ADD CONSTRAINT "dynasty_applications_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "player_profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- =============================================================================
-- Hanedan bütünlük kuralları (Prisma şemasında ifade edilemeyenler)
-- =============================================================================

-- Hanedan hesabı yalnızca bir hanedana bağlı olabilir
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_dynasty_shape" CHECK (("owner_type" = 'DYNASTY') = ("dynasty_id" IS NOT NULL));

-- Bir oyuncunun aynı anda yalnızca bir etkin üyeliği olabilir
CREATE UNIQUE INDEX "dynasty_members_one_active_per_player" ON "dynasty_members"("player_id") WHERE "left_at" IS NULL;
-- Bir hanedanın aynı anda yalnızca bir etkin reisi olabilir
CREATE UNIQUE INDEX "dynasty_members_one_head" ON "dynasty_members"("dynasty_id") WHERE "left_at" IS NULL AND "role" = 'HEAD';
-- Aynı hanedandan aynı oyuncuya aynı anda tek bekleyen davet / tek bekleyen başvuru
CREATE UNIQUE INDEX "dynasty_invites_one_pending" ON "dynasty_invites"("dynasty_id", "invitee_id") WHERE "status" = 'PENDING';
CREATE UNIQUE INDEX "dynasty_applications_one_pending" ON "dynasty_applications"("dynasty_id", "applicant_id") WHERE "status" = 'PENDING';

ALTER TABLE "dynasties" ADD CONSTRAINT "dynasties_emblem_range" CHECK ("emblem" BETWEEN 0 AND 11);
ALTER TABLE "dynasties" ADD CONSTRAINT "dynasties_dissolved_shape" CHECK (("status" = 'DISSOLVED') = ("dissolved_at" IS NOT NULL));
ALTER TABLE "dynasty_members" ADD CONSTRAINT "dynasty_members_leave_shape" CHECK (("left_at" IS NULL) = ("leave_reason" IS NULL));
ALTER TABLE "dynasty_invites" ADD CONSTRAINT "dynasty_invites_bonus_nonnegative" CHECK ("bonus" >= 0);
ALTER TABLE "dynasty_invites" ADD CONSTRAINT "dynasty_invites_not_head" CHECK ("role" <> 'HEAD');
