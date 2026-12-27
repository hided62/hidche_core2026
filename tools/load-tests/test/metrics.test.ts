import assert from 'node:assert/strict';
import test from 'node:test';

import {
    PhaseMetrics,
    TurnScheduleMetrics,
    percentile,
    summarizeDistribution,
    summarizePhaseMetrics,
} from '../src/metrics.js';

void test('a newly created general contributes only its first turn to the separate lag distribution', () => {
    const metrics = new TurnScheduleMetrics();
    metrics.registerInitial([{ id: 41 }, { id: 73 }]);
    metrics.record(41, 2);
    metrics.record(10, 287000);
    metrics.record(73, 0);
    metrics.record(10, 3);
    // A turn dated before the start of the month is counted separately, even for a new general.
    metrics.record(94, null);
    metrics.record(94, 4);
    assert.deepEqual(metrics.summary(), {
        backdatedGeneralTurns: 1,
        generalScheduleLagMs: summarizeDistribution([2, 287000, 0, 3, 4]),
        newGeneralFirstTurnLagMs: summarizeDistribution([287000]),
        otherGeneralTurnLagMs: summarizeDistribution([2, 0, 3, 4]),
    });
});

void test('nearest-rank percentiles and summaries are deterministic', () => {
    const values = [100, 1, 5, 3, 2, 4];
    const sorted = [...values].sort((left, right) => left - right);
    assert.equal(percentile(sorted, 50), 3);
    assert.equal(percentile(sorted, 95), 100);
    assert.deepEqual(summarizeDistribution(values), {
        count: 6,
        min: 1,
        max: 100,
        mean: 19.167,
        p50: 3,
        p95: 100,
        p99: 100,
    });
});

void test('phase aggregation separates success, error, latency, and event counters', () => {
    const metrics = new PhaseMetrics();
    metrics.recordHttp('own', 10, null);
    metrics.recordHttp('own', 20, 'http-500');
    metrics.recordSseEvent('ready');
    metrics.recordSseEvent('ready');
    metrics.recordHttpResult('own', 'unchanged');
    metrics.httpSourceRevisionObserved = 6;
    metrics.httpSourceRevisionKnownSent = 3;
    metrics.httpSourceRevisionMatchedUnchanged = 3;
    metrics.processRssBytes.push(100, 200);
    metrics.sseActiveConnections.push(0, 2);
    const summary = summarizePhaseMetrics(metrics, {
        cpuPercentOfOneCore: 5,
        rssBytes: summarizeDistribution(metrics.processRssBytes),
        eventLoopLagMs: { min: 1, max: 2, mean: 1.5, p50: 1, p95: 2, p99: 2 },
    });
    assert.deepEqual(summary.http.success, { own: 1 });
    assert.deepEqual(summary.http.errors, { 'own:http-500': 1 });
    assert.deepEqual(summary.http.results, { 'own:unchanged': 1 });
    assert.deepEqual(summary.http.sourceRevision, { observed: 6, knownSent: 3, matchedUnchanged: 3 });
    assert.equal(summary.http.latencyMs.own?.p50, 10);
    assert.deepEqual(summary.sse.events, { ready: 2 });
    assert.equal(summary.sse.activeConnections.max, 2);
});
