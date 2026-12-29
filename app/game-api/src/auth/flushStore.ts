import {
    buildSessionRevocationBaselineKey,
    buildUserSessionRevocationKey,
    parseSessionRevocationWatermark,
    SessionRevocationCommandBudget,
} from '@sammo-ts/common/auth/sessionRevocation';
import { createBatchLookup } from '../services/batchLookup.js';

export interface GatewayUserFlushEvent {
    userId: string;
    flushedAt: string;
    reason?: string;
    iconRevision?: string;
    displayName?: string;
    identityRevision?: string;
}

export interface FlushStore {
    getFlushedAt(userId: string): Date | null | Promise<Date | null>;
    applyFlush(event: GatewayUserFlushEvent): void;
}

export interface SessionRevocationReader extends Pick<FlushStore, 'getFlushedAt'> {
    getLocalFlushedAtMs(userId: string): number | undefined;
}

export class InMemoryFlushStore implements FlushStore {
    private readonly flushedAtByUser = new Map<string, Date>();

    getFlushedAt(userId: string): Date | null {
        return this.flushedAtByUser.get(userId) ?? null;
    }

    applyFlush(event: GatewayUserFlushEvent): void {
        const parsed = new Date(event.flushedAt);
        if (Number.isNaN(parsed.getTime())) {
            return;
        }
        const existing = this.flushedAtByUser.get(event.userId);
        if (!existing || parsed > existing) {
            this.flushedAtByUser.set(event.userId, parsed);
        }
    }
}

interface RevocationRedisClient {
    readonly isReady?: boolean;
    mGet(keys: string[]): Promise<(string | null)[]>;
    withAbortSignal?(signal: AbortSignal): RevocationRedisClient;
}

// HTTP와 SSE는 별도 묶음을 쓴다. 한쪽의 동시 갱신이 다른 쪽의 대기 자리를 차지하지 않는다.
// 한 묶음의 사용자 수와 전체 대기 요청 수를 모두 제한하며, 같은 사용자의 여러 요청도 각각 센다.
const MAX_PENDING_PER_READER = 512;

/** Pub/sub accelerates closure; Redis is checked again at every authorization boundary. */
export class RedisFlushStore implements FlushStore {
    private readonly local = new Map<string, Date>();
    private readonly commands = new SessionRevocationCommandBudget(64);
    constructor(
        private readonly client: RevocationRedisClient,
        private readonly channel: string
    ) {}

    private commandClient(): RevocationRedisClient {
        if (this.client.isReady === false) throw new Error('Session revocation storage is unavailable.');
        return this.client.withAbortSignal?.(AbortSignal.timeout(2000)) ?? this.client;
    }

    async assertInitialized(): Promise<void> {
        const values = await this.commands.run(() =>
            this.commandClient().mGet([buildSessionRevocationBaselineKey(this.channel)])
        );
        if (values.length !== 1 || !parseSessionRevocationWatermark(values[0]!))
            throw new Error('Gateway session revocation must be initialized before game API startup.');
    }

    private async readWatermarks(userIds: readonly string[]) {
        const values = await this.commands.run(() =>
            this.commandClient().mGet([
                buildSessionRevocationBaselineKey(this.channel),
                ...userIds.map((id) => buildUserSessionRevocationKey(this.channel, id)),
            ])
        );
        if (values.length !== userIds.length + 1) throw new Error('Session revocation storage is unavailable.');
        const baseline = parseSessionRevocationWatermark(values[0]!);
        if (!baseline) throw new Error('Session revocation storage is unavailable.');
        return { baseline: baseline.getTime(), values };
    }

    private resolveWatermark(userId: string, baseline: number, raw: string | null): Date {
        const persisted = parseSessionRevocationWatermark(raw);
        return new Date(Math.max(baseline, persisted?.getTime() ?? 0, this.local.get(userId)?.getTime() ?? 0));
    }

    async getFlushedAt(userId: string): Promise<Date> {
        const { baseline, values } = await this.readWatermarks([userId]);
        return this.resolveWatermark(userId, baseline, values[1]!);
    }

    // 각 reader의 MGET도 공통 명령 예산과 timeout을 거친다. 응답을 받은 뒤
    // 사용자별로 값을 검증하고 그 사이 도착한 로컬 회수 시각까지 반영한다.
    createBatchedReader(): SessionRevocationReader {
        let waiting = 0;
        const lookup = createBatchLookup(async (ids) => {
            const { baseline, values } = await this.readWatermarks(ids);
            return new Map(ids.map((id, index) => [id, { baseline, raw: values[index + 1]! }]));
        });
        return {
            getLocalFlushedAtMs: (id) => this.local.get(id)?.getTime(),
            getFlushedAt: async (id) => {
                if (waiting >= MAX_PENDING_PER_READER) throw new Error('Session revocation storage is unavailable.');
                waiting++;
                try {
                    const row = await lookup(id);
                    if (!row) throw new Error('Session revocation storage is unavailable.');
                    return this.resolveWatermark(id, row.baseline, row.raw);
                } finally {
                    waiting--;
                }
            },
        };
    }

    applyFlush(event: GatewayUserFlushEvent): void {
        const parsed = new Date(event.flushedAt);
        if (Number.isNaN(parsed.getTime())) return;
        const prior = this.local.get(event.userId);
        if (!prior || parsed > prior) {
            this.local.delete(event.userId);
            this.local.set(event.userId, parsed);
        }
        // 이 캐시는 재시작/eviction 뒤에도 Redis watermark를 확인하므로 권한 근거가 아니다.
        if (this.local.size > 4096) this.local.delete(this.local.keys().next().value!);
    }
}

export class RedisGatewayFlushSubscriber {
    private readonly client: {
        subscribe: (channel: string, listener: (message: string) => void) => Promise<void>;
        unsubscribe: (channel: string) => Promise<void>;
    };
    private readonly channel: string;
    private readonly store: FlushStore;
    private readonly onFlush?: (event: GatewayUserFlushEvent) => Promise<void> | void;
    private readonly onFlushError?: (error: unknown, event: GatewayUserFlushEvent) => void;
    private readonly pendingFlushes = new Set<Promise<void>>();

    constructor(
        client: {
            subscribe: (channel: string, listener: (message: string) => void) => Promise<void>;
            unsubscribe: (channel: string) => Promise<void>;
        },
        channel: string,
        store: FlushStore,
        onFlush?: (event: GatewayUserFlushEvent) => Promise<void> | void,
        onFlushError?: (error: unknown, event: GatewayUserFlushEvent) => void
    ) {
        this.client = client;
        this.channel = channel;
        this.store = store;
        this.onFlush = onFlush;
        this.onFlushError = onFlushError;
    }

    async start(): Promise<void> {
        await this.client.subscribe(this.channel, (message) => {
            try {
                const payload = JSON.parse(message) as GatewayUserFlushEvent;
                if (!payload || typeof payload.userId !== 'string') {
                    return;
                }
                this.store.applyFlush(payload);
                if (this.onFlush) {
                    let flush: Promise<void>;
                    try {
                        flush = Promise.resolve(this.onFlush(payload));
                    } catch (error) {
                        this.onFlushError?.(error, payload);
                        return;
                    }
                    const tracked = flush
                        .catch((error: unknown) => {
                            this.onFlushError?.(error, payload);
                        })
                        .finally(() => {
                            this.pendingFlushes.delete(tracked);
                        });
                    this.pendingFlushes.add(tracked);
                }
            } catch {
                return;
            }
        });
    }

    async stop(): Promise<void> {
        await this.client.unsubscribe(this.channel);
        await Promise.all(this.pendingFlushes);
    }
}
