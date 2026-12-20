import { SystemClock } from '@sammo-ts/common';

const MAX_IDLE_MS = 10;

// 가오픈·정지·종료 상태의 daemon은 명령을 한 번 확인할 때마다 500ms를 잔다.
// 현재 시각은 그대로 두고 자는 시간만 줄여, 명령을 차례로 보내는 테스트의 대기를 없앤다.
export class ShortIdleClock extends SystemClock {
    override async sleepMs(ms: number): Promise<void> {
        await super.sleepMs(Math.min(ms, MAX_IDLE_MS));
    }
}
