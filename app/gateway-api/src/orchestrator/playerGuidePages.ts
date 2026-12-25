// 이 목록만 공개판 입력과 검색에 포함한다. 편집자용 문서는 전체판에 남긴다.
export const playerGuideSections = [
    [
        '처음 시작하기',
        [
            ['index', '첫 접속 안내'],
            ['general-and-city', '장수와 도시, 내정'],
            ['time-and-turns', '시간과 턴'],
        ],
    ],
    [
        '전쟁과 국가',
        [
            ['war-and-orders', '전쟁과 예턴 조합'],
            ['map-and-supply', '보급·정찰·땅따'],
            ['economy-and-diplomacy', '국가 재정과 외교'],
            ['nation-and-features', '국가 운영과 주요 기능'],
        ],
    ],
    [
        '찾아보기',
        [
            ['glossary', '용어 사전'],
            ['commands-and-timing', '커맨드와 실행 시기'],
            ['command-catalog.generated', '커맨드 전체 목록'],
            ['sources', '자료와 확인 범위'],
        ],
    ],
] as const;

export const playerGuidePages = playerGuideSections.flatMap(([, items]) => items.map(([name]) => name));
