-- Hesap numarası dizisi (accounts.number varsayılanı için)
CREATE SEQUENCE "account_number_seq" START WITH 1;

-- CreateEnum
CREATE TYPE "Role" AS ENUM ('PLAYER', 'MODERATOR', 'ADMIN', 'SUPERADMIN');

-- CreateEnum
CREATE TYPE "UserStatus" AS ENUM ('ACTIVE', 'SUSPENDED', 'BANNED');

-- CreateEnum
CREATE TYPE "CitizenStatus" AS ENUM ('CITIZEN');

-- CreateEnum
CREATE TYPE "AccountOwnerType" AS ENUM ('PLAYER', 'DYNASTY', 'COMPANY', 'SYSTEM');

-- CreateEnum
CREATE TYPE "AccountKind" AS ENUM ('MAIN', 'SYSTEM');

-- CreateEnum
CREATE TYPE "LedgerTxType" AS ENUM ('STARTING_GRANT', 'TRANSFER', 'ADMIN_ADJUSTMENT', 'REVERSAL');

-- CreateEnum
CREATE TYPE "SeasonStatus" AS ENUM ('ACTIVE', 'FINISHED');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "email" VARCHAR(254) NOT NULL,
    "password_hash" TEXT NOT NULL,
    "role" "Role" NOT NULL DEFAULT 'PLAYER',
    "status" "UserStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "last_login_at" TIMESTAMPTZ(3),

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sessions" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "family_id" UUID NOT NULL,
    "token_hash" CHAR(64) NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_used_at" TIMESTAMPTZ(3),
    "revoked_at" TIMESTAMPTZ(3),
    "revoke_reason" VARCHAR(40),
    "replaced_by_id" UUID,
    "user_agent" VARCHAR(300),
    "ip" VARCHAR(64),

    CONSTRAINT "sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "player_profiles" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "username" VARCHAR(20) NOT NULL,
    "username_key" VARCHAR(20) NOT NULL,
    "avatar" SMALLINT NOT NULL DEFAULT 0,
    "bio" VARCHAR(280) NOT NULL DEFAULT '',
    "citizen_no" SERIAL NOT NULL,
    "citizen_status" "CitizenStatus" NOT NULL DEFAULT 'CITIZEN',
    "prestige" INTEGER NOT NULL DEFAULT 0,
    "reputation" INTEGER NOT NULL DEFAULT 0,
    "loyalty" SMALLINT NOT NULL DEFAULT 50,
    "joined_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "player_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "accounts" (
    "id" UUID NOT NULL,
    "number" VARCHAR(16) NOT NULL DEFAULT ('HN'::text || lpad((nextval('account_number_seq'::regclass))::text, 10, '0'::text)),
    "owner_type" "AccountOwnerType" NOT NULL,
    "kind" "AccountKind" NOT NULL DEFAULT 'MAIN',
    "player_id" UUID,
    "system_code" VARCHAR(32),
    "name" VARCHAR(80) NOT NULL,
    "balance" BIGINT NOT NULL DEFAULT 0,
    "allow_negative" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_transactions" (
    "id" UUID NOT NULL,
    "type" "LedgerTxType" NOT NULL,
    "idempotency_key" VARCHAR(120) NOT NULL,
    "description" VARCHAR(200) NOT NULL,
    "initiated_by_user_id" UUID,
    "reverses_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ledger_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_entries" (
    "id" BIGSERIAL NOT NULL,
    "transaction_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "amount" BIGINT NOT NULL,
    "balance_after" BIGINT NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ledger_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "seasons" (
    "id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "starts_at" TIMESTAMPTZ(3) NOT NULL,
    "ends_at" TIMESTAMPTZ(3) NOT NULL,
    "status" "SeasonStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "seasons_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "kind" VARCHAR(40) NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "body" VARCHAR(500) NOT NULL,
    "data" JSONB NOT NULL DEFAULT '{}',
    "read_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "history_events" (
    "id" UUID NOT NULL,
    "kind" VARCHAR(40) NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "body" VARCHAR(500) NOT NULL DEFAULT '',
    "importance" SMALLINT NOT NULL DEFAULT 1,
    "actor_profile_id" UUID,
    "season_id" UUID,
    "data" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "history_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" BIGSERIAL NOT NULL,
    "actor_user_id" UUID,
    "action" VARCHAR(60) NOT NULL,
    "target_type" VARCHAR(40),
    "target_id" VARCHAR(64),
    "ip" VARCHAR(64),
    "user_agent" VARCHAR(300),
    "meta" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "system_events" (
    "id" BIGSERIAL NOT NULL,
    "level" VARCHAR(10) NOT NULL,
    "source" VARCHAR(60) NOT NULL,
    "message" VARCHAR(1000) NOT NULL,
    "request_id" VARCHAR(64),
    "meta" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "system_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "sessions_token_hash_key" ON "sessions"("token_hash");

-- CreateIndex
CREATE UNIQUE INDEX "sessions_replaced_by_id_key" ON "sessions"("replaced_by_id");

-- CreateIndex
CREATE INDEX "sessions_user_id_created_at_idx" ON "sessions"("user_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "sessions_family_id_idx" ON "sessions"("family_id");

-- CreateIndex
CREATE UNIQUE INDEX "player_profiles_user_id_key" ON "player_profiles"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "player_profiles_username_key_key" ON "player_profiles"("username_key");

-- CreateIndex
CREATE UNIQUE INDEX "player_profiles_citizen_no_key" ON "player_profiles"("citizen_no");

-- CreateIndex
CREATE INDEX "player_profiles_last_seen_at_idx" ON "player_profiles"("last_seen_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "accounts_number_key" ON "accounts"("number");

-- CreateIndex
CREATE UNIQUE INDEX "accounts_system_code_key" ON "accounts"("system_code");

-- CreateIndex
CREATE UNIQUE INDEX "accounts_player_id_kind_key" ON "accounts"("player_id", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_transactions_idempotency_key_key" ON "ledger_transactions"("idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_transactions_reverses_id_key" ON "ledger_transactions"("reverses_id");

-- CreateIndex
CREATE INDEX "ledger_transactions_created_at_idx" ON "ledger_transactions"("created_at" DESC);

-- CreateIndex
CREATE INDEX "ledger_entries_account_id_id_idx" ON "ledger_entries"("account_id", "id" DESC);

-- CreateIndex
CREATE INDEX "ledger_entries_transaction_id_idx" ON "ledger_entries"("transaction_id");

-- CreateIndex
CREATE UNIQUE INDEX "seasons_number_key" ON "seasons"("number");

-- CreateIndex
CREATE INDEX "notifications_user_id_created_at_idx" ON "notifications"("user_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "history_events_created_at_idx" ON "history_events"("created_at" DESC);

-- CreateIndex
CREATE INDEX "history_events_season_id_importance_idx" ON "history_events"("season_id", "importance");

-- CreateIndex
CREATE INDEX "audit_logs_actor_user_id_created_at_idx" ON "audit_logs"("actor_user_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "audit_logs_action_created_at_idx" ON "audit_logs"("action", "created_at" DESC);

-- CreateIndex
CREATE INDEX "system_events_created_at_idx" ON "system_events"("created_at" DESC);

-- AddForeignKey
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_replaced_by_id_fkey" FOREIGN KEY ("replaced_by_id") REFERENCES "sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "player_profiles" ADD CONSTRAINT "player_profiles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_player_id_fkey" FOREIGN KEY ("player_id") REFERENCES "player_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_transactions" ADD CONSTRAINT "ledger_transactions_reverses_id_fkey" FOREIGN KEY ("reverses_id") REFERENCES "ledger_transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "ledger_transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "history_events" ADD CONSTRAINT "history_events_actor_profile_id_fkey" FOREIGN KEY ("actor_profile_id") REFERENCES "player_profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "history_events" ADD CONSTRAINT "history_events_season_id_fkey" FOREIGN KEY ("season_id") REFERENCES "seasons"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- =============================================================================
-- Prisma dışı bütünlük kuralları
-- =============================================================================

-- Biçim ve aralık kısıtları
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_balance_nonnegative" CHECK ("allow_negative" OR "balance" >= 0);
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_negative_only_system" CHECK (NOT "allow_negative" OR "owner_type" = 'SYSTEM');
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_system_shape" CHECK (("owner_type" = 'SYSTEM') = ("system_code" IS NOT NULL));
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_player_shape" CHECK (("owner_type" = 'PLAYER') = ("player_id" IS NOT NULL));
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_amount_nonzero" CHECK ("amount" <> 0);
ALTER TABLE "player_profiles" ADD CONSTRAINT "player_profiles_loyalty_range" CHECK ("loyalty" BETWEEN 0 AND 100);
ALTER TABLE "player_profiles" ADD CONSTRAINT "player_profiles_avatar_range" CHECK ("avatar" BETWEEN 0 AND 11);
ALTER TABLE "seasons" ADD CONSTRAINT "seasons_dates" CHECK ("ends_at" > "starts_at");
-- Aynı anda yalnızca bir aktif sezon olabilir
CREATE UNIQUE INDEX "seasons_single_active" ON "seasons" ("status") WHERE "status" = 'ACTIVE';

-- Defter kaydı eklendiğinde hesap bakiyesini atomik olarak günceller ve balance_after'ı doldurur.
-- Bakiye kısıtı (eksiye düşememe) bu UPDATE sırasında denetlenir.
CREATE FUNCTION "ledger_apply_entry"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_balance bigint;
BEGIN
  PERFORM set_config('hanedan.ledger_write', 'on', true);
  UPDATE "accounts" SET "balance" = "balance" + NEW."amount" WHERE "id" = NEW."account_id" RETURNING "balance" INTO v_balance;
  PERFORM set_config('hanedan.ledger_write', 'off', true);
  IF v_balance IS NULL THEN
    RAISE EXCEPTION 'Hesap bulunamadı: %', NEW."account_id" USING ERRCODE = '23503';
  END IF;
  NEW."balance_after" := v_balance;
  RETURN NEW;
END $$;
CREATE TRIGGER "ledger_entries_apply" BEFORE INSERT ON "ledger_entries"
  FOR EACH ROW EXECUTE FUNCTION "ledger_apply_entry"();

-- Hesap bakiyesi yalnızca defter tetikleyicisiyle değişebilir; hesaplar sıfır bakiyeyle açılır.
CREATE FUNCTION "accounts_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."balance" <> 0 THEN
      RAISE EXCEPTION 'Hesap sıfır bakiyeyle açılmalı' USING ERRCODE = '42501';
    END IF;
  ELSIF NEW."balance" IS DISTINCT FROM OLD."balance"
        AND coalesce(current_setting('hanedan.ledger_write', true), 'off') <> 'on' THEN
    RAISE EXCEPTION 'Hesap bakiyesi yalnızca defter kaydıyla değişebilir' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "accounts_guard" BEFORE INSERT OR UPDATE ON "accounts"
  FOR EACH ROW EXECUTE FUNCTION "accounts_guard"();

-- Çift taraflı muhasebe: her işlemin en az iki satırı olmalı ve satır toplamı sıfır olmalı.
-- İşlem (COMMIT) sonunda denetlenir; dengesiz işlem tamamen geri alınır.
CREATE FUNCTION "ledger_check_balanced"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_tx uuid := CASE WHEN TG_TABLE_NAME = 'ledger_entries' THEN NEW."transaction_id" ELSE NEW."id" END;
  v_sum numeric;
  v_count int;
BEGIN
  SELECT coalesce(sum("amount"), 0), count(*) INTO v_sum, v_count
    FROM "ledger_entries" WHERE "transaction_id" = v_tx;
  IF v_count < 2 OR v_sum <> 0 THEN
    RAISE EXCEPTION 'Defter dengesiz: işlem % (toplam %, satır %)', v_tx, v_sum, v_count USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER "ledger_entries_balanced" AFTER INSERT ON "ledger_entries"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "ledger_check_balanced"();
CREATE CONSTRAINT TRIGGER "ledger_transactions_balanced" AFTER INSERT ON "ledger_transactions"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "ledger_check_balanced"();

-- Defter ve denetim kayıtları değiştirilemez ve silinemez (iptal için ters kayıt atılır).
CREATE FUNCTION "forbid_mutation"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% kayıtları değiştirilemez veya silinemez', TG_TABLE_NAME USING ERRCODE = '42501';
END $$;
CREATE TRIGGER "ledger_entries_immutable" BEFORE UPDATE OR DELETE ON "ledger_entries"
  FOR EACH ROW EXECUTE FUNCTION "forbid_mutation"();
CREATE TRIGGER "ledger_transactions_immutable" BEFORE UPDATE OR DELETE ON "ledger_transactions"
  FOR EACH ROW EXECUTE FUNCTION "forbid_mutation"();
CREATE TRIGGER "audit_logs_immutable" BEFORE UPDATE OR DELETE ON "audit_logs"
  FOR EACH ROW EXECUTE FUNCTION "forbid_mutation"();
CREATE TRIGGER "ledger_entries_no_truncate" BEFORE TRUNCATE ON "ledger_entries"
  FOR EACH STATEMENT EXECUTE FUNCTION "forbid_mutation"();
CREATE TRIGGER "ledger_transactions_no_truncate" BEFORE TRUNCATE ON "ledger_transactions"
  FOR EACH STATEMENT EXECUTE FUNCTION "forbid_mutation"();

-- Denetim: (1) tüm hesapların toplamı sıfır olmalı (para ancak Hazine'den çıkar),
-- (2) her hesabın bakiyesi defter satırlarının toplamına eşit olmalı.
CREATE VIEW "ledger_health" AS
SELECT
  (SELECT coalesce(sum("balance"), 0) FROM "accounts") AS "total_balance",
  (SELECT count(*) FROM "accounts" a
     WHERE a."balance" <> (SELECT coalesce(sum(e."amount"), 0) FROM "ledger_entries" e WHERE e."account_id" = a."id")) AS "mismatched_accounts",
  (SELECT count(*) FROM (
     SELECT "transaction_id" FROM "ledger_entries" GROUP BY "transaction_id" HAVING sum("amount") <> 0
   ) x) AS "unbalanced_transactions";

-- Sistem hesabı: Hazine (para arzının tek kaynağı; eksi bakiye yalnızca burada mümkündür)
INSERT INTO "accounts" ("id", "owner_type", "kind", "system_code", "name", "allow_negative")
VALUES (gen_random_uuid(), 'SYSTEM', 'SYSTEM', 'MINT', 'Hazine — Para Arzı', true);
