import { describe, expect, it } from 'vitest';
import { ProfileSessionError } from '../src/providers/logged-in/account.service';
import { applyCivilRemoval, bindCivilReplacementUploads, civilCardSnapshot, confirmedCivilRefresh, openingProfileMayApply, runExistingCivilSave, storeStillHasOpeningCard, userWithoutCivilPhoto } from '../src/providers/logged-in/civil-id-save';

describe('existing civil id save session', () => {
    it('does not submit after the sign-in changes during a delayed upload', async () => {
        let token: string | null = 'student-a';
        let posted = false;
        let finished = false;

        const outcome = await runExistingCivilSave({
            startedToken: 'student-a',
            currentToken: () => token,
            uploads: [() => new Promise((resolve) => {
                setTimeout(() => {
                    token = 'student-b';
                    resolve();
                }, 20);
            })],
            submit: async () => {
                posted = true;
                return { operation: 'success' };
            },
            readProfile: async () => ({ candidate_id: 1 }),
            onSaved: () => {
                finished = true;
            },
        });

        expect(outcome.status).toBe('stopped');
        expect(posted).toBe(false);
        expect(finished).toBe(false);
    });

    it('does not keep the previous student after a delayed profile read', async () => {
        let token: string | null = 'student-a';
        let finished = false;

        const outcome = await runExistingCivilSave({
            startedToken: 'student-a',
            currentToken: () => token,
            uploads: [async () => undefined],
            submit: async () => ({ operation: 'success' }),
            readProfile: () => new Promise((_, reject) => {
                setTimeout(() => {
                    token = 'student-b';
                    reject(new ProfileSessionError());
                }, 20);
            }),
            onSaved: () => {
                finished = true;
            },
        });

        expect(outcome.status).toBe('stopped');
        expect(finished).toBe(false);
    });

    it('reports a failed refresh without closing the save as a completed profile', async () => {
        let usedEntered = false;
        let source: string | undefined;

        const outcome = await runExistingCivilSave({
            startedToken: 'student-a',
            currentToken: () => 'student-a',
            uploads: [async () => undefined],
            submit: async () => ({ operation: 'success' }),
            readProfile: async () => {
                throw new Error('network');
            },
            onSaved: (_profile, fallback, reported) => {
                usedEntered = fallback;
                source = reported;
            },
        });

        expect(outcome.status).toBe('saved');
        expect(usedEntered).toBe(false);
        expect(source).toBe('refresh-failed');
    });

    it('does not upload the back after the sign-in changes between the two photos', async () => {
        let token: string | null = 'student-a';
        const uploaded: string[] = [];
        let posted = false;

        const outcome = await runExistingCivilSave({
            startedToken: 'student-a',
            currentToken: () => token,
            uploads: [
                async () => {
                    uploaded.push('front');
                    token = 'student-b';
                },
                async () => {
                    uploaded.push('back');
                },
            ],
            submit: async () => {
                posted = true;
                return { operation: 'success' };
            },
            readProfile: async () => ({ candidate_id: 1 }),
            onSaved: () => undefined,
        });

        expect(outcome.status).toBe('stopped');
        expect(uploaded).toEqual(['front']);
        expect(posted).toBe(false);
    });

    it('does not apply a removal after the sign-in changes', async () => {
        let token: string | null = 'student-a';
        let cleared = false;
        let failed = false;

        const outcome = await applyCivilRemoval({
            startedToken: 'student-a',
            currentToken: () => token,
            remove: () => new Promise((resolve) => {
                setTimeout(() => {
                    token = 'student-b';
                    resolve({ operation: 'success' });
                }, 20);
            }),
            onRemoved: () => {
                cleared = true;
            },
            onFailed: () => {
                failed = true;
            },
        });

        expect(outcome).toBe('stopped');
        expect(cleared).toBe(false);
        expect(failed).toBe(false);
    });

    it('does not report an upload error after the sign-in changes', async () => {
        let token: string | null = 'student-a';

        const outcome = await runExistingCivilSave({
            startedToken: 'student-a',
            currentToken: () => token,
            uploads: [async () => {
                token = 'student-b';
                throw new Error('upload failed');
            }],
            submit: async () => ({ operation: 'success' }),
            readProfile: async () => ({ candidate_id: 1 }),
            onSaved: () => undefined,
        });

        expect(outcome.status).toBe('stopped');
    });

    it('uploads the photos captured when Save starts', async () => {
        const captured = {
            front: new File(['front'], 'front-at-save.png', { type: 'image/png' }),
            back: null as File | null,
        };
        const holder = { ...captured };
        const plan = bindCivilReplacementUploads(captured, async (file) => file.name);
        holder.back = new File(['later'], 'back-during-save.png', { type: 'image/png' });

        await plan.uploads[0]();
        await plan.uploads[1]();

        expect(plan.keys.front).toBe('front-at-save.png');
        expect(plan.keys.back).toBeUndefined();
        expect(holder.back?.name).toBe('back-during-save.png');
    });

    it('keeps both photo removals when they finish out of order', () => {
        const started = {
            candidate_civil_photo_front: 'front.png',
            candidate_civil_photo_back: 'back.png',
        };
        const afterFront = userWithoutCivilPhoto(started, 'front');
        const afterBoth = userWithoutCivilPhoto({
            ...afterFront,
            candidate_civil_photo_front: afterFront.candidate_civil_photo_front,
        }, 'back');
        const staleBack = userWithoutCivilPhoto(started, 'back');

        expect(afterBoth.candidate_civil_photo_front).toBeNull();
        expect(afterBoth.candidate_civil_photo_back).toBeNull();
        expect(staleBack.candidate_civil_photo_front).toBe('front.png');
    });
});

describe('civil id refresh decisions', () => {
    const before = civilCardSnapshot({
        candidate_civil_id: '290010112345',
        candidate_civil_expiry_date: '2028-10-14',
        candidate_civil_photo_front: 'old-front.png',
        candidate_civil_photo_back: 'old-back.png',
    });
    const submitted = civilCardSnapshot({
        candidate_civil_id: '290010113031',
        candidate_civil_expiry_date: '2031-01-01',
        candidate_civil_photo_front: 'new-front.png',
        candidate_civil_photo_back: 'old-back.png',
    });

    it('does not let a profile read that started first erase an acknowledged upload', () => {
        expect(openingProfileMayApply(0, 1)).toBe(false);
        expect(openingProfileMayApply(1, 1)).toBe(true);
    });

    it('treats the card from before Save as a cache and a different card as fresh', () => {
        expect(confirmedCivilRefresh(before, submitted, before)).toBe(false);
        expect(confirmedCivilRefresh(before, submitted, submitted)).toBe(true);
        expect(confirmedCivilRefresh(before, submitted, civilCardSnapshot({
            candidate_civil_id: '290010119999',
            candidate_civil_expiry_date: '2032-06-01',
            candidate_civil_photo_front: 'staff-front.png',
            candidate_civil_photo_back: 'staff-back.png',
        }))).toBe(true);
        expect(storeStillHasOpeningCard(before, submitted, before)).toBe(true);
        expect(storeStillHasOpeningCard(before, submitted, submitted)).toBe(false);
    });
});
