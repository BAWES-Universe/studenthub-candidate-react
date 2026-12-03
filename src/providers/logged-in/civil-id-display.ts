/**
 * Civil ID photo display.
 * The stored key is the permanent object name. A failed preview must not clear it.
 */

export function civilPhotoDisplayUrl(stored: string | null | undefined, bucketBase: string): string | null {
    if (stored == null) {
        return null;
    }

    const trimmed = String(stored).trim().replace(/^\/+/, '');
    if (!trimmed) {
        return null;
    }

    let key = trimmed;
    if (trimmed.startsWith('candidate-civil-id/')) {
        const baseName = trimmed.slice('candidate-civil-id/'.length).split('/').pop() || '';
        key = baseName ? `photos/${baseName}` : '';
    } else if (!trimmed.startsWith('photos/')) {
        key = `photos/${trimmed}`;
    }

    if (!key) {
        return null;
    }

    const base = bucketBase.endsWith('/') ? bucketBase : `${bucketBase}/`;
    return base + key;
}

/**
 * Body for an existing student's Save. Photo keys are included only for files
 * chosen in this edit. The expiry is the date in the form, never the stored date.
 */
export function civilIdEditRequest(input: {
    civilId: string;
    expiryIso: string;
    pendingFrontKey?: string | null;
    pendingBackKey?: string | null;
}) {
    const body: {
        civil_id: string;
        civil_expiry_date: string;
        civil_photo_front?: string;
        civil_photo_back?: string;
    } = {
        civil_id: input.civilId,
        civil_expiry_date: input.expiryIso,
    };

    if (input.pendingFrontKey) {
        body.civil_photo_front = input.pendingFrontKey;
    }
    if (input.pendingBackKey) {
        body.civil_photo_back = input.pendingBackKey;
    }

    return body;
}

const CIVIL_ID_TIME_ZONE = 'Asia/Kuwait';

/** Kuwait calendar day, YYYY-MM-DD. The expiry rule uses this day. */
export function kuwaitCalendarDay(value: Date): string {
    const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: CIVIL_ID_TIME_ZONE,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).formatToParts(value);
    const year = parts.find((part) => part.type === 'year')?.value;
    const month = parts.find((part) => part.type === 'month')?.value;
    const day = parts.find((part) => part.type === 'day')?.value;
    return `${year}-${month}-${day}`;
}

/**
 * A date picker value keeps the calendar day the student selected.
 * A late local time must not become the next day in Kuwait.
 */
export function dateFromCivilPicker(value: string | null | undefined): Date | null {
    if (!value) {
        return null;
    }
    const match = /^(\d{4}-\d{2}-\d{2})/.exec(value);
    if (match) {
        return dateForStoredCivilExpiry(match[1]) ?? null;
    }
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * The day shown for a civil expiry. The stored instant is 09:00 UTC on the
 * selected calendar day, so the label uses that UTC day in every timezone.
 */
export function civilExpiryLabel(value: Date | string | null | undefined): string {
    if (!value) {
        return '';
    }
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) {
        return '';
    }
    const day = String(date.getUTCDate()).padStart(2, '0');
    const month = String(date.getUTCMonth() + 1).padStart(2, '0');
    const year = String(date.getUTCFullYear());
    return `${day}/${month}/${year}`;
}

/** A stored Y-m-d shown at Kuwait noon, so refresh keeps the selected day. */
export function dateForStoredCivilExpiry(stored: string | null | undefined): Date | undefined {
    if (!stored) {
        return undefined;
    }
    const day = String(stored).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
        return undefined;
    }
    return new Date(`${day}T09:00:00.000Z`);
}

/**
 * Today and any earlier Kuwait day are not a future expiry.
 * Returns the English sentence key the form should show.
 */
export function civilExpiryProblem(selected: Date, now: Date): 'expired' | 'too-far' | null {
    if (!(selected instanceof Date) || Number.isNaN(selected.getTime())) {
        return 'expired';
    }
    const day = kuwaitCalendarDay(selected);
    const today = kuwaitCalendarDay(now);
    if (day <= today) {
        return 'expired';
    }
    const [year, month, date] = today.split('-').map(Number);
    const latest = kuwaitCalendarDay(new Date(Date.UTC(year + 10, month - 1, date, 9, 0, 0)));
    if (day > latest) {
        return 'too-far';
    }
    return null;
}

/** A side counts as present when a photo is already stored or a file is selected. */
export function civilPhotoSidePresent(stored: string | null | undefined, hasPendingFile: boolean): boolean {
    if (hasPendingFile) {
        return true;
    }
    return Boolean(stored && String(stored).trim());
}

/** The photo leaves the form only after the API reports that removal succeeded. */
export function civilRemovalSucceeded(response: { operation?: string } | null | undefined): boolean {
    return !!response && response.operation === 'success';
}

/** A preview failure keeps the stored document key. */
export function retainCivilPhotoKey(stored: string | null | undefined): string | null {
    if (stored == null) {
        return null;
    }
    const trimmed = String(stored).trim();
    return trimmed === '' ? null : trimmed;
}
