import { profileResponseIsStale } from '@/providers/logged-in/account.service';

export type CivilSaveOutcome =
    | { status: 'saved' }
    | { status: 'stopped' }
    | { status: 'upload-failed' }
    | { status: 'rejected'; message: unknown };

/**
 * An existing student's Civil ID save belongs to the sign-in that started it.
 * A later sign-in stops the upload, the submit, the profile read, and the
 * success message. A failed follow-up read keeps the entered values only
 * while that same sign-in is still current.
 */
export async function runExistingCivilSave<T>(deps: {
    startedToken: string | null;
    currentToken: () => string | null;
    uploads: Array<() => Promise<void>>;
    submit: () => Promise<{ operation?: string; message?: unknown }>;
    readProfile: () => Promise<T>;
    onSaved: (profile: T | null, usedEnteredValues: boolean) => void;
}): Promise<CivilSaveOutcome> {
    const current = () => !!deps.startedToken && deps.currentToken() === deps.startedToken;

    if (!current()) {
        return { status: 'stopped' };
    }

    for (const upload of deps.uploads) {
        if (!current()) {
            return { status: 'stopped' };
        }
        try {
            await upload();
        } catch {
            if (!current()) {
                return { status: 'stopped' };
            }
            return { status: 'upload-failed' };
        }
    }

    if (!current()) {
        return { status: 'stopped' };
    }

    let response: { operation?: string; message?: unknown };
    try {
        response = await deps.submit();
    } catch (error) {
        if (!current()) {
            return { status: 'stopped' };
        }
        throw error;
    }
    if (!current()) {
        return { status: 'stopped' };
    }
    if (response.operation !== 'success') {
        return { status: 'rejected', message: response.message };
    }

    let profile: T | null = null;
    let usedEnteredValues = false;
    try {
        profile = await deps.readProfile();
    } catch (error) {
        if (!current() || profileResponseIsStale(error)) {
            return { status: 'stopped' };
        }
        usedEnteredValues = true;
    }

    if (!current()) {
        return { status: 'stopped' };
    }

    deps.onSaved(profile, usedEnteredValues);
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
