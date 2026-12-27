import type { General, GeneralTriggerState } from '@sammo-ts/logic/domain/entities.js';
import { consumeEquippedItemCharge } from './inventory.js';

export { listEquippedItemKeys } from './inventory.js';

export const consumeItemRemain = <TriggerState extends GeneralTriggerState>(
    general: General<TriggerState>,
    itemKey: string,
    fallbackRemain = 1
): boolean => {
    return consumeEquippedItemCharge(general, 'item', itemKey, fallbackRemain);
};
