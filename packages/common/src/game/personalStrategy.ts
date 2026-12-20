export const PERSONAL_STRATEGIES = ['attack', 'guard', 'domestic'] as const;
export type PersonalStrategy = (typeof PERSONAL_STRATEGIES)[number];

export const STRATEGY_LABEL = { attack: '공격', guard: '수비', domestic: '내정' } as const;
export const GUARD_TURNS = 3;
export const STRATEGY_DOMESTIC_ACTIONS = [
    'che_상업투자',
    'che_농지개간',
    'che_수비강화',
    'che_성벽보수',
    'che_치안강화',
];

export const isPersonalStrategy = (value: unknown): value is PersonalStrategy =>
    PERSONAL_STRATEGIES.some((key) => key === value);

export const canPairPersonalStrategy = (action: string, strategy: PersonalStrategy): boolean => {
    switch (strategy) {
        case 'attack':
            return action === 'che_출병';
        case 'guard':
            return action !== 'che_은퇴';
        case 'domestic':
            return STRATEGY_DOMESTIC_ACTIONS.includes(action);
    }
};
