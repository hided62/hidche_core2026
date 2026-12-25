import type { FrontendArtifactManager, VerifiedPlayerDocs } from '@sammo-ts/gateway-api';

interface PublicationOptions {
    manager: FrontendArtifactManager;
    candidate: VerifiedPlayerDocs;
    origin: string;
    fetchImpl: typeof fetch;
    assertLease: () => Promise<void>;
    expectedCurrent?: string;
    publish?: () => Promise<void>;
}

export async function activatePlayerDocs(options: PublicationOptions): Promise<void> {
    const { manager, candidate, origin, fetchImpl, assertLease, expectedCurrent } = options;
    const [active, previous] = await Promise.all([
        manager.readCurrentReleaseId('docs'),
        manager.readPreviousReleaseId('docs'),
    ]);
    if (expectedCurrent && (active !== expectedCurrent || previous !== candidate.releaseId)) {
        throw new Error('게시 중인 가이드가 변경되어 복구를 중단했습니다.');
    }
    const check = async (suffix: string, expected?: string) => {
        const response = await fetchImpl(new URL(`/docs/${suffix}`, origin), {
            redirect: 'error',
            signal: AbortSignal.timeout(5000),
        });
        if (expected === undefined) {
            await response.body?.cancel();
            if (response.status !== 404) throw new Error(`문서 공개 범위 확인 실패: ${suffix}`);
        } else if (response.status !== 200 || (await response.text()) !== expected) {
            throw new Error(`문서 응답 확인 실패: /docs/${suffix}`);
        }
    };
    await assertLease();
    await manager.activate('docs', candidate.releaseId);
    try {
        await Promise.all([
            check('', candidate.home),
            check('time-and-turns', candidate.page),
            check(candidate.js, candidate.script),
            check('admin-console'),
        ]);
        await assertLease();
        await options.publish?.();
    } catch (error) {
        await manager.restoreActivation('docs', candidate.releaseId, active, previous);
        throw error;
    }
}
