import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitepress';
import { catalogPages, renderGuideSearch } from './guide-search.mjs';

import {
    playerGuidePages as pages,
    playerGuideSections as sections,
} from '../../app/gateway-api/src/orchestrator/playerGuidePages.ts';

export { pages };

export default defineConfig({
    lang: 'ko-KR',
    title: '삼국지 모의전투 플레이어 가이드',
    description: '첫 접속부터 예턴 연습, 내정과 전쟁, 장수와 국가의 명령까지 살펴보세요.',
    base: '/docs/',
    cleanUrls: true,
    // 공개 빌드의 임시 루트에서도 허용한 예시의 상대 import는 원본 Vue 파일 기준으로 해석한다.
    vite: {
        resolve: {
            alias: Object.fromEntries(
                [
                    'CityDevelopmentDemo.vue',
                    'TurnQueueDemo.vue',
                    'guide/GuideStart.vue',
                    'guide/GuideCatalog.vue',
                    'guide/FirstSession.vue',
                    'guide/RecruitmentPractice.vue',
                    'guide/SupplyPractice.vue',
                    'guide/IncomePractice.vue',
                    'guide/BattlePractice.vue',
                    ...catalogPages.map((page) => '.generated/' + page + '.json'),
                ].map((file) => ['./' + file, fileURLToPath(new URL('../../docs/user/' + file, import.meta.url))])
            ),
        },
    },
    themeConfig: {
        siteTitle: '삼국지 모의전투 가이드',
        sidebar: sections.map(([text, items]) => ({
            text,
            items: items.map(([name, label]) => ({ text: label, link: name === 'index' ? '/' : `/${name}` })),
        })),
        outline: { level: [2, 3], label: '이 페이지에서' },
        docFooter: { prev: '이전', next: '다음' },
        sidebarMenuLabel: '목차',
        returnToTopLabel: '맨 위로',
        darkModeSwitchLabel: '화면 모드',
        lightModeSwitchTitle: '밝은 화면으로 전환',
        darkModeSwitchTitle: '어두운 화면으로 전환',
        notFound: {
            title: '페이지를 찾을 수 없습니다',
            quote: '주소를 확인하거나 가이드 첫 화면에서 필요한 내용을 찾아보세요.',
            linkLabel: '플레이어 가이드로 돌아가기',
            linkText: '플레이어 가이드로 돌아가기',
        },
        search: {
            provider: 'local',
            options: {
                _render: renderGuideSearch,
                translations: {
                    button: { buttonText: '가이드 검색', buttonAriaLabel: '가이드 검색' },
                    modal: {
                        displayDetails: '자세히 보기',
                        resetButtonTitle: '검색어 지우기',
                        backButtonTitle: '돌아가기',
                        noResultsText: '검색 결과가 없습니다.',
                        footer: { selectText: '열기', navigateText: '이동', closeText: '닫기' },
                    },
                },
            },
        },
    },
});
