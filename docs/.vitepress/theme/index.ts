import DefaultTheme from 'vitepress/theme';
import { setupGuideNavigation } from '../../../tools/docs/theme/navigation';

export default {
    extends: DefaultTheme,
    enhanceApp: setupGuideNavigation,
};
