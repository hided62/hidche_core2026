import { expect, type Locator, type Page } from '@playwright/test';

export const expectActionBeforeCancel = async (buttons: Locator, action: string): Promise<void> => {
    await expect(buttons).toHaveText([action, '취소']);
    const [left, right] = await buttons.evaluateAll((elements) =>
        elements.map((element) => {
            const { left, right, top, bottom } = element.getBoundingClientRect();
            return { left, right, top, bottom };
        })
    );
    expect(left.right).toBeLessThanOrEqual(right.left);
    expect(Math.max(left.top, right.top)).toBeLessThan(Math.min(left.bottom, right.bottom));
};

export const acceptAppConfirmation = async (page: Page, message: string): Promise<void> => {
    const dialog = page.getByTestId('game-notice-dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(message);
    await expectActionBeforeCancel(dialog.getByRole('button'), '확인');
    await dialog.getByRole('button', { name: '확인', exact: true }).click();
    await expect(dialog).toBeHidden();
};
