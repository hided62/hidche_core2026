# 내부 밸런스 실험실

공개 API/화면과 연결하지 않는 Node CLI다. 실제 `processBattleSimJob` →
`resolveWarBattle`의 관찰 callback으로 측정하며 DB/Redis/운영 seed를 사용하지 않는다.
게임 수치나 알고리즘은 바꾸지 않는다. Ref 동일성 test를 대체하지 않는다.

## 목적별 강점과 비중

`pnpm balance:survey`는 **어떤 상황에서 이 선택이 최선에 가깝고, 그런 상황의 비중은 얼마인가**를 측정한다.
게임 수치 변경 전후에 같은 실험을 반복할 수 있다. 저장소 루트에서 `fnm use` 후 실행한다.
처음 준비하는 checkout은 [테스트 정책](../../docs/testing-policy.md)을 따른다.

```sh
D=test-results/balance-lab
# 빠른 확인과 전체 측정 (모두 새 디렉터리)
pnpm balance:survey --axes nation,personality --samples 4 --out "$D/quick"
pnpm balance:survey --samples 64 --seed balance-v1 --jobs 4 --out "$D/before"

# 전투 재실행 없이 같은 원자료의 선호만 변경
pnpm balance:survey --from "$D/before" --weights tools/balance-lab/civil.json --out "$D/civil"
pnpm balance:survey --from "$D/before" --weights tools/balance-lab/frontline.json --out "$D/frontline"

# 게임 수치를 수정한 뒤 같은 설계로 재측정
pnpm balance:survey --samples 64 --seed balance-v1 --jobs 4 --baseline "$D/before" --out "$D/after"
pnpm test:balance
```

`report.md`에서 비교군별 분포와 목적별 강점을 먼저 본다. 예를 들어 두 후보가 공격과
수비에서 한 번씩 단독 우위면 같은 가중치에서 각각 50%가 된다. 공격 비중을 세 배로
높이면 75%와 25%가 된다. 둘이 모든 과제에서 같은 성과를 내면 비중은 미정이다.

1. **후보를 구분한다.** 국가 성향·성격·내정 특기·이벤트 내정 특기·전투 특기·병종군·
   병종·기술 단계별로 비교한다. 아이템은 일반·유니크·이벤트 안에서 말·무기·서적·도구
   슬롯별로 나눈다. 중립·무특성·빈 슬롯은 대조용이며 가입 시 선택하지 못하는 은둔도
   관측만 한다. 병종군은 보궁기귀차의 대표 병종 1종씩으로 구성한다. 전체 병종은 따로 비교한다.
2. **과제별 최선에 가까운 후보를 찾는다.** 표본 평균을 사용하며 낮은 비용·인구 소모·
   지연·부상·적 치료율은 유리하다. 나머지는 클수록 좋다. 최선과 허용폭 이내인 후보가
   공동 우위다. 대조가 있으면 대조보다 허용폭을 넘게 개선해야 한다. 후보 간 차이가
   허용폭 이내이거나 대조를 이기지 못한 과제, 가중치가 0인 과제는 배분하지 않는다.
3. **목적 → 과제 → 후보 순으로 나눈다.** 배분할 과제가 있는 목적의 가중치를 합계 1로
   정규화한다. 각 목적 안에서도 배분 가능한 과제의 가중치만 정규화한다. 한 과제의 몫은
   공동 우위 후보 수로 나눈다. 전투 대진 수가 많아도 전투 목적 자체의 비중은 늘지 않는다.
   과제 하나만 남은 목적도 해당 목적의 몫 전체를 갖는다는 점에 주의한다.
4. **편중과 강점의 차이를 따로 본다.** 균등 거리 = `Σ |비중 - 1/후보 수| / 2`.
   0이면 균등하다. 단독·공동 우위 수, 대조 대비 개선·악화 수, 목적별 분포, 활성 과제 평균이 모두 같은 후보 묶음과 관측상
   지배 관계를 함께 본다. 지배는 가중치 0을 제외한 모든 과제에서 밀리지 않고 하나
   이상에서 허용폭을 넘어선 경우다. 비중 0만으로 가치가 없다고 판정하지 않는다.

### 가중치와 측정값

