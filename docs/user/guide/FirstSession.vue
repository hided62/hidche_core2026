<script setup lang="ts">
import { computed, ref } from 'vue';
import {
    abilityLeadint,
    abilityLeadpow,
    abilityPowint,
    type GeneralStats,
} from '../../../app/game-frontend/src/utils/generalStats';
import GuidePanel from './GuidePanel.vue';
import PracticeCommands from './PracticeCommands.vue';
import { stats as rules } from '../.generated/practice.json';

const balanced = (): GeneralStats => {
    const base = Math.floor(rules.total / 3);
    return [rules.total - 2 * base, base, base];
};
const stats = ref<GeneralStats>(balanced());
const total = computed(() => stats.value.reduce((sum, value) => sum + Number(value), 0));
const outOfRange = computed(() =>
    stats.value.some((value) => !Number.isInteger(value) || value < rules.min || value > rules.max)
);
const step = ref(0);
const nation = ref('');
const picked = ref('');
const saved = ref('');
const shortage = ref(false);
const steps = ['장수 생성', '임관', '예턴 저장', '기록 확인'];
const work = ['농지 개간', '상업 투자', '치안 강화'];
const result = computed(() => (saved.value === work[0] ? '농업' : saved.value === work[1] ? '상업' : '치안'));
const reset = () => {
    stats.value = balanced();
    step.value = 0;
    nation.value = picked.value = saved.value = '';
    shortage.value = false;
};
const retry = () => {
    picked.value = saved.value = '';
    shortage.value = false;
    step.value = 2;
};
</script>

