---
title: 커맨드 전체 목록
pageClass: command-catalog
---

<!-- 이 파일은 tools/docs/generate-command-reference.mjs가 생성합니다. 직접 수정하지 말아 주세요. -->

# 커맨드 전체 목록

**【공백지】 소형** 기준 · [장수 명령](#general) · [국가 명령](#nation) · [시나리오별 차이](#special)

이름을 누르면 명령의 용도와 조건을 볼 수 있습니다. 괄호는 완료에 필요한 턴 수이며, 표시가 없으면 1턴입니다.
[실행 조건](./commands-and-timing.md)은 신분과 자원, 시기에 따라 달라집니다.

## 장수 커맨드 · 46개 {#general}

쌀 수입을 늘리려면 **내정 → 농지 개간**, 병사를 모으려면 **군사 → 모병**을 고릅니다.
다른 도시로 가는 **이동**은 인사에 있습니다.

| 분류 | 입력 없음                                                                                                                                                                                                                                                                                                                                                                                                                                                      | 대상·수량 등 입력                                                                                                                                                                                                                                               |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 개인 | [휴식](./commands-and-timing.md#general-휴식), [요양](./commands-and-timing.md#general-요양), [단련](./commands-and-timing.md#general-단련), [견문](./commands-and-timing.md#general-견문), [은퇴(2턴)](./commands-and-timing.md#general-은퇴), [내정 특기 초기화(2턴)](./commands-and-timing.md#general-내정특기초기화), [전투 특기 초기화(2턴)](./commands-and-timing.md#general-전투특기초기화)                                                             | [숙련전환](./commands-and-timing.md#general-숙련전환), [장비매매](./commands-and-timing.md#general-장비매매), [군량매매](./commands-and-timing.md#general-군량매매)                                                                                             |
| 내정 | [농지 개간](./commands-and-timing.md#general-농지개간), [상업 투자](./commands-and-timing.md#general-상업투자), [기술 연구](./commands-and-timing.md#general-기술연구), [수비 강화](./commands-and-timing.md#general-수비강화), [성벽 보수](./commands-and-timing.md#general-성벽보수), [치안 강화](./commands-and-timing.md#general-치안강화), [정착 장려](./commands-and-timing.md#general-정착장려), [주민 선정](./commands-and-timing.md#general-주민선정) | —                                                                                                                                                                                                                                                               |
| 군사 | [훈련](./commands-and-timing.md#general-훈련), [사기진작](./commands-and-timing.md#general-사기진작), [집합](./commands-and-timing.md#general-집합), [소집해제](./commands-and-timing.md#general-소집해제)                                                                                                                                                                                                                                                     | [징병](./commands-and-timing.md#general-징병), [모병](./commands-and-timing.md#general-모병), [출병](./commands-and-timing.md#general-출병), [첩보](./commands-and-timing.md#general-첩보)                                                                      |
| 인사 | [인재탐색](./commands-and-timing.md#general-인재탐색), [귀환](./commands-and-timing.md#general-귀환), [무작위 국가로 임관](./commands-and-timing.md#general-무작위국가로임관)                                                                                                                                                                                                                                                                                  | [이동](./commands-and-timing.md#general-이동), [강행](./commands-and-timing.md#general-강행), [등용](./commands-and-timing.md#general-등용), [임관](./commands-and-timing.md#general-임관), [장수를 따라 임관](./commands-and-timing.md#general-장수를따라임관) |
| 계략 | —                                                                                                                                                                                                                                                                                                                                                                                                                                                              | [선동](./commands-and-timing.md#general-선동), [탈취](./commands-and-timing.md#general-탈취), [파괴](./commands-and-timing.md#general-파괴), [화계](./commands-and-timing.md#general-화계)                                                                      |
| 국가 | [물자조달](./commands-and-timing.md#general-물자조달), [하야](./commands-and-timing.md#general-하야), [거병](./commands-and-timing.md#general-거병), [해산](./commands-and-timing.md#general-해산)                                                                                                                                                                                                                                                             | [증여](./commands-and-timing.md#general-증여), [헌납](./commands-and-timing.md#general-헌납), [건국](./commands-and-timing.md#general-건국), [선양](./commands-and-timing.md#general-선양)                                                                      |

## 국가 커맨드 · 24개 {#nation}

국가 예턴은 직책과 권한에 따라 사용할 수 있습니다. 소속 장수에게 금이나 쌀을 보내려면
**인사 → 포상**, 다른 국가에 보내려면 **외교 → 원조**를 고릅니다.

| 분류 | 입력 없음                                                                                                            | 대상·수량 등 입력                                                                                                                                                                                                                                                                                                         |
| ---- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 휴식 | [휴식](./commands-and-timing.md#nation-휴식)                                                                         | —                                                                                                                                                                                                                                                                                                                         |
| 인사 | —                                                                                                                    | [발령](./commands-and-timing.md#nation-발령), [포상](./commands-and-timing.md#nation-포상), [몰수](./commands-and-timing.md#nation-몰수), [부대 탈퇴 지시](./commands-and-timing.md#nation-부대탈퇴지시)                                                                                                                  |
| 외교 | —                                                                                                                    | [원조](./commands-and-timing.md#nation-원조), [불가침 제의](./commands-and-timing.md#nation-불가침제의), [선전포고](./commands-and-timing.md#nation-선전포고), [종전 제의](./commands-and-timing.md#nation-종전제의), [불가침 파기 제의](./commands-and-timing.md#nation-불가침파기제의)                                  |
| 특수 | [증축(6턴)](./commands-and-timing.md#nation-증축), [감축(6턴)](./commands-and-timing.md#nation-감축)                 | [초토화(3턴)](./commands-and-timing.md#nation-초토화), [천도(1+거리×2턴)](./commands-and-timing.md#nation-천도)                                                                                                                                                                                                           |
| 전략 | [필사즉생(3턴)](./commands-and-timing.md#nation-필사즉생), [의병모집(3턴)](./commands-and-timing.md#nation-의병모집) | [백성동원](./commands-and-timing.md#nation-백성동원), [수몰(3턴)](./commands-and-timing.md#nation-수몰), [허보(2턴)](./commands-and-timing.md#nation-허보), [이호경식](./commands-and-timing.md#nation-이호경식), [급습](./commands-and-timing.md#nation-급습), [피장파장(2턴)](./commands-and-timing.md#nation-피장파장) |
| 기타 | —                                                                                                                    | [국기변경](./commands-and-timing.md#nation-국기변경), [국호변경](./commands-and-timing.md#nation-국호변경)                                                                                                                                                                                                                |

## 시나리오별 차이 {#special}

**무작위 세계·거울세계·대리전**에서는 임관할 국가나 따라갈 장수를 지정할 수 없습니다.
**무작위 국가로 임관**은 남고 **등용**과 **부대 탈퇴 지시**는 빠집니다.
장수의 **물자조달**은 국가에서 내정으로 옮겨집니다.

### 무작위 세계

- 장수의 [무작위 도시 건국](./commands-and-timing.md#general-무작위도시건국)이 일반 건국을 대신합니다. 건국할 도시는 조건에 맞는 후보 중에서 정해집니다.
- 국가의 [무작위 수도 이전(2턴)](./commands-and-timing.md#nation-무작위수도이전)은 남은 횟수가 있을 때 공백지 중 한 곳으로 수도를 옮깁니다. 기존 **천도**도 있습니다.

### 거울세계

- 장수의 [맹훈련](./commands-and-timing.md#general-맹훈련)은 훈련과 사기를 함께 올립니다. [건국](./commands-and-timing.md#general-건국-거울세계)은 이름이 같지만 현재 도시가 공백지인지 확인합니다.
- 국가의 [인구이동](./commands-and-timing.md#nation-인구이동)은 보급이 이어진 인접 아군 도시로 주민을 옮깁니다. **증축·감축**은 목록에서 빠집니다.

### 다병종의 국가 연구 {#research}

다병종의 국가 명령에는 **병종 연구**가 있습니다. 장수의 내정 명령인 **기술 연구**와 구분하세요.
같은 연구를 완료 턴까지 연속으로 진행해야 합니다.

- **12턴 연속** · [대검병 연구](./commands-and-timing.md#nation-대검병연구), [화시병 연구](./commands-and-timing.md#nation-화시병연구), [산저병 연구](./commands-and-timing.md#nation-산저병연구), [음귀병 연구](./commands-and-timing.md#nation-음귀병연구)
- **24턴 연속** · [극병 연구](./commands-and-timing.md#nation-극병연구), [원융노병 연구](./commands-and-timing.md#nation-원융노병연구), [무희 연구](./commands-and-timing.md#nation-무희연구), [상병 연구](./commands-and-timing.md#nation-상병연구), [화륜차 연구](./commands-and-timing.md#nation-화륜차연구)

### 대리전

장수 명령에서 **거병·건국·선양·해산**이 빠집니다.
국가 명령에서도 선전포고·종전 제의 등 외교 항목을 사용할 수 없습니다.

## 기본 예턴 밖의 행동 {#other}

**등용 수락**은 받은 등용장에서, **접경 귀환**은 내 정보 화면에서 진행합니다.
훈련을 이어 가는 **전투태세**와 군주 자리를 노리는 **모반시도**는 별도 설정이 있어야 예턴에 표시됩니다.

## 개발자용 명령 등록부

시나리오 설정과 관계없이 등록된 동작을 모두 담았습니다. 아래 정의 분류는 실제 메뉴와 다를 수 있습니다.
기본 목록은 `resources/turn-commands/default.json`과 시나리오 설정, 분류는
`app/game-api/src/turns/commandTable.ts`를 따릅니다.
`packages/logic/src/actions/turn/` 아래 명령을 수정한 뒤 `pnpm docs:generate`로 갱신하세요.

::: details 장수 커맨드 등록부 · 55개

| 내부 키              | 화면 이름          | 정의 분류 | 입력 | 소요 턴 표시 |
| -------------------- | ------------------ | --------- | ---- | ------------ |
| `che_거병`           | 거병               | 전략      | 없음 | 1턴          |
| `che_임관`           | 임관               | 전략      | 필요 | 1턴          |
| `che_랜덤임관`       | 무작위 국가로 임관 | 전략      | 없음 | 1턴          |
| `che_귀환`           | 귀환               | 군사      | 없음 | 1턴          |
| `che_등용수락`       | 등용수락           | 인사      | 필요 | 1턴          |
| `che_장수대상임관`   | 장수를 따라 임관   | 인사      | 필요 | 1턴          |
| `che_건국`           | 건국               | 전략      | 필요 | 1턴          |
| `cr_건국`            | 건국               | 국가      | 필요 | 1턴          |
| `che_무작위건국`     | 무작위 도시 건국   | 국가      | 필요 | 1턴          |
| `che_훈련`           | 훈련               | 군사      | 없음 | 1턴          |
| `cr_맹훈련`          | 맹훈련             | 군사      | 없음 | 1턴          |
| `che_전투태세`       | 전투태세           | 군사      | 없음 | 4턴          |
| `che_단련`           | 단련               | 군사      | 없음 | 1턴          |
| `che_숙련전환`       | 숙련전환           | 군사      | 필요 | 1턴          |
| `che_사기진작`       | 사기진작           | 군사      | 없음 | 1턴          |
| `che_요양`           | 요양               | 개인      | 없음 | 1턴          |
| `che_견문`           | 견문               | 개인      | 없음 | 1턴          |
| `che_장비매매`       | 장비매매           | 개인      | 필요 | 1턴          |
| `che_내정특기초기화` | 내정 특기 초기화   | 개인      | 없음 | 2턴          |
| `che_전투특기초기화` | 전투 특기 초기화   | 개인      | 없음 | 2턴          |
| `che_출병`           | 출병               | 군사      | 필요 | 1턴          |
| `che_주민선정`       | 주민 선정          | 내정      | 없음 | 1턴          |
| `che_정착장려`       | 정착 장려          | 내정      | 없음 | 1턴          |
| `che_농지개간`       | 농지 개간          | 내정      | 없음 | 1턴          |
| `che_상업투자`       | 상업 투자          | 내정      | 없음 | 1턴          |
| `che_기술연구`       | 기술 연구          | 내정      | 없음 | 1턴          |
| `che_치안강화`       | 치안 강화          | 내정      | 없음 | 1턴          |
| `che_수비강화`       | 수비 강화          | 내정      | 없음 | 1턴          |
| `che_성벽보수`       | 성벽 보수          | 내정      | 없음 | 1턴          |
| `che_화계`           | 화계               | 계략      | 필요 | 1턴          |
| `che_집합`           | 집합               | 군사      | 없음 | 1턴          |
| `che_인재탐색`       | 인재탐색           | 인사      | 없음 | 1턴          |
| `che_징병`           | 징병               | 내정      | 필요 | 1턴          |
| `che_모병`           | 모병               | 군사      | 필요 | 1턴          |
| `che_소집해제`       | 소집해제           | 군사      | 없음 | 1턴          |
| `che_군량매매`       | 군량매매           | 개인      | 필요 | 1턴          |
| `che_물자조달`       | 물자조달           | 내정      | 없음 | 1턴          |
| `che_헌납`           | 헌납               | 내정      | 필요 | 1턴          |
| `che_이동`           | 이동               | 군사      | 필요 | 1턴          |
| `che_접경귀환`       | 접경귀환           | 인사      | 없음 | 1턴          |
| `che_방랑`           | 방랑               | 군사      | 없음 | 1턴          |
| `che_하야`           | 하야               | 인사      | 없음 | 1턴          |
| `che_은퇴`           | 은퇴               | 개인      | 없음 | 2턴          |
| `che_선양`           | 선양               | 국가      | 필요 | 1턴          |
| `che_모반시도`       | 모반시도           | 국가      | 없음 | 1턴          |
| `che_증여`           | 증여               | 국가      | 필요 | 1턴          |
| `che_해산`           | 해산               | 국가      | 없음 | 1턴          |
| `che_등용`           | 등용               | 인사      | 필요 | 1턴          |
| `che_첩보`           | 첩보               | 군사      | 필요 | 1턴          |
| `che_파괴`           | 파괴               | 계략      | 필요 | 1턴          |
| `che_선동`           | 선동               | 계략      | 필요 | 1턴          |
| `che_탈취`           | 탈취               | 계략      | 필요 | 1턴          |
| `che_NPC능동`        | NPC능동            | 특수      | 필요 | 1턴          |
| `che_강행`           | 강행               | 군사      | 필요 | 1턴          |
| `휴식`               | 휴식               | 개인      | 없음 | 1턴          |

:::

::: details 국가 커맨드 등록부 · 35개

| 내부 키              | 화면 이름        | 정의 분류 | 입력 | 소요 턴 표시 |
| -------------------- | ---------------- | --------- | ---- | ------------ |
| `휴식`               | 휴식             | 휴식      | 없음 | 1턴          |
| `che_포상`           | 포상             | 인사      | 필요 | 1턴          |
| `che_부대탈퇴지시`   | 부대 탈퇴 지시   | 인사      | 필요 | 1턴          |
| `che_발령`           | 발령             | 인사      | 필요 | 1턴          |
| `che_선전포고`       | 선전포고         | 외교      | 필요 | 1턴          |
| `che_종전제의`       | 종전 제의        | 외교      | 필요 | 1턴          |
| `che_불가침제의`     | 불가침 제의      | 외교      | 필요 | 1턴          |
| `che_불가침파기제의` | 불가침 파기 제의 | 외교      | 필요 | 1턴          |
| `che_의병모집`       | 의병모집         | 전략      | 없음 | 3턴          |
| `che_허보`           | 허보             | 전략      | 필요 | 2턴          |
| `che_필사즉생`       | 필사즉생         | 전략      | 없음 | 3턴          |
| `che_백성동원`       | 백성동원         | 전략      | 필요 | 1턴          |
| `che_이호경식`       | 이호경식         | 외교      | 필요 | 1턴          |
| `che_수몰`           | 수몰             | 전략      | 필요 | 3턴          |
| `che_급습`           | 급습             | 외교      | 필요 | 1턴          |
| `che_피장파장`       | 피장파장         | 전략      | 필요 | 2턴          |
| `che_초토화`         | 초토화           | 특수      | 필요 | 3턴          |
| `che_천도`           | 천도             | 국가      | 필요 | 1+거리×2턴   |
| `che_국호변경`       | 국호변경         | 국가      | 필요 | 1턴          |
| `che_무작위수도이전` | 무작위 수도 이전 | 국가      | 없음 | 2턴          |
| `che_국기변경`       | 국기변경         | 국가      | 필요 | 1턴          |
| `che_증축`           | 증축             | 국가      | 없음 | 6턴          |
| `che_감축`           | 감축             | 국가      | 없음 | 6턴          |
| `cr_인구이동`        | 인구이동         | 특수      | 필요 | 1턴          |
| `che_몰수`           | 몰수             | 인사      | 필요 | 1턴          |
| `che_물자원조`       | 원조             | 외교      | 필요 | 1턴          |
| `event_원융노병연구` | 원융노병 연구    | 특수      | 없음 | 24턴         |
| `event_화시병연구`   | 화시병 연구      | 특수      | 없음 | 12턴         |
| `event_음귀병연구`   | 음귀병 연구      | 특수      | 없음 | 12턴         |
| `event_대검병연구`   | 대검병 연구      | 특수      | 없음 | 12턴         |
| `event_화륜차연구`   | 화륜차 연구      | 특수      | 없음 | 24턴         |
| `event_산저병연구`   | 산저병 연구      | 특수      | 없음 | 12턴         |
| `event_극병연구`     | 극병 연구        | 특수      | 없음 | 24턴         |
| `event_상병연구`     | 상병 연구        | 특수      | 없음 | 24턴         |
| `event_무희연구`     | 무희 연구        | 특수      | 없음 | 24턴         |

:::