기본 가정은 모든 목적과 각 목적 안의 과제에 같은 가중치를 주는 것이다. 운영 통계에서
추정한 빈도가 아니다. 예컨대 내정 특기 중 계략에만 강한 후보는 내정과 계략을 같은
비중으로 보면 절반을 차지할 수 있다. [내정 중심](civil.json)은 내정 8 대 전략 1,
[전선 중심](frontline.json)은 공격·수비에 각각 4를 둔 탐색 예시다. 직접 만든 JSON은
`--weights`로 지정한다. 아래는 공격·수비만 3 대 1로 보고 특정 대진의 가중치를 두 배로 준다.

```json
{
    "defaultWeight": 0,
    "needs": { "attack": 3, "defend": 1 },
    "cases": { "attack/martial/1100/1200/attack": 2 },
    "marginScale": 1
}
```

`defaultWeight`는 생략한 목적의 가중치다. 과제는 기본 1이다. `marginScale`은 허용폭을
일괄 배율로 조절한다. 키는 해당 실행의 `plan.json`에서 확인한다. 선택한 축에 없는 키,
음수 또는 유한하지 않은 값은 오류다. 대진 ID 순서는 목적/능력치/대상 병종/상대 병종/공수다.
`candidate`는 병종 자체가 비교 변수인 자리다.

| 목적               | 측정값                                                                        |
| ------------------ | ----------------------------------------------------------------------------- |
| `attack`, `defend` | 기본 5종 및 지역·도시 제한 보병 상대의 야전 교환차(상대 손실률 − 자기 손실률) |
| `siege`            | 성방 5000 단독 전투의 성벽 HP 피해                                            |
| `mobilize`         | 양측 금 900·쌀 5000·가용 인구 20000에서 징병한 직후 기본 5종 상대 공수 교환차 |
| `attrition`        | 대상 병력 50%·훈련과 사기 70, 상대 귀병 반계 또는 기병 격노에서의 교환차      |
| `development`      | 농업·상업·기술·수비·성벽·치안·인구·민심의 성과·비용·성공 보정                 |
| `strategy`         | 계략 성공 및 공방 보정, 의병모집 개별·공통 지연 보정                          |
| `income`           | 금·쌀 수입, 인구 증감, 조달, 판매 추가 보상 합계, 궁병 공격 시 금 증감        |
| `growth`           | 통무지·명성·공헌·숙련 보정과 단련 성공 보정                                   |
| `recruit`          | 기본 5종 또는 후보 병종의 징병·모병 5000명당 금·인구, 훈련·사기, 최대 병력    |
| `care`             | 부상 30에서 턴 전 본인·아군·적군 치료율, 저격 궁병을 수비할 때의 부상 증가량  |

교환차 허용폭은 0.02(손실률 차이 2%p), 성벽 피해 500 HP, 부상 0.5, 나머지 0이다.
모두 탐색용 가정이다. 비전투 값은 실제 일반 행동 모듈 순서에서 같은 입력에 대한
보정값(기본 100, 성공 0.2, 계략 공방 0, 세입 1000, 인구 ±1000, 지연 24), 모집
resolver의 견적, 치료·판매 효과다. 실제 도시 상태와 전체 명령 실행 결과를 대신하지 않는다.

### 전투 목표 바꾸기

기본 장수는 0승이다. 누적 승수에 따라 효과가 커지는 무쌍과 공격을 지속하는 돌격처럼
특정 상태·목표에서 강점이 생기는 후보는 다음 실험으로 구분한다. 비교할 기본 실행도
같은 seed와 표본 수를 사용한다.

```sh
pnpm balance:survey --axes war --samples 64 --wins 40 --out "$D/veteran-64"
pnpm balance:survey --axes war --samples 64 --attack-goal loss --out "$D/loss-64"
pnpm balance:survey --axes war --samples 64 --attack-goal line-loss --out "$D/line-64"
```

- `--wins N`은 모든 전투에서 대상 장수의 누적 승수와 전투 수를 N으로 둔다.
  상대 기록과 나머지 성장 상태는 고정한다. 실제 N승을 쌓는 과정은 생략한다.
- `--attack-goal`은 `attack` 과제에만 적용한다. 기본값 `exchange`는 양측 손실률 차이,
  `loss`는 수비 장수의 병력 손실률, `line-loss`는 동형 수비 장수 3명의 합산 손실률을
  최대화한다. 두 손실률 목적은 공격자 손실을 차감하지 않고 성벽을 제외한다.
  교환차와 같은 2%p 허용폭을 쓴다.
