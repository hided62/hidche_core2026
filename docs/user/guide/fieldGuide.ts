/** 브라우저에 공개하는 값만 정의한다. 게임 모듈과 원본 시나리오는 빌드 시점에만 읽는다. */
export interface GuideEntry {
    id: string;
    name: string;
    group: string;
    summary: string;
    facts: Record<string, string>;
    shelves: string[];
    tags: string[];
    map?: string;
    army?: string;
}

export interface GuideCollection {
    shelves: string[];
    entries: GuideEntry[];
}

export interface PracticeCity {
    id: number;
    name: string;
    region: string;
    level: string;
    x: number;
    y: number;
    links: number[];
    limits: { title: string; initial: number; maximum: number }[];
}

export interface PracticeMap {
    name: string;
    cities: PracticeCity[];
}

export interface RecruitmentExample {
    id: number;
    name: string;
    group: string;
    cost: number;
    attack: number;
    defence: number;
    tech: number;
    conditions: string[];
}

export interface PracticeData {
    stats: { min: number; max: number; total: number };
    personnel: RecruitmentExample[];
    technology: { level: number; cost: number; ability: number }[];
}
