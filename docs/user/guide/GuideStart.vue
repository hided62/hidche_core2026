<template>
    <div class="guide-start">
        <section class="guide-hero" aria-label="공백지 소형 첫걸음">
            <svg viewBox="0 0 420 246" preserveAspectRatio="xMaxYMax meet" aria-hidden="true">
                <circle class="sun" cx="280" cy="78" r="45" />
                <path class="mist" d="M112 83h121m-35-10h51m43 16h98m-72-9h42M190 111h91" />
                <path
                    class="ridge far"
                    d="M0 156 83 95l32 16 19-7 32 17 32-29 24 12 28-10 36 27 47-28 20 4 54-51 13 7v193H0z"
                />
                <path
                    class="ridge"
                    d="M0 138 54 118l40 18 26-5 20 10 28-12 30 5 10-6 18 13 41-6 46 22 16-9 27 7 64-54v145H0z"
                />
                <path class="slope" d="M0 215 82 197l58-2 49-19 43 7 38-16 83 12 67-18v85H0z" />
                <g class="fort">
                    <path
                        d="M186 160v-16h10v7h9v-7h12v7h10v-7h12v7h11v-7h12v7h11v-7h12v7h12v-7h12v7h10v-7h11v7h10v-7h11v7h11v-7h10v16l8 23H177z"
                    />
                    <path d="M230 155v-32h94v32m-81-51V79h68v25z" />
                    <path d="m220 80 23-5 22-16h24l22 16 23 5-14 6h-86zM203 120l26-6 28-18h40l28 18 26 6-19 6H222z" />
                    <path
                        class="beams"
                        d="M235 80h84m-92 40h102m-79-33v12m14-12v7m26-7v7m14-7v12m-65 31v20m10-20v20m56-20v20m10-20v20M277 59V28l33 8-33 7z"
                    />
                    <path class="gate" d="M263 184v-27a14 14 0 1 1 28 0v27z" />
                    <path class="beams" d="M179 163h79m38 0h81m-135 9h-28m88 0h43m-84-42h31m-12-17h9m-25 0h9" />
                </g>
                <path
                    class="path"
                    d="M278 184c-4 9-85 12-100 25-18 16 90 10 95 37h68c-16-30-166-29-134-40 30-10 78-11 79-22z"
                />
                <path
                    class="near"
                    d="M0 246v-58l73 9 28 10 27-14 20 16 22 2 47 35zm420 0v-71l-35 8-12 12-31 6-23 16-32 7 74 22z"
                />
                <path class="birds" d="m155 65 6 3 6-5m17-15 6 2 5-5m8 18 4 2 5-4" />
            </svg>
            <div class="invitation">
                <div class="caption"><span class="seal">三</span> 공백지 소형 · 두 턴 연습</div>
                <strong>임관부터 첫 예턴까지</strong>
                <div>장수를 만들고 나라에 들어가<br />첫 명령의 결과를 확인해 보세요.</div>
                <a href="./first-session#practice">연습 시작하기 <span aria-hidden="true">→</span></a>
            </div>
        </section>
        <nav aria-label="자주 찾는 도움말">
            <a href="./command-catalog.generated">커맨드 목록</a>
            <a href="./scenarios#find">시나리오 비교</a>
            <a href="./traits#find">특기 찾기</a>
        </nav>
    </div>
</template>

