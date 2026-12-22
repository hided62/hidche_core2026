-- 전략은 장수의 예약 슬롯에 종속된다. 기존 명령과 인자에는 손대지 않는다.
ALTER TABLE "general_turn" ADD COLUMN "personal_strategy" TEXT
    CONSTRAINT "general_turn_personal_strategy_check" CHECK ("personal_strategy" IN ('attack', 'guard', 'domestic'));
