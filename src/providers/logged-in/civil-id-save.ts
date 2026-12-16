import { ProfileSessionError } from '@/providers/logged-in/account.service';

export type CivilSaveOutcome =
    | { status: 'saved' }
    | { status: 'stopped' }
    | { status: 'upload-failed' }
    | { status: 'rejected'; message: unknown };

export type CivilSaveSource = 'profile' | 'entered' | 'superseded' | 'refresh-failed';

let nextCivilSaveId = 0;

/** One id per Save click. An older callback must not replace a newer Civil ID. */
export function beginCivilSave(): number {
    nextCivilSaveId += 1;
    return nextCivilSaveId;
}

export function civilSaveIsLatest(saveId: number): boolean {
    return saveId === nextCivilSaveId;
}

export type CivilCardSnapshot = {
    id: string;
    expiry: string;
    front: string;
    back: string;
};

/** The Civil ID fields a profile body can replace. The expiry is the calendar day only. */
export function civilCardSnapshot(record: {
    candidate_civil_id?: string | null;
    candidate_civil_expiry_date?: string | null;
    candidate_civil_photo_front?: string | null;
    candidate_civil_photo_back?: string | null;
} | null | undefined): CivilCardSnapshot | null {
    if (!record) {
        return null;
    }
    return {
        id: String(record.candidate_civil_id || '').trim(),
        expiry: String(record.candidate_civil_expiry_date || '').slice(0, 10),
        front: String(record.candidate_civil_photo_front || '').trim(),
        back: String(record.candidate_civil_photo_back || '').trim(),
    };
}

export function sameCivilCard(left: CivilCardSnapshot | null, right: CivilCardSnapshot | null): boolean {
    if (!left || !right) {
        return false;
    }
    return left.id === right.id
        && left.expiry === right.expiry
        && left.front === right.front
        && left.back === right.back;
}

/**
 * A profile read started before an upload finished must not replace that photo.
 * A read started after the upload may apply.
 */
export function openingProfileMayApply(uploadsWhenReadStarted: number, uploadsNow: number): boolean {
    return uploadsNow === uploadsWhenReadStarted;
}

/**
 * The card we had before Save is an unchanged cache.
 * The submitted card, or any other card, is a fresh record.
 */
export function confirmedCivilRefresh(
    before: CivilCardSnapshot | null,
    submitted: CivilCardSnapshot | null,
    received: CivilCardSnapshot | null,
): boolean {
    if (!received || !submitted) {
        return false;
    }
    if (sameCivilCard(received, submitted)) {
        return true;
    }
    if (before && sameCivilCard(received, before)) {
        return false;
    }
    return true;
}

/** True when the store still shows the card from before this Save. */
export function storeStillHasOpeningCard(
    before: CivilCardSnapshot | null,
    submitted: CivilCardSnapshot | null,
    current: CivilCardSnapshot | null,
): boolean {
    if (!before || !current || !submitted) {
        return false;
    }
    if (sameCivilCard(current, submitted)) {
        return false;
    }
    return sameCivilCard(current, before);
}

/**
 * An existing student's Civil ID save belongs to the sign-in that started it.
 * A later sign-in stops the upload, the submit, the profile read, and the
 * success message. A failed follow-up read keeps the entered values only
 * while that same sign-in is still current.
 */
