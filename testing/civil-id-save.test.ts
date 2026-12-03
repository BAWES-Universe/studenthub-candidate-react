import { describe, expect, it } from 'vitest';
import { ProfileSessionError } from '../src/providers/logged-in/account.service';
import { applyCivilRemoval, bindCivilReplacementUploads, runExistingCivilSave, userWithoutCivilPhoto } from '../src/providers/logged-in/civil-id-save';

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

    it('keeps the entered values when the follow-up read fails for the same sign-in', async () => {
        let usedEntered = false;

        const outcome = await runExistingCivilSave({
            startedToken: 'student-a',
            currentToken: () => 'student-a',
            uploads: [async () => undefined],
            submit: async () => ({ operation: 'success' }),
            readProfile: async () => {
                throw new Error('network');
            },
            onSaved: (_profile, fallback) => {
                usedEntered = fallback;
            },
        });

        expect(outcome.status).toBe('saved');
        expect(usedEntered).toBe(true);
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
