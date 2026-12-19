import { defineConfig } from 'vitest/config';

export default defineConfig({
    resolve: {
        tsconfigPaths: true,
    },
    test: {
        environment: 'node',
        // 기대값과 일부 RNG seed가 로컬 시각 표기를 포함하므로 host 시간대와 분리한다.
        env: { TZ: 'UTC' },
        globals: true,
        include: ['test/**/*.test.ts'],
        maxWorkers: 4,
        reporters: [process.env.SAMMO_TEST_REPORTER === 'verbose' ? 'default' : 'minimal'],
        testTimeout: 10_000,
    },
});
