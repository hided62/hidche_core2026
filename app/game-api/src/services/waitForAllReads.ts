// Promise.all과 같은 순서와 최초 오류를 유지하되, 실행 자리는 모든 조회가 끝나야 반환한다.
export function waitForAllReads<T extends readonly unknown[] | []>(
    reads: T
): Promise<{ -readonly [K in keyof T]: Awaited<T[K]> }>;
export async function waitForAllReads(reads: readonly unknown[]): Promise<unknown[]> {
    // Prisma 등 지연 실행되는 thenable을 실패 처리 중에 다시 실행하지 않는다.
    const started = reads.map((read) => Promise.resolve(read));
    try {
        return await Promise.all(started);
    } catch (error) {
        await Promise.allSettled(started);
        throw error;
    }
}
