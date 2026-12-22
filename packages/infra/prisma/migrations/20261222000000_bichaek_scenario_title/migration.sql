-- 시나리오 파일을 다시 읽지 않는 기존 비책 월드와 그 기수의 설치 기록만 맞춘다.
-- 종료된 기수, 다른 시나리오와 운영자가 이미 바꾼 제목은 보존한다.
WITH renamed AS (
    UPDATE world_state AS w
    SET meta = jsonb_set(w.meta, '{scenarioMeta,title}', '"비책"', false)
    FROM ng_games AS g
    WHERE w.scenario_code = '917'
      AND w.meta #>> '{scenarioMeta,title}' = '【이벤트】 체 5기 · 비책'
      AND g.server_id = w.meta ->> 'serverId'
      AND g.scenario = 917
      AND g.status = 'OPEN'
      AND g.scenario_name = '【이벤트】 체 5기 · 비책'
    RETURNING g.id
)
UPDATE ng_games AS g
SET scenario_name = '비책',
    env = CASE
        WHEN g.env #>> '{meta,scenarioMeta,title}' = '【이벤트】 체 5기 · 비책'
        THEN jsonb_set(g.env, '{meta,scenarioMeta,title}', '"비책"', false)
        ELSE g.env
    END
FROM renamed
WHERE g.id = renamed.id;