- 각 조건을 바꿔도 같은 대진의 시작 seed는 유지한다. 전투 설계가 다르므로
  `--baseline`으로 직접 빼지 않고 각 실행의 목적별 표를 나란히 본다.

### 재현과 해석 범위

- `--axes`는 `nation,personality,family,unit,domestic,eventDomestic,war,item,tech` 중 선택한다.
  기본은 전체다. `--unitset che`는 `resources/unitset/unitset_che.json`에 대응한다.
  `--max-tech 12`는 기술 상한이며 0등급부터 1000 단위로 대상 국가만 변화시킨다.
  기준 기술은 3000과 병종표 최대 요구 기술 중 큰 값을 상한 안으로 제한한다.
  연도 200, 시작 180, 숙련 1000, 관직 1, 계승·시나리오 효과 없음으로 고정한다.
- 병종군·병종은 총합 210의 4개 배분별로 비교한다. 다른 축은 기본 5종에 통무·통무·통무·
  통지·통솔을 적용한다. 평시 7000명 이하로 통솔 한도를 지킨다. 징병 직후 조건은
  실제 모집 한도에 따른다. 한 번에 한 축을 바꾸며 다른 조합은 아래 기존 suite로 보완한다.
- 일반 아이템의 가격별·병종의 요구 기술별 표는 후보 집합만 좁힌다. 관측값은 고정한다.
  기술 단계와 장비 가격에 따른 성능의 경사는 별도 검토한다. 지역·도시·시대·치안·
  희소성·소모 횟수·실제 획득 및 유지 비용, 가능한 장수 성장·시즌 전체는 모사하지 않는다.
- `--plan`은 전투 없이 설계만 기록한다. `--samples`는 전투 조건별 2~512(기본 16),
  `--jobs`는 1~8(기본 2)이다. 같은 대진의 후보는 `JSON.stringify([seed, id, index])`를
  공유한다. 치료는 id가 `care`다. 발동에 따른 난수 소비 차이는 유지한다. 반분은 짝수·홀수
  인덱스에서 따로 계산한 비중이다. 불안정하면 표본을 늘리고 독립 seed로 확인한다.
  다중 비교에서 유의성을 판정하거나 비중을 자동 합격선으로 쓰지 않는다.
- 결과는 새 경로에만 쓴다. `manifest.json`의 `completed: true`를 확인한다.
  `measurements.json`은 원 측정 실행의 표본과 설계를 담는다. `--from`은 원 측정
  디렉터리의 SHA-256을 검사하고 엔진 재실행 없이 다시 채점한다. `--baseline`은
  seed·표본 수·후보·과제 설계가 같은 원 측정을 현재 가중치로 다시 채점한다.
  `report.json`의 `cases[].means`, `change`, `winners`, `allocation`에서 원 단위 평균,
  조정 전후 차이, 우위 후보와 배분을 확인한다. 단일 결정값은 표본 하나로 보존한다.

## 병종을 고를 이유가 적은지 확인하기

전체 조사에서 우위가 적은 병종을 **같은 병종군 안에서, 그 병종을 얻는 시점에**
다시 비교한다. CHE 전용이며 양측이 병종별 주 능력치에 맞춰 장수를 배치한다.
같은 장수가 병종을 바꿨을 때의 효과는 위 조사의 같은 능력치 배분끼리 본다.

```sh
D=test-results/balance-lab
M=tools/balance-lab/matchups.mjs
A=tools/balance-lab/diagnose.mjs
node "$M" --suite field --samples 256 --jobs 4 --out "$D/field"
node "$M" --suite assignment --tech 3000 --samples 128 --seed niches-assignment --jobs 4 --out "$D/assignment"
node "$M" --suite specialist --tech 3000 --samples 256 --jobs 4 --out "$D/expert"
node "$M" --suite magic --tech 3000 --samples 256 --jobs 4 --out "$D/magic"
node "$M" --suite budget --tech 3000 --samples 256 --jobs 4 --out "$D/budget"
node "$M" --suite budget --tech 3000 --gold 1566,1696,1827 --samples 128 --jobs 4 --out "$D/thresholds"
node "$M" --suite siege --samples 256 --jobs 4 --out "$D/siege"
node "$M" --suite garrison --tech 1000,3000 --samples 256 --jobs 4 --out "$D/guard"
node "$A" --from "$D/field" > "$D/field.json"
node "$A" --from "$D/field" --half 0 --margin 0.05 > "$D/even-5pp.json"
# 다른 suite에도 같은 분석 명령을 쓴다. 국가 성향은 위 balance:survey의 원 측정 디렉터리를 준다.
node "$A" --from "$D/before" > "$D/nation.json"
```

