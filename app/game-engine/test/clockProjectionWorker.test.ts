import { afterEach, describe, expect, it, vi } from 'vitest';
import { startClockProjectionWorker } from '../src/turn/clockProjectionWorker.js';

afterEach(() => vi.useRealTimers());

describe('clock projection worker', () => {
    it('stops future polls and drains the current claim before the DB and Redis clients close', async () => {
        vi.useFakeTimers();
        let release!: () => void;
        const claim = new Promise<void>((resolve) => {
            release = resolve;
        });
        const project = vi.fn<() => Promise<void>>().mockResolvedValueOnce(undefined).mockReturnValue(claim);
        const worker = await startClockProjectionWorker(project);
        expect(project).toHaveBeenCalledOnce();
        await vi.advanceTimersByTimeAsync(5_000);
        await worker.recover();
        expect(project).toHaveBeenCalledTimes(2);
        const close = vi.fn();
        const stopped = worker.stop().then(close);
        await vi.advanceTimersByTimeAsync(2_000);
        expect(close).not.toHaveBeenCalled();
        release();
        await stopped;
        expect(close).toHaveBeenCalledOnce();
        await worker.recover();
        await vi.advanceTimersByTimeAsync(2_000);
        expect(project).toHaveBeenCalledTimes(2);
    });

    it('allows cleanup after a failed command projection without hiding its error from the command', async () => {
        vi.useFakeTimers();
        let reject!: (error: Error) => void;
        const apply = new Promise<void>((_, fail) => {
            reject = fail;
        });
        const project = vi.fn<() => Promise<void>>().mockResolvedValueOnce(undefined).mockReturnValue(apply);
        const worker = await startClockProjectionWorker(project);
        const command = worker.recover();
        const close = vi.fn();
        const stopping = worker.stop().then(close);
        await vi.advanceTimersByTimeAsync(1_000);
        expect(close).not.toHaveBeenCalled();
        reject(new Error('redis offline'));
        await expect(command).rejects.toThrow('redis offline');
        await stopping;
        expect(close).toHaveBeenCalledOnce();
        await worker.stop();
        expect(project).toHaveBeenCalledTimes(2);
    });

    it('retries failed initial and periodic attempts without starting overlapping work', async () => {
        vi.useFakeTimers();
        const project = vi
            .fn<() => Promise<void>>()
            .mockRejectedValueOnce(new Error('startup'))
            .mockRejectedValueOnce(new Error('poll'))
            .mockResolvedValue(undefined);
        const worker = await startClockProjectionWorker(project);
        await vi.advanceTimersByTimeAsync(999);
        expect(project).toHaveBeenCalledOnce();
        await vi.advanceTimersByTimeAsync(1_001);
        expect(project).toHaveBeenCalledTimes(3);
        await worker.recover();
        expect(project).toHaveBeenCalledTimes(4);
        await worker.stop();
    });
});