<style scoped>
.guide-start {
    container-type: inline-size;
    margin: 24px 0;
    word-break: keep-all;
}
.guide-hero {
    position: relative;
    isolation: isolate;
    overflow: hidden;
    background: linear-gradient(112deg, #f5ebd7 35%, #f3e8ca);
    color: #252c33;
    border-radius: 14px;
    border: 1px solid #d8c7a1;
}
.guide-hero svg {
    position: absolute;
    right: 0;
    bottom: 0;
    height: 100%;
    width: min(66%, 420px);
    z-index: -1;
    mask-image: linear-gradient(90deg, transparent, #000 38%);
}
.sun {
    fill: #e1a64e;
}
.mist,
.birds {
    fill: none;
    stroke: #fffff0;
    stroke-width: 2;
    stroke-linecap: round;
}
.birds {
    stroke: #506667;
}
.ridge {
    fill: #769a94;
}
.ridge.far {
    fill: #c2c6ab;
}
.slope {
    fill: #45736f;
}
.near {
    fill: #1e4f52;
}
.fort {
    fill: #243e45;
    stroke: #e8cc95;
    stroke-width: 1.7;
    stroke-linejoin: round;
}
.gate,
.path {
    fill: #d4b581;
}
.beams {
    fill: #ae4934;
}
.invitation {
    padding: 26px 28px;
    line-height: 1.6;
    font-size: 15px;
}
.caption {
    color: #843624;
    font-weight: 700;
    font-size: 14px;
}
.seal {
    display: inline-block;
    padding: 0 4px;
    margin-right: 5px;
    border-radius: 4px;
    background: #a83c2b;
    color: white;
    font: bold 15px/22px serif;
}
.invitation strong {
    display: block;
    font-size: clamp(21px, 4.1cqw, 28px);
    line-height: 1.35;
    letter-spacing: -0.04em;
    margin: 12px 0 6px;
}
.guide-start a {
    display: flex;
    align-items: center;
    justify-content: center;
    font-weight: 600;
    font-size: 14px;
    text-decoration: none;
    border-radius: 8px;
    padding: 10px 8px;
    line-height: 1.5;
    min-height: 44px;
}
.guide-start .invitation a {
    display: inline-flex;
    background: #204d4f;
    color: #fff;
    gap: 12px;
    padding: 10px 17px;
    margin-top: 18px;
}
.guide-start .invitation a:hover {
    background: #13393b;
}
.guide-start nav {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    margin-top: 10px;
    gap: 8px;
}
.guide-start nav a {
    color: var(--vp-c-text-1);
    border: 1px solid var(--vp-c-divider);
    background: var(--vp-c-bg);
    text-align: center;
}
.guide-start nav a:hover {
    color: var(--vp-c-brand-1);
    background: var(--vp-c-brand-soft);
    border-color: var(--vp-c-brand-1);
}
.dark .guide-hero {
    color: #f9f4e4;
    border-color: #736448;
    background: linear-gradient(120deg, #172e44 38%, #2b4963);
}
.dark .guide-hero .caption {
    color: #f7d593;
}
.dark .guide-hero .ridge.far {
    fill: #3d5b73;
}
.dark .guide-hero .ridge {
    fill: #25445f;
}
.dark .guide-hero .slope {
    fill: #153047;
}
.dark .guide-hero .near,
.dark .guide-hero .fort {
    fill: #0b2335;
}
.dark .guide-hero .sun {
    fill: #f0cf8c;
}
.dark .guide-hero .birds {
    stroke: #87a8b2;
}
.dark .guide-hero .mist {
    stroke: #bac6cc;
}
.dark .guide-start .invitation a {
    background: #efc779;
    color: #172233;
}
.dark .guide-start .invitation a:hover {
    background: #ffdc9b;
}
@container (max-width: 540px) {
    .invitation {
        padding: 20px;
        font-size: 14px;
    }
    .guide-hero svg {
        width: 68%;
        height: 100%;
        mask-image: linear-gradient(90deg, transparent 4%, #000 44%);
    }
    .guide-start nav a {
        padding: 8px 4px;
        font-size: 13px;
    }
}
@container (max-width: 420px) {
    .guide-hero svg {
        height: 145px;
        width: 250px;
        mask-image: linear-gradient(104deg, transparent 20%, #000 68%);
    }
    .invitation {
        padding-bottom: 32px;
    }
    .guide-start .invitation a {
        margin-top: 30px;
    }
}
@container (max-width: 330px) {
    .guide-hero svg {
        height: 120px;
        width: 188px;
    }
    .invitation {
        padding: 16px 14px 54px;
    }
    .guide-start .invitation a {
        padding-inline: 11px;
        gap: 6px;
    }
}
</style>