export async function runExistingCivilSave<T>(deps: {
    startedToken: string | null;
    currentToken: () => string | null;
    /** False once a newer Save click owns this Civil ID. An older attempt must not start another upload, update, or profile read. */
    stillOwnsSave?: () => boolean;
    uploads: Array<() => Promise<void>>;
    submit: () => Promise<{ operation?: string; message?: unknown }>;
    readProfile: () => Promise<T>;
    onSaved: (profile: T | null, usedEnteredValues: boolean, source?: CivilSaveSource) => void | Promise<void>;
}): Promise<CivilSaveOutcome> {
    const current = () => !!deps.startedToken && deps.currentToken() === deps.startedToken;
    const allowed = () => current() && (!deps.stillOwnsSave || deps.stillOwnsSave());

    if (!allowed()) {
        return { status: 'stopped' };
    }

    for (const upload of deps.uploads) {
        if (!allowed()) {
            return { status: 'stopped' };
        }
        try {
            await upload();
        } catch {
            if (!allowed()) {
                return { status: 'stopped' };
            }
            return { status: 'upload-failed' };
        }
        if (!allowed()) {
            return { status: 'stopped' };
        }
    }

    if (!allowed()) {
        return { status: 'stopped' };
    }

    let response: { operation?: string; message?: unknown };
    try {
        response = await deps.submit();
    } catch (error) {
        if (!allowed()) {
            return { status: 'stopped' };
        }
        throw error;
    }
    if (!allowed()) {
        return { status: 'stopped' };
    }
    if (response.operation !== 'success') {
        return { status: 'rejected', message: response.message };
    }

    let profile: T | null = null;
    let usedEnteredValues = false;
    let superseded = false;
    let refreshFailed = false;
    try {
        profile = await deps.readProfile();
    } catch (error) {
        if (!allowed()) {
            return { status: 'stopped' };
        }
        if (error instanceof ProfileSessionError && error.reason !== 'superseded') {
            return { status: 'stopped' };
        }
        if (error instanceof ProfileSessionError) {
            if (!allowed()) {
                return { status: 'stopped' };
            }
            superseded = true;
        } else {
            refreshFailed = true;
        }
    }

    if (!allowed()) {
        return { status: 'stopped' };
    }

    if (superseded) {
        await deps.onSaved(null, false, 'superseded');
        return { status: 'saved' };
    }

    if (refreshFailed) {
        await deps.onSaved(null, false, 'refresh-failed');
        return { status: 'saved' };
    }

    await deps.onSaved(profile, usedEnteredValues, usedEnteredValues ? 'entered' : 'profile');
    return { status: 'saved' };
}

/**
 * The files chosen when Save starts. A later selection is a different save.
 */
export function bindCivilReplacementUploads(
    files: { front: File | null; back: File | null },
    upload: (file: File) => Promise<string>,
): {
    uploads: Array<() => Promise<void>>;
    keys: { front?: string; back?: string };
} {
    const keys: { front?: string; back?: string } = {};
    return {
        keys,
        uploads: [
            async () => {
                if (files.front) {
                    keys.front = await upload(files.front);
                }
            },
            async () => {
                if (files.back) {
                    keys.back = await upload(files.back);
                }
            },
        ],
    };
}

export function userWithoutCivilPhoto<T extends {
    candidate_civil_photo_front?: string | null;
    candidate_civil_photo_back?: string | null;
}>(user: T, side: 'front' | 'back'): T {
    if (side === 'front') {
        return { ...user, candidate_civil_photo_front: null };
    }
    return { ...user, candidate_civil_photo_back: null };
}

export type CivilRemovalOutcome = 'removed' | 'failed' | 'stopped';

/**
 * Remove belongs to the sign-in that requested it. A later sign-in drops the
 * result, so the old page does not clear a photo or show a message.
 */
export async function applyCivilRemoval(deps: {
    startedToken: string | null;
    currentToken: () => string | null;
    remove: () => Promise<{ operation?: string } | null | undefined>;
    onRemoved: () => void;
    onFailed: () => void;
}): Promise<CivilRemovalOutcome> {
    const current = () => !!deps.startedToken && deps.currentToken() === deps.startedToken;
    if (!current()) {
        return 'stopped';
    }

    let response: { operation?: string } | null | undefined;
    try {
        response = await deps.remove();
    } catch {
        if (!current()) {
            return 'stopped';
        }
        deps.onFailed();
        return 'failed';
    }

    if (!current()) {
        return 'stopped';
    }
    if (response?.operation !== 'success') {
        deps.onFailed();
        return 'failed';
    }

    deps.onRemoved();
    return 'removed';
}
