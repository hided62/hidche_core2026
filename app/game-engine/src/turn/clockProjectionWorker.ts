/** 최초 기동과 1초 주기에는 실패를 다음 시도에 맡기고 명령의 즉시 실행에는 오류를 전달한다. */
export const startClockProjectionWorker = async (project: () => Promise<void>) => {
    let stopped = false;
    let inFlight: Promise<void> | undefined;
    const recover = async (): Promise<void> => {
        if (stopped || inFlight) return;
        try {
            inFlight = project();
            await inFlight;
        } finally {
            inFlight = undefined;
        }
    };
    const poll = () => recover().catch(() => undefined);
    await poll();
    const timer = setInterval(() => void poll(), 1_000);
    timer.unref();

    return {
        recover,
        stop: async () => {
            stopped = true;
            clearInterval(timer);
            // DB 연결을 먼저 닫으면 진행 중인 claim이 롤백되거나 후속 조회가 풀을 다시 연다.
            // 실패는 실행을 시작한 쪽에서 처리하고 종료 시에는 정리가 끝날 때까지 기다린다.
            await inFlight?.catch(() => undefined);
        },
    };
};
