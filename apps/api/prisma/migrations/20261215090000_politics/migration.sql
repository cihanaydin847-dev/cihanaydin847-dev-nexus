-- CreateEnum
CREATE TYPE "PartyJoinPolicy" AS ENUM ('OPEN', 'APPROVAL');

-- CreateEnum
CREATE TYPE "PartyStatus" AS ENUM ('ACTIVE', 'DISSOLVED');

-- CreateEnum
CREATE TYPE "PartyRole" AS ENUM ('CHAIR', 'BOARD', 'MEMBER');

-- CreateEnum
CREATE TYPE "PartyMemberStatus" AS ENUM ('PENDING', 'ACTIVE');

-- CreateEnum
CREATE TYPE "Office" AS ENUM ('MP', 'SPEAKER', 'PRIME_MINISTER', 'MINISTER_ECONOMY', 'MINISTER_MEDIA', 'MINISTER_SPORTS', 'MINISTER_PUBLIC_WORKS', 'GOVERNOR', 'CENTRAL_BANK_GOVERNOR');

-- CreateEnum
CREATE TYPE "OfficeEndReason" AS ENUM ('ELECTION', 'CENSURE', 'RESIGNED', 'DISMISSED', 'CABINET_FELL');

-- CreateEnum
CREATE TYPE "ElectionKind" AS ENUM ('PARLIAMENT', 'GOVERNOR', 'CENTRAL_BANK');

-- CreateEnum
CREATE TYPE "CandidateStatus" AS ENUM ('ACTIVE', 'WITHDRAWN', 'REMOVED');

-- CreateEnum
CREATE TYPE "LawKind" AS ENUM ('GENERAL', 'TAX', 'BUDGET', 'CONFIDENCE', 'CENSURE', 'SPEAKER');

-- CreateEnum
CREATE TYPE "LawStatus" AS ENUM ('VOTING', 'PASSED', 'REJECTED', 'WITHDRAWN', 'VOID');

-- CreateEnum
CREATE TYPE "LawVoteChoice" AS ENUM ('YES', 'NO', 'ABSTAIN');

