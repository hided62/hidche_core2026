import { expandCommandTargets } from '@sammo-ts/common/game/commandRoster';
import type { trpc } from './trpc';

export type CommandTable = Awaited<ReturnType<typeof trpc.turns.getCommandTable.query>>;

export interface DashboardCommandPatch {
    commandTable?: CommandTable | null;
    commandTableRevision?: string | null;
    commandTableSourceRevision?: string | null;
    /** 패치의 기준이 되는 서버 원본. 현재 탭에서만 보관한다. */
    compactCommandTable?: CommandTable;
}

// 델타 적용 직후에 펼쳐야 복원 중 오류도 전체 snapshot 재시도 대상이 된다.
export const prepareCommandTable = (table: CommandTable): DashboardCommandPatch => {
    if (!table.inputOptions?.targetRoster) return { commandTable: table };
    const { targetRoster, ...options } = table.inputOptions;
    return {
        compactCommandTable: table,
        commandTable: {
            ...table,
            inputOptions: { ...options, ...expandCommandTargets(options.nations, targetRoster) },
        },
    };
};

// 구버전 탭도 읽을 수 있게 표시용 목록만 보낸다. 목록이 그대로인 응답도
// 다음 리더가 펼친 표에 축약본의 델타를 적용하지 않도록 기준선을 비운다.
export const commandPatchForTabs = <T extends DashboardCommandPatch>(patch: T, snapshot?: CommandTable) => {
    if (
        !patch.compactCommandTable &&
        !(snapshot?.inputOptions?.targetRoster && patch.commandTableRevision !== undefined)
    ) {
        return patch;
    }
    const { compactCommandTable: _local, ...outgoing } = patch;
    return { ...outgoing, commandTableRevision: null, commandTableSourceRevision: null };
};
