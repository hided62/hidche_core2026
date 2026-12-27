import * as logic from '../../packages/logic/dist/index.js';
import { RandUtil, LiteHashDRBG } from '../../packages/common/dist/index.js';
import { CommandResolver } from '../../packages/logic/dist/src/actions/turn/general/che_징병.js';
import { domainContext, quoteRecruitment } from './economy.mjs';
import { makePayload, observe } from './design.mjs';
import { battleCases, surveyCatalog } from './survey-design.mjs';

export async function prepareSurvey(resource, axes, maxTechLevel, conditions = {}) {
    const unitSet = logic.parseUnitSetDefinition(resource);
    const { bundle, catalog } = await surveyCatalog(logic, unitSet, axes, maxTechLevel);
    catalog.wins = conditions.wins ?? 0;
    catalog.attackGoal = conditions.attackGoal ?? 'exchange';
    const pipeline = new logic.GeneralActionPipeline(bundle.general);
    const draft = new CommandResolver(bundle.general, {});
    const volunteer = new CommandResolver(bundle.general, {
        actionName: '모병',
        costOffset: 2,
        defaultTrain: 70,
        defaultAtmos: 70,
    });
    const units = logic.buildCrewTypeIndex(unitSet);
    const context = (general, nation, time) => ({ ...domainContext(general, nation, time), maxTechLevel });

    function payloadFor(choice, cell, seed) {
        const payload = makePayload(unitSet, { ...cell, ...choice, tech: catalog.fixedTech }, seed);
        payload.config.maxTechLevel = maxTechLevel;
        // 기술은 실험 대상국에만 적용한다. 수비 배치에서도 상대국은 같은 기준을 유지한다.
        if (choice.tech !== undefined)
            payload[cell.role === 'attack' ? 'attackerNation' : 'defenderNation'].tech = choice.tech;
        if (cell.wallet) {
            for (const [general, nation] of [
                [payload.attackerGeneral, payload.attackerNation],
                [payload.defenderGenerals[0], payload.defenderNation],
            ]) {
                const quote = quoteRecruitment(
                    draft,
                    context(general, nation, payload.time),
                    units.get(general.crewtype),
                    { gold: cell.wallet, rice: 5000, population: 20000 }
                );
                if (!quote.crew) throw new Error(`Empty recruitment: ${choice.key} ${cell.id}`);
                Object.assign(general, {
                    crew: quote.crew,
                    train: quote.train,
                    atmos: quote.atmos,
                    gold: cell.wallet - quote.gold,
                    rice: 5000 - quote.rice,
                });
            }
        }
        return payload;
    }

    function battle(choice, cell, seed) {
        const payload = payloadFor(choice, cell, seed);
        let result;
        logic.processBattleSimJob(payload, {
            onBattleResolved(outcome) {
                result = observe(outcome, payload, cell.role);
            },
        });
        if (!result) throw new Error(`Battle did not execute: ${choice.key} ${cell.id}`);
        if (cell.metric === 'enemyLoss') {
            // 수비선 전체의 시작 병력으로 나눈다. 성벽 피해와 공격자 손실은 이 목표에 넣지 않는다.
            const force = payload.defenderGenerals.reduce((sum, general) => sum + general.crew, 0);
            result.enemyLoss = result.fieldKills / force;
        }
        return result;
    }

    function probes(choice, seeds) {
        const results = [];
        const add = (need, id, value, direction = 'max') =>
            results.push({
                need,
                id: `${need}/${id}`,
                direction,
                margin: 0,
                values: Array.isArray(value) ? value : [value],
            });
        const [foot] = catalog.representatives;
        const setup = (unit = foot) => {
            const payload = payloadFor(
                choice,
                { unit, opponent: foot, build: 'martial', mode: 'field', role: 'attack' },
                'probe'
            );
            return context(payload.attackerGeneral, payload.attackerNation, payload.time);
        };
        const ctx = setup();
        const domestic = (action, kind) => pipeline.onCalcDomestic(ctx, action, kind, kind === 'success' ? 0.2 : 100);
        for (const action of ['농업', '상업', '기술', '수비', '성벽', '치안', '인구', '민심']) {
            for (const kind of ['score', 'cost', 'success'])
                add('development', `${action}/${kind}`, domestic(action, kind), kind === 'cost' ? 'min' : 'max');
        }
        add('strategy', '계략/성공', domestic('계략', 'success'));
        add('strategy', '계략/공격', pipeline.onCalcStat(ctx, 'sabotageAttack', 0));
        add('strategy', '계략/방어', pipeline.onCalcStat(ctx, 'sabotageDefence', 0));
        for (const kind of ['delay', 'globalDelay'])
            add('strategy', `의병모집/${kind}`, pipeline.onCalcStrategic(ctx, '의병모집', kind, 24), 'min');
        for (const kind of ['gold', 'rice', 'pop']) add('income', kind, pipeline.onCalcNationalIncome(ctx, kind, 1000));
        add('income', 'populationLoss', pipeline.onCalcNationalIncome(ctx, 'pop', -1000));
        for (const kind of ['score', 'success']) add('income', `조달/${kind}`, domestic('조달', kind));
        for (const stat of ['leadership', 'intelligence', 'strength', 'experience', 'dedication', 'addDex'])
            add('growth', stat, pipeline.onCalcStat(ctx, stat, 100));
        add('growth', '단련', domestic('단련', 'success'));

        // 동일 인원 비용과 충원 상한을 분리한다. 값이 싼 병종의 총 손실을 할인으로 오인하지 않는다.
        for (const unitId of choice.unit ? [choice.unit] : catalog.representatives) {
            const unit = units.get(unitId);
            const recruit = setup(unitId);
            for (const [name, resolver] of [
                ['징병', draft],
                ['모병', volunteer],
            ]) {
                const prefix = `${name}/${choice.unit ? 'candidate' : unitId}`;
                const cost = resolver.getCost(recruit, unitId, 5000, unit);
                if (cost.applied !== 5000) throw new Error('Fixed cost must represent 5000 troops');
                add('recruit', prefix + '/gold', cost.gold, 'min');
                add('recruit', prefix + '/population', resolver.getRecruitPopulation(recruit, cost.applied), 'min');
                add('recruit', prefix + '/train', resolver.getTrain(recruit, unit));
                add('recruit', prefix + '/atmos', resolver.getAtmos(recruit, unit));
                add('recruit', prefix + '/capacity', resolver.resolveFullLeadership(recruit) * 100);
            }
        }

        // 턴 전 부상 회복과 판매는 서로 다른 스냅샷에서 관측한다.
        const healing = seeds.map((seed) => {
            const turn = setup();
            turn.rng = new RandUtil(LiteHashDRBG.build(seed));
            turn.general.injury = 30;
            const patients = [
                turn.general,
                { ...structuredClone(turn.general), id: 2 },
                { ...structuredClone(turn.general), id: 3, nationId: 2 },
            ];
            turn.worldView = { listGenerals: () => patients };
            pipeline.getPreTurnExecuteTriggerList(turn).fire(logic.createGeneralTriggerContext(turn), {});
            return patients.map((p) => Number(p.injury === 0));
        });
        for (const [index, kind] of ['self', 'ally', 'enemy'].entries())
            add(
                'care',
                kind,
                healing.map((row) => row[index]),
                kind === 'enemy' ? 'min' : 'max'
            );
        if (choice.slot) {
            ctx.rng = new RandUtil(LiteHashDRBG.build(seeds[0]));
            const wealth = () => ctx.general.gold + ctx.general.rice + ctx.nation.gold + ctx.nation.rice;
            const before = wealth();
            pipeline.dispatch(
                ctx,
                logic.createGeneralActionEvent('item.sold', { itemKey: choice.key, slot: choice.slot })
            );
            add('income', 'saleBonus', wealth() - before);
        } else add('income', 'saleBonus', 0);
        return results;
    }
    return { catalog, payloadFor, battle, probes };
}

// 같은 대진·표본 번호의 모든 후보는 공통 난수로 시작한다. 후보별 발동에 따라 소비 순서는 달라진다.
export function measureGroup(engine, group, seed, samples) {
    const cases = new Map();
    const seeds = (id) => Array.from({ length: samples }, (_, index) => JSON.stringify([seed, id, index]));
    function record(key, { values, ...spec }) {
        if (!cases.has(spec.id)) cases.set(spec.id, { ...spec, values: {} });
        const row = cases.get(spec.id);
        if (Object.hasOwn(row.values, key) || !values.every(Number.isFinite))
            throw new Error(`Invalid observations: ${group.id}/${spec.id}/${key}`);
        row.values[key] = values;
    }
    for (const choice of group.choices)
        for (const probe of engine.probes(choice, seeds('care'))) record(choice.key, probe);
    for (const cell of battleCases(engine.catalog, group.axis)) {
        const common = seeds(cell.id);
        for (const choice of group.choices) {
            const values = common.map((s) => engine.battle(choice, cell, s));
            record(choice.key, {
                id: cell.id,
                need: cell.need,
                direction: cell.direction,
                margin: cell.margin,
                values: values.map((row) => row[cell.metric]),
            });
        }
    }
    return [...cases.values()];
}
