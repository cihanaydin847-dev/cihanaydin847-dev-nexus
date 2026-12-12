-- CreateEnum
CREATE TYPE "LoanRequestStatus" AS ENUM ('OPEN', 'FUNDED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "LoanOfferStatus" AS ENUM ('PENDING', 'ACCEPTED', 'DECLINED', 'WITHDRAWN', 'EXPIRED');

-- CreateEnum
CREATE TYPE "LoanStatus" AS ENUM ('ACTIVE', 'REPAID', 'DEFAULTED', 'FORGIVEN');

-- AlterEnum
ALTER TYPE "AccountKind" ADD VALUE 'SAVINGS';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "LedgerTxType" ADD VALUE 'SAVINGS_DEPOSIT';
ALTER TYPE "LedgerTxType" ADD VALUE 'SAVINGS_WITHDRAWAL';
ALTER TYPE "LedgerTxType" ADD VALUE 'LOAN_DISBURSEMENT';
ALTER TYPE "LedgerTxType" ADD VALUE 'LOAN_REPAYMENT';

-- CreateTable
CREATE TABLE "tax_policies" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "transfer_tax_bps" INTEGER NOT NULL,
    "income_tax_bps" INTEGER NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_user_id" UUID,

    CONSTRAINT "tax_policies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loan_requests" (
    "id" UUID NOT NULL,
    "borrower_id" UUID NOT NULL,
    "amount" BIGINT NOT NULL,
    "max_rate_bps" INTEGER NOT NULL,
    "term_days" INTEGER NOT NULL,
    "purpose" VARCHAR(280) NOT NULL,
    "status" "LoanRequestStatus" NOT NULL DEFAULT 'OPEN',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closed_at" TIMESTAMPTZ(3),

    CONSTRAINT "loan_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loan_offers" (
    "id" UUID NOT NULL,
    "lender_id" UUID NOT NULL,
    "borrower_id" UUID NOT NULL,
    "request_id" UUID,
    "principal" BIGINT NOT NULL,
    "rate_bps" INTEGER NOT NULL,
    "term_days" INTEGER NOT NULL,
    "note" VARCHAR(280) NOT NULL DEFAULT '',
    "status" "LoanOfferStatus" NOT NULL DEFAULT 'PENDING',
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_at" TIMESTAMPTZ(3),

    CONSTRAINT "loan_offers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loans" (
    "id" UUID NOT NULL,
    "offer_id" UUID NOT NULL,
    "lender_id" UUID NOT NULL,
    "borrower_id" UUID NOT NULL,
    "principal" BIGINT NOT NULL,
    "rate_bps" INTEGER NOT NULL,
    "term_days" INTEGER NOT NULL,
    "total_due" BIGINT NOT NULL,
    "installment" BIGINT NOT NULL,
    "repaid" BIGINT NOT NULL DEFAULT 0,
    "installments_due" INTEGER NOT NULL DEFAULT 0,
    "missed_payments" INTEGER NOT NULL DEFAULT 0,
    "status" "LoanStatus" NOT NULL DEFAULT 'ACTIVE',
    "next_due_at" TIMESTAMPTZ(3) NOT NULL,
    "started_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closed_at" TIMESTAMPTZ(3),

    CONSTRAINT "loans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loan_events" (
    "id" BIGSERIAL NOT NULL,
    "loan_id" UUID NOT NULL,
    "kind" VARCHAR(24) NOT NULL,
    "text" VARCHAR(280) NOT NULL,
    "amount" BIGINT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "loan_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "loan_requests_status_created_at_idx" ON "loan_requests"("status", "created_at" DESC);

-- CreateIndex
CREATE INDEX "loan_offers_borrower_id_status_idx" ON "loan_offers"("borrower_id", "status");

-- CreateIndex
CREATE INDEX "loan_offers_lender_id_status_idx" ON "loan_offers"("lender_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "loans_offer_id_key" ON "loans"("offer_id");

-- CreateIndex
CREATE INDEX "loans_status_next_due_at_idx" ON "loans"("status", "next_due_at");

-- CreateIndex
CREATE INDEX "loans_borrower_id_status_idx" ON "loans"("borrower_id", "status");

-- CreateIndex
CREATE INDEX "loans_lender_id_status_idx" ON "loans"("lender_id", "status");

-- CreateIndex
CREATE INDEX "loan_events_loan_id_id_idx" ON "loan_events"("loan_id", "id" DESC);

-- AddForeignKey
ALTER TABLE "loan_requests" ADD CONSTRAINT "loan_requests_borrower_id_fkey" FOREIGN KEY ("borrower_id") REFERENCES "player_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loan_offers" ADD CONSTRAINT "loan_offers_lender_id_fkey" FOREIGN KEY ("lender_id") REFERENCES "player_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loan_offers" ADD CONSTRAINT "loan_offers_borrower_id_fkey" FOREIGN KEY ("borrower_id") REFERENCES "player_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loan_offers" ADD CONSTRAINT "loan_offers_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "loan_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loans" ADD CONSTRAINT "loans_offer_id_fkey" FOREIGN KEY ("offer_id") REFERENCES "loan_offers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loans" ADD CONSTRAINT "loans_lender_id_fkey" FOREIGN KEY ("lender_id") REFERENCES "player_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loans" ADD CONSTRAINT "loans_borrower_id_fkey" FOREIGN KEY ("borrower_id") REFERENCES "player_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loan_events" ADD CONSTRAINT "loan_events_loan_id_fkey" FOREIGN KEY ("loan_id") REFERENCES "loans"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------
-- Bütünlük kuralları (elle eklendi)
-- ---------------------------------------------------------------------------

-- Birikim hesabı yalnızca oyunculara açılır (yeni enum değeri aynı işlemde kullanılamadığı için metin karşılaştırılır)
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_savings_player_only" CHECK ("kind"::text <> 'SAVINGS' OR "owner_type" = 'PLAYER');

-- Vergi politikası: tek satır, oranlar sınırlar içinde
ALTER TABLE "tax_policies" ADD CONSTRAINT "tax_policies_single_row" CHECK ("id" = 1);
ALTER TABLE "tax_policies" ADD CONSTRAINT "tax_policies_transfer_range" CHECK ("transfer_tax_bps" BETWEEN 0 AND 1000);
ALTER TABLE "tax_policies" ADD CONSTRAINT "tax_policies_income_range" CHECK ("income_tax_bps" BETWEEN 0 AND 3000);
INSERT INTO "tax_policies" ("id", "transfer_tax_bps", "income_tax_bps") VALUES (1, 100, 500);

-- Devlet Hazinesi: vergilerin toplandığı sistem hesabı (eksiye düşemez; para yaratamaz)
INSERT INTO "accounts" ("id", "owner_type", "kind", "system_code", "name", "allow_negative")
VALUES (gen_random_uuid(), 'SYSTEM', 'SYSTEM', 'STATE_TREASURY', 'Devlet Hazinesi', false);

-- Kredi talepleri ve teklifleri
ALTER TABLE "loan_requests" ADD CONSTRAINT "loan_requests_amount_range" CHECK ("amount" BETWEEN 100 AND 100000);
ALTER TABLE "loan_requests" ADD CONSTRAINT "loan_requests_rate_range" CHECK ("max_rate_bps" BETWEEN 0 AND 3000);
ALTER TABLE "loan_requests" ADD CONSTRAINT "loan_requests_term_range" CHECK ("term_days" BETWEEN 1 AND 30);
CREATE UNIQUE INDEX "loan_requests_one_open" ON "loan_requests" ("borrower_id") WHERE "status" = 'OPEN';

ALTER TABLE "loan_offers" ADD CONSTRAINT "loan_offers_not_self" CHECK ("lender_id" <> "borrower_id");
ALTER TABLE "loan_offers" ADD CONSTRAINT "loan_offers_principal_range" CHECK ("principal" BETWEEN 100 AND 100000);
ALTER TABLE "loan_offers" ADD CONSTRAINT "loan_offers_rate_range" CHECK ("rate_bps" BETWEEN 0 AND 3000);
ALTER TABLE "loan_offers" ADD CONSTRAINT "loan_offers_term_range" CHECK ("term_days" BETWEEN 1 AND 30);
CREATE UNIQUE INDEX "loan_offers_one_pending" ON "loan_offers" ("lender_id", "borrower_id") WHERE "status" = 'PENDING';

-- Krediler: tutarlar tutarlı, kendine kredi yok, geri ödenen toplamı aşamaz
ALTER TABLE "loans" ADD CONSTRAINT "loans_not_self" CHECK ("lender_id" <> "borrower_id");
ALTER TABLE "loans" ADD CONSTRAINT "loans_amounts" CHECK ("principal" > 0 AND "total_due" >= "principal" AND "installment" > 0 AND "repaid" >= 0 AND "repaid" <= "total_due");
ALTER TABLE "loans" ADD CONSTRAINT "loans_closed_shape" CHECK (("status" IN ('ACTIVE', 'DEFAULTED')) = ("closed_at" IS NULL));
ALTER TABLE "loans" ADD CONSTRAINT "loans_repaid_shape" CHECK ("status" <> 'REPAID' OR "repaid" = "total_due");
