-- CreateEnum
CREATE TYPE "Sector" AS ENUM ('CONSTRUCTION', 'TECHNOLOGY', 'LOGISTICS', 'FINANCE', 'MEDIA', 'ENERGY', 'TRADE', 'TRANSPORT', 'ENTERTAINMENT', 'SPORTS');

-- CreateEnum
CREATE TYPE "CompanyStatus" AS ENUM ('ACTIVE', 'DISSOLVED');

-- CreateEnum
CREATE TYPE "CompanyOfficerRole" AS ENUM ('CEO', 'MANAGER');

-- CreateEnum
CREATE TYPE "ProposalKind" AS ENUM ('APPOINT_CEO', 'DIVIDEND', 'DISSOLVE');

-- CreateEnum
CREATE TYPE "ProposalStatus" AS ENUM ('OPEN', 'PASSED', 'REJECTED', 'EXPIRED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ShareOrderStatus" AS ENUM ('OPEN', 'FILLED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "PartyType" AS ENUM ('PLAYER', 'COMPANY');

-- CreateEnum
CREATE TYPE "TradeCategory" AS ENUM ('SUPPLY', 'SERVICE', 'PARTNERSHIP', 'OTHER');

-- CreateEnum
CREATE TYPE "TradeContractStatus" AS ENUM ('PROPOSED', 'ACTIVE', 'COMPLETED', 'DECLINED', 'CANCELLED', 'EXPIRED', 'BREACHED', 'RELEASED', 'DISSOLVED');

-- AlterEnum
ALTER TYPE "EmployerType" ADD VALUE 'COMPANY';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "LedgerTxType" ADD VALUE 'COMPANY_FOUNDING';
ALTER TYPE "LedgerTxType" ADD VALUE 'COMPANY_DEPOSIT';
ALTER TYPE "LedgerTxType" ADD VALUE 'SHARE_TRADE';
ALTER TYPE "LedgerTxType" ADD VALUE 'DIVIDEND';
ALTER TYPE "LedgerTxType" ADD VALUE 'COMPANY_SALE';
ALTER TYPE "LedgerTxType" ADD VALUE 'TRADE_PAYMENT';
ALTER TYPE "LedgerTxType" ADD VALUE 'COMPANY_LIQUIDATION';

-- AlterTable
ALTER TABLE "accounts" ADD COLUMN     "company_id" UUID;

-- AlterTable
ALTER TABLE "employer_reviews" ADD COLUMN     "employer_company_id" UUID;

-- AlterTable
ALTER TABLE "employment_contracts" ADD COLUMN     "employer_company_id" UUID;

-- AlterTable
ALTER TABLE "job_listings" ADD COLUMN     "employer_company_id" UUID;

-- CreateTable
CREATE TABLE "companies" (
    "id" UUID NOT NULL,
    "name" VARCHAR(40) NOT NULL,
    "name_key" VARCHAR(40) NOT NULL,
    "sector" "Sector" NOT NULL,
    "description" VARCHAR(500) NOT NULL DEFAULT '',
    "founder_id" UUID NOT NULL,
    "total_shares" INTEGER NOT NULL,
    "reputation" SMALLINT NOT NULL DEFAULT 50,
    "status" "CompanyStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "dissolved_at" TIMESTAMPTZ(3),

    CONSTRAINT "companies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "company_officers" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "player_id" UUID NOT NULL,
    "role" "CompanyOfficerRole" NOT NULL,
    "appointed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "company_officers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "share_holdings" (
    "company_id" UUID NOT NULL,
    "holder_id" UUID NOT NULL,
    "shares" INTEGER NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "share_holdings_pkey" PRIMARY KEY ("company_id","holder_id")
);

-- CreateTable
CREATE TABLE "company_proposals" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "proposer_id" UUID NOT NULL,
    "kind" "ProposalKind" NOT NULL,
    "target_id" UUID,
    "amount" BIGINT,
    "note" VARCHAR(280) NOT NULL DEFAULT '',
    "status" "ProposalStatus" NOT NULL DEFAULT 'OPEN',
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_at" TIMESTAMPTZ(3),

    CONSTRAINT "company_proposals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "proposal_votes" (
    "proposal_id" UUID NOT NULL,
    "voter_id" UUID NOT NULL,
    "approve" BOOLEAN NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "proposal_votes_pkey" PRIMARY KEY ("proposal_id","voter_id")
);

-- CreateTable
CREATE TABLE "share_orders" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "seller_id" UUID NOT NULL,
    "shares" INTEGER NOT NULL,
    "price_per_share" BIGINT NOT NULL,
    "status" "ShareOrderStatus" NOT NULL DEFAULT 'OPEN',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closed_at" TIMESTAMPTZ(3),

    CONSTRAINT "share_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "share_trades" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "order_id" UUID,
    "buyer_id" UUID NOT NULL,
    "seller_id" UUID NOT NULL,
    "shares" INTEGER NOT NULL,
    "price_per_share" BIGINT NOT NULL,
    "transaction_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "share_trades_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "products" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "description" VARCHAR(280) NOT NULL DEFAULT '',
    "unit" VARCHAR(20) NOT NULL DEFAULT 'adet',
    "price" BIGINT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "total_sold" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "products_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales" (
    "id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "seller_id" UUID NOT NULL,
    "buyer_type" "PartyType" NOT NULL,
    "buyer_player_id" UUID,
    "buyer_company_id" UUID,
    "actor_id" UUID NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unit_price" BIGINT NOT NULL,
    "total" BIGINT NOT NULL,
    "transaction_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sales_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "trade_contracts" (
    "id" UUID NOT NULL,
    "category" "TradeCategory" NOT NULL,
    "title" VARCHAR(60) NOT NULL,
    "terms" VARCHAR(1000) NOT NULL DEFAULT '',
    "payer_type" "PartyType" NOT NULL,
    "payer_player_id" UUID,
    "payer_company_id" UUID,
    "payee_type" "PartyType" NOT NULL,
    "payee_player_id" UUID,
    "payee_company_id" UUID,
    "proposer_side" VARCHAR(5) NOT NULL,
    "created_by_id" UUID NOT NULL,
    "amount_per_installment" BIGINT NOT NULL,
    "installments" SMALLINT NOT NULL,
    "installments_paid" SMALLINT NOT NULL DEFAULT 0,
    "total_paid" BIGINT NOT NULL DEFAULT 0,
    "missed_payments" SMALLINT NOT NULL DEFAULT 0,
    "status" "TradeContractStatus" NOT NULL DEFAULT 'PROPOSED',
    "expires_at" TIMESTAMPTZ(3),
    "next_due_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closed_at" TIMESTAMPTZ(3),

    CONSTRAINT "trade_contracts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "trade_contract_events" (
    "id" BIGSERIAL NOT NULL,
    "contract_id" UUID NOT NULL,
    "kind" VARCHAR(20) NOT NULL,
    "text" VARCHAR(280) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "trade_contract_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "companies_status_created_at_idx" ON "companies"("status", "created_at" DESC);

-- CreateIndex
CREATE INDEX "companies_sector_status_idx" ON "companies"("sector", "status");

-- CreateIndex
CREATE INDEX "company_officers_player_id_idx" ON "company_officers"("player_id");

-- CreateIndex
CREATE UNIQUE INDEX "company_officers_company_id_player_id_key" ON "company_officers"("company_id", "player_id");

-- CreateIndex
CREATE INDEX "share_holdings_holder_id_idx" ON "share_holdings"("holder_id");

-- CreateIndex
CREATE INDEX "company_proposals_company_id_created_at_idx" ON "company_proposals"("company_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "company_proposals_status_expires_at_idx" ON "company_proposals"("status", "expires_at");

-- CreateIndex
CREATE INDEX "share_orders_company_id_status_price_per_share_idx" ON "share_orders"("company_id", "status", "price_per_share");

-- CreateIndex
CREATE INDEX "share_orders_seller_id_status_idx" ON "share_orders"("seller_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "share_trades_transaction_id_key" ON "share_trades"("transaction_id");

-- CreateIndex
CREATE INDEX "share_trades_company_id_created_at_idx" ON "share_trades"("company_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "products_company_id_active_idx" ON "products"("company_id", "active");

-- CreateIndex
CREATE UNIQUE INDEX "sales_transaction_id_key" ON "sales"("transaction_id");

-- CreateIndex
CREATE INDEX "sales_seller_id_created_at_idx" ON "sales"("seller_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "sales_product_id_created_at_idx" ON "sales"("product_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "trade_contracts_status_next_due_at_idx" ON "trade_contracts"("status", "next_due_at");

-- CreateIndex
CREATE INDEX "trade_contracts_payer_company_id_status_idx" ON "trade_contracts"("payer_company_id", "status");

-- CreateIndex
CREATE INDEX "trade_contracts_payee_company_id_status_idx" ON "trade_contracts"("payee_company_id", "status");

-- CreateIndex
CREATE INDEX "trade_contracts_payer_player_id_status_idx" ON "trade_contracts"("payer_player_id", "status");

-- CreateIndex
CREATE INDEX "trade_contracts_payee_player_id_status_idx" ON "trade_contracts"("payee_player_id", "status");

-- CreateIndex
CREATE INDEX "trade_contract_events_contract_id_id_idx" ON "trade_contract_events"("contract_id", "id" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "accounts_company_id_kind_key" ON "accounts"("company_id", "kind");

-- CreateIndex
CREATE INDEX "employer_reviews_employer_company_id_idx" ON "employer_reviews"("employer_company_id");

-- CreateIndex
CREATE INDEX "employment_contracts_employer_company_id_status_idx" ON "employment_contracts"("employer_company_id", "status");

-- CreateIndex
CREATE INDEX "job_listings_employer_company_id_status_idx" ON "job_listings"("employer_company_id", "status");

-- AddForeignKey
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_listings" ADD CONSTRAINT "job_listings_employer_company_id_fkey" FOREIGN KEY ("employer_company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employment_contracts" ADD CONSTRAINT "employment_contracts_employer_company_id_fkey" FOREIGN KEY ("employer_company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employer_reviews" ADD CONSTRAINT "employer_reviews_employer_company_id_fkey" FOREIGN KEY ("employer_company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "companies" ADD CONSTRAINT "companies_founder_id_fkey" FOREIGN KEY ("founder_id") REFERENCES "player_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "company_officers" ADD CONSTRAINT "company_officers_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "company_officers" ADD CONSTRAINT "company_officers_player_id_fkey" FOREIGN KEY ("player_id") REFERENCES "player_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "share_holdings" ADD CONSTRAINT "share_holdings_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "share_holdings" ADD CONSTRAINT "share_holdings_holder_id_fkey" FOREIGN KEY ("holder_id") REFERENCES "player_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "company_proposals" ADD CONSTRAINT "company_proposals_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "company_proposals" ADD CONSTRAINT "company_proposals_proposer_id_fkey" FOREIGN KEY ("proposer_id") REFERENCES "player_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "company_proposals" ADD CONSTRAINT "company_proposals_target_id_fkey" FOREIGN KEY ("target_id") REFERENCES "player_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "proposal_votes" ADD CONSTRAINT "proposal_votes_proposal_id_fkey" FOREIGN KEY ("proposal_id") REFERENCES "company_proposals"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "proposal_votes" ADD CONSTRAINT "proposal_votes_voter_id_fkey" FOREIGN KEY ("voter_id") REFERENCES "player_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "share_orders" ADD CONSTRAINT "share_orders_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "share_orders" ADD CONSTRAINT "share_orders_seller_id_fkey" FOREIGN KEY ("seller_id") REFERENCES "player_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "share_trades" ADD CONSTRAINT "share_trades_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "share_trades" ADD CONSTRAINT "share_trades_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "share_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "share_trades" ADD CONSTRAINT "share_trades_buyer_id_fkey" FOREIGN KEY ("buyer_id") REFERENCES "player_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "share_trades" ADD CONSTRAINT "share_trades_seller_id_fkey" FOREIGN KEY ("seller_id") REFERENCES "player_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales" ADD CONSTRAINT "sales_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales" ADD CONSTRAINT "sales_seller_id_fkey" FOREIGN KEY ("seller_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales" ADD CONSTRAINT "sales_buyer_player_id_fkey" FOREIGN KEY ("buyer_player_id") REFERENCES "player_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales" ADD CONSTRAINT "sales_buyer_company_id_fkey" FOREIGN KEY ("buyer_company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales" ADD CONSTRAINT "sales_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "player_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trade_contracts" ADD CONSTRAINT "trade_contracts_payer_player_id_fkey" FOREIGN KEY ("payer_player_id") REFERENCES "player_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trade_contracts" ADD CONSTRAINT "trade_contracts_payer_company_id_fkey" FOREIGN KEY ("payer_company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trade_contracts" ADD CONSTRAINT "trade_contracts_payee_player_id_fkey" FOREIGN KEY ("payee_player_id") REFERENCES "player_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trade_contracts" ADD CONSTRAINT "trade_contracts_payee_company_id_fkey" FOREIGN KEY ("payee_company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trade_contracts" ADD CONSTRAINT "trade_contracts_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "player_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trade_contract_events" ADD CONSTRAINT "trade_contract_events_contract_id_fkey" FOREIGN KEY ("contract_id") REFERENCES "trade_contracts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- =============================================================================
-- Bütünlük kuralları (elle eklendi)
-- =============================================================================

-- Şirket hesabı biçimi
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_company_shape" CHECK (("owner_type" = 'COMPANY') = ("company_id" IS NOT NULL));

-- İşveren biçimi: oyuncu / hanedan / şirket (yeni enum değeri aynı işlemde sabit olarak kullanılamadığı için metin karşılaştırması)
ALTER TABLE "job_listings" DROP CONSTRAINT "job_listings_employer_shape";
ALTER TABLE "employment_contracts" DROP CONSTRAINT "employment_contracts_employer_shape";
ALTER TABLE "employer_reviews" DROP CONSTRAINT "employer_reviews_employer_shape";
ALTER TABLE "job_listings" ADD CONSTRAINT "job_listings_employer_shape" CHECK (
  ("employer_type"::text = 'PLAYER' AND "employer_player_id" IS NOT NULL AND "employer_dynasty_id" IS NULL AND "employer_company_id" IS NULL) OR
  ("employer_type"::text = 'DYNASTY' AND "employer_dynasty_id" IS NOT NULL AND "employer_player_id" IS NULL AND "employer_company_id" IS NULL) OR
  ("employer_type"::text = 'COMPANY' AND "employer_company_id" IS NOT NULL AND "employer_player_id" IS NULL AND "employer_dynasty_id" IS NULL));
ALTER TABLE "employment_contracts" ADD CONSTRAINT "employment_contracts_employer_shape" CHECK (
  ("employer_type"::text = 'PLAYER' AND "employer_player_id" IS NOT NULL AND "employer_dynasty_id" IS NULL AND "employer_company_id" IS NULL) OR
  ("employer_type"::text = 'DYNASTY' AND "employer_dynasty_id" IS NOT NULL AND "employer_player_id" IS NULL AND "employer_company_id" IS NULL) OR
  ("employer_type"::text = 'COMPANY' AND "employer_company_id" IS NOT NULL AND "employer_player_id" IS NULL AND "employer_dynasty_id" IS NULL));
ALTER TABLE "employer_reviews" ADD CONSTRAINT "employer_reviews_employer_shape" CHECK (
  ("employer_type"::text = 'PLAYER' AND "employer_player_id" IS NOT NULL AND "employer_dynasty_id" IS NULL AND "employer_company_id" IS NULL) OR
  ("employer_type"::text = 'DYNASTY' AND "employer_dynasty_id" IS NOT NULL AND "employer_player_id" IS NULL AND "employer_company_id" IS NULL) OR
  ("employer_type"::text = 'COMPANY' AND "employer_company_id" IS NOT NULL AND "employer_player_id" IS NULL AND "employer_dynasty_id" IS NULL));

-- Şirket
CREATE UNIQUE INDEX "companies_name_key_active" ON "companies" ("name_key") WHERE "status" = 'ACTIVE';
ALTER TABLE "companies" ADD CONSTRAINT "companies_reputation_range" CHECK ("reputation" BETWEEN 0 AND 100);
ALTER TABLE "companies" ADD CONSTRAINT "companies_shares_shape" CHECK (("status" = 'ACTIVE' AND "total_shares" > 0) OR ("status" = 'DISSOLVED' AND "total_shares" = 0));
ALTER TABLE "companies" ADD CONSTRAINT "companies_dissolved_shape" CHECK (("status" = 'DISSOLVED') = ("dissolved_at" IS NOT NULL));

-- Yönetim: şirket başına tek genel müdür
CREATE UNIQUE INDEX "company_officers_one_ceo" ON "company_officers" ("company_id") WHERE "role" = 'CEO';

-- Hisseler: pozitif; toplam = şirketin toplam hissesi (işlem sonunda denetlenir)
ALTER TABLE "share_holdings" ADD CONSTRAINT "share_holdings_positive" CHECK ("shares" > 0);

CREATE FUNCTION check_company_shares() RETURNS trigger AS $$
DECLARE
  cid uuid;
  total int;
  st text;
  held bigint;
BEGIN
  IF TG_TABLE_NAME = 'companies' THEN
    cid := NEW.id;
  ELSIF TG_OP = 'DELETE' THEN
    cid := OLD.company_id;
  ELSE
    cid := NEW.company_id;
  END IF;
  SELECT c.total_shares, c.status::text INTO total, st FROM companies c WHERE c.id = cid;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT COALESCE(SUM(h.shares), 0) INTO held FROM share_holdings h WHERE h.company_id = cid;
  IF held <> total THEN
    RAISE EXCEPTION 'Şirket % hisse toplamı (%) toplam hisseye (%) eşit değil', cid, held, total USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER "share_holdings_sum" AFTER INSERT OR UPDATE OR DELETE ON "share_holdings"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_company_shares();
CREATE CONSTRAINT TRIGGER "companies_share_sum" AFTER INSERT OR UPDATE OF "total_shares", "status" ON "companies"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_company_shares();

-- Kararlar: şirket ve tür başına tek açık karar
CREATE UNIQUE INDEX "company_proposals_one_open" ON "company_proposals" ("company_id", "kind") WHERE "status" = 'OPEN';
ALTER TABLE "company_proposals" ADD CONSTRAINT "company_proposals_shape" CHECK (
  ("kind" <> 'APPOINT_CEO' OR "target_id" IS NOT NULL) AND ("kind" <> 'DIVIDEND' OR ("amount" IS NOT NULL AND "amount" > 0)));
ALTER TABLE "company_proposals" ADD CONSTRAINT "company_proposals_decided_shape" CHECK (("status" = 'OPEN') = ("decided_at" IS NULL));

-- Hisse emirleri ve işlemleri
ALTER TABLE "share_orders" ADD CONSTRAINT "share_orders_amounts" CHECK ("shares" >= 0 AND "price_per_share" > 0);
ALTER TABLE "share_orders" ADD CONSTRAINT "share_orders_open_shape" CHECK (("status" = 'OPEN') = ("closed_at" IS NULL) AND ("status" <> 'OPEN' OR "shares" > 0));
ALTER TABLE "share_trades" ADD CONSTRAINT "share_trades_amounts" CHECK ("shares" > 0 AND "price_per_share" >= 0);
ALTER TABLE "share_trades" ADD CONSTRAINT "share_trades_not_self" CHECK ("buyer_id" <> "seller_id");

-- Ürün ve satış
ALTER TABLE "products" ADD CONSTRAINT "products_amounts" CHECK ("price" > 0 AND "total_sold" >= 0);
ALTER TABLE "sales" ADD CONSTRAINT "sales_amounts" CHECK ("quantity" > 0 AND "unit_price" > 0 AND "total" = "quantity" * "unit_price");
ALTER TABLE "sales" ADD CONSTRAINT "sales_buyer_shape" CHECK (
  ("buyer_type" = 'PLAYER' AND "buyer_player_id" IS NOT NULL AND "buyer_company_id" IS NULL) OR
  ("buyer_type" = 'COMPANY' AND "buyer_company_id" IS NOT NULL AND "buyer_player_id" IS NULL));
ALTER TABLE "sales" ADD CONSTRAINT "sales_not_self" CHECK ("buyer_company_id" IS NULL OR "buyer_company_id" <> "seller_id");

-- Ticari sözleşmeler
ALTER TABLE "trade_contracts" ADD CONSTRAINT "trade_contracts_payer_shape" CHECK (
  ("payer_type" = 'PLAYER' AND "payer_player_id" IS NOT NULL AND "payer_company_id" IS NULL) OR
  ("payer_type" = 'COMPANY' AND "payer_company_id" IS NOT NULL AND "payer_player_id" IS NULL));
ALTER TABLE "trade_contracts" ADD CONSTRAINT "trade_contracts_payee_shape" CHECK (
  ("payee_type" = 'PLAYER' AND "payee_player_id" IS NOT NULL AND "payee_company_id" IS NULL) OR
  ("payee_type" = 'COMPANY' AND "payee_company_id" IS NOT NULL AND "payee_player_id" IS NULL));
ALTER TABLE "trade_contracts" ADD CONSTRAINT "trade_contracts_not_self" CHECK (
  ("payer_player_id" IS NULL OR "payee_player_id" IS NULL OR "payer_player_id" <> "payee_player_id") AND
  ("payer_company_id" IS NULL OR "payee_company_id" IS NULL OR "payer_company_id" <> "payee_company_id"));
ALTER TABLE "trade_contracts" ADD CONSTRAINT "trade_contracts_amounts" CHECK (
  "amount_per_installment" > 0 AND "installments" BETWEEN 1 AND 30 AND "installments_paid" BETWEEN 0 AND "installments" AND "total_paid" >= 0 AND "missed_payments" >= 0);
ALTER TABLE "trade_contracts" ADD CONSTRAINT "trade_contracts_side" CHECK ("proposer_side" IN ('PAYER', 'PAYEE'));
ALTER TABLE "trade_contracts" ADD CONSTRAINT "trade_contracts_closed_shape" CHECK (("status" IN ('PROPOSED', 'ACTIVE')) = ("closed_at" IS NULL));
