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
            return { status: 'upload-failed' };
        }
    }

    if (!current()) {
        return { status: 'stopped' };
    }

    const response = await deps.submit();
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
