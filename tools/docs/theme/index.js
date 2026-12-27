import DefaultTheme from 'vitepress/theme';
import { h } from 'vue';
import { setupGuideNavigation } from './navigation';
import './guide.css';

export default {
    extends: DefaultTheme,
    enhanceApp: setupGuideNavigation,
    Layout() {
        return h(DefaultTheme.Layout, null, {
            'nav-bar-content-after': () =>
                h('a', { class: 'game-link', href: '/gateway/', target: '_self' }, '게임으로'),
        });
    },
};
