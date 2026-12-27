import { setImmediate } from 'node:timers/promises';

// 구독자별 heartbeat 타이머와 HTTP 소켓은 같은 시점에도 별개의 콜백으로 실행된다.
// 각 콜백의 microtask에서 바로 보내지 않고 setImmediate까지 모은 뒤 I/O 전에 묶음을 닫는다.
export const createBatchLookup = <Value>(
    query: (keys: readonly string[]) => Promise<ReadonlyMap<string, Value>>
): ((key: string) => Promise<Value | undefined>) => {
    let pending: { keys: Set<string>; result: Promise<ReadonlyMap<string, Value>> } | undefined;
    return async (key) => {
        if (!pending) {
            const keys = new Set<string>();
            const result = setImmediate().then(() => {
                pending = undefined;
                return query([...keys]);
            });
            pending = { keys, result };
        }
        pending.keys.add(key);
        const rows = await pending.result;
        return rows.get(key);
    };
};
