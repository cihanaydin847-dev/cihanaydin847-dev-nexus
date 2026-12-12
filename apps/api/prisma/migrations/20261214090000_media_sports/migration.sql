-- CreateEnum
CREATE TYPE "MediaType" AS ENUM ('NEWSPAPER', 'TV', 'NEWS_SITE', 'DIGITAL_AGENCY', 'MAGAZINE', 'INDEPENDENT');

-- CreateEnum
CREATE TYPE "MediaStatus" AS ENUM ('ACTIVE', 'CLOSED');

-- CreateEnum
CREATE TYPE "MediaStaffRole" AS ENUM ('EDITOR', 'WRITER');

-- CreateEnum
CREATE TYPE "MembershipStatus" AS ENUM ('INVITED', 'ACTIVE');

-- CreateEnum
CREATE TYPE "ArticleCategory" AS ENUM ('AGENDA', 'POLITICS', 'ECONOMY', 'SPORTS', 'CULTURE', 'OPINION');

-- CreateEnum
CREATE TYPE "ArticleStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'PUBLISHED', 'REJECTED', 'HIDDEN', 'RETRACTED');

-- CreateEnum
CREATE TYPE "ReactionKind" AS ENUM ('LIKE', 'DISLIKE', 'WOW', 'ANGRY');

-- CreateEnum
CREATE TYPE "AppealStatus" AS ENUM ('PENDING', 'ACCEPTED', 'REJECTED');

-- CreateEnum
CREATE TYPE "Sport" AS ENUM ('FOOTBALL', 'BASKETBALL', 'VOLLEYBALL', 'MOTORSPORT');

-- CreateEnum
CREATE TYPE "ClubStatus" AS ENUM ('ACTIVE', 'DISSOLVED');

-- CreateEnum
CREATE TYPE "SportsRole" AS ENUM ('PRESIDENT', 'BOARD', 'ATHLETE');

