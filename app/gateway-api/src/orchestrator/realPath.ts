import fs from 'node:fs';
import path from 'node:path';

const isMissingPathError = (error: unknown): boolean => {
    const code = (error as NodeJS.ErrnoException).code;
    return code === 'ENOENT' || code === 'ENOTDIR';
};

export const isSymbolicLink = (target: string): boolean => {
    try {
        return fs.lstatSync(target).isSymbolicLink();
    } catch (error) {
        if (isMissingPathError(error)) return false;
        throw error;
    }
};

/**
 * 심볼릭 링크를 모두 따라간 절대 경로를 돌려준다. 아직 없거나 이미 지워진 경로는 남아 있는
 * 가장 가까운 상위 폴더까지만 따라간다. 권한 오류, 순환 링크, 대상이 없는 링크처럼 실제
 * 위치를 확인할 수 없는 경우에는 예외를 던진다.
 */
export const resolveRealPath = (target: string): string => {
    const resolved = path.resolve(target);
    try {
        return fs.realpathSync(resolved);
    } catch (error) {
        const parent = path.dirname(resolved);
        if (!isMissingPathError(error) || parent === resolved) {
            throw error;
        }
        // 링크는 있는데 대상이 없으면 볼륨이 빠진 것일 수 있어, 아직 없는 경로로 보지 않는다.
        if (isSymbolicLink(resolved)) {
            throw error;
        }
        return path.join(resolveRealPath(parent), path.basename(resolved));
    }
};

/**
 * 실행 중인 process의 경로가 worktree를 쓰고 있는지 삭제 보호용으로 판단한다. 적힌 경로와
 * 링크를 푼 실제 경로 중 하나라도 안에 있으면 사용 중이다. 실제 위치를 확인할 수 없을 때도
 * 사용 중으로 보아 worktree를 남긴다.
 */
export const isPathUsingWorkspace = (candidate: string | undefined, workspaceRoot: string): boolean => {
    if (!candidate) {
        return false;
    }
    const contains = (root: string, target: string): boolean => {
        const relative = path.relative(root, target);
        return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
    };
    if (contains(path.resolve(workspaceRoot), path.resolve(candidate))) {
        return true;
    }
    try {
        return contains(resolveRealPath(workspaceRoot), resolveRealPath(candidate));
    } catch {
        return true;
    }
};
