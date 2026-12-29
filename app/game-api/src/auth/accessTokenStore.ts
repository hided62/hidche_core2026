import { randomUUID } from 'node:crypto';

import { parseGameSessionTokenPayload, type GameSessionTokenPayload } from '@sammo-ts/common/auth/gameToken';
import { isValid, parseISO } from 'date-fns';
import { createBatchLookup } from '../services/batchLookup.js';

interface RedisClientLike {
    get(key: string): Promise<string | null>;
    set(key: string, value: string, options?: { EX?: number; NX?: boolean }): Promise<string | null>;
    del?(key: string): Promise<number>;
    eval?(script: string, options: { keys: string[]; arguments: string[] }): Promise<unknown>;
}

const ACCESS_TOKEN_PREFIX = 'ga_';

const buildAccessKey = (profileName: string, token: string): string => `sammo:game:access:${profileName}:${token}`;

const buildGatewayUsedKey = (profileName: string, sessionId: string): string =>
    `sammo:game:gateway-used:${profileName}:${sessionId}`;

const ISSUE_FROM_GATEWAY_SCRIPT = `
if redis.call('EXISTS', KEYS[1]) == 1 then
    return 0
end
redis.call('SET', KEYS[2], ARGV[1], 'EX', ARGV[2])
redis.call('SET', KEYS[1], '1', 'EX', ARGV[2])
return 1
`;

const resolveTtlSeconds = (expiresAt: string): number => {
    const parsed = parseISO(expiresAt);
    if (!isValid(parsed)) {
        return 0;
    }
    const ttl = Math.floor((parsed.getTime() - Date.now()) / 1000);
    return ttl > 0 ? ttl : 0;
};

const readActiveSession = (raw: string | null): GameSessionTokenPayload | null => {
    if (!raw) return null;
    try {
        const payload = parseGameSessionTokenPayload(JSON.parse(raw));
        return payload && resolveTtlSeconds(payload.expiresAt) > 0 ? payload : null;
    } catch {
        return null;
    }
};

export class RedisAccessTokenStore {
    private readonly client: RedisClientLike;
    private readonly profileName: string;

    constructor(client: RedisClientLike, profileName: string) {
        this.client = client;
        this.profileName = profileName;
    }

    static isAccessToken(token: string): boolean {
        return token.startsWith(ACCESS_TOKEN_PREFIX);
    }

    async create(payload: GameSessionTokenPayload): Promise<{ accessToken: string; expiresAt: string } | null> {
        const ttlSeconds = resolveTtlSeconds(payload.expiresAt);
        if (ttlSeconds <= 0) {
            return null;
        }
        const accessToken = `${ACCESS_TOKEN_PREFIX}${randomUUID()}`;
        const key = buildAccessKey(this.profileName, accessToken);
        await this.client.set(key, JSON.stringify(payload), { EX: ttlSeconds });
        return { accessToken, expiresAt: payload.expiresAt };
    }

    async issueFromGateway(
        payload: GameSessionTokenPayload
    ): Promise<{ accessToken: string; expiresAt: string } | null | 'ALREADY_USED'> {
        const ttlSeconds = resolveTtlSeconds(payload.expiresAt);
        if (ttlSeconds <= 0) {
            return null;
        }
        if (!this.client.eval) {
            throw new Error('Redis client does not support atomic gateway token exchange.');
        }
        const accessToken = `${ACCESS_TOKEN_PREFIX}${randomUUID()}`;
        const accessKey = buildAccessKey(this.profileName, accessToken);
        const usedKey = buildGatewayUsedKey(this.profileName, payload.sessionId);
        const result = await this.client.eval(ISSUE_FROM_GATEWAY_SCRIPT, {
            keys: [usedKey, accessKey],
            arguments: [JSON.stringify(payload), String(ttlSeconds)],
        });
        if (Number(result) === 0) {
            return 'ALREADY_USED';
        }
        if (Number(result) !== 1) {
            throw new Error('Unexpected Redis result while issuing an access token.');
        }
        return { accessToken, expiresAt: payload.expiresAt };
    }

    async get(accessToken: string): Promise<GameSessionTokenPayload | null> {
        if (!RedisAccessTokenStore.isAccessToken(accessToken)) {
            return null;
        }
        const key = buildAccessKey(this.profileName, accessToken);
        return readActiveSession(await this.client.get(key));
    }

    async revoke(accessToken: string): Promise<boolean> {
        if (!RedisAccessTokenStore.isAccessToken(accessToken)) {
            return false;
        }
        if (!this.client.del) {
            throw new Error('Redis client does not support access token revocation.');
        }
        const key = buildAccessKey(this.profileName, accessToken);
        return (await this.client.del(key)) > 0;
    }
}

// SSE의 동시 조회만 합친다. 같은 토큰을 쓰는 탭도 각자 파싱하고 남은 TTL을 검사한다.
export const createRealtimeTokenReader = (
    client: { mGet(keys: string[]): Promise<(string | null)[]> },
    profileName: string
): Pick<RedisAccessTokenStore, 'get'> => {
    const lookup = createBatchLookup(async (keys) => {
        const values = await client.mGet([...keys]);
        if (values.length !== keys.length) throw new Error('Game access token storage is unavailable.');
        return new Map(keys.map((key, index) => [key, values[index]!]));
    });
    return {
        get: async (token) => {
            if (!RedisAccessTokenStore.isAccessToken(token)) return null;
            return readActiveSession((await lookup(buildAccessKey(profileName, token))) ?? null);
        },
    };
};
