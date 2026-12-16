import { describe, expect, it } from 'vitest';
import { ProfileSessionError } from '../src/providers/logged-in/account.service';
import {
  beginEditorAction,
  beginProfileRead,
  commitEditorSave,
  editorActionCanApply,
  editorActionCanNavigate,
  profileReadIsCurrent,
  type EditorAction,
} from '../src/providers/logged-in/profile-step';

function session(token: string | null, candidateId: string | number | null) {
  return {
    auth: { token },
    user: { user: candidateId == null ? null : { candidate_id: candidateId } },
  };
}

describe('a delayed profile save', () => {
  const started = beginEditorAction(session('token-72', 72), '/objective?from=home');

  it('does not restore the previous student after logout or an account switch', () => {
    const applied: string[] = [];
    const navigated: string[] = [];
    const finish = (state: ReturnType<typeof session>) => commitEditorSave(
      started,
      state,
      '/objective',
      () => applied.push('objective'),
      () => navigated.push('home'),
    );

    expect(finish(session(null, null))).toBe('ignored');
    expect(finish(session('token-71', 71))).toBe('ignored');
    expect(applied).toEqual([]);
    expect(navigated).toEqual([]);
  });

  it('still saves for the same student and continues only while the editor is open', () => {
    const applied: string[] = [];
    const navigated: string[] = [];
    const same = session('token-72', 72);

    expect(commitEditorSave(started, same, '/home', () => applied.push('kept'), () => navigated.push('away'))).toBe('kept');
    expect(commitEditorSave(started, same, '/objective', () => applied.push('saved'), () => navigated.push('next'))).toBe('applied');
    expect(applied).toEqual(['kept', 'saved']);
    expect(navigated).toEqual(['next']);
  });

  it('still allows a genuine registration save to continue', () => {
    const registration = beginEditorAction(session(null, null), '/phone-number');
    const navigated: string[] = [];
    expect(commitEditorSave(
      registration,
      session(null, null),
      '/phone-number',
      () => undefined,
      () => navigated.push('dob'),
    )).toBe('applied');
    expect(navigated).toEqual(['dob']);
  });
});

describe('a delayed CAPTCHA or email verification', () => {
  it('does not submit after the email editor or the signed-in student has changed', () => {
    const email = beginEditorAction(session(null, null), '/email');
    expect(editorActionCanNavigate(email, session(null, null), '/email')).toBe(true);
    expect(editorActionCanNavigate(email, session(null, null), '/name')).toBe(false);
    expect(editorActionCanNavigate(email, session('token-71', 71), '/email')).toBe(false);

    const change = beginEditorAction(session('token-72', 72), '/email');
    expect(editorActionCanNavigate(change, session('token-72', 72), '/email')).toBe(true);
    expect(editorActionCanApply(change, session(null, null))).toBe(false);
  });

  it('does not replace a newer student when verification returns late', () => {
    const verify = beginEditorAction(session(null, null), '/verify-email/student@example.test');
    expect(editorActionCanApply(verify, session(null, null))).toBe(true);
    expect(editorActionCanApply(verify, session('token-71', 71))).toBe(false);
    expect(editorActionCanNavigate(verify, session(null, null), '/home')).toBe(false);

    const signedIn = beginEditorAction(session('token-72', 72), '/verify-email/student@example.test');
    expect(editorActionCanApply(signedIn, session('token-72', 72))).toBe(true);
    expect(editorActionCanApply(signedIn, session('token-71', 71))).toBe(false);
  });
});

describe('overlapping profile reads', () => {
  it('lets only the newest read replace profile information', () => {
    const older = beginProfileRead();
    const newer = beginProfileRead();
    expect(profileReadIsCurrent(older)).toBe(false);
    expect(profileReadIsCurrent(newer)).toBe(true);
  });

  it('keeps a superseded read distinct from a genuine network failure', () => {
    const older = beginProfileRead();
    const newer = beginProfileRead();
    const network = new Error('Network Error');
    expect(profileReadIsCurrent(older) ? network : new ProfileSessionError()).toBeInstanceOf(ProfileSessionError);
    expect(profileReadIsCurrent(newer) ? network : new ProfileSessionError()).toBe(network);
  });
});

describe('editor action identity', () => {
  it('treats the same candidate id across string and number forms as one student', () => {
    const action: EditorAction = beginEditorAction(session('token-72', '72'), '/name');
    expect(editorActionCanApply(action, session('token-72', 72))).toBe(true);
  });
});
