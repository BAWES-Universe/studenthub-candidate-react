/**
 * Three ways a profile step can be open:
 * - registration: a new signup, with Next and the progress indicator
 * - resume: Home asked for the next missing detail; save returns to Home
 * - edit: Profile asked for one field; save returns to Profile
 *
 * `from=home` and `fromProfile=1` stay distinct. Authentication is checked
 * separately for the name and email steps, which can create an account.
 */

export type ProfileStepMode = 'registration' | 'resume' | 'edit';

export interface ProfileStepQuery {
  get(name: string): string | null;
}

export function profileStepMode(query: ProfileStepQuery): ProfileStepMode {
  const from = query.get('from');
  if (from === 'home') {
    return 'resume';
  }
  if (from === 'profile' || query.get('fromProfile') === '1') {
    return 'edit';
  }
  return 'registration';
}

export function showsRegistrationProgress(query: ProfileStepQuery) {
  return profileStepMode(query) === 'registration';
}

/**
 * createAccount posts /auth/register. Only a signed-out student in the
 * registration flow may call it.
 */
export function mayCreateAccount(isAuthenticated: boolean, mode: ProfileStepMode) {
  return !isAuthenticated && mode === 'registration';
}

export interface ProfileStepRouter {
  push: (
    pathname: string,
    direction?: 'forward' | 'back' | 'root' | 'none',
    action?: 'push' | 'pop' | 'replace',
  ) => void;
  goBack: () => void;
  canGoBack: () => boolean;
  previousPath?: () => string | null;
  routeInfo?: { lastPathname?: string };
}

function previousEditorPath(router: ProfileStepRouter) {
  const raw = router.previousPath?.() ?? router.routeInfo?.lastPathname ?? null;
  if (!raw) {
    return null;
  }
  return editorPath(raw);
}

/**
 * Leave an editor without stacking another copy of it.
 * Pop only when the previous screen is the intended destination.
 * Otherwise replace, including a direct link, a refresh, or unrelated history.
 */
export function leaveProfileStep(router: ProfileStepRouter, destination: '/home' | '/profile') {
  if (router.canGoBack() && previousEditorPath(router) === destination) {
    router.goBack();
    return;
  }
  router.push(destination, 'root', 'replace');
}

export function emailVerificationDestination(input: {
  fromHome: boolean;
  fromProfile: boolean;
  fromLogin?: boolean;
  isProfileCompleted: boolean;
}) {
  if (input.fromHome) {
    return { url: '/home', direction: 'root' as const, action: 'replace' as const };
  }
  if (input.fromProfile) {
    return { url: '/profile', direction: 'back' as const, action: 'replace' as const };
  }
  if (input.fromLogin) {
    return input.isProfileCompleted
      ? { url: '/' }
      : { url: '/profile', direction: 'back' as const, action: 'replace' as const };
  }
  if (input.isProfileCompleted) {
    return { url: '/' };
  }
  return { url: '/phone-number' };
}

export function afterSavedProfileStep(
  router: ProfileStepRouter,
  query: ProfileStepQuery,
  registrationPath: string,
) {
  const mode = profileStepMode(query);
  if (mode === 'registration') {
    router.push(registrationPath);
    return;
  }
  leaveProfileStep(router, mode === 'edit' ? '/profile' : '/home');
}

/**
 * A profile request belongs to the student and editor that started it.
 * A later logout, account switch, or departure must not apply that result.
 */
export interface StudentSessionSource {
  auth?: { token?: string | null };
  user?: { user?: { candidate_id?: string | number | null } | null };
}

export interface StudentSession {
  token: string | null;
  candidateId: string | null;
}

export interface EditorAction {
  session: StudentSession;
  pathname: string;
  visitId: number;
  attemptId: number;
}

export function studentSession(state: StudentSessionSource): StudentSession {
  const candidateId = state.user?.user?.candidate_id;
  return {
    token: state.auth?.token ?? null,
    candidateId: candidateId == null || candidateId === '' ? null : String(candidateId),
  };
}

