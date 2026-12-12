-- CreateEnum
CREATE TYPE "Occupation" AS ENUM ('LAWYER', 'JOURNALIST', 'BUSINESSPERSON', 'ENGINEER', 'FINANCE', 'MANAGER', 'SPORTS_MANAGER', 'POLITICIAN', 'DIPLOMAT', 'ACADEMIC', 'SECURITY', 'PUBLIC_ADMIN');

-- CreateEnum
CREATE TYPE "EmployerType" AS ENUM ('PLAYER', 'DYNASTY');

-- CreateEnum
CREATE TYPE "ListingStatus" AS ENUM ('OPEN', 'CLOSED', 'FILLED');

-- CreateEnum
CREATE TYPE "JobApplicationStatus" AS ENUM ('PENDING', 'OFFERED', 'ACCEPTED', 'REJECTED', 'DECLINED', 'WITHDRAWN', 'EXPIRED');

-- CreateEnum
CREATE TYPE "ContractStatus" AS ENUM ('ACTIVE', 'ENDED');

-- CreateEnum
CREATE TYPE "ContractEndReason" AS ENUM ('RESIGNED', 'FIRED', 'EXPIRED', 'UNPAID', 'EMPLOYER_DISSOLVED', 'REPLACED');

-- AlterEnum
ALTER TYPE "LedgerTxType" ADD VALUE 'SALARY';