- `--tech`는 양측 기술(기본 0,1000,2000,3000, 허용 0~12000)이다. CHE 지도와
  `isCrewTypeAvailable`에 연도 200, 시작 180을 넣어 도시별·전체 해금을 구한다.
  양국이 모든 도시를 동시에 보유하는 세계를 가정하지 않는다. 해당 단계에서 가능한
  상대를 하나씩 대입한다. 실제 점령 빈도·조달 경로·훈련 턴 수는 반영하지 않는다.
- 각 장수의 통무지는 보·궁·기 90/90/30, 귀 90/30/90, 차 150/30/30이다.
  `equal`은 양측 7000명, `capacity`는 통솔 한도, `draft`는 금 900·쌀 5000·가용 인구
  20000에서 실제 징병 계산으로 정한 인원이다. 훈련·사기는 전부 100으로 맞춘다.
- `field`는 각 단계의 모든 공수 대진을 위 세 조건에서 겨룬다. `specialist`는 양측
  병종군 특기(보병·궁병·기병·귀병·공성)를 붙인 7000명과 동일 금 대진이다.
  `magic`은 특기 7000명에서 귀병군의 전투 특기만 집중(`focus`) 또는 신산(`scheme`)으로 바꾼다.
  `budget`은 무특기 징병의 금을 600(`low`), 1200(`middle`), 1500(`high`)으로 바꾼다.
  `--suite budget --gold 1566,1827`처럼 서로 다른 양의 정수를 나열하면 기본 세 예산을
  지정한 금액으로 대체한다. 결과의 조건 이름은 `gold-1566`, `gold-1827`이다.
  양측 모두 최소 징병 인원 100명을 채울 수 있어야 한다.
- `assignment`는 이미 정해진 장수에게 어떤 병종이 유리한지 본다. 양측 7000명,
  무특기로 평가할 장수의 능력치를 통무(`martial`)·통지(`scholar`)·통솔(`command`) 중
  하나로 고정한다. 상대는 계속 병종에 맞춘다. 7000명을 지휘할 수 없는 통솔 30 배분은 뺀다.
  공수별로 별도 전투를 치르며 고정한 쪽(`fixedRole`)의 결과만 사용한다.
- `siege`는 성방·성벽을 각각 2000, 5000, 10000으로 두고 수비 장수 없이 비교한다. `field` 세 조건과
  특기 7000명을 쓴다. `garrison`은 차병이 성방·성벽 5000과 수비 장수 1명을 공격한다.
  양측 7000명, 수비만 2500명(`thin`), 동일 금을 비교한다.
- `--seed` 기본값은 `niches-v1`이다. `[seed, 기술, 표본 번호]`를 JSON으로 직렬화해
  대진·조건 간 같은 난수열에서 시작한다. 표본 수 2~1024(기본 64), worker 1~8(기본 2).
  새 디렉터리에 실행 정보와 `matchups.json`을 쓴다. 대칭 야전은 한 전투를 공수 양쪽에서 읽는다.
  두 관점이나 여러 상대를 독립 표본처럼 합산하지 않는다.

### 진단 결과 읽기

`diagnose.mjs`는 완료와 SHA-256을 확인하고 JSON을 표준 출력으로 보낸다.
기본 허용폭은 0.02(2%p)다. `--half 0`은 짝수 표본, `--half 1`은 홀수 표본이다.

- `family`의 `pool`은 기본 5종(`base`), 어느 한 도시를 소유해도 얻는 병종(`common`),
  모든 해금 병종(`all`)이다. 상대 병종과 공격·수비별로 각 군의 최고 교환차를 비교한다.
  전부 허용폭 안이면 제외하고 공동 우위는 나눈다. `share`는 상대 병종별 동일 비중,
  `byArm`은 상대 병종군별로 같은 총 가중치를 준 결과다. `loss`와 `kept`에는 각각 적 손실률과
  아군 잔존율로 같은 비교를 한 결과가 있다. `mixedSole`은 아래의 가중치 비교에서 해당 군의
  병종 하나가 다른 군의 모든 병종을 앞설 수 있는 과제 수다. 같은 군의 여러 병종이 앞서도
  한 번만 센다. 과제 수는 `tasks`이며 목표별로 전원 동률을 뺀 수는 `active`다.
