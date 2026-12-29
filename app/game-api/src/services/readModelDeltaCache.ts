import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { brotliCompress, brotliDecompress, constants } from 'node:zlib';
import { createJsonPatch, type ReadModelDelta } from '@sammo-ts/common';

const CACHE_TTL_SECONDS = 15 * 60;
const REVISION_LENGTH = 22;
const BROTLI_PREFIX = 'br1:';
const MIN_COMPRESS_BYTES = 64 * 1024;
const MAX_COMPRESS_BYTES = 8 * 1024 * 1024;
const compress = promisify(brotliCompress);
const decompress = promisify(brotliDecompress);

export interface ReadModelDeltaCacheStore {
    get(key: string): Promise<string | null>;
    set(key: string, value: string, options: { EX: number }): Promise<unknown>;
}

export interface ReadModelDeltaRequest<T> {
    store: ReadModelDeltaCacheStore;
    profile: string;
    viewerId: string;
    slice: string;
    value: T;
    knownRevision?: string;
    forceSnapshot?: boolean;
}

type RowKeys = { original: string[]; sorted: string[] };

// 한 배열 안에서 연속된 행들의 키가 순서까지 같을 때만 정렬 결과를 재사용한다.
// localeCompare가 동률을 반환할 수 있어 원래 순서가 바뀌면 다시 정렬해야 한다.
const canonicalKeys = (record: Record<string, unknown>, previous?: RowKeys): string[] => {
    const keys = Object.keys(record);
    if (previous && previous.original.length === keys.length && keys.every((key, i) => previous.original[i] === key)) {
        return previous.sorted;
    }
    const sorted = (previous ? [...keys] : keys).sort((left, right) => left.localeCompare(right));
    if (previous) {
        previous.original = keys;
        previous.sorted = sorted;
    }
    return sorted;
};

const canonicalize = (value: unknown, previous?: RowKeys): unknown => {
    if (value === null || typeof value !== 'object') return value;
    if (value instanceof Date) {
        return value.toISOString();
    }
    if (Array.isArray(value)) {
        // 명령표처럼 각 행이 배열인 경우에도 같은 순서의 키만 재사용한다.
        // 값은 매번 복사하고 다음 요청으로 넘기지 않는다.
        const rowKeys: RowKeys = previous ?? { original: [], sorted: [] };
        return value.map((row) => canonicalize(row, rowKeys));
    }
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of canonicalKeys(record, previous)) {
        const item = canonicalize(record[key]);
        if (key === '__proto__') {
            // Object.fromEntries와 같이 일반 데이터 키로만 취급한다.
            Object.defineProperty(sorted, key, {
                value: item,
                enumerable: true,
                writable: true,
                configurable: true,
            });
        } else {
            sorted[key] = item;
        }
    }
    return sorted;
};

const digest = (value: string | Buffer): string =>
    createHash('sha256').update(value).digest('base64url').slice(0, REVISION_LENGTH);

const buildScope = (profile: string, viewerId: string, slice: string): string =>
    digest(`${profile}\0${viewerId}\0${slice}`);

export const buildReadModelDeltaCacheKey = (
    profile: string,
    viewerId: string,
    slice: string,
    revision: string
): string => `sammo:${profile}:private-read-model:${buildScope(profile, viewerId, slice)}:${revision}`;

const canPatch = (value: unknown): value is Record<string, unknown> | unknown[] =>
    value !== null && typeof value === 'object';

const snapshotByteLength = (revision: string, dataBytes: number): number =>
    Buffer.byteLength(`{"kind":"snapshot","revision":${JSON.stringify(revision)},"data":`) + dataBytes + 1;

// 명령표 한 건이 1MB를 넘을 수 있다. Redis의 사용자별 기준선만 비동기 압축하고
// revision과 patch 크기 비교는 항상 원래 JSON을 기준으로 한다.
const encodeBaseline = async (json: Buffer): Promise<string> => {
    if (json.length >= MIN_COMPRESS_BYTES && json.length <= MAX_COMPRESS_BYTES) {
        const compressed = await compress(json, { params: { [constants.BROTLI_PARAM_QUALITY]: 1 } });
        const encoded = BROTLI_PREFIX + compressed.toString('base64');
        if (encoded.length < json.length) return encoded;
    }
    return json.toString();
};

// 구버전 JSON도 읽는다. 잘못된 기준선에는 패치를 만들지 않고 snapshot으로 복구한다.
const decodeBaseline = async (value: string, expectedRevision: string): Promise<unknown> => {
    let json: string | Buffer = value;
    if (value.startsWith(BROTLI_PREFIX)) {
        if (value.length > MAX_COMPRESS_BYTES) return undefined;
        json = await decompress(Buffer.from(value.slice(BROTLI_PREFIX.length), 'base64'), {
            maxOutputLength: MAX_COMPRESS_BYTES,
        });
    }
    if (digest(json) !== expectedRevision) return undefined;
    return JSON.parse(json.toString());
};

const storeSnapshot = async (store: ReadModelDeltaCacheStore, key: string, json: Buffer): Promise<void> => {
    try {
        await store.set(key, await encodeBaseline(json), { EX: CACHE_TTL_SECONDS });
    } catch {
        // Redis is a best-effort optimization. The caller still receives a full snapshot.
    }
};

export const createReadModelDelta = async <T>(request: ReadModelDeltaRequest<T>): Promise<ReadModelDelta<T>> => {
    const canonicalValue = canonicalize(request.value) as T;
    const serialized = Buffer.from(JSON.stringify(canonicalValue));
    const revision = digest(serialized);
    const currentKey = buildReadModelDeltaCacheKey(request.profile, request.viewerId, request.slice, revision);

    if (!request.forceSnapshot && request.knownRevision === revision) {
        return { kind: 'unchanged', revision };
    }

    if (!request.forceSnapshot && request.knownRevision) {
        const baselineKey = buildReadModelDeltaCacheKey(
            request.profile,
            request.viewerId,
            request.slice,
            request.knownRevision
        );
        try {
            const baselineSerialized = await request.store.get(baselineKey);
            if (baselineSerialized) {
                const baseline = await decodeBaseline(baselineSerialized, request.knownRevision);
                if (canPatch(baseline) && canPatch(canonicalValue)) {
                    const operations = createJsonPatch(baseline, canonicalValue);
                    const patch = {
                        kind: 'patch' as const,
                        baseRevision: request.knownRevision,
                        revision,
                        operations,
                    };
                    const snapshot = { kind: 'snapshot' as const, revision, data: canonicalValue };
                    await storeSnapshot(request.store, currentKey, serialized);
                    return Buffer.byteLength(JSON.stringify(patch)) < snapshotByteLength(revision, serialized.length)
                        ? patch
                        : snapshot;
                }
            }
        } catch {
            // Corrupt/missing cache data and Redis failures recover with a full snapshot.
        }
    }

    await storeSnapshot(request.store, currentKey, serialized);
    return {
        kind: 'snapshot',
        revision,
        data: canonicalValue,
    };
};
