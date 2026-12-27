// 이 목록만 공개판 입력과 검색에 포함한다. 편집자용 문서는 전체판에 남긴다.
export const playerGuideSections = [
    [
        '공백지 소형으로 시작',
        [
            ['index', '첫 접속 안내'],
            ['faq', '자주 묻는 질문'],
            ['nation-and-features', '메인 메뉴 사용법'],
            ['first-session', '장수 만들기와 첫 예턴'],
            ['time-and-turns', '시간과 턴'],
            ['general-and-city', '장수와 도시, 내정'],
            ['growth-and-inheritance', '성장·계승·빙의'],
        ],
    ],
    [
        '전쟁과 국가',
        [
            ['recruitment', '징병·모병과 훈련'],
            ['war-and-orders', '전쟁과 예턴 조합'],
            ['battle-report', '전투 기록 읽기'],
            ['map-and-supply', '지도·보급·정찰'],
            ['income-and-technology', '수입·지급과 기술'],
            ['economy-and-diplomacy', '국가 재정과 외교'],
            ['npc-policy', '엔장과 NPC 정책'],
        ],
    ],
    [
        '시나리오와 도감',
        [
            ['scenarios', '시나리오 비교'],
            ['personalities', '장수 성격'],
            ['traits', '내정·전투 특기'],
            ['national-traits', '국가 성향'],
            ['equipment', '장비와 도구'],
            ['troops', '병종과 모집 조건'],
        ],
    ],
    [
        '찾아보기',
        [
            ['commands-and-timing', '커맨드와 실행 시기'],
            ['command-catalog.generated', '커맨드 전체 목록'],
            ['glossary', '용어 사전'],
            ['sources', '자료와 확인 범위'],
        ],
    ],
] as const;

export const playerGuidePages = playerGuideSections.flatMap(([, items]) => items.map(([name]) => name));

// 이전에 게시한 도움말로 복귀하거나 해당 커밋을 다시 빌드할 수 있도록 종전의 정확한 집합을 유지한다.
export const originalPlayerGuidePages = [
    'index',
    'general-and-city',
    'time-and-turns',
    'war-and-orders',
    'map-and-supply',
    'economy-and-diplomacy',
    'nation-and-features',
    'glossary',
    'commands-and-timing',
    'command-catalog.generated',
    'sources',
] as const;

// 과거 판은 현재 목차에서 빼기로 계산하지 않는다. 새 문서가 생겨도 이미 게시한 목록은 고정한다.
export const previousPlayerGuidePages = [
    ...originalPlayerGuidePages,
    'first-session',
    'growth-and-inheritance',
    'recruitment',
    'battle-report',
    'income-and-technology',
    'scenarios',
    'personalities',
    'traits',
    'national-traits',
    'equipment',
    'troops',
] as const;