-- CreateEnum
CREATE TYPE "TransferStatus" AS ENUM ('PROPOSED', 'COMPLETED', 'DECLINED', 'CANCELLED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "LeagueStatus" AS ENUM ('OPEN', 'FINISHED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "AccountOwnerType" ADD VALUE 'MEDIA';
ALTER TYPE "AccountOwnerType" ADD VALUE 'CLUB';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "LedgerTxType" ADD VALUE 'MEDIA_FOUNDING';
ALTER TYPE "LedgerTxType" ADD VALUE 'MEDIA_DEPOSIT';
ALTER TYPE "LedgerTxType" ADD VALUE 'MEDIA_PAYOUT';
ALTER TYPE "LedgerTxType" ADD VALUE 'SUBSCRIPTION';
ALTER TYPE "LedgerTxType" ADD VALUE 'ADVERTISEMENT';
ALTER TYPE "LedgerTxType" ADD VALUE 'CLUB_FOUNDING';
ALTER TYPE "LedgerTxType" ADD VALUE 'CLUB_DEPOSIT';
ALTER TYPE "LedgerTxType" ADD VALUE 'SPONSORSHIP';
ALTER TYPE "LedgerTxType" ADD VALUE 'SIGNING_FEE';
ALTER TYPE "LedgerTxType" ADD VALUE 'TRANSFER_FEE';

-- AlterTable
ALTER TABLE "accounts" ADD COLUMN     "media_outlet_id" UUID,
ADD COLUMN     "sports_club_id" UUID;

-- AlterTable
ALTER TABLE "content_reports" ADD COLUMN     "article_id" UUID,
ADD COLUMN     "comment_id" UUID,
ALTER COLUMN "message_id" DROP NOT NULL;

-- CreateTable
CREATE TABLE "media_outlets" (
    "id" UUID NOT NULL,
    "name" VARCHAR(40) NOT NULL,
    "name_key" VARCHAR(40) NOT NULL,
    "type" "MediaType" NOT NULL,
    "description" VARCHAR(500) NOT NULL DEFAULT '',
    "owner_id" UUID NOT NULL,
    "reputation" SMALLINT NOT NULL DEFAULT 50,
    "subscription_price" BIGINT NOT NULL DEFAULT 0,
    "ad_price_per_day" BIGINT NOT NULL DEFAULT 0,
    "status" "MediaStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closed_at" TIMESTAMPTZ(3),

    CONSTRAINT "media_outlets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "media_staff" (
    "id" UUID NOT NULL,
    "outlet_id" UUID NOT NULL,
    "player_id" UUID NOT NULL,
    "role" "MediaStaffRole" NOT NULL,
    "status" "MembershipStatus" NOT NULL DEFAULT 'INVITED',
    "invited_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "joined_at" TIMESTAMPTZ(3),

    CONSTRAINT "media_staff_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "articles" (
    "id" UUID NOT NULL,
    "outlet_id" UUID NOT NULL,
    "author_id" UUID NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "summary" VARCHAR(280) NOT NULL DEFAULT '',
    "body" TEXT NOT NULL,
    "category" "ArticleCategory" NOT NULL,
    "status" "ArticleStatus" NOT NULL DEFAULT 'DRAFT',
    "subscribers_only" BOOLEAN NOT NULL DEFAULT false,
    "headline" BOOLEAN NOT NULL DEFAULT false,
    "reads" INTEGER NOT NULL DEFAULT 0,
    "reject_note" VARCHAR(280) NOT NULL DEFAULT '',
    "hidden_reason" VARCHAR(12),
    "hidden_at" TIMESTAMPTZ(3),
    "appeal_note" VARCHAR(500),
    "appeal_status" "AppealStatus",
    "appealed_at" TIMESTAMPTZ(3),
    "published_by_id" UUID,
    "published_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "articles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "article_reads" (
    "article_id" UUID NOT NULL,
    "player_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "article_reads_pkey" PRIMARY KEY ("article_id","player_id")
);

-- CreateTable
CREATE TABLE "article_reactions" (
    "article_id" UUID NOT NULL,
    "player_id" UUID NOT NULL,
    "kind" "ReactionKind" NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "article_reactions_pkey" PRIMARY KEY ("article_id","player_id")
);

-- CreateTable
CREATE TABLE "article_comments" (
    "id" UUID NOT NULL,
    "article_id" UUID NOT NULL,
    "author_id" UUID NOT NULL,
    "body" VARCHAR(500) NOT NULL,
    "client_id" VARCHAR(64) NOT NULL,
    "hidden_reason" VARCHAR(12),
    "hidden_at" TIMESTAMPTZ(3),
    "appeal_note" VARCHAR(500),
    "appeal_status" "AppealStatus",
    "appealed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "article_comments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "media_subscriptions" (
    "outlet_id" UUID NOT NULL,
    "player_id" UUID NOT NULL,
    "ends_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "media_subscriptions_pkey" PRIMARY KEY ("outlet_id","player_id")
);

-- CreateTable
CREATE TABLE "advertisements" (
    "id" UUID NOT NULL,
    "outlet_id" UUID NOT NULL,
    "buyer_type" "PartyType" NOT NULL,
    "buyer_player_id" UUID,
    "buyer_company_id" UUID,
    "created_by_id" UUID NOT NULL,
    "text" VARCHAR(140) NOT NULL,
    "amount" BIGINT NOT NULL,
    "days" SMALLINT NOT NULL,
    "starts_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ends_at" TIMESTAMPTZ(3) NOT NULL,
    "transaction_id" UUID NOT NULL,

    CONSTRAINT "advertisements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sports_clubs" (
    "id" UUID NOT NULL,
    "name" VARCHAR(40) NOT NULL,
    "name_key" VARCHAR(40) NOT NULL,
    "sport" "Sport" NOT NULL,
    "description" VARCHAR(500) NOT NULL DEFAULT '',
    "prestige" INTEGER NOT NULL DEFAULT 0,
    "championships" INTEGER NOT NULL DEFAULT 0,
    "status" "ClubStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "dissolved_at" TIMESTAMPTZ(3),

    CONSTRAINT "sports_clubs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sports_members" (
    "id" UUID NOT NULL,
    "club_id" UUID NOT NULL,
    "player_id" UUID NOT NULL,
    "role" "SportsRole" NOT NULL,
    "status" "MembershipStatus" NOT NULL DEFAULT 'ACTIVE',
    "form" SMALLINT NOT NULL DEFAULT 50,
    "last_trained_at" TIMESTAMPTZ(3),
    "contract_ends_at" TIMESTAMPTZ(3),
    "invited_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "joined_at" TIMESTAMPTZ(3),

    CONSTRAINT "sports_members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sports_transfers" (
    "id" UUID NOT NULL,
    "club_id" UUID NOT NULL,
    "from_club_id" UUID,
    "player_id" UUID NOT NULL,
    "created_by_id" UUID NOT NULL,
    "signing_fee" BIGINT NOT NULL,
    "transfer_fee" BIGINT NOT NULL DEFAULT 0,
    "contract_days" SMALLINT NOT NULL,
    "note" VARCHAR(280) NOT NULL DEFAULT '',
    "status" "TransferStatus" NOT NULL DEFAULT 'PROPOSED',
    "player_accepted" BOOLEAN NOT NULL DEFAULT false,
    "seller_accepted" BOOLEAN NOT NULL DEFAULT false,
    "transaction_id" UUID,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closed_at" TIMESTAMPTZ(3),

    CONSTRAINT "sports_transfers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sports_leagues" (
    "id" UUID NOT NULL,
    "season_id" UUID NOT NULL,
    "sport" "Sport" NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "status" "LeagueStatus" NOT NULL DEFAULT 'OPEN',
    "round" INTEGER NOT NULL DEFAULT 0,
    "last_matchday_at" TIMESTAMPTZ(3),
    "champion_id" UUID,
    "finished_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sports_leagues_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sports_league_entries" (
    "league_id" UUID NOT NULL,
    "club_id" UUID NOT NULL,
    "played" INTEGER NOT NULL DEFAULT 0,
    "won" INTEGER NOT NULL DEFAULT 0,
    "drawn" INTEGER NOT NULL DEFAULT 0,
    "lost" INTEGER NOT NULL DEFAULT 0,
    "goals_for" INTEGER NOT NULL DEFAULT 0,
    "goals_against" INTEGER NOT NULL DEFAULT 0,
    "points" INTEGER NOT NULL DEFAULT 0,
    "joined_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sports_league_entries_pkey" PRIMARY KEY ("league_id","club_id")
);

-- CreateTable
CREATE TABLE "sports_matches" (
    "id" UUID NOT NULL,
    "league_id" UUID NOT NULL,
    "round" INTEGER NOT NULL,
    "home_id" UUID NOT NULL,
    "away_id" UUID NOT NULL,
    "home_score" INTEGER NOT NULL,
    "away_score" INTEGER NOT NULL,
    "home_strength" INTEGER NOT NULL,
    "away_strength" INTEGER NOT NULL,
    "forfeit" BOOLEAN NOT NULL DEFAULT false,
    "played_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sports_matches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sports_sponsorships" (
    "id" UUID NOT NULL,
    "club_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "created_by_id" UUID NOT NULL,
    "label" VARCHAR(40) NOT NULL,
    "amount" BIGINT NOT NULL,
    "starts_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ends_at" TIMESTAMPTZ(3) NOT NULL,
    "transaction_id" UUID NOT NULL,

    CONSTRAINT "sports_sponsorships_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "club_fans" (
    "player_id" UUID NOT NULL,
    "sport" "Sport" NOT NULL,
    "club_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "club_fans_pkey" PRIMARY KEY ("player_id","sport")
);

-- CreateIndex
CREATE INDEX "media_outlets_status_reputation_idx" ON "media_outlets"("status", "reputation" DESC);

-- CreateIndex
CREATE INDEX "media_outlets_owner_id_idx" ON "media_outlets"("owner_id");

-- CreateIndex
CREATE INDEX "media_staff_player_id_idx" ON "media_staff"("player_id");

-- CreateIndex
CREATE UNIQUE INDEX "media_staff_outlet_id_player_id_key" ON "media_staff"("outlet_id", "player_id");

-- CreateIndex
CREATE INDEX "articles_status_published_at_idx" ON "articles"("status", "published_at" DESC);

-- CreateIndex
CREATE INDEX "articles_outlet_id_status_published_at_idx" ON "articles"("outlet_id", "status", "published_at" DESC);

-- CreateIndex
CREATE INDEX "articles_author_id_status_idx" ON "articles"("author_id", "status");

-- CreateIndex
CREATE INDEX "article_reads_created_at_idx" ON "article_reads"("created_at");

-- CreateIndex
CREATE INDEX "article_comments_article_id_created_at_idx" ON "article_comments"("article_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "article_comments_author_id_client_id_key" ON "article_comments"("author_id", "client_id");

-- CreateIndex
CREATE INDEX "media_subscriptions_player_id_idx" ON "media_subscriptions"("player_id");

-- CreateIndex
CREATE UNIQUE INDEX "advertisements_transaction_id_key" ON "advertisements"("transaction_id");

-- CreateIndex
CREATE INDEX "advertisements_outlet_id_ends_at_idx" ON "advertisements"("outlet_id", "ends_at");

-- CreateIndex
CREATE INDEX "sports_clubs_sport_status_prestige_idx" ON "sports_clubs"("sport", "status", "prestige" DESC);

-- CreateIndex
CREATE INDEX "sports_members_player_id_idx" ON "sports_members"("player_id");

-- CreateIndex
CREATE UNIQUE INDEX "sports_members_club_id_player_id_key" ON "sports_members"("club_id", "player_id");

-- CreateIndex
CREATE UNIQUE INDEX "sports_transfers_transaction_id_key" ON "sports_transfers"("transaction_id");

-- CreateIndex
CREATE INDEX "sports_transfers_player_id_status_idx" ON "sports_transfers"("player_id", "status");

-- CreateIndex
CREATE INDEX "sports_transfers_club_id_status_idx" ON "sports_transfers"("club_id", "status");

-- CreateIndex
CREATE INDEX "sports_transfers_from_club_id_status_idx" ON "sports_transfers"("from_club_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "sports_leagues_season_id_sport_key" ON "sports_leagues"("season_id", "sport");

-- CreateIndex
CREATE INDEX "sports_matches_home_id_played_at_idx" ON "sports_matches"("home_id", "played_at" DESC);

-- CreateIndex
CREATE INDEX "sports_matches_away_id_played_at_idx" ON "sports_matches"("away_id", "played_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "sports_matches_league_id_round_home_id_key" ON "sports_matches"("league_id", "round", "home_id");

-- CreateIndex
CREATE UNIQUE INDEX "sports_sponsorships_transaction_id_key" ON "sports_sponsorships"("transaction_id");

-- CreateIndex
CREATE INDEX "sports_sponsorships_club_id_ends_at_idx" ON "sports_sponsorships"("club_id", "ends_at");

-- CreateIndex
CREATE INDEX "club_fans_club_id_idx" ON "club_fans"("club_id");

-- CreateIndex
CREATE UNIQUE INDEX "accounts_media_outlet_id_kind_key" ON "accounts"("media_outlet_id", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "accounts_sports_club_id_kind_key" ON "accounts"("sports_club_id", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "content_reports_reporter_id_article_id_key" ON "content_reports"("reporter_id", "article_id");

-- CreateIndex
CREATE UNIQUE INDEX "content_reports_reporter_id_comment_id_key" ON "content_reports"("reporter_id", "comment_id");

-- AddForeignKey
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_media_outlet_id_fkey" FOREIGN KEY ("media_outlet_id") REFERENCES "media_outlets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_sports_club_id_fkey" FOREIGN KEY ("sports_club_id") REFERENCES "sports_clubs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_reports" ADD CONSTRAINT "content_reports_article_id_fkey" FOREIGN KEY ("article_id") REFERENCES "articles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_reports" ADD CONSTRAINT "content_reports_comment_id_fkey" FOREIGN KEY ("comment_id") REFERENCES "article_comments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_outlets" ADD CONSTRAINT "media_outlets_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "player_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_staff" ADD CONSTRAINT "media_staff_outlet_id_fkey" FOREIGN KEY ("outlet_id") REFERENCES "media_outlets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_staff" ADD CONSTRAINT "media_staff_player_id_fkey" FOREIGN KEY ("player_id") REFERENCES "player_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_staff" ADD CONSTRAINT "media_staff_invited_by_id_fkey" FOREIGN KEY ("invited_by_id") REFERENCES "player_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "articles" ADD CONSTRAINT "articles_outlet_id_fkey" FOREIGN KEY ("outlet_id") REFERENCES "media_outlets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "articles" ADD CONSTRAINT "articles_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "player_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "articles" ADD CONSTRAINT "articles_published_by_id_fkey" FOREIGN KEY ("published_by_id") REFERENCES "player_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "article_reads" ADD CONSTRAINT "article_reads_article_id_fkey" FOREIGN KEY ("article_id") REFERENCES "articles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "article_reads" ADD CONSTRAINT "article_reads_player_id_fkey" FOREIGN KEY ("player_id") REFERENCES "player_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "article_reactions" ADD CONSTRAINT "article_reactions_article_id_fkey" FOREIGN KEY ("article_id") REFERENCES "articles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "article_reactions" ADD CONSTRAINT "article_reactions_player_id_fkey" FOREIGN KEY ("player_id") REFERENCES "player_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "article_comments" ADD CONSTRAINT "article_comments_article_id_fkey" FOREIGN KEY ("article_id") REFERENCES "articles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "article_comments" ADD CONSTRAINT "article_comments_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "player_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_subscriptions" ADD CONSTRAINT "media_subscriptions_outlet_id_fkey" FOREIGN KEY ("outlet_id") REFERENCES "media_outlets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_subscriptions" ADD CONSTRAINT "media_subscriptions_player_id_fkey" FOREIGN KEY ("player_id") REFERENCES "player_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "advertisements" ADD CONSTRAINT "advertisements_outlet_id_fkey" FOREIGN KEY ("outlet_id") REFERENCES "media_outlets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "advertisements" ADD CONSTRAINT "advertisements_buyer_player_id_fkey" FOREIGN KEY ("buyer_player_id") REFERENCES "player_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "advertisements" ADD CONSTRAINT "advertisements_buyer_company_id_fkey" FOREIGN KEY ("buyer_company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "advertisements" ADD CONSTRAINT "advertisements_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "player_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sports_members" ADD CONSTRAINT "sports_members_club_id_fkey" FOREIGN KEY ("club_id") REFERENCES "sports_clubs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sports_members" ADD CONSTRAINT "sports_members_player_id_fkey" FOREIGN KEY ("player_id") REFERENCES "player_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sports_members" ADD CONSTRAINT "sports_members_invited_by_id_fkey" FOREIGN KEY ("invited_by_id") REFERENCES "player_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sports_transfers" ADD CONSTRAINT "sports_transfers_club_id_fkey" FOREIGN KEY ("club_id") REFERENCES "sports_clubs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sports_transfers" ADD CONSTRAINT "sports_transfers_from_club_id_fkey" FOREIGN KEY ("from_club_id") REFERENCES "sports_clubs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sports_transfers" ADD CONSTRAINT "sports_transfers_player_id_fkey" FOREIGN KEY ("player_id") REFERENCES "player_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sports_transfers" ADD CONSTRAINT "sports_transfers_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "player_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sports_leagues" ADD CONSTRAINT "sports_leagues_season_id_fkey" FOREIGN KEY ("season_id") REFERENCES "seasons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sports_leagues" ADD CONSTRAINT "sports_leagues_champion_id_fkey" FOREIGN KEY ("champion_id") REFERENCES "sports_clubs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sports_league_entries" ADD CONSTRAINT "sports_league_entries_league_id_fkey" FOREIGN KEY ("league_id") REFERENCES "sports_leagues"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sports_league_entries" ADD CONSTRAINT "sports_league_entries_club_id_fkey" FOREIGN KEY ("club_id") REFERENCES "sports_clubs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sports_matches" ADD CONSTRAINT "sports_matches_league_id_fkey" FOREIGN KEY ("league_id") REFERENCES "sports_leagues"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sports_matches" ADD CONSTRAINT "sports_matches_home_id_fkey" FOREIGN KEY ("home_id") REFERENCES "sports_clubs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sports_matches" ADD CONSTRAINT "sports_matches_away_id_fkey" FOREIGN KEY ("away_id") REFERENCES "sports_clubs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sports_sponsorships" ADD CONSTRAINT "sports_sponsorships_club_id_fkey" FOREIGN KEY ("club_id") REFERENCES "sports_clubs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sports_sponsorships" ADD CONSTRAINT "sports_sponsorships_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sports_sponsorships" ADD CONSTRAINT "sports_sponsorships_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "player_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "club_fans" ADD CONSTRAINT "club_fans_player_id_fkey" FOREIGN KEY ("player_id") REFERENCES "player_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "club_fans" ADD CONSTRAINT "club_fans_club_id_fkey" FOREIGN KEY ("club_id") REFERENCES "sports_clubs"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------
-- Aşama 8: veri bütünlüğü kuralları (yeni enum değerleri aynı işlemde ::text ile karşılaştırılır)
-- ---------------------------------------------------------------------------

-- Hesap sahipliği: medya kuruluşu ve spor kulübü hesapları
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_media_shape" CHECK (("owner_type"::text = 'MEDIA') = ("media_outlet_id" IS NOT NULL));
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_club_shape" CHECK (("owner_type"::text = 'CLUB') = ("sports_club_id" IS NOT NULL));

-- Şikâyet: tam olarak bir içerik (sohbet mesajı, haber ya da yorum)
ALTER TABLE "content_reports" ADD CONSTRAINT "content_reports_target_shape" CHECK (num_nonnulls("message_id", "article_id", "comment_id") = 1);

-- Medya
CREATE UNIQUE INDEX "media_outlets_name_key_active" ON "media_outlets" ("name_key") WHERE "status" = 'ACTIVE';
ALTER TABLE "media_outlets" ADD CONSTRAINT "media_outlets_reputation_range" CHECK ("reputation" BETWEEN 0 AND 100);
ALTER TABLE "media_outlets" ADD CONSTRAINT "media_outlets_prices" CHECK ("subscription_price" >= 0 AND "ad_price_per_day" >= 0);
ALTER TABLE "media_outlets" ADD CONSTRAINT "media_outlets_closed_shape" CHECK (("status" = 'CLOSED') = ("closed_at" IS NOT NULL));
ALTER TABLE "media_staff" ADD CONSTRAINT "media_staff_joined_shape" CHECK (("status" = 'ACTIVE') = ("joined_at" IS NOT NULL));
CREATE UNIQUE INDEX "articles_one_headline" ON "articles" ("outlet_id") WHERE "headline";
ALTER TABLE "articles" ADD CONSTRAINT "articles_headline_published" CHECK (NOT "headline" OR "status" = 'PUBLISHED');
ALTER TABLE "articles" ADD CONSTRAINT "articles_published_shape" CHECK ("status" IN ('DRAFT', 'SUBMITTED', 'REJECTED') OR "published_at" IS NOT NULL);
ALTER TABLE "articles" ADD CONSTRAINT "articles_hidden_shape" CHECK (("status" = 'HIDDEN') = ("hidden_at" IS NOT NULL));
ALTER TABLE "articles" ADD CONSTRAINT "articles_reads_positive" CHECK ("reads" >= 0);
ALTER TABLE "articles" ADD CONSTRAINT "articles_appeal_shape" CHECK (("appeal_status" IS NULL) = ("appealed_at" IS NULL));
ALTER TABLE "article_comments" ADD CONSTRAINT "article_comments_hidden_shape" CHECK (("hidden_reason" IS NULL) = ("hidden_at" IS NULL));
ALTER TABLE "advertisements" ADD CONSTRAINT "advertisements_amounts" CHECK ("amount" > 0 AND "days" > 0 AND "ends_at" > "starts_at");
ALTER TABLE "advertisements" ADD CONSTRAINT "advertisements_buyer_shape" CHECK (
  ("buyer_type" = 'PLAYER' AND "buyer_player_id" IS NOT NULL AND "buyer_company_id" IS NULL) OR
  ("buyer_type" = 'COMPANY' AND "buyer_company_id" IS NOT NULL AND "buyer_player_id" IS NULL));

-- Spor
CREATE UNIQUE INDEX "sports_clubs_name_key_active" ON "sports_clubs" ("name_key") WHERE "status" = 'ACTIVE';
ALTER TABLE "sports_clubs" ADD CONSTRAINT "sports_clubs_counters" CHECK ("prestige" >= 0 AND "championships" >= 0);
ALTER TABLE "sports_clubs" ADD CONSTRAINT "sports_clubs_dissolved_shape" CHECK (("status" = 'DISSOLVED') = ("dissolved_at" IS NOT NULL));
-- Her kulübün tek başkanı; bir oyuncu tek kulübün başkanı ve tek kulübün sporcusu olabilir
CREATE UNIQUE INDEX "sports_members_one_president" ON "sports_members" ("club_id") WHERE "role" = 'PRESIDENT';
CREATE UNIQUE INDEX "sports_members_president_once" ON "sports_members" ("player_id") WHERE "role" = 'PRESIDENT';
CREATE UNIQUE INDEX "sports_members_athlete_once" ON "sports_members" ("player_id") WHERE "role" = 'ATHLETE';
ALTER TABLE "sports_members" ADD CONSTRAINT "sports_members_form_range" CHECK ("form" BETWEEN 0 AND 100);
ALTER TABLE "sports_members" ADD CONSTRAINT "sports_members_status_shape" CHECK (("status" = 'ACTIVE') = ("joined_at" IS NOT NULL) AND ("role" = 'BOARD' OR "status" = 'ACTIVE'));
ALTER TABLE "sports_members" ADD CONSTRAINT "sports_members_contract_shape" CHECK (("role" = 'ATHLETE') = ("contract_ends_at" IS NOT NULL));
CREATE UNIQUE INDEX "sports_transfers_one_open" ON "sports_transfers" ("club_id", "player_id") WHERE "status" = 'PROPOSED';
ALTER TABLE "sports_transfers" ADD CONSTRAINT "sports_transfers_amounts" CHECK ("signing_fee" >= 0 AND "transfer_fee" >= 0 AND "contract_days" > 0);
ALTER TABLE "sports_transfers" ADD CONSTRAINT "sports_transfers_not_same_club" CHECK ("from_club_id" IS NULL OR "from_club_id" <> "club_id");
ALTER TABLE "sports_transfers" ADD CONSTRAINT "sports_transfers_closed_shape" CHECK (("status" = 'PROPOSED') = ("closed_at" IS NULL));
ALTER TABLE "sports_transfers" ADD CONSTRAINT "sports_transfers_fee_shape" CHECK ("from_club_id" IS NOT NULL OR "transfer_fee" = 0);
ALTER TABLE "sports_league_entries" ADD CONSTRAINT "sports_league_entries_counts" CHECK ("played" = "won" + "drawn" + "lost" AND "points" >= 0 AND "goals_for" >= 0 AND "goals_against" >= 0);
ALTER TABLE "sports_leagues" ADD CONSTRAINT "sports_leagues_finished_shape" CHECK (("status" = 'FINISHED') = ("finished_at" IS NOT NULL));
ALTER TABLE "sports_matches" ADD CONSTRAINT "sports_matches_shape" CHECK ("home_id" <> "away_id" AND "home_score" >= 0 AND "away_score" >= 0);
ALTER TABLE "sports_sponsorships" ADD CONSTRAINT "sports_sponsorships_amounts" CHECK ("amount" > 0 AND "ends_at" > "starts_at");

-- Gerçek zamanlı: haber yayına girince (işlem onaylandıktan sonra) dünya odasına duyurulur
CREATE OR REPLACE FUNCTION rt_articles() RETURNS trigger AS $$
BEGIN
  IF NEW.status = 'PUBLISHED' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM NEW.status) THEN
    PERFORM rt_publish(jsonb_build_object('t', 'article', 'id', NEW.id));
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER rt_articles AFTER INSERT OR UPDATE OF "status" ON "articles" FOR EACH ROW EXECUTE FUNCTION rt_articles();
