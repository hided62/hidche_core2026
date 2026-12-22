-- 이미 열린 비책 기수에는 공백지 분류만 붙인다. 지난 기수와 별도 지정한 이름은 보존한다.
WITH renamed AS (
    UPDATE world_state AS w
    SET meta = jsonb_set(w.meta, '{scenarioMeta,title}', '"【공백지】 비책"', false)
    FROM ng_games AS g
    WHERE w.scenario_code = '917'
      AND w.meta #>> '{scenarioMeta,title}' = '비책'
      AND g.server_id = w.meta ->> 'serverId'
      AND g.scenario = 917
      AND g.status = 'OPEN'
      AND g.scenario_name = '비책'
    RETURNING g.id
)
UPDATE ng_games AS g
SET scenario_name = '【공백지】 비책',
    env = CASE
        WHEN env #>> '{meta,scenarioMeta,title}' = '비책'
        THEN jsonb_set(env, '{meta,scenarioMeta,title}', '"【공백지】 비책"', false)
        ELSE env
    END
FROM renamed
WHERE g.id = renamed.id;
