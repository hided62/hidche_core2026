import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { estimateRecruitmentGold, recruitmentAmount } from '../src/components/command/recruitmentAmount.ts';

const capacity = { fullLeadership: 51, currentCrewTypeId: 1100, crew: 1850 };

void describe('징병·모병 수량 입력', () => {
    void it('같은 병종만 기존 병력을 100명 단위로 내려 빼고, 최소 1칸을 남긴다', () => {
        assert.equal(recruitmentAmount('fill', capacity, 1100), 33);
        assert.equal(recruitmentAmount('fill', capacity, 1200), 51);
        assert.equal(recruitmentAmount('fill', capacity), 51);
        assert.equal(recruitmentAmount('fill', { ...capacity, crew: 5200 }, 1100), 1);
    });
    void it('절반은 올림, 가득은 최대 통솔의 1.2배를 내림한다', () => {
        assert.equal(recruitmentAmount('half', capacity, 1100), 26);
        assert.equal(recruitmentAmount('full', capacity, 1100), 61);
        for (const preset of ['fill', 'half', 'full'] as const) {
            assert.equal(recruitmentAmount(preset, { ...capacity, fullLeadership: 0 }, 1100), 1);
        }
    });
    void it('모병은 표시 단가를 두 배로 계산한 뒤 총액을 올림한다', () => {
        assert.equal(estimateRecruitmentGold(3, 5.1, false), 16);
        assert.equal(estimateRecruitmentGold(3, 5.1, true), 31);
        assert.equal(estimateRecruitmentGold(0, 10, false), 0);
    });
});