- `unit`의 `open`은 전체, `familyExchange`는 동군, `local`은 그 병종이 열리는 모든 단일
  도시에서 함께 열리는 동군 대안(`linked`)과의 교환차 비교다. 동군의 적 손실률
  `familyLoss`와 아군 잔존율 `familyKept`도 함께 본다. 비교 대상이 없으면 null이다.
  `near`는 최고값에서 허용폭 이내인 과제 수(전원 동률 포함), `sole`은 최선의 다른
  대안보다 허용폭을 초과해 앞선 수다. `meanGap`은 대안 최고값과의 차이의 평균이다.
  `kills`와 `rice`는 한 전투의 평균 상대 손실 인원과 아군 쌀 소비량이다.
- `unit[].roleShare`는 한 병력 조건에서 동군 야전 강점을 나눈 비중이다. 교환차·적 손실률·
  아군 잔존율에 같은 비중을 두고, 기존 조사와 같이 전원 동률 과제를 제외한 뒤 공동 우위는
  나눈다. `withinFamily[].share`는 이 값을 같은 기술의 구별 가능한 병력 조건별로 평균한다.
  비교할 동군이 없거나 모든 조건이 평탄하면 null이다. 공성은 별도로 해석한다.
- `unit[].mixedSole`은 적 손실률과 아군 잔존율을 어떤 비율로 섞으면 동군에서 단독 우위가
  되는 과제 수다. 두 계수 중 큰 쪽을 1로 고정하고 다른 하나는 0~1에서 연속으로 고른다.
  각 대안을 허용폭보다 크게 앞서는 구간이 겹쳐야 한다. 과제별로 최선의 비율을 허용하므로
  고정된 한 가지 플레이 성향에서 얻을 수 있는 과제 수의 상한이다.
- `siege`는 성벽 HP 피해 `damage`와 장수 잔존율 `kept` 등을 보여 준다. 성벽 선제공격이
  있는 경우 중복된 성벽 보고를 더하지 않는다. 공성 결과에는 야전 허용폭을 적용하지 않는다.
- 국가 성향은 농상·기술·수성·치안·민심 및 인구 내정·금·쌀·양의 인구 증가·계략·전략에
  대해 중립 대비 이득 +1, 손해 −1, 무효과 0을 준다. 성과와 비용 등 같은 방향의 효과는
  한 번만 센다. 각 목표의 중요도를 0~1과 0~2로 각각 전수 조합한다. 모두 0인 경우를
  제외하고 중립을 넘는 조합에 한해 단독 1위 `sole`, 공동 포함 `top`, 동률 분할 비중
  `share`, 가장 작은 가중치 합의 단독 1위 예시 `example`을 기록한다. 효과 크기와
  실제 정책 수요는 원 조사의 원값과 함께 확인한다. 이 수치는 실제 선택률을 예측하지 않는다.

## 기존 대조 실험

```sh
fnm use
node --test tools/balance-lab/*.test.mjs
node tools/balance-lab/run.mjs --suite units --samples 64 --out test-results/balance-lab/units-64
node tools/balance-lab/run.mjs --suite items --samples 32 --out test-results/balance-lab/items-32
node tools/balance-lab/run.mjs --suite traits --samples 64 --out test-results/balance-lab/traits-64
node tools/balance-lab/run.mjs --suite nations --samples 32 --out test-results/balance-lab/nations-32
```

`pnpm` 실행 파일이 PATH에 있어야 한다. 최초 환경에서 필요하면 `corepack enable`.
CLI는 common/logic을 먼저 build하여 오래된 dist를 측정하지 않는다. 출력 경로는
매 실행 새 경로를 지정한다. 기존 manifest가 있으면 중단하여 이전 증거를 보존한다.
`--plan`은 build/catalog/설계만 출력한다. `--match 1100/martial`처럼 key/build/mode/role/budget
부분 문자열로 후속 정밀 실험을 좁힐 수 있다. `--seed`는 실험용 문자열이다.
표본수는 cell별 독립 seed 수이며 공수와 treatment/control은 같은 seed를 사용한다.

## 비교 계약

