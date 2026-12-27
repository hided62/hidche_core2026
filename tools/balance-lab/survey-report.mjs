const needs = {
    attack: '공격',
    defend: '수비',
    siege: '공성',
    mobilize: '징병 직후',
    attrition: '결원·대응',
    development: '내정',
    strategy: '계략·전략',
    income: '경제',
    growth: '성장·능력',
    recruit: '모집',
    care: '치료',
};
const pct = (n) => (n === null ? '—' : (100 * n).toFixed(2) + '%');
const delta = (now, before) => (before == null || now === null ? '—' : ((now - before) * 100).toFixed(2));
const show = (name) => name.replaceAll('|', '\\|').replaceAll('\n', ' ');
const num = (value) => Number(value.toFixed(4)).toString();

export function renderReport({ catalog, groups, config, run, baseline }) {
    const attackGoals = {
        exchange: '야전 교환차',
        loss: '수비 장수 1명의 병력 손실률',
        'line-loss': '수비 장수 3명의 합산 병력 손실률',
    };
    const lines = [
        '# 어떤 조건에서 강한가',
        '',
        `병종표 ${catalog.unitSet} · 기준 기술 ${catalog.fixedTech} · 전투 조건당 ${run.samples}개 seed · 총 ${run.battles.toLocaleString('en-US')}회 · \`${run.commit}\``,
        '',
        `대상 장수 ${catalog.wins ?? 0}승 · 공격 목표 ${attackGoals[catalog.attackGoal ?? 'exchange']}`,
        '',
        '비중은 **구별 가능한 과제에서 최선에 가까운 몫**이다. 실제 선택률이나 승률을 추정하지 않는다.',
        '목적별 비중을 먼저 정하고 그 안에서 과제별 가중치를 적용한다. 공동 우위는 균등 분배한다.',
        '모두 비슷하거나 대조보다 개선이 없는 과제는 분배에서 뺀다. 배분할 과제가 없으면 — 로 남긴다.',
        '균등 거리(총변동거리)는 균등 배분에 맞추기 위해 옮겨야 하는 몫이다. 0에 가까울수록 고르게 분포한다.',
        '단독·공동은 배분받은 과제 수다. 반분은 짝수·홀수 표본으로 따로 계산한 비중으로, 두 값이 크게 다르면 추가 표본으로 확인한다.',
        '기술과 가격이 다른 장비는 성장·비용 단계다. 균등한 비중을 목표로 삼기 전에 비용과 획득 조건을 확인한다.',
        '',
        `가중치 \`${JSON.stringify(config)}\` (생략 시 목적·과제별 1, 기본 허용폭 적용)`,
        '',
    ];
    if (baseline)
        lines.push(
            `비교 기준 \`${baseline.commit}\`. 변화량은 같은 가중치로 계산한 현재 비중에서 이전 비중을 뺀 %p다.`,
            ''
        );
    lines.push(
        '| 비교군 | 몫이 있는 후보 | 배분 과제 | 차이 미미 | 대조 개선 없음 | 제외 | 균등 거리 |',
        '| --- | ---: | ---: | ---: | ---: | ---: | ---: |'
    );
    for (const g of groups) {
        const n = g.counts;
        lines.push(
            `| ${g.title} | ${g.covered}/${g.choices.length} | ${n.allocated ?? 0} | ${n.flat ?? 0} | ${n['no-gain'] ?? 0} | ${n.disabled ?? 0} | ${pct(g.distance)} |`
        );
    }
    for (const [index, g] of groups.entries()) {
        const catalogGroup = catalog.groups[index];
        const names = Object.fromEntries(catalogGroup.choices.map((c) => [c.key, show(c.name)]));
        const active = Object.keys(needs).filter((need) => g.cases.some((c) => c.need === need && c.allocation > 0));
        const references = catalogGroup.choices.filter((c) => c.control || c.hidden).map((c) => names[c.key]);
        lines.push(
            '',
            `## ${g.title}`,
            '',
            `후보당 균등 몫 ${pct(g.uniform)}.${references.length ? ' 배분에서 제외한 관측값은 ' + references.join(', ') + '.' : ''}`,
            '',
            `| 후보 | 비중 | ${baseline ? '변화(%p) | ' : ''}반분 | 단독 / 공동 | 대조 대비 개선 / 악화 | 가장 큰 기여 과제 | 우위 후보 수 |`,
            `| --- | ---: | ${baseline ? '---: | ' : ''}--- | ---: | ---: | --- | ---: |`
        );
        const sorted = g.choices.toSorted((a, b) => b.share - a.share);
        for (const c of sorted)
            lines.push(
                `| ${names[c.key]} | ${pct(c.share)} | ${baseline ? delta(c.share, c.previousShare) + ' | ' : ''}${c.halfShares.map(pct).join(' / ')} | ${c.sole} / ${c.shared} | ${c.improved === undefined ? '—' : c.improved + ' / ' + c.worsened} | ${c.strongest ?? '—'} | ${c.dominatedBy.length} |`
            );
        if (g.identical.length) {
            lines.push('', '활성 과제의 평균이 모두 같은 후보 묶음은 다음과 같다.', '');
            for (const keys of g.identical) lines.push('- ' + keys.map((key) => names[key]).join(', '));
        }
        if (active.length) {
            lines.push(
                '',
                '각 열은 해당 목적만 놓고 나눈 몫이다.',
                '',
                '| 후보 | ' + active.map((n) => needs[n]).join(' | ') + ' |',
                '| --- | ' + active.map(() => '---:').join(' | ') + ' |'
            );
            const mass = active.map((n) => g.cases.filter((c) => c.need === n).reduce((s, c) => s + c.allocation, 0));
            for (const c of sorted)
                lines.push(
                    `| ${names[c.key]} | ` +
                        active.map((n, i) => (c.byNeed[n] ? pct(c.byNeed[n] / mass[i]) : '·')).join(' | ') +
                        ' |'
                );
        }
        if (g.availability.length) {
            const label = g.id === 'unit' ? '병종 요구 기술 상한' : '구매 예산';
            lines.push(
                '',
                '가격 또는 요구 기술만으로 후보를 좁혔다. 전투 기술과 다른 조건은 고정했다.',
                '',
                `| ${label} | 후보 수 | 비중 상위 3개 | `,
                '| ---: | ---: | --- |'
            );
            for (const { limit, shares } of g.availability) {
                const best = Object.entries(shares)
                    .filter(([, share]) => share > 0)
                    .sort((a, b) => b[1] - a[1])
                    .slice(0, 3);
                lines.push(
                    `| ${limit} | ${Object.keys(shares).length} | ${best.map(([key, n]) => names[key] + ' ' + pct(n)).join(', ') || '—'} |`
                );
            }
        }
        if (g.id === 'tech') {
            lines.push(
                '',
                '같은 연도·병종·상대 기술에서 대상 기술만 올렸을 때의 변화다. 병종 수는 기술 조건만 검사한다.',
                '',
                '| 단계 | 공방 가산 | 비용 배율 | 기술 충족 병종 | 보병 5천 징병 금 | 직전 단계 대비 공격 지표 변화(%p) |',
                '| --- | ---: | ---: | ---: | ---: | ---: |'
            );
            const attack = g.cases.filter((c) => c.need === 'attack');
            const gold = g.cases.find((c) => c.id === `recruit/징병/${catalog.representatives[0]}/gold`);
            let previous = null;
            for (const c of catalogGroup.choices) {
                const exchange = attack.reduce((sum, r) => sum + r.means[c.key], 0) / attack.length;
                lines.push(
                    `| ${c.name} | ${c.ability} | ${num(c.costFactor)} | ${c.meetsTech.length} | ${gold.means[c.key]} | ${delta(exchange, previous)} |`
                );
                previous = exchange;
            }
        }
    }
    lines.push(
        '',
        '우위 후보 수는 이 후보를 지배하는 다른 선택지 수다. 지배는 활성 과제 전체에서 한 번도 밀리지 않고 하나 이상에서 허용폭을 넘어선 경우다. 표본 평균 기준이며 유의성 판정은 아니다.',
        '대조와 개별 과제의 평균, 승자, 배분, 지배 관계는 report.json에 기록한다. 관측하지 못한 효과나 획득 제약도 함께 검토한다.',
        ''
    );
    return lines.join('\n');
}
