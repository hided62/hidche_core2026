import type { RecruitmentInfo } from './types';

export type RecruitmentCapacity = Pick<RecruitmentInfo, 'fullLeadership' | 'crew' | 'currentCrewTypeId'>;
export type RecruitmentPreset = 'half' | 'fill' | 'full';

// 입력 칸의 단위는 100명이다. 실행 시점의 모집 한도와 지출은 서버가 다시 판정한다.
export const recruitmentAmount = (
    preset: RecruitmentPreset,
    { fullLeadership, crew, currentCrewTypeId }: RecruitmentCapacity,
    crewTypeId?: number
): number => {
    if (preset === 'half') return Math.max(1, Math.ceil(fullLeadership * 0.5));
    if (preset === 'full') return Math.max(1, Math.floor(fullLeadership * 1.2));
    return Math.max(1, fullLeadership - (currentCrewTypeId === crewTypeId ? Math.floor(crew / 100) : 0));
};

export const estimateRecruitmentGold = (amount: number, baseCost: number, mercenary: boolean): number =>
    Math.ceil(amount * baseCost * (mercenary ? 2 : 1));