export function editorPath(pathname: string): string {
  const path = (pathname || '/').split('?')[0] || '/';
  return path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;
}

let nextVisitId = 1;
let nextAttemptId = 1;
const activeVisitByPath = new Map<string, number>();
const latestAttemptByVisit = new Map<number, number>();
const latestStartedAttemptByPath = new Map<string, number>();

/** A new visit replaces any earlier visit of the same editor, even if that page stays mounted. */
export function beginEditorVisit(pathname: string): number {
  const id = nextVisitId++;
  activeVisitByPath.set(editorPath(pathname), id);
  return id;
}

export function endEditorVisit(visitId: number): void {
  for (const [path, id] of activeVisitByPath) {
    if (id === visitId) {
      activeVisitByPath.delete(path);
    }
  }
  activeResendByVisit.delete(visitId);
}

export function editorVisitIsCurrent(pathname: string, visitId: number): boolean {
  return activeVisitByPath.get(editorPath(pathname)) === visitId;
}

export function beginSubmissionAttempt(visitId: number): number {
  const id = nextAttemptId++;
  latestAttemptByVisit.set(visitId, id);
  return id;
}

export function submissionAttemptIsCurrent(visitId: number, attemptId: number): boolean {
  return latestAttemptByVisit.get(visitId) === attemptId;
}

export function beginEditorAction(
  state: StudentSessionSource,
  pathname: string,
  visitId?: number,
): EditorAction {
  const path = editorPath(pathname);
  const visit = visitId ? visitId : beginEditorVisit(path);
  const attemptId = beginSubmissionAttempt(visit);
  latestStartedAttemptByPath.set(path, attemptId);
  return {
    session: studentSession(state),
    pathname: path,
    visitId: visit,
    attemptId,
  };
}

/** The newest submit for this editor. An older failure must not speak after it. */
export function editorAttemptIsLatestStarted(action: EditorAction): boolean {
  return latestStartedAttemptByPath.get(action.pathname) === action.attemptId;
}

/**
 * The same sign-in stays the same student when the profile id arrives after
 * verification. A different token, or two known ids, is a different student.
 */
export function sameStudent(started: StudentSession, current: StudentSession): boolean {
  if (started.token !== current.token) {
    return false;
  }
  if (started.candidateId === current.candidateId) {
    return true;
  }
  return started.token != null && started.candidateId == null && current.candidateId != null;
}

export function editorActionCanApply(action: EditorAction, state: StudentSessionSource): boolean {
  return sameStudent(action.session, studentSession(state));
}

/**
 * Credentials and pending verification tokens belong to one visit and one attempt.
 * Leaving, reopening, or submitting again makes the earlier attempt invalid.
 */
export function editorActionCanCommit(action: EditorAction, state: StudentSessionSource): boolean {
  return editorActionCanApply(action, state)
    && editorVisitIsCurrent(action.pathname, action.visitId)
    && submissionAttemptIsCurrent(action.visitId, action.attemptId);
}

/** Resend may continue for the open visit without cancelling a verification attempt. */
export function editorVisitCanSend(
  visitId: number,
  state: StudentSessionSource,
  pathname: string,
  sessionAtStart: StudentSession,
): boolean {
  return editorVisitIsCurrent(pathname, visitId)
    && sameStudent(sessionAtStart, studentSession(state));
}

export function editorActionCanNavigate(action: EditorAction, state: StudentSessionSource, pathname: string): boolean {
  return editorActionCanCommit(action, state) && action.pathname === editorPath(pathname);
}

/** The attempt that may clear its own loading indicator. A newer submit replaces it. */
export function editorAttemptIsActive(action: EditorAction): boolean {
  return editorVisitIsCurrent(action.pathname, action.visitId)
    && submissionAttemptIsCurrent(action.visitId, action.attemptId);
}

