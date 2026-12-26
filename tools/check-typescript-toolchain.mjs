import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const workspaceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const expectedApiVersion = '6.0.3';
const expectedCliVersion = '7.1.2';
const expectedTsrsVersion = '7.1.0';
const expectedVueBridgeVersion = '6.0.3-tsgo.7.1.2.bridge.2';

const consumers = [
    ['root', 'package.json'],
    ['game frontend', 'app/game-frontend/package.json'],
    ['gateway frontend', 'app/gateway-frontend/package.json'],
];

for (const [label, packagePath] of consumers) {
    const requireFromConsumer = createRequire(path.join(workspaceRoot, packagePath));
    const version = requireFromConsumer('typescript').version;
    if (version !== expectedApiVersion) {
        throw new Error(`${label} resolved TypeScript API ${version}; expected ${expectedApiVersion}`);
    }
}

const compilerVersion = (binary) => {
    const result = spawnSync(process.execPath, [path.join(workspaceRoot, 'node_modules', binary), '--version'], {
        cwd: workspaceRoot,
        encoding: 'utf8',
    });
    if (result.status !== 0) {
        throw new Error(result.stderr || result.stdout || `${binary} failed`);
    }
    return result.stdout.trim();
};

const cliVersion = compilerVersion('@typescript/native/bin/tsc');
if (cliVersion !== `Version ${expectedCliVersion}`) {
    throw new Error(`native tsc resolved ${cliVersion}; expected ${expectedCliVersion}`);
}

const tsrsVersion = compilerVersion('tsrs/bin/tsrs');
if (!tsrsVersion.startsWith(`Version ${expectedCliVersion} (tsrs ${expectedTsrsVersion},`)) {
    throw new Error(
        `tsrs resolved ${tsrsVersion}; expected tsrs ${expectedTsrsVersion} for TypeScript ${expectedCliVersion}`
    );
}

const requireFromRoot = createRequire(path.join(workspaceRoot, 'package.json'));
const vueBridgeVersion = requireFromRoot('typescript-native-bridge/package.json').version;
if (vueBridgeVersion !== expectedVueBridgeVersion) {
    throw new Error(`Vue bridge resolved ${vueBridgeVersion}; expected ${expectedVueBridgeVersion}`);
}

console.log(
    `TypeScript API ${expectedApiVersion}; native tsc ${expectedCliVersion}; tsrs ${expectedTsrsVersion}; Vue bridge ${vueBridgeVersion}`
);
