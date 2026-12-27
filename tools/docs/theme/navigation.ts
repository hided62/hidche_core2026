import { shallowRef } from 'vue';
import type { EnhanceAppContext } from 'vitepress';

// 검색 결과를 Enter로 열면 같은 페이지에서 hashchange가 발생하지 않는다.
// 검색 미리보기용 임시 Vue 앱에는 router가 없으므로 실제 문서에만 이동을 알린다.
export function setupGuideNavigation({ app, router }: EnhanceAppContext): void {
    const revision = shallowRef(0);
    app.provide('guideNavigation', revision);
    const previous = router.onAfterRouteChange;
    router.onAfterRouteChange = async (to) => {
        await previous?.(to);
        revision.value++;
    };
}