-- CreateTable
CREATE TABLE "job_listings" (
    "id" UUID NOT NULL,
    "employer_type" "EmployerType" NOT NULL,
    "employer_player_id" UUID,
    "employer_dynasty_id" UUID,
    "created_by_id" UUID,
    "occupation" "Occupation" NOT NULL,
    "title" VARCHAR(60) NOT NULL,
    "description" VARCHAR(1000) NOT NULL DEFAULT '',
    "daily_salary" BIGINT NOT NULL,
    "openings" SMALLINT NOT NULL,
    "filled" SMALLINT NOT NULL DEFAULT 0,
    "duration_days" SMALLINT,
    "status" "ListingStatus" NOT NULL DEFAULT 'OPEN',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closed_at" TIMESTAMPTZ(3),

    CONSTRAINT "job_listings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "job_applications" (
    "id" UUID NOT NULL,
    "listing_id" UUID NOT NULL,
    "applicant_id" UUID NOT NULL,
    "message" VARCHAR(500) NOT NULL DEFAULT '',
    "status" "JobApplicationStatus" NOT NULL DEFAULT 'PENDING',
    "offer_note" VARCHAR(280) NOT NULL DEFAULT '',
    "offer_expires_at" TIMESTAMPTZ(3),
    "decided_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_at" TIMESTAMPTZ(3),

    CONSTRAINT "job_applications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employment_contracts" (
    "id" UUID NOT NULL,
    "listing_id" UUID,
    "employee_id" UUID NOT NULL,
    "employer_type" "EmployerType" NOT NULL,
    "employer_player_id" UUID,
    "employer_dynasty_id" UUID,
    "occupation" "Occupation" NOT NULL,
    "title" VARCHAR(60) NOT NULL,
    "daily_salary" BIGINT NOT NULL,
    "started_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ends_at" TIMESTAMPTZ(3),
    "period_start" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "next_pay_at" TIMESTAMPTZ(3) NOT NULL,
    "periods_paid" INTEGER NOT NULL DEFAULT 0,
    "owed" BIGINT NOT NULL DEFAULT 0,
    "missed_payments" SMALLINT NOT NULL DEFAULT 0,
    "total_paid" BIGINT NOT NULL DEFAULT 0,
    "status" "ContractStatus" NOT NULL DEFAULT 'ACTIVE',
    "ended_at" TIMESTAMPTZ(3),
    "end_reason" "ContractEndReason",
    "end_note" VARCHAR(280) NOT NULL DEFAULT '',

    CONSTRAINT "employment_contracts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employment_events" (
    "id" BIGSERIAL NOT NULL,
    "contract_id" UUID NOT NULL,
    "kind" VARCHAR(20) NOT NULL,
    "text" VARCHAR(280) NOT NULL,
    "data" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employment_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employer_reviews" (
    "id" UUID NOT NULL,
    "contract_id" UUID NOT NULL,
    "reviewer_id" UUID NOT NULL,
    "employer_type" "EmployerType" NOT NULL,
    "employer_player_id" UUID,
    "employer_dynasty_id" UUID,
    "rating" SMALLINT NOT NULL,
    "comment" VARCHAR(280) NOT NULL DEFAULT '',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employer_reviews_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "job_listings_status_created_at_idx" ON "job_listings"("status", "created_at" DESC);

-- CreateIndex
CREATE INDEX "job_listings_status_occupation_idx" ON "job_listings"("status", "occupation");

-- CreateIndex
CREATE INDEX "job_listings_employer_player_id_status_idx" ON "job_listings"("employer_player_id", "status");

-- CreateIndex
CREATE INDEX "job_listings_employer_dynasty_id_status_idx" ON "job_listings"("employer_dynasty_id", "status");

-- CreateIndex
CREATE INDEX "job_applications_listing_id_status_idx" ON "job_applications"("listing_id", "status");

-- CreateIndex
CREATE INDEX "job_applications_applicant_id_status_idx" ON "job_applications"("applicant_id", "status");

-- CreateIndex
CREATE INDEX "employment_contracts_status_next_pay_at_idx" ON "employment_contracts"("status", "next_pay_at");

-- CreateIndex
CREATE INDEX "employment_contracts_employee_id_started_at_idx" ON "employment_contracts"("employee_id", "started_at" DESC);

-- CreateIndex
CREATE INDEX "employment_contracts_employer_player_id_status_idx" ON "employment_contracts"("employer_player_id", "status");

-- CreateIndex
CREATE INDEX "employment_contracts_employer_dynasty_id_status_idx" ON "employment_contracts"("employer_dynasty_id", "status");

-- CreateIndex
CREATE INDEX "employment_events_contract_id_id_idx" ON "employment_events"("contract_id", "id" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "employer_reviews_contract_id_key" ON "employer_reviews"("contract_id");

-- CreateIndex
CREATE INDEX "employer_reviews_employer_player_id_idx" ON "employer_reviews"("employer_player_id");

-- CreateIndex
CREATE INDEX "employer_reviews_employer_dynasty_id_idx" ON "employer_reviews"("employer_dynasty_id");

-- AddForeignKey
ALTER TABLE "job_listings" ADD CONSTRAINT "job_listings_employer_player_id_fkey" FOREIGN KEY ("employer_player_id") REFERENCES "player_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_listings" ADD CONSTRAINT "job_listings_employer_dynasty_id_fkey" FOREIGN KEY ("employer_dynasty_id") REFERENCES "dynasties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_listings" ADD CONSTRAINT "job_listings_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "player_profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_applications" ADD CONSTRAINT "job_applications_listing_id_fkey" FOREIGN KEY ("listing_id") REFERENCES "job_listings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_applications" ADD CONSTRAINT "job_applications_applicant_id_fkey" FOREIGN KEY ("applicant_id") REFERENCES "player_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employment_contracts" ADD CONSTRAINT "employment_contracts_listing_id_fkey" FOREIGN KEY ("listing_id") REFERENCES "job_listings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employment_contracts" ADD CONSTRAINT "employment_contracts_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "player_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employment_contracts" ADD CONSTRAINT "employment_contracts_employer_player_id_fkey" FOREIGN KEY ("employer_player_id") REFERENCES "player_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employment_contracts" ADD CONSTRAINT "employment_contracts_employer_dynasty_id_fkey" FOREIGN KEY ("employer_dynasty_id") REFERENCES "dynasties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employment_events" ADD CONSTRAINT "employment_events_contract_id_fkey" FOREIGN KEY ("contract_id") REFERENCES "employment_contracts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employer_reviews" ADD CONSTRAINT "employer_reviews_contract_id_fkey" FOREIGN KEY ("contract_id") REFERENCES "employment_contracts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employer_reviews" ADD CONSTRAINT "employer_reviews_reviewer_id_fkey" FOREIGN KEY ("reviewer_id") REFERENCES "player_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employer_reviews" ADD CONSTRAINT "employer_reviews_employer_player_id_fkey" FOREIGN KEY ("employer_player_id") REFERENCES "player_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employer_reviews" ADD CONSTRAINT "employer_reviews_employer_dynasty_id_fkey" FOREIGN KEY ("employer_dynasty_id") REFERENCES "dynasties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- =============================================================================
-- Kariyer bütünlük kuralları
-- =============================================================================

-- İşveren biçimi: oyuncu işvereninde yalnızca oyuncu, hanedan işvereninde yalnızca hanedan dolu olmalı
ALTER TABLE "job_listings" ADD CONSTRAINT "job_listings_employer_shape" CHECK (
  ("employer_type" = 'PLAYER' AND "employer_player_id" IS NOT NULL AND "employer_dynasty_id" IS NULL) OR
  ("employer_type" = 'DYNASTY' AND "employer_dynasty_id" IS NOT NULL AND "employer_player_id" IS NULL));
ALTER TABLE "employment_contracts" ADD CONSTRAINT "employment_contracts_employer_shape" CHECK (
  ("employer_type" = 'PLAYER' AND "employer_player_id" IS NOT NULL AND "employer_dynasty_id" IS NULL) OR
  ("employer_type" = 'DYNASTY' AND "employer_dynasty_id" IS NOT NULL AND "employer_player_id" IS NULL));
ALTER TABLE "employer_reviews" ADD CONSTRAINT "employer_reviews_employer_shape" CHECK (
  ("employer_type" = 'PLAYER' AND "employer_player_id" IS NOT NULL AND "employer_dynasty_id" IS NULL) OR
  ("employer_type" = 'DYNASTY' AND "employer_dynasty_id" IS NOT NULL AND "employer_player_id" IS NULL));

-- Kimse kendi kendisinin işvereni olamaz
ALTER TABLE "employment_contracts" ADD CONSTRAINT "employment_contracts_not_self" CHECK ("employer_player_id" IS NULL OR "employer_player_id" <> "employee_id");

ALTER TABLE "job_listings" ADD CONSTRAINT "job_listings_salary_range" CHECK ("daily_salary" BETWEEN 1 AND 10000);
ALTER TABLE "job_listings" ADD CONSTRAINT "job_listings_openings" CHECK ("openings" BETWEEN 1 AND 20 AND "filled" BETWEEN 0 AND "openings");
ALTER TABLE "employment_contracts" ADD CONSTRAINT "employment_contracts_salary_range" CHECK ("daily_salary" BETWEEN 1 AND 10000);
ALTER TABLE "employment_contracts" ADD CONSTRAINT "employment_contracts_money" CHECK ("owed" >= 0 AND "total_paid" >= 0);
ALTER TABLE "employment_contracts" ADD CONSTRAINT "employment_contracts_end_shape" CHECK (("status" = 'ENDED') = ("ended_at" IS NOT NULL AND "end_reason" IS NOT NULL));
ALTER TABLE "employer_reviews" ADD CONSTRAINT "employer_reviews_rating" CHECK ("rating" BETWEEN 1 AND 5);

-- Bir oyuncunun aynı anda yalnızca bir etkin iş sözleşmesi olabilir
CREATE UNIQUE INDEX "employment_contracts_one_active" ON "employment_contracts"("employee_id") WHERE "status" = 'ACTIVE';
-- Aynı ilana aynı anda tek açık başvuru
CREATE UNIQUE INDEX "job_applications_one_open" ON "job_applications"("listing_id", "applicant_id") WHERE "status" IN ('PENDING', 'OFFERED');