- 병종군: 기본 5종과 모든 병종의 상대 행렬. 보→궁→기→보의 유리 방향을
  공격/수비 각각 확인한다. 같은 seed의 양 역할은 독립 표본 두 개로 세지 않는다.
- 병종: CHE 33종, 통무/통지/통솔/무지 4개 총합 210 배분, 기본 5종 상대,
  공수 역할과 성벽 단독 전투. 기술 요구량과 지역 제한은 catalog에 보존한다.
- 유니크: 등록된 모든 unique 모듈을 슬롯에 장착하고 같은 슬롯이 빈 대조군과
  짝지어 차이를 낸다. 모든 등록 모듈의 기계적 효과 조사이며 특정 시나리오의
  획득 가능성이나 희소성·경매가격을 뜻하지 않는다.
- 전투특기: 20종을 무특기와 비교한다. 기본 보궁기/귀병/충차에서 각각 관측한다.
- 국가성향: 중립 대조 전투 외에 실제 모듈의 내정 score/cost/success, 세입,
  인구 증가·손실과 전략 delay/globalDelay를 probe한다. 전투에서 차이가 없다고
  성향이 없다고 판정하지 않는다.

`equal-crew`는 7천 명 **상한**이며 원 통솔×100을 넘지 않는다. `equal-gold`는
중립 징병의 병종 기본 금 계수로 비용을 맞추되 같은 통솔 상한을 적용한다.
실제 징병에 필요한 군량·민심·주민·명령 턴, 장비/특기의 징병 할인은 이 정규화에
포함되지 않는다. `unit.rice`는 전투 군량 계수이며 징병 군량 단가로 합산하지 않는다.
원 능력치 총합은 같아도 역할별로 불리한 배분이 존재한다. 배분을 합친 한 줄 순위를
제품 밸런스 결론으로 쓰지 않는다.

야전 주지표 `exchange`는 `상대 병력 손실률 - 자기 병력 손실률`이다. 성벽 피해는
포함하지 않고 공성에서는 `null`이다. 생존·전멸·성벽 피해·군량·부상·phase를 같이
보며 phase 종료를 임의 승리로 바꾸지 않는다. 무피해 승리의 무한 교환비도 만들지 않는다.

`samples.jsonl`은 cell/index/seed, treatment/control/차이를 보존한다. `summary.json`은
cell별 평균, 표준편차, 정규근사 95% 구간과 10/50/90 분위수를 제공한다. 낮은 n,
확률 0/1 근처와 희귀 발동에서는 정규구간이 정확하지 않다. 수천 cell의 구간을
다중검정 보정 없는 확정 유의성으로 쓰지 않는다. 같은 seed여도 효과가 RNG 소비
경로를 바꿀 수 있으며 개별 전투의 RNG tape가 동일하다는 뜻은 아니다.

## 판정 절차

1. 모든 후보를 저표본 탐색하고 결과를 보기 전에 실용 차이 기준을 정한다.
   초기 검토 기준은 야전 손실률 차이 0.10, 동일 역할 공성 피해 +25%다.
   이는 밸런스 허용치 확정이 아니라 추가 조사 후보를 정하는 기준이다.
2. 우위 후보를 별도 seed 256회 이상으로 재검사한다. 상성 역전 여부, 공수/배분/
   병력 비용 조건에서의 일관성, 하위 10% 성과와 불리한 상대를 확인한다.
3. 3등급끼리 직접 교전, 동급 내 Pareto 지배, 지역/획득 제약, 특기×유니크
   상호작용, 소모·연속 교전, 초중후반 기술/훈련/숙련 변화로 검증한다.
4. 게시판·과거 로그는 가설과 상황 분포의 근거로 쓴다. 버전·스탯·장비·턴 앞뒤
   상태가 없는 로그만으로 원인 효과나 메타 점유율을 계산하지 않는다.
5. 국가성향은 수입·내정 턴·전략 빈도·군사 역할을 다목적으로 비교한다.
   나라 크기/유저 활성도/외교의 효과를 성향 효과로 오인하지 않는다.

## 증거와 현재 제한

manifest는 Git HEAD/dirty 상태, common/logic source·병종 resource·실험 도구 SHA-256,
Node, 설계 버전, seed, cell/전투 수와 완료 여부를 기록한다. 실행 도중 source 변경이
있으면 완료하지 않는다. `completed: false`인 디렉터리는 완성 결과가 아니다.
raw sample/빌드 산출물은 Git에 넣지 않고 상위 보고서에 경로·해시와 집계를 남긴다.

