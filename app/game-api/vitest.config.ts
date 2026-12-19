import { defineConfig } from 'vitest/config';

export default defineConfig({
    resolve: {
        tsconfigPaths: true,
    },
    test: {
        environment: 'node',
        // 기대값과 일부 RNG seed가 로컬 시각 표기를 포함하므로 host 시간대와 분리한다.
        // 명령 설명의 숫자 구분 기호는 프로세스 로케일을 따르므로 함께 고정한다.
        env: { TZ: 'UTC', LC_ALL: 'en_US.UTF-8' },
        globals: true,
        include: ['test/**/*.test.ts'],
        reporters: [process.env.SAMMO_TEST_REPORTER === 'verbose' ? 'default' : 'minimal'],
    },
});
