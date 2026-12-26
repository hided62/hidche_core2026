export const PERSONAL_STRATEGIES = ['attack', 'guard', 'domestic'] as const;
export type PersonalStrategy = (typeof PERSONAL_STRATEGIES)[number];

// 예약·보관함의 키는 유지하고 화면과 기록에서만 비책 이름으로 표시한다.
export const STRATEGY_LABEL = { attack: '맹공', guard: '응전', domestic: '독려' } as const satisfies Record<
    PersonalStrategy,
    string
>;
export const formatPersonalStrategyName = (key: PersonalStrategy): string => `비책 「${STRATEGY_LABEL[key]}」`;

export const ATTACK_TURNS = 5;
export const GUARD_TURNS = 3;

// 월 회복은 상한까지만 적용하고 맹공 환급으로 넘친 기력은 소비할 때까지 보존한다.
export const recoverStrategyEnergy = (energy: number, amount: number, capacity: number): number =>
    energy >= capacity ? energy : Math.min(capacity, energy + amount);
export const STRATEGY_DOMESTIC_ACTIONS = [
    'che_상업투자',
    'che_농지개간',
    'che_수비강화',
    'che_성벽보수',
    'che_치안강화',
    'che_주민선정',
    'che_정착장려',
    'che_기술연구',
];

export const isPersonalStrategy = (value: unknown): value is PersonalStrategy =>
    PERSONAL_STRATEGIES.some((key) => key === value);

// 자율행동을 선택한 뒤의 실제 명령에 적용한다. 예약할 때의 명령은 발동 조건이 아니다.
export const canActivatePersonalStrategy = (action: string, strategy: PersonalStrategy): boolean => {
    switch (strategy) {
        case 'attack':
        case 'guard':
            return action !== 'che_은퇴';
        case 'domestic':
            return STRATEGY_DOMESTIC_ACTIONS.includes(action);
    }
};
