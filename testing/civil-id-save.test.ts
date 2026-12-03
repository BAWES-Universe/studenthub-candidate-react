import { describe, expect, it } from 'vitest';
import { ProfileSessionError } from '../src/providers/logged-in/account.service';
import { applyCivilRemoval, runExistingCivilSave } from '../src/providers/logged-in/civil-id-save';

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
});
