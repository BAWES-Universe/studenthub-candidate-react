import { ProfileSessionError } from '@/providers/logged-in/account.service';

export type CivilSaveOutcome =
    | { status: 'saved' }
    | { status: 'stopped' }
    | { status: 'upload-failed' }
    | { status: 'rejected'; message: unknown };

export type CivilSaveSource = 'profile' | 'entered' | 'superseded';

let nextCivilSaveId = 0;

/** One id per Save click. An older callback must not replace a newer Civil ID. */
export function beginCivilSave(): number {
    nextCivilSaveId += 1;
    return nextCivilSaveId;
}

export function civilSaveIsLatest(saveId: number): boolean {
    return saveId === nextCivilSaveId;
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
            usedEnteredValues = true;
        }
    }

    if (!allowed()) {
        return { status: 'stopped' };
    }

    if (superseded) {
        await deps.onSaved(null, false, 'superseded');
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
