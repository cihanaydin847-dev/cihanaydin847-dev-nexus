-- CreateEnum
CREATE TYPE "ChatKind" AS ENUM ('GLOBAL', 'DYNASTY', 'COMPANY', 'DIRECT');

-- CreateEnum
CREATE TYPE "ReportReason" AS ENUM ('SPAM', 'ABUSE', 'PERSONAL_DATA', 'ILLEGAL', 'OTHER');

-- CreateEnum
CREATE TYPE "ReportStatus" AS ENUM ('OPEN', 'RESOLVED', 'DISMISSED');

-- CreateTable
CREATE TABLE "direct_threads" (
    "id" UUID NOT NULL,
    "a_id" UUID NOT NULL,
    "b_id" UUID NOT NULL,
    "last_message_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "direct_threads_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chat_messages" (
    "id" BIGSERIAL NOT NULL,
    "kind" "ChatKind" NOT NULL,
    "channel_key" VARCHAR(60) NOT NULL,
    "sender_id" UUID NOT NULL,
    "body" VARCHAR(500) NOT NULL,
    "client_id" VARCHAR(64) NOT NULL,
    "hidden_reason" VARCHAR(12),
    "hidden_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chat_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chat_read_states" (
    "player_id" UUID NOT NULL,
    "channel_key" VARCHAR(60) NOT NULL,
    "last_read_id" BIGINT NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "chat_read_states_pkey" PRIMARY KEY ("player_id","channel_key")
);

-- CreateTable
CREATE TABLE "player_blocks" (
    "blocker_id" UUID NOT NULL,
    "blocked_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "player_blocks_pkey" PRIMARY KEY ("blocker_id","blocked_id")
);

-- CreateTable
CREATE TABLE "content_reports" (
    "id" UUID NOT NULL,
    "reporter_id" UUID NOT NULL,
    "message_id" BIGINT NOT NULL,
    "reason" "ReportReason" NOT NULL,
    "note" VARCHAR(280) NOT NULL DEFAULT '',
    "status" "ReportStatus" NOT NULL DEFAULT 'OPEN',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "content_reports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "direct_threads_b_id_idx" ON "direct_threads"("b_id");

-- CreateIndex
CREATE UNIQUE INDEX "direct_threads_a_id_b_id_key" ON "direct_threads"("a_id", "b_id");

-- CreateIndex
CREATE INDEX "chat_messages_channel_key_id_idx" ON "chat_messages"("channel_key", "id" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "chat_messages_sender_id_client_id_key" ON "chat_messages"("sender_id", "client_id");

-- CreateIndex
CREATE INDEX "player_blocks_blocked_id_idx" ON "player_blocks"("blocked_id");

-- CreateIndex
CREATE INDEX "content_reports_status_created_at_idx" ON "content_reports"("status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "content_reports_reporter_id_message_id_key" ON "content_reports"("reporter_id", "message_id");

-- AddForeignKey
ALTER TABLE "direct_threads" ADD CONSTRAINT "direct_threads_a_id_fkey" FOREIGN KEY ("a_id") REFERENCES "player_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "direct_threads" ADD CONSTRAINT "direct_threads_b_id_fkey" FOREIGN KEY ("b_id") REFERENCES "player_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_sender_id_fkey" FOREIGN KEY ("sender_id") REFERENCES "player_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_read_states" ADD CONSTRAINT "chat_read_states_player_id_fkey" FOREIGN KEY ("player_id") REFERENCES "player_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "player_blocks" ADD CONSTRAINT "player_blocks_blocker_id_fkey" FOREIGN KEY ("blocker_id") REFERENCES "player_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "player_blocks" ADD CONSTRAINT "player_blocks_blocked_id_fkey" FOREIGN KEY ("blocked_id") REFERENCES "player_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_reports" ADD CONSTRAINT "content_reports_reporter_id_fkey" FOREIGN KEY ("reporter_id") REFERENCES "player_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_reports" ADD CONSTRAINT "content_reports_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "chat_messages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------
-- Bütünlük kısıtları
-- ---------------------------------------------------------------------------
ALTER TABLE "direct_threads" ADD CONSTRAINT "direct_threads_ordered" CHECK ("a_id" < "b_id");
ALTER TABLE "player_blocks" ADD CONSTRAINT "player_blocks_not_self" CHECK ("blocker_id" <> "blocked_id");
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_body" CHECK (char_length("body") BETWEEN 1 AND 500);
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_key_shape" CHECK (
  ("kind" = 'GLOBAL' AND "channel_key" = 'global') OR
  ("kind" = 'DYNASTY' AND "channel_key" ~ '^dynasty:[0-9a-f-]{36}$') OR
  ("kind" = 'COMPANY' AND "channel_key" ~ '^company:[0-9a-f-]{36}$') OR
  ("kind" = 'DIRECT' AND "channel_key" ~ '^dm:[0-9a-f-]{36}$')
);
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_hidden_shape" CHECK (
  ("hidden_reason" IS NULL AND "hidden_at" IS NULL) OR
  ("hidden_reason" IN ('DELETED', 'REPORTED') AND "hidden_at" IS NOT NULL)
);

-- ---------------------------------------------------------------------------
-- Gerçek zamanlı yayın: pg_notify yalnızca işlem (COMMIT) başarıyla bittiğinde
-- dinleyicilere ulaşır; geri alınan işlem hiçbir olay yaymaz. Yük yalnızca
-- kimlik taşır; sunucu ayrıntıyı veritabanından okur (8 KB sınırı aşılmaz).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION rt_publish(payload jsonb) RETURNS void AS $$
BEGIN
  PERFORM pg_notify('hanedan_rt', payload::text);
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION rt_notifications() RETURNS trigger AS $$
BEGIN
  PERFORM rt_publish(jsonb_build_object('t', 'notification', 'id', NEW.id, 'u', NEW.user_id));
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER rt_notifications AFTER INSERT ON "notifications" FOR EACH ROW EXECUTE FUNCTION rt_notifications();

CREATE OR REPLACE FUNCTION rt_chat() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM rt_publish(jsonb_build_object('t', 'chat', 'id', NEW.id::text));
  ELSIF NEW.hidden_at IS NOT NULL AND OLD.hidden_at IS NULL THEN
    PERFORM rt_publish(jsonb_build_object('t', 'chat_hidden', 'id', NEW.id::text));
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER rt_chat AFTER INSERT OR UPDATE OF "hidden_at" ON "chat_messages" FOR EACH ROW EXECUTE FUNCTION rt_chat();

CREATE OR REPLACE FUNCTION rt_history() RETURNS trigger AS $$
BEGIN
  PERFORM rt_publish(jsonb_build_object('t', 'history', 'id', NEW.id));
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER rt_history AFTER INSERT ON "history_events" FOR EACH ROW EXECUTE FUNCTION rt_history();

-- Yalnızca oyuncu hesaplarına (ana, birikim) düşen kayıtlar yayınlanır
CREATE OR REPLACE FUNCTION rt_ledger() RETURNS trigger AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "accounts" a WHERE a.id = NEW.account_id AND a.player_id IS NOT NULL) THEN
    PERFORM rt_publish(jsonb_build_object('t', 'ledger', 'id', NEW.id::text));
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER rt_ledger AFTER INSERT ON "ledger_entries" FOR EACH ROW EXECUTE FUNCTION rt_ledger();

CREATE OR REPLACE FUNCTION rt_dynasty_members() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM rt_publish(jsonb_build_object('t', 'member_joined', 'd', NEW.dynasty_id, 'p', NEW.player_id));
  ELSIF NEW.left_at IS NOT NULL AND OLD.left_at IS NULL THEN
    PERFORM rt_publish(jsonb_build_object('t', 'member_left', 'd', NEW.dynasty_id, 'p', NEW.player_id));
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER rt_dynasty_members AFTER INSERT OR UPDATE OF "left_at" ON "dynasty_members" FOR EACH ROW EXECUTE FUNCTION rt_dynasty_members();

CREATE OR REPLACE FUNCTION rt_share_trades() RETURNS trigger AS $$
BEGIN
  PERFORM rt_publish(jsonb_build_object('t', 'share_trade', 'id', NEW.id));
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER rt_share_trades AFTER INSERT ON "share_trades" FOR EACH ROW EXECUTE FUNCTION rt_share_trades();

-- Oturum kapatılınca/iptal edilince açık soket bağlantısı da kesilir
CREATE OR REPLACE FUNCTION rt_sessions() RETURNS trigger AS $$
BEGIN
  IF NEW.revoked_at IS NOT NULL AND OLD.revoked_at IS NULL THEN
    PERFORM rt_publish(jsonb_build_object('t', 'session_revoked', 's', NEW.id));
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER rt_sessions AFTER UPDATE OF "revoked_at" ON "sessions" FOR EACH ROW EXECUTE FUNCTION rt_sessions();

-- Hesap askıya alınınca/uzaklaştırılınca tüm bağlantıları kesilir
CREATE OR REPLACE FUNCTION rt_users() RETURNS trigger AS $$
BEGIN
  IF NEW.status <> 'ACTIVE' AND OLD.status = 'ACTIVE' THEN
    PERFORM rt_publish(jsonb_build_object('t', 'user_blocked', 'u', NEW.id));
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER rt_users AFTER UPDATE OF "status" ON "users" FOR EACH ROW EXECUTE FUNCTION rt_users();
