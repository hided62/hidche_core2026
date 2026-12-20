import { defineConfig } from 'tsdown';
import { emitDeclarations } from '../../tools/build-scripts/emit-declarations.mjs';

export default defineConfig({
    entry: {
        index: 'src/index.ts',
        'images/imageUpload': 'src/images/imageUpload.ts',
        'auth/gameToken': 'src/auth/gameToken.ts',
        'auth/gameSessionTransfer': 'src/auth/gameSessionTransfer.ts',
        'auth/sessionRevocation': 'src/auth/sessionRevocation.ts',
        'auth/sanctions': 'src/auth/sanctions.ts',
        'game/personalStrategy': 'src/game/personalStrategy.ts',
        'gateway/profileStatus': 'src/gateway/profileStatus.ts',
        'http/trpcTransport': 'src/http/trpcTransport.ts',
        'legacyArchive/ArchivedGeneralSnapshot': 'src/legacyArchive/ArchivedGeneralSnapshot.ts',
        'logging/formatLegacyLogHtml': 'src/logging/formatLegacyLogHtml.ts',
        'navigation/menuConfig': 'src/navigation/menuConfig.ts',
        'realtime/delta': 'src/realtime/delta.ts',
        'realtime/types': 'src/realtime/types.ts',
        'time/ServerDateTime': 'src/time/ServerDateTime.ts',
        'util/JosaUtil': 'src/util/JosaUtil.ts',
    },
    format: 'es',
    outDir: 'dist',
    dts: false,
    hooks: { 'build:done': emitDeclarations },
    sourcemap: true,
    target: 'node22',
    platform: 'node',
    fixedExtension: false,
    hash: false,
});