v2의 전투 탐색에 v3의 실제 모집·조건부 발동·비전투 효과와 v3.1의 잔존 병력 대조를
추가했다. 최초 비교 연구의 범위는 아래 suite와 관측에 한정한다. 획득 pool의 희소성,
다년 경제 스노우볼, 실제 시즌 메타 비중과 최적 전략은 이 도구만으로 확정하지 않는다.

## 추가 비교와 해석 출력

```sh
node tools/balance-lab/run.mjs --suite families --samples 256 --out test-results/balance-lab/families-256
node tools/balance-lab/run.mjs --suite tiers --samples 128 --out test-results/balance-lab/tiers-128
node tools/balance-lab/run.mjs --suite interactions --samples 256 --out test-results/balance-lab/interactions-256
node tools/balance-lab/analyze.mjs test-results/balance-lab/families-256
```

`families`는 보궁기에 통무, 귀병에 통지, 차병에 통솔 배분을 적용하고 서로 다른
배분의 상대와 싸운다. 원 통솔×100까지 병력을 채우는 `capacity` 조건도 포함한다.
`tiers`는 요구 기술 3000인 모든 병종의 직접 대진을 같은 방식으로 계산한다.
따라서 단순히 약한 기본병을 잘 잡는 후보만 고르는 문제를 보완한다.

`interactions`는 공성/반계/격노/집중/환술/척사/위압/징병의 10개 특기·아이템
조합에서 `둘 다 - 특기만 - 아이템만 + 둘 다 없음`을 같은 seed로 측정한다.
이는 선택한 지표에서의 통계적 상호작용이지 trigger 중첩 버그의 판정은 아니다.
준비 완료와 병력 절반·훈사70 상태, 야전/수비장수 3명/공성을 분리한다.

공성에는 성방·성벽 1000과 5000의 두 조건을 둔다. 5000은 상한에 가려지는
효과를 보기 위한 내구도 스트레스 조건이며 현재 운영 도시의 대표값이라는
의미가 아니다. `wallDamage`는 도시 전투 HP 피해이며 HP는 성방×10이다.
원 `city.wall` 필드 감소량과 같은 단위가 아니다. 성벽을 모두 제거해 피해량이
같더라도 사상자·phase·군량 차이를 함께 확인해야 한다.

`screen.md`와 `screen.json`은 조건별 행렬과 후보를 정리한다. cell 평균들의
최솟값/최댓값은 확률 분포의 분위수나 신뢰구간이 아니다. 원 표본의 분위수와
구간은 `summary.json`에 따로 있다. 손실률 평균만으로 전쟁 승리나 국가 생존을
예측하지 않는다. 도구 수정 후에는 새 출력 경로에 재실행한다.

## v3 조건부 효과·모집·운영 가치

```sh
node tools/balance-lab/run.mjs --suite conditional --samples 128 --seed balance-confirm-v3 --out test-results/balance-lab/conditional-v3
node tools/balance-lab/run.mjs --suite premium --samples 256 --seed balance-confirm-v3 --out test-results/balance-lab/premium-v3
node tools/balance-lab/run.mjs --suite sensitivity --samples 256 --seed balance-confirm-v3 --out test-results/balance-lab/sensitivity-v3
node tools/balance-lab/run.mjs --suite recruit --samples 128 --seed balance-confirm-v3 --out test-results/balance-lab/recruit-v3
```

- `conditional`: 모든 특기20/유니크100을 근위병·천귀병에 추가 대조하고, 척사와
  오악진형도는 기본/지역/도시 병종 대진의 factorial 효과도 확인한다. 척사는 NPC
  여부가 아니라 상대 병종의 지역/도시 조건으로 발동한다.
- `premium`: 탐색 상위5종을 독립 seed로 재검사한다. 말은 일반 +6 흑색마,
  도구는 빈 슬롯/매번 소비하는 청주를 각각 대조군으로 둔다. 청주 가격1000은
  매 전투 반복 비용이고, 흑색마의 상점가격은 21000/치안6000 요구다. 전투당
  소모품 대조를 영구 아이템의 구매가격으로 오인하지 않는다.
