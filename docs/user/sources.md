# 자료와 확인 범위

공백지 소형 기준으로 명령과 계산법을 설명했습니다. 다른 판은 [시나리오 비교](./scenarios.md)에서
지도와 병종, 추가 명령을 찾아볼 수 있습니다. 도감과 검색에는 가이드를 빌드한 시점의 게임 자료가 함께 들어갑니다.
[예턴](./time-and-turns.md#practice)이나 [모집](./recruitment.md#practice) 연습에는 예시 장수와 도시를 씁니다.

## 질문과 답변

[자주 묻는 질문](./faq.md)은 아래의 공개 문답에서 주제를 골라 현재 규칙에 맞춰 정리했습니다.

- [기존 FAQ](https://sam.hided.net/xe/faq)에는 엔장 기호, 징병 인구, 유니크 한도, 은퇴와 수비 순서에 관한 답변이 있습니다.
- [뉴비 질문받아요](https://sam.hided.net/xe/community/13635)에서는 초반 세율, 17~18%로 유지하는 이유와 남은 병력으로 재출병할 때의 판단을 다룹니다.
- [뉴비의 질문을 모아둡니다](https://sam.hided.net/xe/community/51784)에서 주민 선정과 정착 장려, 봉급, 장비, 병력 유지비와 유산에 관한 질문을 골랐습니다.

## 기수별 이야기와 공략

| 원문                                                                       | 읽을거리                                        |
| -------------------------------------------------------------------------- | ----------------------------------------------- |
| [숙련도를 올리는 방법](https://sam.hided.net/xe/community/9660)            | 모훈사, 양파, 징훈훈사사, 병종 저격과 준비 시간 |
| [모훈사·징훈훈사사 완료 뒤 사기 건의](https://sam.hided.net/xe/devel/1143) | 훈사에 몇 턴을 쓸지에 관한 의견                 |
| [2기 개인열전](https://sam.hided.net/xe/community/2846)                    | 점사와 턴 정렬, 준비 순서가 어긋난 사례         |
| [10기 충차전 국가열전](https://sam.hided.net/xe/community/15146)           | 세율 5%와 높은 지급률을 함께 쓴 사례            |
| [43기 국가열전](https://sam.hided.net/xe/community/25102)                  | 초반 확장과 보급 차단, 길목 수복                |
| [70기 전쟁 회고](https://sam.hided.net/xe/community/47834)                 | 모훈사출출, 양파, 발령, 전쟁 금지, 다굴         |
| [84기 유산채굴국 열전](https://sam.hided.net/xe/community/72721)           | 183년 땅따                                      |
| [89기 후기](https://sam.hided.net/xe/community/75894)                      | 최후 2국 약속과 길막, 역할 분담                 |
| [97기 장수열전](https://sam.hided.net/xe/community/78162)                  | 모출, 예턴, 기연, 발령, 삭턴                    |
| [99기 국가열전](https://sam.hided.net/xe/community/79329)                  | NPC 정책, 세율 담당, 외교, 의병과 수뇌          |
| [외교 옵션 건의](https://sam.hided.net/xe/devel/12712)                     | 최후 2국을 약속할 때 정할 내용                  |
| [물조 명성 관련 건의](https://sam.hided.net/xe/devel/2569)                 | 물자 조달을 쓰던 상황                           |
| [게임 질문과 답변](https://sam.hided.net/xe/devel/31537)                   | 환약 사용 횟수, 도시 장수 정렬과 턴 순서        |

<!-- handbook-only -->

## 현재 규칙을 확인한 위치

경로는 Core 저장소 기준입니다. 2026년 9월 29일에 조사한 게시판 자료에
2026년 12월 27일 공개 FAQ와 게시판 질문을 추가했습니다.

| 내용                                           | 확인 위치                                                                                                          |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| 모병·훈련·사기·이동·출병의 입력과 실행 조건    | `packages/logic/src/actions/turn/general/`, 생성 커맨드 목록                                                       |
| 출병 보호 기간                                 | `che_출병.ts`의 예약·실행 constraint, `packages/logic/src/constraints/misc.ts`                                     |
| 수도와 소유 도시 연결에 따른 보급·고립 손실    | `app/game-engine/src/turn/monthlyCitySupplyAction.ts`                                                              |
| 주둔·같은 국가 장수 위치·첩보에 따른 도시 정보 | `app/game-api/src/router/world/index.ts`의 `getCurrentCity`                                                        |
| 세율별 내정·민심·인구 비교                     | `app/game-engine/src/turn/monthlySemiAnnualAction.ts`                                                              |
| 세율에 비례하는 수입                           | `packages/logic/src/economy/nationIncome.ts`, `app/game-engine/src/turn/incomeHandler.ts`                          |
| 적용 세율 확정                                 | `app/game-engine/src/turn/nationTurnMonthlyHandler.ts`, `nationTaxRate.ts`                                         |
| 수비 설정의 표시와 선택지                      | `app/game-frontend/src/views/MyPageView.vue`                                                                       |
| 도감·시나리오·명령 비교와 항목별 검색          | `tools/docs/guide/`, `tools/docs/command-reference.mjs`, `tools/docs/guide-search.mjs`                             |
| 장수 능력치·명령 예약·병력 입력                | `app/game-frontend/src/utils/generalStats.ts`와 `components/command/`의 `commandQueue.ts`, `RecruitmentAmount.vue` |
| 수비 순서·병량 소모                            | `packages/logic/src/war/engine.ts`, `packages/logic/src/war/units/general.ts`                                      |
| 실제 메뉴와 접근 조건                          | `resources/navigation.json`과 `app/game-frontend/src/components/main/mainNavigation.ts`                            |

연초와 7월의 처리 순서는 `packages/logic/src/world/bootstrap.ts`에서, 도시 관직자의
소속·임지 판정은 `app/game-engine/src/turn/incomeHandler.ts`에서 확인합니다.
NPC 정책의 초깃값과 저장 조건은 같은 디렉터리의 `npcPolicyDefaults.ts`와 `npcPolicyMutation.ts`,
실제 행동 선택은 `ai/generalAi/`에 있습니다. 유산 적립은 `packages/logic/src/inheritance/pointCalculation.ts`,
지출은 `joinCreateGeneralService.ts`와 `inheritanceActionService.ts`에서 확인합니다.

메인의 삭턴·벌점은 `app/game-frontend/src/components/main/GeneralBasicCard.vue`,
`app/game-api/src/router/general/index.ts`, `services/generalAccess.ts`,
`app/game-engine/src/turn/reservedTurnHandler.ts`, `monthlyBoundaryPreHandler.ts`에서 확인합니다.
관직명은 `app/game-api/src/services/gameDisplayNames.ts`, 환약은
`packages/logic/src/items/che_치료_환약.ts`와 `triggers/generalTriggers/che_아이템치료.ts`가 기준입니다.

## 안내서를 고칠 때

공백지 소형의 설명과 다른 시나리오의 추가·제외 사항을 구분합니다. `pnpm docs:generate`로
자료를 다시 만든 다음 `pnpm docs:test`, `pnpm docs:typecheck`와 두 판의 빌드를 확인하세요.
시나리오의 짧은 소개는 `tools/docs/guide/scenario-notes.ts`, 명령 설명은 `command-notes.ts`에 있습니다.

새 용어는 원문에서 어떤 상황에 쓰였는지 보고, 뜻·행동·조건·손해를 함께 적습니다.
규칙 숫자는 현재 코드와 서버 설정을 확인하고, 경험담의 효율 배수나 오래된 운영
제안을 그대로 옮기지 않습니다. 화면 용어와 커뮤니티 약어가 다르면 양쪽을 연결합니다.

## 숙제 · 실제 메인 메뉴로 조작을 연습하는 도움말

장기 목표는 [메인 메뉴 사용법](./nation-and-features.md)에서 실제 게임의 Vue 컴포넌트로 메뉴를 열고,
항목을 선택하고, 결과를 확인할 수 있게 하는 것입니다. 첫 대상은 모바일 빠른 이동과 국가 메뉴입니다.

- [ ] `MainGlobalMenu`, `MainNationMenu`, `MainMobileBottomBar`의 표시와 이벤트를 게임 세션·라우터에서 분리합니다. 게임과 도움말이 같은 메뉴 정의와 컴포넌트를 사용합니다.
- [ ] 장수·직책·국가 상태를 예시 데이터로 바꿔 재야, 일반 장수, 수뇌가 열 수 있는 메뉴를 비교합니다. 예턴 입력, 임명, 세율 변경, NPC 정책 저장은 연습 화면 안에서만 처리합니다.
- [ ] 각 메뉴의 선택·취소·초기화와 읽기 전용 상태를 설명 옆에서 재현합니다. 컴포넌트를 불러오지 못해도 글로 조작을 따라갈 수 있게 유지합니다.
- [ ] 320px·390px·데스크톱에서 키보드와 터치로 확인하고 실제 로그인, 게임 API 요청, 외부 전송, 게임 설정 변경이 없음을 브라우저 테스트로 검증합니다.