<template>
    <GuidePanel
        title="첫 두 턴 연습"
        caption="이곳에서 고른 내용은 게임에 저장되지 않습니다."
        reset="처음부터"
        @reset="reset"
    >
        <div class="milestones">
            <span
                v-for="(label, i) in steps"
                :key="label"
                :aria-current="i === step ? 'step' : undefined"
                :class="{ done: i < step }"
            >
                {{ i + 1 }}. {{ label }}
            </span>
        </div>
        <div v-if="step === 0" class="guide-block">
            <strong>세 능력치에 최대 {{ rules.total }}점을 나누세요.</strong>
            <div class="guide-grid stat-inputs">
                <label v-for="(label, i) in ['통솔', '무력', '지력']" :key="label"
                    >{{ label }}
                    <input v-model.number="stats[i]" type="number" :min="rules.min" :max="rules.max" step="1" />
                </label>
            </div>
            <div class="guide-hint">
                각 {{ rules.min }}~{{ rules.max }}점 · 아래 유형을 누를 때마다 배분을 다시 뽑습니다.
            </div>
            <div class="guide-actions">
                <button type="button" @click="stats = abilityLeadpow(rules)">통솔무력형</button>
                <button type="button" @click="stats = abilityLeadint(rules)">통솔지력형</button>
                <button type="button" @click="stats = abilityPowint(rules)">무력지력형</button>
            </div>
            <div class="guide-status" role="status">
                합계 {{ total }} / {{ rules.total }} ·
                <strong v-if="outOfRange" class="guide-error">각 칸에 범위 안의 정수를 넣으세요.</strong>
                <strong v-else-if="total > rules.total" class="guide-error">{{ total - rules.total }}점 초과</strong>
                <strong v-else>{{ rules.total - total }}점 남음</strong>
            </div>
            <div class="guide-actions">
                <button
                    type="button"
                    class="guide-main"
                    :disabled="outOfRange || total > rules.total"
                    @click="step = 1"
                >
                    재야로 연습 시작
                </button>
            </div>
        </div>
        <div v-else-if="step === 1" class="guide-block">
            <strong>재야 · 소속 없음</strong>
            <div>인사에서 임관을 누르고 예시 나라를 선택하세요.</div>
            <PracticeCommands category="인사" :names="['임관']" target @select="picked = $event" />
            <label v-if="picked" class="guide-label"
                >임관할 나라
                <select v-model="nation">
                    <option value="">나라 선택</option>
                    <option>청운</option>
                    <option>단풍</option>
                </select>
            </label>
            <div class="guide-actions">
                <button
                    type="button"
                    class="guide-main"
                    :disabled="!nation"
                    @click="
                        step = 2;
                        picked = '';
                    "
                >
                    임관 예약 후 한 턴 진행
                </button>
            </div>
        </div>
        <div v-else-if="step === 2" class="guide-block">
            <strong>{{ nation }} 소속 · 아군 도시</strong>
            <div>임관에 성공했습니다. 국가 공지를 읽고 내정 명령을 한 가지 골라 보세요.</div>
            <PracticeCommands category="내정" :names="work" @select="picked = $event" />
            <div class="guide-actions">
                <button
                    type="button"
                    class="guide-main"
                    :disabled="!picked || picked === saved"
                    @click="saved = picked"
                >
                    1턴 예턴 저장
                </button>
            </div>
            <div class="guide-status" role="status">
                <div>선택한 명령 · {{ picked || '미선택' }}</div>
                <strong>저장된 예턴 · {{ saved || '휴식' }} → 휴식</strong>
            </div>
            <template v-if="saved">
                <div class="guide-divider">
                    <label class="guide-label"
                        >내 차례가 오기 전의 상황
                        <select v-model="shortage">
                            <option :value="false">내정할 금이 충분함</option>
                            <option :value="true">다른 지출로 금이 바닥남</option>
                        </select>
                    </label>
                </div>
                <div class="guide-actions">
                    <button type="button" @click="step = 3">한 턴 뒤 다시 접속</button>
                </div>
            </template>
        </div>
        <div v-else class="guide-block" role="status">
            <strong>{{ nation }} · 최근 행동 기록 예시</strong>
            <div class="guide-status">
                <div v-if="shortage" class="guide-error">{{ saved }} 실패 · 금 부족</div>
                <div v-else>{{ saved }} 성공 · 도시 {{ result }} 상승</div>
                <strong>남은 예턴 · 휴식</strong>
            </div>
            <div class="guide-divider">
                {{
                    shortage
                        ? '명령을 저장한 뒤에 자원이 줄었습니다. 현재 금과 다음 봉록을 확인하고 다시 예약하세요.'
                        : '저장한 명령이 실행되고 다음 칸이 맨 앞으로 왔습니다. 도시 수치와 남은 자원을 확인한 뒤 다음 일을 예약하세요.'
                }}
            </div>
            <div class="guide-actions"><button type="button" @click="retry">내정부터 다시 해보기</button></div>
        </div>
    </GuidePanel>
</template>

<style scoped>
.milestones {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 4px;
    font-size: 13px;
    line-height: 1.4;
    color: var(--guide-note);
}
.milestones span {
    padding: 8px 0;
    border-top: 3px solid var(--guide-line);
    text-align: center;
}
.milestones .done,
.milestones [aria-current] {
    border-color: var(--guide-accent);
    color: var(--guide-accent);
}
.milestones [aria-current] {
    background: var(--guide-wash);
    font-weight: bold;
}
.guide-ui .stat-inputs {
    grid-template-columns: repeat(3, minmax(0, 1fr));
}
.stat-inputs input {
    padding-inline: 6px;
}
.guide-ui .practice-commands {
    margin: 12px 0;
}
.guide-ui .practice-commands :deep(.command-grid) {
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 77px), 1fr));
}
/* 게임 단추의 눌림 효과가 연습 패널 전체의 높이를 흔들지 않게 행만 고정한다. */
.guide-ui .practice-commands :deep(:is(.command-grid, .category-list)) {
    grid-auto-rows: 40px;
}
.guide-ui .practice-commands :deep(.legacy-button) {
    border-radius: 0;
    font-size: 14px;
    white-space: nowrap;
    min-height: 0;
    padding: 4px;
}
@container guide (max-width: 355px) {
    .milestones {
        grid-template-columns: 1fr 1fr;
    }
}
</style>
