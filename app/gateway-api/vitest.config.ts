import { defineConfig } from 'vitest/config';

export default defineConfig({
    resolve: {
        tsconfigPaths: true,
    },
    test: {
        environment: 'node',
        globals: true,
        include: ['test/**/*.test.ts'],
        // argon2 hash와 실제 git process를 쓰는 test가 전체 실행의 CPU 경합에서
        // 기본 5초를 넘지 않도록 game-engine과 같은 상한을 쓴다.
        maxWorkers: 4,
        reporters: [process.env.SAMMO_TEST_REPORTER === 'verbose' ? 'default' : 'minimal'],
        testTimeout: 10_000,
    },
});
