import { describe, expect, it } from 'vitest';
import { civilExpiryLabel, civilExpiryProblem, civilIdEditRequest, civilPhotoDisplayUrl, civilPhotoSidePresent, civilRemovalSucceeded, dateForStoredCivilExpiry, dateFromCivilPicker, kuwaitCalendarDay, retainCivilPhotoKey } from '../src/providers/logged-in/civil-id-display';

const bucket = 'http://127.0.0.1:22180/';

describe('civil photo display', () => {
    it('keeps a stored photos/ key from being prefixed twice', () => {
        expect(civilPhotoDisplayUrl('photos/civil-front.png', bucket))
            .toBe('http://127.0.0.1:22180/photos/civil-front.png');
    });

    it('adds the photos folder for a bare filename', () => {
        expect(civilPhotoDisplayUrl('civil-front.png', bucket))
            .toBe('http://127.0.0.1:22180/photos/civil-front.png');
    });

    it('returns null when nothing is stored', () => {
        expect(civilPhotoDisplayUrl('  ', bucket)).toBeNull();
        expect(civilPhotoDisplayUrl(null, bucket)).toBeNull();
    });

    it('keeps the stored key when a preview would fail', () => {
        expect(retainCivilPhotoKey('photos/civil-front.png')).toBe('photos/civil-front.png');
        expect(retainCivilPhotoKey('')).toBeNull();
    });
});

describe('civil id save request', () => {
    const storedExpiry = '2027-06-01T00:00:00.000Z';

    it('sends a replacement with the date entered for the new card', () => {
        const entered = '2028-10-14T00:00:00.000Z';
        const body = civilIdEditRequest({
            civilId: '290101400004',
            expiryIso: entered,
            pendingFrontKey: 'new-front.png',
            pendingBackKey: 'new-back.png',
        });

        expect(body.civil_expiry_date).toBe(entered);
        expect(body.civil_expiry_date).not.toBe(storedExpiry);
        expect(body.civil_photo_front).toBe('new-front.png');
        expect(body.civil_photo_back).toBe('new-back.png');
        expect(body).not.toHaveProperty('candidate_civil_expiry_date');
    });

    it('treats a pending file as the missing side and keeps a stored side', () => {
        expect(civilPhotoSidePresent('', true)).toBe(true);
        expect(civilPhotoSidePresent('front.png', false)).toBe(true);
        expect(civilPhotoSidePresent('', false)).toBe(false);
        expect(civilPhotoSidePresent(null, false)).toBe(false);
        expect(civilPhotoSidePresent('front.png', false) && !civilPhotoSidePresent('', false)).toBe(true);
    });

    it('rejects yesterday and today in Kuwait and keeps tomorrow', () => {
        const now = new Date('2026-12-01T12:00:00.000Z');
        const yesterday = dateForStoredCivilExpiry('2026-11-30') as Date;
        const today = dateForStoredCivilExpiry('2026-12-01') as Date;
        const tomorrow = dateForStoredCivilExpiry('2026-12-02') as Date;

        expect(civilExpiryProblem(yesterday, now)).toBe('expired');
        expect(civilExpiryProblem(today, now)).toBe('expired');
        expect(civilExpiryProblem(tomorrow, now)).toBeNull();
        expect(kuwaitCalendarDay(tomorrow)).toBe('2026-12-02');
    });

    it('stores the Kuwait day when midnight there is still the previous UTC day', () => {
        const kuwaitMidnight = new Date('2026-12-01T21:00:00.000Z');
        expect(kuwaitMidnight.toISOString().slice(0, 10)).toBe('2026-12-01');
        expect(kuwaitCalendarDay(kuwaitMidnight)).toBe('2026-12-02');
        expect(kuwaitCalendarDay(dateForStoredCivilExpiry('2026-12-02') as Date)).toBe('2026-12-02');
    });

    it('leaves stored photos unchanged when no replacement was chosen', () => {
        const body = civilIdEditRequest({
            civilId: '290101400004',
            expiryIso: '2028-10-14T00:00:00.000Z',
        });

        expect(body).toEqual({
            civil_id: '290101400004',
            civil_expiry_date: '2028-10-14T00:00:00.000Z',
        });
    });
});

describe('civil expiry picker', () => {
    it('keeps the selected calendar day from a late local time', () => {
        const picked = dateFromCivilPicker('2031-06-17T22:00:00');
        expect(picked).not.toBeNull();
        expect(kuwaitCalendarDay(picked as Date)).toBe('2031-06-17');
    });

    it('shows the selected day after it is saved and reopened', () => {
        const picked = dateFromCivilPicker('2031-06-17T09:00:00.000Z');
        const reopened = dateForStoredCivilExpiry('2031-06-17');
        expect(civilExpiryLabel(picked)).toBe('17/06/2031');
        expect(civilExpiryLabel(reopened)).toBe('17/06/2031');
        expect(civilExpiryLabel(new Date('2031-06-17T09:00:00.000Z'))).toBe('17/06/2031');
    });
});

describe('civil photo removal', () => {
    it('clears the side only after the API confirms the removal', () => {
        expect(civilRemovalSucceeded({ operation: 'success' })).toBe(true);
        expect(civilRemovalSucceeded({ operation: 'error' })).toBe(false);
        expect(civilRemovalSucceeded(null)).toBe(false);
    });
});
