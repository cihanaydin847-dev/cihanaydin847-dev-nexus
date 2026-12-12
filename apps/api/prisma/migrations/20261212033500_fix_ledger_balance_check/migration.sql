-- Düzeltme: denge denetimi işlevi, ledger_transactions tablosundan tetiklendiğinde
-- bu tabloda olmayan "transaction_id" sütununa erişmeye çalışıyordu (CASE ifadesi her iki dalı da çözümler).
CREATE OR REPLACE FUNCTION "ledger_check_balanced"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_tx uuid;
  v_sum numeric;
  v_count int;
BEGIN
  IF TG_TABLE_NAME = 'ledger_entries' THEN
    v_tx := NEW."transaction_id";
  ELSE
    v_tx := NEW."id";
  END IF;
  SELECT coalesce(sum("amount"), 0), count(*) INTO v_sum, v_count
    FROM "ledger_entries" WHERE "transaction_id" = v_tx;
  IF v_count < 2 OR v_sum <> 0 THEN
    RAISE EXCEPTION 'Defter dengesiz: işlem % (toplam %, satır %)', v_tx, v_sum, v_count USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;