-- CreateEnum
CREATE TYPE "TenderStatus" AS ENUM ('OPEN', 'AWARDED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "GrantTargetType" AS ENUM ('PLAYER', 'COMPANY', 'OUTLET', 'CLUB');

-- AlterEnum
ALTER TYPE "AccountOwnerType" ADD VALUE 'PARTY';

-- AlterEnum
ALTER TYPE "ChatKind" ADD VALUE 'PARTY';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "LedgerTxType" ADD VALUE 'PARTY_FOUNDING';
ALTER TYPE "LedgerTxType" ADD VALUE 'PARTY_DONATION';
ALTER TYPE "LedgerTxType" ADD VALUE 'PARTY_PAYOUT';
ALTER TYPE "LedgerTxType" ADD VALUE 'CANDIDACY_FEE';
ALTER TYPE "LedgerTxType" ADD VALUE 'BUDGET_ALLOCATION';
ALTER TYPE "LedgerTxType" ADD VALUE 'STATE_GRANT';
ALTER TYPE "LedgerTxType" ADD VALUE 'TENDER_PAYMENT';

-- AlterTable
ALTER TABLE "accounts" ADD COLUMN     "party_id" UUID;

-- AlterTable
ALTER TABLE "tax_policies" ADD COLUMN     "max_loan_rate_bps" INTEGER NOT NULL DEFAULT 3000;

-- CreateTable
CREATE TABLE "political_parties" (
    "id" UUID NOT NULL,
    "name" VARCHAR(40) NOT NULL,
    "name_key" VARCHAR(40) NOT NULL,
    "abbreviation" VARCHAR(6) NOT NULL,
    "color" VARCHAR(7) NOT NULL,
    "ideology" VARCHAR(40) NOT NULL DEFAULT '',
    "charter" VARCHAR(3000) NOT NULL DEFAULT '',
    "program" VARCHAR(3000) NOT NULL DEFAULT '',
    "join_policy" "PartyJoinPolicy" NOT NULL DEFAULT 'OPEN',
    "status" "PartyStatus" NOT NULL DEFAULT 'ACTIVE',
    "chair_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "political_parties_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "party_members" (
    "id" UUID NOT NULL,
    "party_id" UUID NOT NULL,
    "player_id" UUID NOT NULL,
    "role" "PartyRole" NOT NULL DEFAULT 'MEMBER',
    "status" "PartyMemberStatus" NOT NULL DEFAULT 'ACTIVE',
    "joined_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "party_members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "office_terms" (
    "id" UUID NOT NULL,
    "office" "Office" NOT NULL,
    "player_id" UUID NOT NULL,
    "party_id" UUID,
    "seat_no" SMALLINT,
    "election_id" UUID,
    "law_id" UUID,
    "appointed_by_id" UUID,
    "started_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ended_at" TIMESTAMPTZ(3),
    "end_reason" "OfficeEndReason",

    CONSTRAINT "office_terms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "elections" (
    "id" UUID NOT NULL,
    "season_id" UUID NOT NULL,
    "kind" "ElectionKind" NOT NULL,
    "seats" SMALLINT,
    "candidacy_opens_at" TIMESTAMPTZ(3) NOT NULL,
    "voting_opens_at" TIMESTAMPTZ(3) NOT NULL,
    "voting_closes_at" TIMESTAMPTZ(3) NOT NULL,
    "counted_at" TIMESTAMPTZ(3),
    "turnout" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "elections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "election_candidates" (
    "id" UUID NOT NULL,
    "election_id" UUID NOT NULL,
    "player_id" UUID NOT NULL,
    "party_id" UUID,
    "list_rank" SMALLINT,
    "platform" VARCHAR(500) NOT NULL DEFAULT '',
    "status" "CandidateStatus" NOT NULL DEFAULT 'ACTIVE',
    "votes" INTEGER,
    "elected" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "election_candidates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "election_ballots" (
    "election_id" UUID NOT NULL,
    "voter_id" UUID NOT NULL,
    "cast_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "election_ballots_pkey" PRIMARY KEY ("election_id","voter_id")
);

-- CreateTable
CREATE TABLE "votes" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "election_id" UUID NOT NULL,
    "party_id" UUID,
    "candidate_id" UUID,

    CONSTRAINT "votes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "election_party_results" (
    "election_id" UUID NOT NULL,
    "party_id" UUID NOT NULL,
    "votes" INTEGER NOT NULL,
    "seats" SMALLINT NOT NULL,

    CONSTRAINT "election_party_results_pkey" PRIMARY KEY ("election_id","party_id")
);

-- CreateTable
CREATE TABLE "election_endorsements" (
    "id" UUID NOT NULL,
    "election_id" UUID NOT NULL,
    "outlet_id" UUID NOT NULL,
    "party_id" UUID,
    "candidate_id" UUID,
    "note" VARCHAR(280) NOT NULL DEFAULT '',
    "created_by_id" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "election_endorsements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "laws" (
    "id" UUID NOT NULL,
    "number" SERIAL NOT NULL,
    "season_id" UUID NOT NULL,
    "kind" "LawKind" NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "body" VARCHAR(3000) NOT NULL DEFAULT '',
    "payload" JSONB NOT NULL DEFAULT '{}',
    "proposer_id" UUID NOT NULL,
    "status" "LawStatus" NOT NULL DEFAULT 'VOTING',
    "status_note" VARCHAR(280) NOT NULL DEFAULT '',
    "yes" INTEGER NOT NULL DEFAULT 0,
    "no" INTEGER NOT NULL DEFAULT 0,
    "abstain" INTEGER NOT NULL DEFAULT 0,
    "voting_ends_at" TIMESTAMPTZ(3) NOT NULL,
    "decided_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "laws_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "law_votes" (
    "law_id" UUID NOT NULL,
    "player_id" UUID NOT NULL,
    "choice" "LawVoteChoice" NOT NULL,
    "cast_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "law_votes_pkey" PRIMARY KEY ("law_id","player_id")
);

-- CreateTable
CREATE TABLE "state_grants" (
    "id" UUID NOT NULL,
    "holder" "Office" NOT NULL,
    "by_id" UUID NOT NULL,
    "target_type" "GrantTargetType" NOT NULL,
    "target_player_id" UUID,
    "target_company_id" UUID,
    "target_outlet_id" UUID,
    "target_club_id" UUID,
    "amount" BIGINT NOT NULL,
    "purpose" VARCHAR(140) NOT NULL,
    "ledger_tx_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "state_grants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenders" (
    "id" UUID NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "description" VARCHAR(1000) NOT NULL DEFAULT '',
    "max_price" BIGINT NOT NULL,
    "closes_at" TIMESTAMPTZ(3) NOT NULL,
    "status" "TenderStatus" NOT NULL DEFAULT 'OPEN',
    "created_by_id" UUID NOT NULL,
    "winner_company_id" UUID,
    "winning_price" BIGINT,
    "decided_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tenders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tender_bids" (
    "tender_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "price" BIGINT NOT NULL,
    "placed_by_id" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tender_bids_pkey" PRIMARY KEY ("tender_id","company_id")
);

-- CreateTable
CREATE TABLE "office_reports" (
    "id" UUID NOT NULL,
    "office" "Office" NOT NULL,
    "author_id" UUID NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "body" VARCHAR(3000) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "office_reports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "political_parties_status_created_at_idx" ON "political_parties"("status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "party_members_player_id_key" ON "party_members"("player_id");

-- CreateIndex
CREATE INDEX "party_members_party_id_status_idx" ON "party_members"("party_id", "status");

-- CreateIndex
CREATE INDEX "office_terms_office_ended_at_idx" ON "office_terms"("office", "ended_at");

-- CreateIndex
CREATE INDEX "office_terms_player_id_started_at_idx" ON "office_terms"("player_id", "started_at" DESC);

-- CreateIndex
CREATE INDEX "elections_voting_closes_at_counted_at_idx" ON "elections"("voting_closes_at", "counted_at");

-- CreateIndex
CREATE UNIQUE INDEX "elections_season_id_kind_key" ON "elections"("season_id", "kind");

-- CreateIndex
CREATE INDEX "election_candidates_election_id_party_id_list_rank_idx" ON "election_candidates"("election_id", "party_id", "list_rank");

-- CreateIndex
CREATE UNIQUE INDEX "election_candidates_election_id_player_id_key" ON "election_candidates"("election_id", "player_id");

-- CreateIndex
CREATE INDEX "votes_election_id_idx" ON "votes"("election_id");

-- CreateIndex
CREATE UNIQUE INDEX "election_endorsements_election_id_outlet_id_key" ON "election_endorsements"("election_id", "outlet_id");

-- CreateIndex
CREATE UNIQUE INDEX "laws_number_key" ON "laws"("number");

-- CreateIndex
CREATE INDEX "laws_status_voting_ends_at_idx" ON "laws"("status", "voting_ends_at");

-- CreateIndex
CREATE UNIQUE INDEX "state_grants_ledger_tx_id_key" ON "state_grants"("ledger_tx_id");

-- CreateIndex
CREATE INDEX "state_grants_created_at_idx" ON "state_grants"("created_at" DESC);

-- CreateIndex
CREATE INDEX "tenders_status_closes_at_idx" ON "tenders"("status", "closes_at");

-- CreateIndex
CREATE INDEX "office_reports_created_at_idx" ON "office_reports"("created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "accounts_party_id_kind_key" ON "accounts"("party_id", "kind");

-- AddForeignKey
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_party_id_fkey" FOREIGN KEY ("party_id") REFERENCES "political_parties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "political_parties" ADD CONSTRAINT "political_parties_chair_id_fkey" FOREIGN KEY ("chair_id") REFERENCES "player_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "party_members" ADD CONSTRAINT "party_members_party_id_fkey" FOREIGN KEY ("party_id") REFERENCES "political_parties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "party_members" ADD CONSTRAINT "party_members_player_id_fkey" FOREIGN KEY ("player_id") REFERENCES "player_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "office_terms" ADD CONSTRAINT "office_terms_player_id_fkey" FOREIGN KEY ("player_id") REFERENCES "player_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "office_terms" ADD CONSTRAINT "office_terms_party_id_fkey" FOREIGN KEY ("party_id") REFERENCES "political_parties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "office_terms" ADD CONSTRAINT "office_terms_appointed_by_id_fkey" FOREIGN KEY ("appointed_by_id") REFERENCES "player_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "office_terms" ADD CONSTRAINT "office_terms_election_id_fkey" FOREIGN KEY ("election_id") REFERENCES "elections"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "office_terms" ADD CONSTRAINT "office_terms_law_id_fkey" FOREIGN KEY ("law_id") REFERENCES "laws"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "elections" ADD CONSTRAINT "elections_season_id_fkey" FOREIGN KEY ("season_id") REFERENCES "seasons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "election_candidates" ADD CONSTRAINT "election_candidates_election_id_fkey" FOREIGN KEY ("election_id") REFERENCES "elections"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "election_candidates" ADD CONSTRAINT "election_candidates_player_id_fkey" FOREIGN KEY ("player_id") REFERENCES "player_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "election_candidates" ADD CONSTRAINT "election_candidates_party_id_fkey" FOREIGN KEY ("party_id") REFERENCES "political_parties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "election_ballots" ADD CONSTRAINT "election_ballots_election_id_fkey" FOREIGN KEY ("election_id") REFERENCES "elections"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "election_ballots" ADD CONSTRAINT "election_ballots_voter_id_fkey" FOREIGN KEY ("voter_id") REFERENCES "player_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "votes" ADD CONSTRAINT "votes_election_id_fkey" FOREIGN KEY ("election_id") REFERENCES "elections"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "votes" ADD CONSTRAINT "votes_candidate_id_fkey" FOREIGN KEY ("candidate_id") REFERENCES "election_candidates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "election_party_results" ADD CONSTRAINT "election_party_results_election_id_fkey" FOREIGN KEY ("election_id") REFERENCES "elections"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "election_party_results" ADD CONSTRAINT "election_party_results_party_id_fkey" FOREIGN KEY ("party_id") REFERENCES "political_parties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "election_endorsements" ADD CONSTRAINT "election_endorsements_election_id_fkey" FOREIGN KEY ("election_id") REFERENCES "elections"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "election_endorsements" ADD CONSTRAINT "election_endorsements_candidate_id_fkey" FOREIGN KEY ("candidate_id") REFERENCES "election_candidates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "laws" ADD CONSTRAINT "laws_season_id_fkey" FOREIGN KEY ("season_id") REFERENCES "seasons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "laws" ADD CONSTRAINT "laws_proposer_id_fkey" FOREIGN KEY ("proposer_id") REFERENCES "player_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "law_votes" ADD CONSTRAINT "law_votes_law_id_fkey" FOREIGN KEY ("law_id") REFERENCES "laws"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "law_votes" ADD CONSTRAINT "law_votes_player_id_fkey" FOREIGN KEY ("player_id") REFERENCES "player_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "state_grants" ADD CONSTRAINT "state_grants_by_id_fkey" FOREIGN KEY ("by_id") REFERENCES "player_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "state_grants" ADD CONSTRAINT "state_grants_target_player_id_fkey" FOREIGN KEY ("target_player_id") REFERENCES "player_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenders" ADD CONSTRAINT "tenders_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "player_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tender_bids" ADD CONSTRAINT "tender_bids_tender_id_fkey" FOREIGN KEY ("tender_id") REFERENCES "tenders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "office_reports" ADD CONSTRAINT "office_reports_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "player_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- =============================================================================
-- Bütünlük kuralları (Aşama 9: siyaset)
-- =============================================================================

-- Parti hesabı
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_party_shape" CHECK (("owner_type"::text = 'PARTY') = ("party_id" IS NOT NULL));

-- Bakanlık ve valilik bütçeleri: hazineden ödenekle dolan, eksiye düşemeyen sistem hesapları
INSERT INTO "accounts" ("id", "owner_type", "kind", "system_code", "name", "allow_negative") VALUES
  (gen_random_uuid(), 'SYSTEM', 'SYSTEM', 'BUDGET_MINISTER_ECONOMY', 'Ekonomi Bakanlığı bütçesi', false),
  (gen_random_uuid(), 'SYSTEM', 'SYSTEM', 'BUDGET_MINISTER_MEDIA', 'Medya Bakanlığı bütçesi', false),
  (gen_random_uuid(), 'SYSTEM', 'SYSTEM', 'BUDGET_MINISTER_SPORTS', 'Spor Bakanlığı bütçesi', false),
  (gen_random_uuid(), 'SYSTEM', 'SYSTEM', 'BUDGET_MINISTER_PUBLIC_WORKS', 'Bayındırlık Bakanlığı bütçesi', false),
  (gen_random_uuid(), 'SYSTEM', 'SYSTEM', 'BUDGET_GOVERNOR', 'Valilik bütçesi', false);

-- Parti sohbeti
ALTER TABLE "chat_messages" DROP CONSTRAINT "chat_messages_key_shape";
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_key_shape" CHECK (
  ("kind"::text = 'GLOBAL' AND "channel_key" = 'global') OR
  ("kind"::text = 'DYNASTY' AND "channel_key" ~ '^dynasty:[0-9a-f-]{36}$') OR
  ("kind"::text = 'COMPANY' AND "channel_key" ~ '^company:[0-9a-f-]{36}$') OR
  ("kind"::text = 'PARTY' AND "channel_key" ~ '^party:[0-9a-f-]{36}$') OR
  ("kind"::text = 'DIRECT' AND "channel_key" ~ '^dm:[0-9a-f-]{36}$')
);

-- Merkez Bankası faiz politikası
ALTER TABLE "tax_policies" ADD CONSTRAINT "tax_policies_loan_rate_range" CHECK ("max_loan_rate_bps" BETWEEN 0 AND 3000);

-- Partiler
CREATE UNIQUE INDEX "political_parties_name_key_active" ON "political_parties" ("name_key") WHERE "status" = 'ACTIVE';
CREATE UNIQUE INDEX "political_parties_abbreviation_active" ON "political_parties" ("abbreviation") WHERE "status" = 'ACTIVE';
ALTER TABLE "political_parties" ADD CONSTRAINT "political_parties_color" CHECK ("color" ~ '^#[0-9A-F]{6}$');
ALTER TABLE "political_parties" ADD CONSTRAINT "political_parties_abbreviation" CHECK ("abbreviation" ~ '^[A-ZÇĞİÖŞÜ]{2,6}$');
-- Her partinin tek genel başkanı; genel başkan etkin üyedir
CREATE UNIQUE INDEX "party_members_one_chair" ON "party_members" ("party_id") WHERE "role" = 'CHAIR';
ALTER TABLE "party_members" ADD CONSTRAINT "party_members_shape" CHECK (
  ("status" = 'ACTIVE' AND "joined_at" IS NOT NULL) OR ("status" = 'PENDING' AND "joined_at" IS NULL AND "role" = 'MEMBER')
);

-- Makamlar: milletvekilliği dışındaki her makamın tek etkin sahibi; bir oyuncu tek yürütme makamı; sandalye tekil
CREATE UNIQUE INDEX "office_terms_one_holder" ON "office_terms" ("office") WHERE "ended_at" IS NULL AND "office" <> 'MP';
CREATE UNIQUE INDEX "office_terms_one_executive" ON "office_terms" ("player_id") WHERE "ended_at" IS NULL AND "office" <> 'MP';
CREATE UNIQUE INDEX "office_terms_one_seat" ON "office_terms" ("player_id") WHERE "ended_at" IS NULL AND "office" = 'MP';
CREATE UNIQUE INDEX "office_terms_seat_no" ON "office_terms" ("seat_no") WHERE "ended_at" IS NULL AND "office" = 'MP';
ALTER TABLE "office_terms" ADD CONSTRAINT "office_terms_seat_shape" CHECK (("office" = 'MP') = ("seat_no" IS NOT NULL));
ALTER TABLE "office_terms" ADD CONSTRAINT "office_terms_end_shape" CHECK (("ended_at" IS NULL) = ("end_reason" IS NULL));

-- Seçimler
ALTER TABLE "elections" ADD CONSTRAINT "elections_calendar" CHECK ("candidacy_opens_at" < "voting_opens_at" AND "voting_opens_at" < "voting_closes_at");
ALTER TABLE "elections" ADD CONSTRAINT "elections_seats_shape" CHECK (("kind" = 'PARLIAMENT') = ("seats" IS NOT NULL) AND ("seats" IS NULL OR "seats" > 0));
ALTER TABLE "elections" ADD CONSTRAINT "elections_turnout" CHECK ("turnout" >= 0);
ALTER TABLE "election_candidates" ADD CONSTRAINT "election_candidates_votes" CHECK ("votes" IS NULL OR "votes" >= 0);
CREATE UNIQUE INDEX "election_candidates_list_rank" ON "election_candidates" ("election_id", "party_id", "list_rank") WHERE "status" = 'ACTIVE' AND "list_rank" IS NOT NULL;
ALTER TABLE "votes" ADD CONSTRAINT "votes_choice_shape" CHECK (num_nonnulls("party_id", "candidate_id") = 1);
ALTER TABLE "votes" ADD CONSTRAINT "votes_party_id_fkey" FOREIGN KEY ("party_id") REFERENCES "political_parties"("id") ON DELETE RESTRICT;
ALTER TABLE "election_party_results" ADD CONSTRAINT "election_party_results_counts" CHECK ("votes" >= 0 AND "seats" >= 0);
ALTER TABLE "election_endorsements" ADD CONSTRAINT "election_endorsements_target_shape" CHECK (num_nonnulls("party_id", "candidate_id") = 1);
ALTER TABLE "election_endorsements" ADD CONSTRAINT "election_endorsements_outlet_id_fkey" FOREIGN KEY ("outlet_id") REFERENCES "media_outlets"("id") ON DELETE RESTRICT;
ALTER TABLE "election_endorsements" ADD CONSTRAINT "election_endorsements_party_id_fkey" FOREIGN KEY ("party_id") REFERENCES "political_parties"("id") ON DELETE RESTRICT;
-- Oy makbuzu olmadan oy, oy olmadan makbuz eklenemez: ikisi aynı işlemde yazılır, sayılar ertelenmiş denetimle eşleşir
CREATE OR REPLACE FUNCTION elections_ballot_count_check() RETURNS trigger AS $$
DECLARE b int; v int; t int;
BEGIN
  SELECT count(*) INTO b FROM "election_ballots" WHERE "election_id" = NEW."election_id";
  SELECT count(*) INTO v FROM "votes" WHERE "election_id" = NEW."election_id";
  SELECT "turnout" INTO t FROM "elections" WHERE "id" = NEW."election_id";
  IF b <> v OR b <> t THEN
    RAISE EXCEPTION 'Oy pusulası, oy ve katılım sayısı eşleşmiyor (seçim %)', NEW."election_id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
CREATE CONSTRAINT TRIGGER elections_ballot_count AFTER INSERT ON "election_ballots" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION elections_ballot_count_check();
CREATE CONSTRAINT TRIGGER elections_vote_count AFTER INSERT ON "votes" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION elections_ballot_count_check();
-- Oylar ve makbuzlar değiştirilemez, silinemez
CREATE OR REPLACE FUNCTION elections_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Oylar değiştirilemez' USING ERRCODE = 'check_violation';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER votes_immutable BEFORE UPDATE OR DELETE ON "votes" FOR EACH ROW EXECUTE FUNCTION elections_immutable();
CREATE TRIGGER election_ballots_immutable BEFORE UPDATE OR DELETE ON "election_ballots" FOR EACH ROW EXECUTE FUNCTION elections_immutable();

-- Meclis
CREATE UNIQUE INDEX "laws_one_open_kind" ON "laws" ("kind") WHERE "status" = 'VOTING' AND "kind" IN ('TAX', 'BUDGET', 'CONFIDENCE', 'SPEAKER');
ALTER TABLE "laws" ADD CONSTRAINT "laws_counts" CHECK ("yes" >= 0 AND "no" >= 0 AND "abstain" >= 0);
ALTER TABLE "laws" ADD CONSTRAINT "laws_decided_shape" CHECK (("status" = 'VOTING') = ("decided_at" IS NULL));

-- Kamu ödemeleri ve ihaleler
ALTER TABLE "state_grants" ADD CONSTRAINT "state_grants_amount" CHECK ("amount" > 0);
ALTER TABLE "state_grants" ADD CONSTRAINT "state_grants_holder" CHECK ("holder"::text IN ('MINISTER_ECONOMY', 'MINISTER_MEDIA', 'MINISTER_SPORTS', 'GOVERNOR'));
ALTER TABLE "state_grants" ADD CONSTRAINT "state_grants_target_shape" CHECK (
  num_nonnulls("target_player_id", "target_company_id", "target_outlet_id", "target_club_id") = 1 AND
  (("target_type" = 'PLAYER') = ("target_player_id" IS NOT NULL)) AND
  (("target_type" = 'COMPANY') = ("target_company_id" IS NOT NULL)) AND
  (("target_type" = 'OUTLET') = ("target_outlet_id" IS NOT NULL)) AND
  (("target_type" = 'CLUB') = ("target_club_id" IS NOT NULL))
);
ALTER TABLE "state_grants" ADD CONSTRAINT "state_grants_company_fkey" FOREIGN KEY ("target_company_id") REFERENCES "companies"("id") ON DELETE RESTRICT;
ALTER TABLE "state_grants" ADD CONSTRAINT "state_grants_outlet_fkey" FOREIGN KEY ("target_outlet_id") REFERENCES "media_outlets"("id") ON DELETE RESTRICT;
ALTER TABLE "state_grants" ADD CONSTRAINT "state_grants_club_fkey" FOREIGN KEY ("target_club_id") REFERENCES "sports_clubs"("id") ON DELETE RESTRICT;
ALTER TABLE "state_grants" ADD CONSTRAINT "state_grants_ledger_fkey" FOREIGN KEY ("ledger_tx_id") REFERENCES "ledger_transactions"("id") ON DELETE RESTRICT;
ALTER TABLE "tenders" ADD CONSTRAINT "tenders_price" CHECK ("max_price" > 0);
ALTER TABLE "tenders" ADD CONSTRAINT "tenders_award_shape" CHECK (
  ("status" = 'OPEN' AND "winner_company_id" IS NULL AND "winning_price" IS NULL AND "decided_at" IS NULL) OR
  ("status" = 'AWARDED' AND "winner_company_id" IS NOT NULL AND "winning_price" BETWEEN 1 AND "max_price" AND "decided_at" IS NOT NULL) OR
  ("status" = 'CANCELLED' AND "winner_company_id" IS NULL AND "decided_at" IS NOT NULL)
);
ALTER TABLE "tenders" ADD CONSTRAINT "tenders_winner_fkey" FOREIGN KEY ("winner_company_id") REFERENCES "companies"("id") ON DELETE RESTRICT;
ALTER TABLE "tender_bids" ADD CONSTRAINT "tender_bids_price" CHECK ("price" > 0);
ALTER TABLE "tender_bids" ADD CONSTRAINT "tender_bids_company_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT;

-- Gerçek zamanlı: katılım (oy dağılımı değil), sonuç ve meclis oylaması; yalnızca işlem onaylanınca yayılır
CREATE OR REPLACE FUNCTION rt_elections() RETURNS trigger AS $$
BEGIN
  IF NEW."counted_at" IS NOT NULL AND OLD."counted_at" IS NULL THEN
    PERFORM rt_publish(jsonb_build_object('t', 'election_result', 'id', NEW.id));
  ELSIF NEW."turnout" <> OLD."turnout" THEN
    PERFORM rt_publish(jsonb_build_object('t', 'election_turnout', 'id', NEW.id, 'n', NEW."turnout"));
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER rt_elections AFTER UPDATE OF "turnout", "counted_at" ON "elections" FOR EACH ROW EXECUTE FUNCTION rt_elections();
CREATE OR REPLACE FUNCTION rt_laws() RETURNS trigger AS $$
BEGIN
  PERFORM rt_publish(jsonb_build_object('t', 'law', 'id', NEW.id, 's', NEW.status, 'y', NEW.yes, 'n', NEW.no, 'a', NEW.abstain));
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER rt_laws AFTER INSERT OR UPDATE OF "status", "yes", "no", "abstain" ON "laws" FOR EACH ROW EXECUTE FUNCTION rt_laws();
