import {
    createFullRealtimeReadModelInvalidation,
    hasRealtimeReadModelInvalidation,
    mergeRealtimeReadModelInvalidations,
    resolveRealtimeReadModelInvalidation,
    type PublicRealtimeEvent,
    type RealtimeEvent,
    type RealtimeReadModelChanges,
    type RealtimeViewerIdentity,
} from '@sammo-ts/common';
import { MESSAGE_MAILBOX_NATIONAL_BASE, MESSAGE_MAILBOX_PUBLIC } from '@sammo-ts/logic';

const anonymous: RealtimeViewerIdentity = { generalId: null, cityId: null, nationId: null };

const isMailboxRelevant = (mailbox: number, identity: RealtimeViewerIdentity): boolean =>
    mailbox === MESSAGE_MAILBOX_PUBLIC ||
    (identity.generalId !== null && mailbox === identity.generalId) ||
    (identity.nationId !== null && mailbox === MESSAGE_MAILBOX_NATIONAL_BASE + identity.nationId);

const eventChanges = (event: RealtimeEvent): RealtimeReadModelChanges | null => {
    if (event.type === 'readModelChanged') return event.changes;
    if (event.type === 'turnCompleted') return event.changes ?? null;
    return null;
};

export type RealtimeSubscriptionScope = 'dashboard' | 'tournament';

/** Keeps page-family projection traffic off the dashboard subscription and vice versa. */
export const shouldForwardRealtimeEvent = (event: RealtimeEvent, scope: RealtimeSubscriptionScope): boolean =>
    scope === 'tournament'
        ? event.type === 'tournamentProjectionChanged'
        : event.type !== 'tournamentProjectionChanged';

export const shouldReloadRealtimeViewerIdentity = (event: RealtimeEvent, identity: RealtimeViewerIdentity): boolean => {
    if (identity.generalId === null) return false;
    const changes = eventChanges(event);
    if (!changes) return false;
    const generalId = identity.generalId;
    if (identity.nationId !== null && changes.nationIds.includes(identity.nationId)) return true;
    return (
        changes.generalIds.includes(generalId) ||
        changes.mapGeneralIds?.includes(generalId) ||
        changes.frontStatusGeneralIds?.includes(generalId) ||
        changes.frontStatusActorIds?.includes(generalId) ||
        changes.lobbyGeneralIds?.includes(generalId) ||
        changes.reservedGeneralIds.includes(generalId) ||
        changes.recordGeneralIds.includes(generalId)
    );
};

// 구독 범위만 판정한다. 장수나 소속을 다시 읽을 가능성이 있으면 이전 범위만으로
// 제외하지 않는다. 메시지·대회와 변경 내역 없는 구버전 신호는 기존 변환기를 거친다.
export const matchesRealtimeViewer = (event: RealtimeEvent, identity: RealtimeViewerIdentity): boolean => {
    const changes = eventChanges(event);
    return (
        !changes ||
        shouldReloadRealtimeViewerIdentity(event, identity) ||
        hasRealtimeReadModelInvalidation(resolveRealtimeReadModelInvalidation(changes, identity))
    );
};

/**
 * Converts an internal Redis event to the minimal browser contract. Empty
 * clock-only turn events are suppressed; the remaining payload never includes
 * entity IDs, wall-clock timestamps, logical turn times, or revisions.
 */
export const toPublicRealtimeEvent = (
    event: RealtimeEvent,
    identities: readonly RealtimeViewerIdentity[],
    createRefreshGrant: () => string
): PublicRealtimeEvent | null => {
    const viewers = identities.length > 0 ? identities : [anonymous];
    if (event.type === 'messageCreated' || event.type === 'messagesChanged') {
        const mailboxes =
            event.type === 'messageCreated' ? (event.msgType === 'diplomacy' ? [] : [event.mailbox]) : event.mailboxes;
        const diplomacyMailboxes =
            event.type === 'messageCreated'
                ? event.msgType === 'diplomacy'
                    ? [event.mailbox]
                    : []
                : (event.diplomacyMailboxes ?? []);
        return viewers.some(
            (identity) =>
                mailboxes.some((mailbox) => isMailboxRelevant(mailbox, identity)) ||
                (identity.canReadDiplomacy &&
                    diplomacyMailboxes.some((mailbox) => isMailboxRelevant(mailbox, identity)))
        )
            ? { type: 'messagesInvalidated', refreshGrant: createRefreshGrant() }
            : null;
    }

    if (event.type === 'tournamentChanged') {
        return {
            type: 'readModelInvalidated',
            refreshGrant: createRefreshGrant(),
            invalidation: {
                context: false,
                lobby: false,
                map: false,
                commands: false,
                contacts: false,
                boardAccess: false,
                reservedTurns: false,
                records: false,
                frontStatus: false,
                tournament: true,
            },
        };
    }

    if (event.type === 'tournamentProjectionChanged') {
        return {
            type: 'tournamentViewInvalidated',
            refreshGrant: createRefreshGrant(),
            invalidation: {
                snapshot: event.invalidation.snapshot === true,
                betting: event.invalidation.betting === true,
                rankings: event.invalidation.rankings === true,
            },
        };
    }

    if (event.type === 'turnCompleted' && !event.changes) {
        return {
            type: 'readModelInvalidated',
            refreshGrant: createRefreshGrant(),
            invalidation: createFullRealtimeReadModelInvalidation(),
        };
    }

    const changes = eventChanges(event);
    if (!changes) return null;
    // Reloading often yields the same IDs. Read-model flags depend only on these
    // IDs, while mailbox permission above is evaluated for each identity.
    const first = viewers[0]!;
    let invalidation = resolveRealtimeReadModelInvalidation(changes, first);
    for (let index = 1; index < viewers.length; index++) {
        const next = viewers[index]!;
        if (next.generalId === first.generalId && next.cityId === first.cityId && next.nationId === first.nationId)
            continue;
        invalidation = mergeRealtimeReadModelInvalidations(
            invalidation,
            resolveRealtimeReadModelInvalidation(changes, next)
        );
    }
    if (!hasRealtimeReadModelInvalidation(invalidation)) return null;
    return { type: 'readModelInvalidated', invalidation, refreshGrant: createRefreshGrant() };
};
