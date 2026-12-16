import { createAccount, resendVerificationEmail, verifyEmail } from "@/providers/auth.service";
import { updateEmail } from "@/providers/logged-in/account.service";
import {
  commitEditorSave,
  editorActionCanCommit,
  editorActionCanNavigate,
  editorPath,
  editorVisitCanSend,
  emailVerificationDestination,
  mayCreateAccount,
  resendOperationIsCurrent,
  type EditorAction,
  type EditorRequestMark,
  type ProfileStepMode,
  type ResendOperation,
  type StudentSession,
} from "@/providers/logged-in/profile-step";
import { setCredentials, setUnVerifiedToken } from "@/store/slices/authSlice";
import { setIsProfileCompleted, setUser } from "@/store/slices/userSlice";
import { store } from "@/store/store";

type Push = (
  url: string,
  direction?: 'forward' | 'back' | 'root' | 'none',
  action?: 'push' | 'pop' | 'replace',
) => void;

function attemptMark(action: EditorAction): { editorRequest: EditorRequestMark } {
  return { editorRequest: { kind: 'attempt', action } };
}

/**
 * AuthController::_loginResponse puts id, name and email on the response.
 * Older fixtures may still nest those fields under user.
 */
function verifiedCandidate(res: {
  id?: string | number | null;
  name?: string | null;
  email?: string | null;
  language_pref?: string | null;
  user?: {
    candidate_id?: string | number | null;
    candidate_name?: string | null;
    candidate_email?: string | null;
    candidate_language_pref?: string | null;
  } | null;
}) {
  const nested = res.user && typeof res.user === 'object' ? res.user : {};
  const candidateId = res.id ?? nested.candidate_id;
  const candidateName = res.name ?? nested.candidate_name;
  const candidateEmail = res.email ?? nested.candidate_email;
  const language = res.language_pref ?? nested.candidate_language_pref;
  return {
    ...nested,
    ...(candidateId != null ? { candidate_id: candidateId } : {}),
    ...(candidateName != null ? { candidate_name: candidateName } : {}),
    ...(candidateEmail != null ? { candidate_email: candidateEmail } : {}),
    ...(language != null ? { candidate_language_pref: language } : {}),
  };
}

function failureText(error: unknown): string {
  if (typeof error === 'string' && error) {
    return error;
  }
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return 'The request could not be completed. Please try again.';
}

export async function completeEmailCaptcha(input: {
  editorAction: EditorAction;
  values: { email: string; password?: string | null; token?: string; name?: string; name_ar?: string };
  mode: ProfileStepMode;
  pathname: string;
  editorActive: () => boolean;
  push: Push;
  alert: (message: unknown) => void;
}): Promise<void> {
  try {
  if (!editorActionCanNavigate(input.editorAction, store.getState(), input.pathname)) {
    return;
  }

  const authenticated = Boolean(store.getState().auth.isAuthenticated);
  if (authenticated && input.mode === 'registration') {
    input.push('/home', 'root', 'replace');
    return;
  }

  const request = mayCreateAccount(authenticated, input.mode)
    ? createAccount(input.values, attemptMark(input.editorAction))
    : updateEmail(input.values.email, attemptMark(input.editorAction));
  const res = await request;

  if (!editorActionCanCommit(input.editorAction, store.getState())) {
    return;
  }

  if (res.operation == 'success') {
    store.dispatch(setUnVerifiedToken({
      token: res.unVerifiedToken,
    }));

    const url = input.mode === 'edit'
      ? '/verify-email/' + input.values.email + '?fromProfile=1'
      : input.mode === 'resume'
        ? '/verify-email/' + input.values.email + '?from=home'
        : '/verify-email/' + input.values.email;

    if (input.editorActive() && editorActionCanNavigate(input.editorAction, store.getState(), input.pathname)) {
      input.push(url);
    }
    return;
  }

  if (res.operation === 'error') {
    if (
      res.code == 2 &&
      res.message?.candidate_email &&
      editorActionCanNavigate(input.editorAction, store.getState(), input.pathname)
    ) {
      input.push('/login');
    }
    input.alert(res.message);
  }
  } catch (error) {
    if (!editorActionCanCommit(input.editorAction, store.getState())) {
      return;
    }
    input.alert(failureText(error));
  }
}

export async function completeEmailVerification(input: {
  editorAction: EditorAction;
  pathname: string;
  email: string;
  code: string;
  fromHome: boolean;
  fromProfile: boolean;
  fromLogin?: boolean;
  push: Push;
  alert: (message: unknown) => void;
}): Promise<void> {
  try {
  const res = await verifyEmail(input.email, input.code, attemptMark(input.editorAction));
  if (!editorActionCanCommit(input.editorAction, store.getState())) {
    return;
  }

  if (res.operation == 'success') {
    const stateBeforeCredentials = store.getState();
    commitEditorSave(input.editorAction, stateBeforeCredentials, input.pathname, () => {
      store.dispatch(setUnVerifiedToken({ token: null }));
      store.dispatch(setCredentials({ token: res.token }));
      store.dispatch(setIsProfileCompleted({
        isProfileCompleted: res.isProfileCompleted,
      }));
      store.dispatch(setUser({
        user: verifiedCandidate(res),
      }));
    }, () => {
      const destination = emailVerificationDestination({
        fromHome: input.fromHome,
        fromProfile: input.fromProfile,
        fromLogin: input.fromLogin,
        isProfileCompleted: Boolean(res.isProfileCompleted),
      });
      input.push(destination.url, destination.direction, destination.action);
    });
    return;
  }

  if (res.operation === 'error') {
    input.alert(res.message);
  }
  } catch (error) {
    if (!editorActionCanCommit(input.editorAction, store.getState())) {
      return;
    }
    input.alert(failureText(error));
  }
}

export async function completeResendVerification(input: {
  visitId: number;
  session: StudentSession;
  pathname: string;
  email: string;
  captchaToken: string;
  push: (url: string) => void;
  alert?: (message: unknown) => void;
  operation?: ResendOperation;
}): Promise<void> {
  const mark: { editorRequest: EditorRequestMark } = input.operation
    ? { editorRequest: { kind: 'resend', operation: input.operation } }
    : {
      editorRequest: {
        kind: 'visit',
        visitId: input.visitId,
        pathname: input.pathname,
        session: input.session,
      },
    };
  const stillCurrent = () => input.operation
    ? resendOperationIsCurrent(input.operation, store.getState())
    : editorVisitCanSend(input.visitId, store.getState(), input.pathname, input.session);
  try {
  if (!stillCurrent()) {
    return;
  }

  const res = await resendVerificationEmail(input.email, input.captchaToken, mark);
  if (!stillCurrent()) {
    return;
  }

  if (
    res.operation != 'success' &&
    (res.errorCode == 1 || res.errorCode == 3)
  ) {
    input.push(editorPath('/'));
  }
  } catch (error) {
    if (!stillCurrent()) {
      return;
    }
    input.alert?.(failureText(error));
  }
}
