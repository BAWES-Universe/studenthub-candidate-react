import { deleteResume, deleteVideo, profile, updateResume, updateVideo } from "@/providers/logged-in/account.service";
import { studentSession, type StudentSessionSource } from "@/providers/logged-in/profile-step";
import { store } from "@/store/store";
import { setUser } from "@/store/slices/userSlice";

export interface AttachmentAttempt {
  token: string | null;
  candidateId: string | null;
}

export interface HeldUpload {
  done(): Promise<{ Key: string }>;
}

export type HeldUploadResult =
  | { status: 'blocked' }
  | { status: 'completed'; response: any };

/** Captured when the student picks a file or starts a removal, before the delayed work finishes. */
export function beginAttachmentAttempt(): AttachmentAttempt {
  const session = studentSession(store.getState() as StudentSessionSource);
  return {
    token: session.token,
    candidateId: session.candidateId,
  };
}

/** The follow-up account write is allowed only for the student who started the upload. */
export function attachmentCanWrite(attempt: AttachmentAttempt): boolean {
  const current = studentSession(store.getState() as StudentSessionSource);
  return attempt.token === current.token && attempt.candidateId === current.candidateId;
}

export async function commitHeldUpload(
  attempt: AttachmentAttempt,
  upload: HeldUpload,
  write: (key: string) => Promise<any>,
): Promise<HeldUploadResult> {
  const uploaded = await upload.done();
  if (!attachmentCanWrite(attempt)) {
    return { status: 'blocked' };
  }
  const response = await write(uploaded.Key);
  if (!attachmentCanWrite(attempt)) {
    return { status: 'blocked' };
  }
  return { status: 'completed', response };
}

export function commitHeldResume(attempt: AttachmentAttempt, upload: HeldUpload) {
  return commitHeldUpload(attempt, upload, updateResume);
}

export function commitHeldPortfolio(attempt: AttachmentAttempt, upload: HeldUpload) {
  return commitHeldUpload(attempt, upload, updateResume);
}

export function commitHeldVideo(attempt: AttachmentAttempt, upload: HeldUpload) {
  return commitHeldUpload(attempt, upload, updateVideo);
}

/** A delayed CV removal must not put the previous student's cached profile back into the store. */
export function resumeRemovalUser(attempt: AttachmentAttempt, _cachedUser: any) {
  if (!attachmentCanWrite(attempt)) {
    return null;
  }
  const current = store.getState().user.user;
  if (!current) {
    return null;
  }
  return {
    ...current,
    candidate_resume: null,
  };
}

const CV_REMOVAL_RETRY = 'Could not remove the CV. Please try again.';

/**
 * The account service can answer HTTP 200 with operation "error" after it has
 * already tried to delete the stored file. Only an explicit success clears the
 * CV. A failure reloads the profile so the form matches the account.
 * Cleaning up a file the server deleted before a failed save is a later backend review.
 */
export async function settleResumeRemoval(
  attempt: AttachmentAttempt,
  cachedUser: any,
  notify?: (message: string) => void,
) {
  let response: any;
  try {
    response = await deleteResume();
  } catch {
    await explainResumeRemovalFailure(attempt, notify);
    return null;
  }
  if (!attachmentCanWrite(attempt)) {
    return null;
  }
  if (!response || response.operation !== 'success') {
    await explainResumeRemovalFailure(attempt, notify);
    return null;
  }
  const next = resumeRemovalUser(attempt, cachedUser);
  if (next) {
    store.dispatch(setUser({ user: next }));
  }
  return next;
}

async function explainResumeRemovalFailure(
  attempt: AttachmentAttempt,
  notify?: (message: string) => void,
) {
  if (!attachmentCanWrite(attempt)) {
    return;
  }
  notify?.(CV_REMOVAL_RETRY);
  try {
    const fresh = await profile();
    if (!attachmentCanWrite(attempt) || !fresh) {
      return;
    }
    store.dispatch(setUser({ user: fresh }));
  } catch {
    // A superseded profile read is ignored. A current failure leaves the profile already on screen.
  }
}

export async function settleVideoRemoval(
  attempt: AttachmentAttempt,
  apply: (response: any) => void,
) {
  const response = await deleteVideo();
  if (!attachmentCanWrite(attempt)) {
    return null;
  }
  apply(response);
  return response;
}