export interface ResendOperation {
  id: number;
  visitId: number;
  pathname: string;
  session: StudentSession;
}

let nextResendId = 1;
const activeResendByVisit = new Map<number, ResendOperation>();

/**
 * One resend at a time for this visit, claimed before CAPTCHA runs.
 * A resend that no longer matches the student is retired so the next tap can start.
 */
export function beginResendOperation(
  visitId: number,
  pathname: string,
  state: StudentSessionSource,
): ResendOperation | null {
  const path = editorPath(pathname);
  if (!editorVisitIsCurrent(path, visitId)) {
    return null;
  }
  const existing = activeResendByVisit.get(visitId);
  if (existing && resendOperationIsCurrent(existing, state)) {
    return null;
  }
  if (existing) {
    activeResendByVisit.delete(visitId);
  }
  const operation: ResendOperation = {
    id: nextResendId++,
    visitId,
    pathname: path,
    session: studentSession(state),
  };
  activeResendByVisit.set(visitId, operation);
  return operation;
}

export function resendOperationIsCurrent(operation: ResendOperation, state: StudentSessionSource): boolean {
  const active = activeResendByVisit.get(operation.visitId);
  return !!active
    && active.id === operation.id
    && editorVisitCanSend(operation.visitId, state, operation.pathname, operation.session);
}

export function finishResendOperation(operation: ResendOperation): void {
  const active = activeResendByVisit.get(operation.visitId);
  if (active && active.id === operation.id) {
    activeResendByVisit.delete(operation.visitId);
  }
}

/** True only while this operation is still the one shown on the visit. */
export function resendOperationOwnsScreen(operation: ResendOperation): boolean {
  return activeResendByVisit.get(operation.visitId)?.id === operation.id;
}

export type EditorRequestMark =
  | { kind: 'attempt'; action: EditorAction }
  | { kind: 'visit'; visitId: number; pathname: string; session: StudentSession }
  | { kind: 'resend'; operation: ResendOperation };

/** An abandoned editor request must not log out or redirect the student who is here now. */
export function editorRequestIsStale(mark: EditorRequestMark | undefined, state: StudentSessionSource): boolean {
  if (!mark) {
    return false;
  }
  if (mark.kind === 'resend') {
    return !resendOperationIsCurrent(mark.operation, state);
  }
  if (mark.kind === 'visit') {
    return !editorVisitCanSend(mark.visitId, state, mark.pathname, mark.session);
  }
  return !editorActionCanCommit(mark.action, state);
}

let profileRevision = 0;
const latestAppliedAttemptByPath = new Map<string, number>();

/** A profile read started before this value changed must not replace the saved field. */
export function profileRevisionNow(): number {
  return profileRevision;
}

/**
 * Apply a finished save only for the student who started it.
 * An older attempt must not replace a newer saved value.
 * Navigate only when that student is still on the editor.
 */
export function commitEditorSave(
  action: EditorAction,
  state: StudentSessionSource,
  pathname: string,
  apply: () => void,
  navigate: () => void,
): 'applied' | 'kept' | 'ignored' {
  if (!editorActionCanApply(action, state)) {
    return 'ignored';
  }
  const appliedAttempt = latestAppliedAttemptByPath.get(action.pathname) ?? 0;
  if (action.attemptId < appliedAttempt) {
    return 'ignored';
  }
  apply();
  latestAppliedAttemptByPath.set(action.pathname, action.attemptId);
  profileRevision += 1;
  if (!editorActionCanNavigate(action, state, pathname)) {
    return 'kept';
  }
  navigate();
  return 'applied';
}

let profileReadTicket = 0;

/** The newest profile read is the only one allowed to replace the current student. */
export function beginProfileRead(): number {
  profileReadTicket += 1;
  return profileReadTicket;
}

export function profileReadIsCurrent(ticket: number): boolean {
  return ticket === profileReadTicket;
}