- `sensitivity`: 183/200/220년, 기술1000/3000/6000, 숙련0/10000/50000,
  훈사80/100/110, 초기 대비 능력치0.8/1/1.4배의 조합에서 기본5종을 재비교한다.
  각각은 묶음 stress condition이다. 어느 한 변수의 인과효과를 분리한 실험은 아니다.
- `recruit`: 실제 `che_징병.CommandResolver`로 금1500/5000, 쌀5000,
  모집 가능 인구20000 내에서 가능한 병력·통솔 상한·훈련·사기·지출을 계산한다.
  quote만 재사용하고 DB나 실제 명령 mutation은 실행하지 않는다. 기본 병종/충차의
  기술 조건은 충족한다. 도시 이동·모병 명령·복합 성향/관직/유산은 이 fixture 범위 밖이다.
  충원 직후와 훈사100까지 훈련한 상태를 나누고 후자의 추가 훈련 턴을 공짜라고
  평가하지 않는다. 그 두 상태는 서로 다른 조건이다.

모든 v3 실행에 아래 비전투 관측도 저장한다.

- `economic-profiles.json`: 모든 unique/전투특기의 실제 일반 action pipeline에서
  능력치·명성·공헌·숙련, 내정 비용/성과/성공, 계략 방어, 전략 지연을 probe한다.
  기본값과 변화값을 같이 저장하며 병종별 모집 할인은 `recruit`로 따로 측정한다.
- `lifecycle-profiles.json`: 실제 판매 event와 턴 전 치료 trigger를 512 seed로
  실행한다. 도기의 연차별 개인/국가 보상, 의술 아이템/특기의 자신·아군·적군
  치료를 분리한다. 새로운 미지원 event가 등록되면 오류로 중단한다.
- `nation-plans.json`: 실제 국가 hook 계수에 12턴 상한과 600/1200/2400 자원을
  적용한 고정 업무 계획 모델이다. 개발/수성/회복의 자원 병목과 턴 병목을 분리한다.
  월간 국가 경제나 NPC·외교·국가 생존을 모사한 출력이 아니다.
- `strategy-plans.json`: 실제 의병모집 resolver의 국가별/장수수별 쿨다운을
  평만지장도 유무로 비교한다. 240 cooldown 단위 안에서 같은 전략을 반복하는
  자원 무제한 상한이며 의병 수·실제 달력·다른 전략 교차 사용을 포함하지 않는다.

v3 화면용 Markdown/JSON 집계는 병종·대조군·예산·준비 상태를 다른 그룹으로 유지한다.
초기 v2 화면 집계와 그룹 수가 달라질 수 있지만 원 cell/seed 자료는 보존된다.
조건을 확인하지 못한 효과는 0점이나 밸런스 통과로 자동 변환하지 않는다.

## v3.1 잔존 병력 대조

```sh
node tools/balance-lab/run.mjs --suite attrition --samples 256 --seed balance-attrition-v3.1 --out test-results/balance-lab/attrition-v3.1
node tools/balance-lab/analyze.mjs test-results/balance-lab/attrition-v3.1
```

옥란/흑색마와 상편/빈슬롯을 실제 모집 상한까지 채운 뒤, 평가 대상의 잔존 병력만
100%/50%/25%로 줄이고 상대는 만충원을 유지한다. 상대 보병·궁병·기병·천귀병,
공수 양 역할과 대상 기본4종/충차를 구분한다.
금100000·쌀5000·인구20000으로 이 대상의 모집 상한을 충족한다. 전체 모집 대금은
이미 지불한 상태이고 `recruit_crew`는 모집 인원, `recruit_remainingBeforeBattle`은
전투 직전 인원이다. 훈사100을 유지하며 이전 손실을 만든 전투·부상·군량 소모는
재현하지 않는 상태 통제 실험이다. 따라서 실제 연전 전체 효율로 부르지 않는다.

## v3.2 상대 특기 대응

```sh
node tools/balance-lab/run.mjs --suite counter --samples 256 --seed balance-counter-v3.2 --out test-results/balance-lab/counter-v3.2
node tools/balance-lab/analyze.mjs test-results/balance-lab/counter-v3.2
```

박혁론/빈슬롯을 상대 무특기·반계·격노로 분리한다. 기본4종/충차로 보병·기병·
귀병·천귀병과 양 공수에서 싸운다. 상대 특기만 양 대조군에 똑같이 적용하며,
상대가 억제할 능력이 없을 때 효과0이라는 음성 대조도 포함한다.
