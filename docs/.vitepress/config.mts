import { defineConfig } from 'vitepress';
import { playerGuideSections } from '../../app/gateway-api/src/orchestrator/playerGuidePages';
import { renderGuideSearch } from '../../tools/docs/guide-search.mjs';

export default defineConfig({
    lang: 'ko-KR',
    title: 'core2026 핸드북',
    description: 'SAM core2026 개발자 내부 문서와 플레이어 이용 가이드',
    cleanUrls: true,
    lastUpdated: true,
    head: [['meta', { name: 'theme-color', content: '#6b3f22' }]],
    themeConfig: {
        siteTitle: 'core2026 핸드북',
        nav: [
            { text: '개발자', link: '/developer/' },
            { text: '플레이어', link: '/user/' },
            { text: '아키텍처', link: '/architecture/overview' },
            { text: '관리자 콘솔', link: '/admin-console' },
            { text: '릴리스 운영', link: '/release-operations' },
        ],
        sidebar: {
            '/architecture/': [
                {
                    text: '구조와 학습 경로',
                    items: [
                        { text: '독자별 읽기 순서', link: '/developer/' },
                        { text: '아키텍처 개요', link: '/architecture/overview' },
                        { text: '런타임', link: '/architecture/runtime' },
                        { text: '패키지 경계', link: '/architecture/package-boundaries' },
                        { text: '요청·턴·저장', link: '/developer/request-turn-persistence' },
                        { text: '게임 시계', link: '/architecture/game-clock' },
                        { text: '시나리오 합성', link: '/architecture/scenario-composition' },
                        { text: '행동 모듈', link: '/architecture/action-module-protocol' },
                        { text: '실시간 변경 알림', link: '/architecture/realtime-change-journal' },
                    ],
                },
            ],
            '/developer/': [
                {
                    text: '개발자 핸드북',
                    items: [
                        { text: '독자별 읽기 순서', link: '/developer/' },
                        { text: '기초 구조 안내', link: '/developer/first-steps' },
                        { text: '경험자를 위한 시스템 읽기', link: '/developer/system-walkthrough' },
                        { text: '아키텍처 개요', link: '/architecture/overview' },
                        { text: '런타임 아키텍처', link: '/architecture/runtime' },
                        { text: '관리자 콘솔', link: '/admin-console' },
                        { text: '릴리스 운영 매뉴얼', link: '/release-operations' },
                        { text: '요청·턴·저장 흐름', link: '/developer/request-turn-persistence' },
                        { text: '도메인 로직과 핵심 클래스', link: '/developer/domain-and-classes' },
                        { text: '파일 지도와 변경 절차', link: '/developer/code-map' },
                    ],
                },
            ],
            '/user/': playerGuideSections.map(([text, items]) => ({
                text,
                items: items.map(([page, title]) => ({
                    text: title,
                    link: page === 'index' ? '/user/' : '/user/' + page,
                })),
            })),
        },
        search: {
            provider: 'local',
            options: { _render: renderGuideSearch },
        },
        outline: {
            level: [2, 3],
            label: '이 페이지에서',
        },
        docFooter: {
            prev: '이전',
            next: '다음',
        },
        lastUpdated: {
            text: '마지막 변경',
        },
        footer: {
            message: '현재 구현을 설명하는 문서입니다. 코드와 검증 범위를 함께 확인해 주세요.',
        },
    },
});
