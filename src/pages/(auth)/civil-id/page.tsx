

import { OnboardProgress } from "@/components/on-board/progress";

import { zodResolver } from "@hookform/resolvers/zod"
import { useForm } from "react-hook-form"
import { z } from "zod"
 
import {
  Form
} from "@/components/ui/form"
import { FormInput } from "@/components/ui/form-input";
import OnboardFooter from "@/components/on-board/layout/footer";
import SubmitButton from "@/components/ui/submit-button";
import { Button } from "@/components/ui/button";

import { Suspense, useEffect, useRef, useState } from "react";
import { describeNextProfileStep, profile, ProfileSessionError, reportProfileLoadError, removeCivilPhotoBack, removeCivilPhotoFront, updateCivilIdAndExpiryDate, updateCivilPhotoBack, updateCivilPhotoFront } from "@/providers/logged-in/account.service";
import { civilExpiryProblem, civilIdEditRequest, civilPhotoDisplayUrl, civilPhotoSidePresent, dateForStoredCivilExpiry, kuwaitCalendarDay, retainCivilPhotoKey } from "@/providers/logged-in/civil-id-display";
import { applyCivilRemoval, beginCivilSave, bindCivilReplacementUploads, civilCardSnapshot, civilSaveIsLatest, confirmedCivilRefresh, openingProfileMayApply, runExistingCivilSave, storeStillHasOpeningCard, userWithoutCivilPhoto } from "@/providers/logged-in/civil-id-save";
import { editorVisitIsCurrent, leaveProfileStep } from "@/providers/logged-in/profile-step";
import { useEditorVisit } from "@/providers/logged-in/use-editor-visit";
import { store } from "@/store/store";
import { errorMessage, useQuery } from "@/utils/common";
import { useIonRouter, useIonViewWillEnter } from "@ionic/react";
import { useAppDispatch, useAppSelector } from "@/store/store";
import { setUser } from "@/store/slices/userSlice";
import { uploadFileToTempS3 } from "@/providers/logged-in/aws.service";
import { CANDIDATE_IMAGE_ACCEPT, candidateUploadError } from "@/providers/logged-in/temp-upload";
import { page, track } from "@/providers/analytics.service";
import { toast } from "@/hooks/use-toast";
import { alertDialog } from "@/hooks/use-alert-dialog";
import { useTranslation } from "react-i18next";
import Loading from "./loading";
import AuthLayout from "../layout";
import { FormDateTimeInput } from "@/components/ui/form-datetime";

 
export default function CivilIdPage() {
  const [loading, setLoading] = useState(false);
  const [removingFrontId, setRemovingFrontId] = useState(false);
  const [removingBackId, setRemovingBackId] = useState(false);
  const [uploadingFrontId, setUploadingFrontId] = useState(false);
  const [uploadingBackId, setUploadingBackId] = useState(false);
  const [frontPreviewFailed, setFrontPreviewFailed] = useState(false);
  const [backPreviewFailed, setBackPreviewFailed] = useState(false);
  const [photoSavedNow, setPhotoSavedNow] = useState(false);
  const [saving, setSaving] = useState(false);
  const [profileStatus, setProfileStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const profilePhase = useRef<'loading' | 'ready' | 'failed'>('loading');
  const acknowledgedUploads = useRef(0);
  const [refreshUnconfirmed, setRefreshUnconfirmed] = useState(false);
  const [checkingSavedCard, setCheckingSavedCard] = useState(false);
  const checkingRefresh = useRef(false);
  const acknowledgedDraft = useRef<{ id: string; expiry: string; front: File | null; back: File | null } | null>(null);
  const checkTicket = useRef(0);
  const acknowledgedSaveId = useRef(0);
  const retryUnconfirmedRefresh = useRef<() => Promise<void>>(async () => undefined);
  const reconcileAttempts = useRef(0);
  const [pendingFrontUrl, setPendingFrontUrl] = useState<string | null>(null);
  const [pendingBackUrl, setPendingBackUrl] = useState<string | null>(null);
  const pendingFrontFile = useRef<File | null>(null);
  const pendingBackFile = useRef<File | null>(null);
  const pendingFrontUrlRef = useRef<string | null>(null);
  const pendingBackUrlRef = useRef<string | null>(null);
  const editorActive = useRef(true);
  const savedExpiry = useRef<Date | undefined>(undefined);
  const savedCard = useRef({ id: '', front: '', back: '' });
  const openedSession = useRef({
    token: store.getState().auth.token,
    candidateId: store.getState().user.user?.candidate_id ?? null,
  });
  const profileLoad = useRef(0);
  const profileReady = useRef(false);

  function markProfilePhase(next: 'loading' | 'ready' | 'failed') {
    profilePhase.current = next;
    setProfileStatus(next);
  }
  const onEnter = useRef<() => void>(() => undefined);
  const editorVisit = useEditorVisit();
  const openedVisit = useRef(0);
  pendingFrontUrlRef.current = pendingFrontUrl;
  pendingBackUrlRef.current = pendingBackUrl;

  const { user } = useAppSelector(state => state.user);

  const dispatch = useAppDispatch();
  const router = useIonRouter();
 
  const { t} = useTranslation();

  let query = useQuery();
  const requestedFrom = query.get('from');
  const origin = requestedFrom === 'home' || requestedFrom === 'profile'
    ? requestedFrom
    : (query.get('fromProfile') ? 'profile' : 'onboarding');
  const editingExisting = origin !== 'onboarding';
  const bucketBase = import.meta.env.VITE_PERMANENT_BUCKET_URL || '';
  const photoUrl = (key?: string | null) => civilPhotoDisplayUrl(key, bucketBase) || undefined;
  
  useIonViewWillEnter(() => {
    onEnter.current();
  });

  useEffect(() => {
    openedVisit.current = editorVisit.current;
  }, []);

  useEffect(() => {
    editorActive.current = true;
    return () => {
      editorActive.current = false;
      if (pendingFrontUrlRef.current) {
        URL.revokeObjectURL(pendingFrontUrlRef.current);
      }
      if (pendingBackUrlRef.current) {
        URL.revokeObjectURL(pendingBackUrlRef.current);
      }
    };
  }, []);

  useEffect(() => {

    page('Civil ID Page');

    /*if (match && match.params.fromProfile)
      //router.prefetch('/profile');
    else
      //router.prefetch('/preferred-time');*/

    return () => {
      track('page_exit', { page: 'Civil ID Page' });
    }
  }, []);

  const maxCivilIdExpiryDate = new Date(new Date().setFullYear(new Date().getFullYear() + 10));
  const formSchema = z.object({
    candidate_civil_photo_back_url: z.string().nullish(),
    candidate_civil_photo_front_url: z.string().nullish(),
    candidate_civil_photo_back: z.string().superRefine((value, ctx) => {
      if (!civilPhotoSidePresent(value, Boolean(pendingBackFile.current))) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: t('Please upload the back of your Civil ID.'),
        });
      }
    }),
    candidate_civil_photo_front: z.string().superRefine((value, ctx) => {
      if (!civilPhotoSidePresent(value, Boolean(pendingFrontFile.current))) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: t('Please upload the front of your Civil ID.'),
        });
      }
    }),
    candidate_civil_expiry_date: z.date({
      required_error: t('Please add the expiry date.'),
      invalid_type_error: t('Please add the expiry date.'),
    }).superRefine((value, ctx) => {
      const problem = civilExpiryProblem(value, new Date());
      if (problem === 'expired') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: t('This Civil ID is expired. Enter the expiry date shown on the card.'),
        });
      }
      if (problem === 'too-far') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: t('ID cannot be more than 10 years from now.'),
        });
      }
    }),
    candidate_civil_id: z.string({
        required_error: 'Please add id number.'
    }).min(1, t('Please add id number.'))
  })

  const form = useForm<z.infer<typeof formSchema>>({
    resolver: zodResolver(formSchema),
    mode: "all",
    defaultValues: {
        candidate_civil_id: user?.candidate_civil_id || "",
        candidate_civil_expiry_date: dateForStoredCivilExpiry(user?.candidate_civil_expiry_date),
        candidate_civil_photo_back: user?.candidate_civil_photo_back || "",
        candidate_civil_photo_front: user?.candidate_civil_photo_front || "",
        candidate_civil_photo_back_url: photoUrl(user?.candidate_civil_photo_back),
        candidate_civil_photo_front_url: photoUrl(user?.candidate_civil_photo_front),
    },
  });
  const watchedCivilId = form.watch('candidate_civil_id');
  const watchedExpiry = form.watch('candidate_civil_expiry_date');
  const savedDraft = acknowledgedDraft.current;
  const draftBlocksCheck = Boolean(refreshUnconfirmed && savedDraft && (
    String(watchedCivilId || '') !== savedDraft.id
    || (watchedExpiry instanceof Date ? kuwaitCalendarDay(watchedExpiry) : '') !== savedDraft.expiry
    || pendingFrontFile.current !== savedDraft.front
    || pendingBackFile.current !== savedDraft.back
  ));

  function rememberSavedCard(record: {
    candidate_civil_id?: string | null;
    candidate_civil_expiry_date?: string | null;
    candidate_civil_photo_front?: string | null;
    candidate_civil_photo_back?: string | null;
  }) {
    savedExpiry.current = dateForStoredCivilExpiry(record.candidate_civil_expiry_date);
    savedCard.current = {
      id: record.candidate_civil_id || '',
      front: record.candidate_civil_photo_front || '',
      back: record.candidate_civil_photo_back || '',
    };
  }

  function savedCardForThisStudent() {
    const state = store.getState();
    const current = state.user.user;
    if (!current || state.auth.token !== openedSession.current.token) {
      return null;
    }
    const openedId = openedSession.current.candidateId;
    if (openedId != null && current.candidate_id != null && String(openedId) !== String(current.candidate_id)) {
      return null;
    }
    return current;
  }

  function writeSavedCard(side: 'front' | 'back' | 'both', card: {
    candidate_civil_id?: string | null;
    candidate_civil_expiry_date?: string | null;
    candidate_civil_photo_front?: string | null;
    candidate_civil_photo_back?: string | null;
  }) {
    if (side === 'front' || side === 'both') {
      form.setValue('candidate_civil_photo_front', card.candidate_civil_photo_front || '');
      form.setValue('candidate_civil_photo_front_url', photoUrl(card.candidate_civil_photo_front) ?? null);
    }
    if (side === 'back' || side === 'both') {
      form.setValue('candidate_civil_photo_back', card.candidate_civil_photo_back || '');
      form.setValue('candidate_civil_photo_back_url', photoUrl(card.candidate_civil_photo_back) ?? null);
    }
    if (side === 'both') {
      form.setValue('candidate_civil_id', card.candidate_civil_id || '');
      form.setValue('candidate_civil_expiry_date', dateForStoredCivilExpiry(card.candidate_civil_expiry_date) as never);
    }
  }

  function currentSignIn() {
    const state = store.getState();
    return {
      token: state.auth.isAuthenticated ? (state.auth.token ?? null) : null,
      candidateId: state.user.user?.candidate_id ?? null,
    };
  }

  function signInChanged(next = currentSignIn()) {
    const opened = openedSession.current;
    if ((opened.token ?? null) !== (next.token ?? null)) {
      return true;
    }
    return opened.candidateId != null && next.candidateId != null && String(opened.candidateId) !== String(next.candidateId);
  }

  function stillOwner(owner: { token: string | null; candidateId: unknown }) {
    const now = currentSignIn();
    if (!owner.token || now.token !== owner.token) {
      return false;
    }
    return !(owner.candidateId != null && now.candidateId != null && String(owner.candidateId) !== String(now.candidateId));
  }

  function dropDraft() {
    if (pendingFrontUrlRef.current) {
      URL.revokeObjectURL(pendingFrontUrlRef.current);
    }
    if (pendingBackUrlRef.current) {
      URL.revokeObjectURL(pendingBackUrlRef.current);
    }
    pendingFrontFile.current = null;
    pendingBackFile.current = null;
    setPendingFrontUrl(null);
    setPendingBackUrl(null);
    savedExpiry.current = undefined;
    savedCard.current = { id: '', front: '', back: '' };
    profileReady.current = false;
    acknowledgedUploads.current = 0;
    setRefreshUnconfirmed(false);
    markProfilePhase('loading');
    form.reset({
      candidate_civil_id: '',
      candidate_civil_expiry_date: undefined as never,
      candidate_civil_photo_front: '',
      candidate_civil_photo_back: '',
      candidate_civil_photo_front_url: null,
      candidate_civil_photo_back_url: null,
    });
  }

  function loadOwnedProfile() {
    const loadId = ++profileLoad.current;
    const owner = currentSignIn();
    if (!owner.token) {
      profileReady.current = false;
      markProfilePhase('failed');
      setLoading(false);
      return;
    }
    setLoading(true);
    markProfilePhase('loading');
    const seenUploads = acknowledgedUploads.current;
    profile().then(async (res) => {
      if (loadId !== profileLoad.current || !stillOwner(owner)) {
        return;
      }
      if (!openingProfileMayApply(seenUploads, acknowledgedUploads.current)) {
        profileReady.current = true;
        markProfilePhase('ready');
        return;
      }
      reconcileAttempts.current = 0;
      dispatch(setUser({ user: res }));
      setFrontPreviewFailed(false);
      setBackPreviewFailed(false);
      rememberSavedCard(res);
      if (pendingFrontFile.current || pendingBackFile.current) {
        profileReady.current = true;
        markProfilePhase('ready');
        return;
      }
      form.setValue('candidate_civil_id', res.candidate_civil_id || '');
      form.setValue('candidate_civil_expiry_date', dateForStoredCivilExpiry(res.candidate_civil_expiry_date) as never);
      form.setValue('candidate_civil_photo_back', res.candidate_civil_photo_back || '');
      form.setValue('candidate_civil_photo_front', res.candidate_civil_photo_front || '');
      form.setValue('candidate_civil_photo_back_url', photoUrl(res.candidate_civil_photo_back) ?? null);
      form.setValue('candidate_civil_photo_front_url', photoUrl(res.candidate_civil_photo_front) ?? null);
      await form.trigger();
      profileReady.current = true;
      markProfilePhase('ready');
    }).catch((error) => {
      if (loadId !== profileLoad.current || !stillOwner(owner)) {
        return;
      }
      if (error instanceof ProfileSessionError && error.reason === 'sign-in') {
        return;
      }
      if (error instanceof ProfileSessionError && error.reason === 'superseded') {
        if (profileReady.current) {
          return;
        }
        if (reconcileAttempts.current < 1) {
          reconcileAttempts.current += 1;
          loadOwnedProfile();
          return;
        }
      } else {
        reportProfileLoadError(error);
      }
      profileReady.current = false;
      markProfilePhase('failed');
    }).finally(() => {
      if (loadId === profileLoad.current) {
        setLoading(false);
      }
    });
  }

  onEnter.current = () => {
    const next = currentSignIn();
    const visit = editorVisit.current;
    if (signInChanged(next)) {
      dropDraft();
      setSaving(false);
      openedSession.current = next;
      if (next.token) {
        loadOwnedProfile();
      } else {
        setLoading(false);
      }
    } else if (openedVisit.current && openedVisit.current !== visit) {
      setLoading(false);
      setSaving(false);
    }
    openedVisit.current = visit;
  };

  useEffect(() => {
    loadOwnedProfile();
    return () => {
      profileLoad.current += 1;
    };
  }, []);

  function retryProfile() {
    reconcileAttempts.current = 0;
    loadOwnedProfile();
  }

  function leaveEditor() {
    leaveProfileStep(router, origin === 'home' ? '/home' : '/profile');
  }

  function rememberPreview(side: 'front' | 'back', file: File) {
    if (loading) {
      return;
    }
    const url = URL.createObjectURL(file);
    if (side === 'front') {
      if (pendingFrontUrl) {
        URL.revokeObjectURL(pendingFrontUrl);
      }
      pendingFrontFile.current = file;
      setPendingFrontUrl(url);
    } else {
      if (pendingBackUrl) {
        URL.revokeObjectURL(pendingBackUrl);
      }
      pendingBackFile.current = file;
      setPendingBackUrl(url);
    }
    form.setValue('candidate_civil_expiry_date', undefined as never);
    form.trigger();
    setPhotoSavedNow(false);
  }

  function keepOriginal(side: 'front' | 'back') {
    if (loading) {
      return;
    }
    if (side === 'front') {
      if (pendingFrontUrl) {
        URL.revokeObjectURL(pendingFrontUrl);
      }
      pendingFrontFile.current = null;
      setPendingFrontUrl(null);
    } else {
      if (pendingBackUrl) {
        URL.revokeObjectURL(pendingBackUrl);
      }
      pendingBackFile.current = null;
      setPendingBackUrl(null);
    }
    const current = savedCardForThisStudent();
    if (!profileReady.current || !current) {
      return;
    }
    const editedId = String(form.getValues('candidate_civil_id') || '');
    const idDirty = editedId !== String(savedCard.current?.id || '');
    rememberSavedCard(current);
    if (!pendingFrontFile.current && !pendingBackFile.current) {
      writeSavedCard('both', current);
      if (idDirty) {
        form.setValue('candidate_civil_id', editedId);
      }
      form.trigger();
    } else {
      writeSavedCard(side, current);
    }
  }

  async function uploadTemp(file: File) {
    const upload = uploadFileToTempS3(file, 'civil_id');
    const response: any = await upload.done();
    return response.Key as string;
  }

  async function onSubmit(values: z.infer<typeof formSchema>) {
    if (!profileReady.current || !savedCardForThisStudent()) {
      return;
    }
    setSaving(true);
    checkTicket.current += 1;
    checkingRefresh.current = false;
    setCheckingSavedCard(false);
    const saveId = beginCivilSave();
    const beforeCard = civilCardSnapshot(store.getState().user.user);
    const visitAtSave = editorVisit.current;
    const startedToken = store.getState().auth.token;
    const date = kuwaitCalendarDay(values.candidate_civil_expiry_date);
    const capturedFront = pendingFrontFile.current;
    const capturedBack = pendingBackFile.current;
    const submittedDraft = {
      id: String(values.candidate_civil_id || ''),
      expiry: date,
      front: capturedFront,
      back: capturedBack,
    };
    const saveBaseline = { ...submittedDraft };
    const draftDiffers = (saved: { id: string; expiry: string; front: File | null; back: File | null } | null) => {
      if (!saved) {
        return false;
      }
      const expiryNow = form.getValues('candidate_civil_expiry_date');
      return String(form.getValues('candidate_civil_id') || '') !== saved.id
        || (expiryNow instanceof Date ? kuwaitCalendarDay(expiryNow) : '') !== saved.expiry
        || pendingFrontFile.current !== saved.front
        || pendingBackFile.current !== saved.back;
    };
    const draftChangedSinceSave = () => draftDiffers(saveBaseline);
    const replacement = bindCivilReplacementUploads({
      front: editingExisting ? capturedFront : null,
      back: editingExisting ? capturedBack : null,
    }, uploadTemp);

    const enteredRecord = () => {
      const currentUser = store.getState().user.user || user;
      if (!currentUser) {
        return null;
      }
      return {
        ...currentUser,
        candidate_civil_id: values.candidate_civil_id,
        candidate_civil_expiry_date: date,
        candidate_civil_photo_front: replacement.keys.front ?? currentUser.candidate_civil_photo_front,
        candidate_civil_photo_back: replacement.keys.back ?? currentUser.candidate_civil_photo_back,
      };
    };

    const saveStillOwnsScreen = () => civilSaveIsLatest(saveId)
      && store.getState().auth.token === startedToken
      && editorVisitIsCurrent(window.location.pathname, visitAtSave)
      && editorActive.current;

    const showStoredCard = () => {
      if (!civilSaveIsLatest(saveId) || store.getState().auth.token !== startedToken) {
        return;
      }
      if (!editorVisitIsCurrent(window.location.pathname, visitAtSave) || !editorActive.current) {
        const remembered = savedCardForThisStudent();
        if (remembered) {
          rememberSavedCard(remembered);
        }
        return;
      }
      const current = store.getState().user.user;
      if (!current) {
        return;
      }
      rememberSavedCard(current);
      const storedExpiry = savedExpiry.current;
      if (draftChangedSinceSave()) {
        releaseSubmittedFiles(current);
        return;
      }
      if (pendingFrontFile.current === capturedFront) {
        if (pendingFrontUrlRef.current) {
          URL.revokeObjectURL(pendingFrontUrlRef.current);
        }
        pendingFrontFile.current = null;
        setPendingFrontUrl(null);
      }
      if (pendingBackFile.current === capturedBack) {
        if (pendingBackUrlRef.current) {
          URL.revokeObjectURL(pendingBackUrlRef.current);
        }
        pendingBackFile.current = null;
        setPendingBackUrl(null);
      }
      form.setValue('candidate_civil_id', current.candidate_civil_id || '');
      form.setValue('candidate_civil_expiry_date', storedExpiry as never);
      form.setValue('candidate_civil_photo_front', current.candidate_civil_photo_front || '');
      form.setValue('candidate_civil_photo_back', current.candidate_civil_photo_back || '');
      form.setValue('candidate_civil_photo_front_url', photoUrl(current.candidate_civil_photo_front) ?? null);
      form.setValue('candidate_civil_photo_back_url', photoUrl(current.candidate_civil_photo_back) ?? null);
      form.trigger();
    };

    const ownsSave = () => civilSaveIsLatest(saveId) && store.getState().auth.token === startedToken;

    const submittedCard = () => civilCardSnapshot(enteredRecord());

    const openingCardRemains = () => storeStillHasOpeningCard(
      beforeCard,
      submittedCard(),
      civilCardSnapshot(store.getState().user.user),
    );

    const storeHasNewerCard = () => {
      const current = civilCardSnapshot(store.getState().user.user);
      const submitted = submittedCard();
      if (!current || !submitted || !beforeCard) {
        return false;
      }
      const matches = (left: typeof current, right: typeof current) => left.id === right.id
        && left.expiry === right.expiry
        && left.front === right.front
        && left.back === right.back;
      return !matches(current, beforeCard) && !matches(current, submitted);
    };

    const acceptRecord = (record: Record<string, unknown> | null) => confirmedCivilRefresh(
      beforeCard,
      submittedCard(),
      civilCardSnapshot(record),
    );

    const writeSubmitted = (submitted: Record<string, unknown>) => {
      form.setValue('candidate_civil_id', String(submitted.candidate_civil_id || ''));
      form.setValue('candidate_civil_expiry_date', dateForStoredCivilExpiry(submitted.candidate_civil_expiry_date as string) as never);
      form.setValue('candidate_civil_photo_front', String(submitted.candidate_civil_photo_front || ''));
      form.setValue('candidate_civil_photo_back', String(submitted.candidate_civil_photo_back || ''));
      form.setValue('candidate_civil_photo_front_url', photoUrl(String(submitted.candidate_civil_photo_front || '')) ?? null);
      form.setValue('candidate_civil_photo_back_url', photoUrl(String(submitted.candidate_civil_photo_back || '')) ?? null);
      setFrontPreviewFailed(false);
      setBackPreviewFailed(false);
      form.trigger();
    };

    const clearCapturedPreview = () => {
      if (pendingFrontFile.current === capturedFront) {
        if (pendingFrontUrlRef.current) {
          URL.revokeObjectURL(pendingFrontUrlRef.current);
        }
        pendingFrontFile.current = null;
        setPendingFrontUrl(null);
      }
      if (pendingBackFile.current === capturedBack) {
        if (pendingBackUrlRef.current) {
          URL.revokeObjectURL(pendingBackUrlRef.current);
        }
        pendingBackFile.current = null;
        setPendingBackUrl(null);
      }
    };

    const releaseSubmittedFiles = (record: object | null) => {
      const frontReplaced = pendingFrontFile.current !== null && pendingFrontFile.current !== capturedFront;
      const backReplaced = pendingBackFile.current !== null && pendingBackFile.current !== capturedBack;
      clearCapturedPreview();
      if (acknowledgedDraft.current) {
        acknowledgedDraft.current = {
          ...acknowledgedDraft.current,
          front: capturedFront ? null : acknowledgedDraft.current.front,
          back: capturedBack ? null : acknowledgedDraft.current.back,
        };
      }
      if (!record) {
        return;
      }
      const saved = record as Record<string, unknown>;
      if (!frontReplaced) {
        const key = String(saved.candidate_civil_photo_front || '');
        form.setValue('candidate_civil_photo_front', key);
        form.setValue('candidate_civil_photo_front_url', photoUrl(key) ?? null);
        setFrontPreviewFailed(false);
      }
      if (!backReplaced) {
        const key = String(saved.candidate_civil_photo_back || '');
        form.setValue('candidate_civil_photo_back', key);
        form.setValue('candidate_civil_photo_back_url', photoUrl(key) ?? null);
        setBackPreviewFailed(false);
      }
    };

    const retainSubmitted = () => {
      if (!ownsSave()) {
        return;
      }
      const submitted = enteredRecord();
      if (!submitted) {
        return;
      }
      dispatch(setUser({ user: submitted }));
      rememberSavedCard(submitted);
      acknowledgedDraft.current = {
        id: String(submitted.candidate_civil_id || ''),
        expiry: date,
        front: capturedFront,
        back: capturedBack,
      };
      const textDraftRemains = draftChangedSinceSave();
      if (!textDraftRemains) {
        clearCapturedPreview();
        writeSubmitted(submitted);
        acknowledgedDraft.current = {
          id: String(submitted.candidate_civil_id || ''),
          expiry: date,
          front: pendingFrontFile.current,
          back: pendingBackFile.current,
        };
      } else {
        releaseSubmittedFiles(submitted);
      }
      if (editorVisitIsCurrent(window.location.pathname, visitAtSave) && editorActive.current) {
        setRefreshUnconfirmed(true);
      }
      const acknowledged = acknowledgedDraft.current;
      if (acknowledged) {
        saveBaseline.id = acknowledged.id;
        saveBaseline.expiry = acknowledged.expiry;
        saveBaseline.front = acknowledged.front;
        saveBaseline.back = acknowledged.back;
      }
      acknowledgedSaveId.current = saveId;
      retryUnconfirmedRefresh.current = async () => {
        if (store.getState().auth.token !== startedToken || acknowledgedSaveId.current !== saveId) {
          return;
        }
        if (checkingRefresh.current || draftDiffers(acknowledgedDraft.current)) {
          return;
        }
        const ticket = ++checkTicket.current;
        checkingRefresh.current = true;
        setCheckingSavedCard(true);
        try {
          const fresh = await profile();
          if (store.getState().auth.token !== startedToken || acknowledgedSaveId.current !== saveId || checkTicket.current !== ticket) {
            return;
          }
          if (acceptRecord(fresh)) {
            setRefreshUnconfirmed(false);
            finishSave(fresh, true);
          }
        } catch (error) {
          if (store.getState().auth.token !== startedToken || acknowledgedSaveId.current !== saveId || checkTicket.current !== ticket || error instanceof ProfileSessionError) {
            return;
          }
        } finally {
          if (checkTicket.current === ticket) {
            checkingRefresh.current = false;
            setCheckingSavedCard(false);
          }
        }
      };
    };

    const finishSave = (record: Record<string, unknown> | null, fromCheck = false) => {
      const recoveryStillCurrent = fromCheck
        && acknowledgedSaveId.current === saveId
        && store.getState().auth.token === startedToken;
      if (!recoveryStillCurrent && !ownsSave()) {
        return;
      }
      if (draftChangedSinceSave()) {
        setRefreshUnconfirmed(false);
        if (record) {
          dispatch(setUser({ user: record }));
          const remembered = savedCardForThisStudent();
          if (remembered) {
            rememberSavedCard(remembered);
          }
        }
        releaseSubmittedFiles(record || store.getState().user.user);
        return;
      }
      acknowledgedDraft.current = null;
      setRefreshUnconfirmed(false);
      if (record) {
        dispatch(setUser({ user: record }));
        const remembered = savedCardForThisStudent();
        if (remembered) {
          rememberSavedCard(remembered);
        }
      }
      if (pendingFrontFile.current === capturedFront) {
        if (pendingFrontUrlRef.current) {
          URL.revokeObjectURL(pendingFrontUrlRef.current);
        }
        pendingFrontFile.current = null;
        setPendingFrontUrl(null);
      }
      if (pendingBackFile.current === capturedBack) {
        if (pendingBackUrlRef.current) {
          URL.revokeObjectURL(pendingBackUrlRef.current);
        }
        pendingBackFile.current = null;
        setPendingBackUrl(null);
      }
      const visitOpen = editorVisitIsCurrent(window.location.pathname, visitAtSave) && editorActive.current;
      if (!visitOpen) {
        return;
      }
      const step = describeNextProfileStep((record || store.getState().user.user) as any);
      toast({
        title: t('Civil ID saved'),
        description: step
          ? t('Your Civil ID details were updated. Next, add {{step}}.', { step: t(step) })
          : t('Your Civil ID details were updated.'),
      });
      if (origin === 'home') {
        leaveProfileStep(router, '/home');
      } else if (origin === 'profile') {
        leaveProfileStep(router, '/profile');
      } else {
        router.push('/preferred-time');
      }
    };

    try {
      const outcome = await runExistingCivilSave({
        startedToken,
        currentToken: () => store.getState().auth.token,
        stillOwnsSave: () => civilSaveIsLatest(saveId),
        uploads: replacement.uploads,
        submit: async () => {
          const request = civilIdEditRequest({
            civilId: values.candidate_civil_id,
            expiryIso: date,
            pendingFrontKey: replacement.keys.front,
            pendingBackKey: replacement.keys.back,
          });
          return updateCivilIdAndExpiryDate(
            request.civil_id,
            request.civil_expiry_date,
            {
              civil_photo_front: request.civil_photo_front,
              civil_photo_back: request.civil_photo_back,
            },
            { ownedSessionToken: startedToken },
          );
        },
        readProfile: () => profile(),
        onSaved: async (latest, _usedEnteredValues, source) => {
          if (!ownsSave()) {
            return;
          }
          if (source === 'refresh-failed') {
            if (storeHasNewerCard()) {
              showStoredCard();
            } else {
              retainSubmitted();
            }
            return;
          }
          if (source === 'superseded') {
            try {
              const fresh = await profile();
              if (!ownsSave()) {
                return;
              }
              if (acceptRecord(fresh)) {
                finishSave(fresh);
              } else if (openingCardRemains()) {
                retainSubmitted();
              } else {
                finishSave(null);
              }
            } catch (error) {
              if (!ownsSave()) {
                return;
              }
              if (error instanceof ProfileSessionError) {
                if (error.reason === 'superseded') {
                  if (openingCardRemains()) {
                    retainSubmitted();
                  } else {
                    finishSave(null);
                  }
                }
                return;
              }
              if (openingCardRemains()) {
                retainSubmitted();
              } else {
                showStoredCard();
              }
            }
            return;
          }
          if (!latest) {
            finishSave(enteredRecord());
            return;
          }
          if (acceptRecord(latest)) {
            finishSave(latest);
            return;
          }
          if (openingCardRemains()) {
            retainSubmitted();
            return;
          }
          finishSave(latest);
        },
      });

      if (!saveStillOwnsScreen()) {
        return;
      }
      if (outcome.status === 'upload-failed') {
        alertDialog({
          title: t('Error'),
          description: t('The photo could not be uploaded. Your selected photos are still here, so you can try Save again.'),
        });
      } else if (outcome.status === 'rejected') {
        alertDialog({
          title: t("Error"),
          description: errorMessage(outcome.message),
        });
      }
    } catch {
      if (!saveStillOwnsScreen()) {
        return;
      }
      alertDialog({
        title: t('Error'),
        description: t('The photo could not be uploaded. Your selected photos are still here, so you can try Save again.'),
      });
    } finally {
      if (civilSaveIsLatest(saveId) && editorVisit.current === visitAtSave) {
        setSaving(false);
      }
    }
  } 

  function retireOpenCardCheck() {
    checkTicket.current += 1;
    checkingRefresh.current = false;
    setCheckingSavedCard(false);
  }

  function resetFrontId() {
    const startedToken = store.getState().auth.token;
    if (!profileReady.current || !savedCardForThisStudent()) {
      return;
    }
    setRemovingFrontId(true);

    applyCivilRemoval({
      startedToken,
      currentToken: () => store.getState().auth.token,
      remove: () => removeCivilPhotoFront({ ownedSessionToken: startedToken }),
      onFailed: () => {
        alertDialog({
          title: t('Error'),
          description: t('The photo could not be removed. It is still on your profile.'),
        });
      },
      onRemoved: () => {
        retireOpenCardCheck();
        form.setValue('candidate_civil_photo_front', '');
        form.trigger('candidate_civil_photo_front');
        form.setValue('candidate_civil_photo_front_url', '');
        form.trigger('candidate_civil_photo_front_url');

        const current = store.getState().user.user;
        if (current) {
          dispatch(setUser({ user: userWithoutCivilPhoto(current, 'front') }));
        }
        toast({ title: t('Civil ID photo removed.') });
      },
    }).finally(() => {
      setRemovingFrontId(false);
    });
  }

  function resetBackId() {
    const startedToken = store.getState().auth.token;
    if (!profileReady.current || !savedCardForThisStudent()) {
      return;
    }
    setRemovingBackId(true);

    applyCivilRemoval({
      startedToken,
      currentToken: () => store.getState().auth.token,
      remove: () => removeCivilPhotoBack({ ownedSessionToken: startedToken }),
      onFailed: () => {
        alertDialog({
          title: t('Error'),
          description: t('The photo could not be removed. It is still on your profile.'),
        });
      },
      onRemoved: () => {
        retireOpenCardCheck();
        form.setValue('candidate_civil_photo_back', '');
        form.trigger('candidate_civil_photo_back');
        form.setValue('candidate_civil_photo_back_url', '');
        form.trigger('candidate_civil_photo_back_url');

        const current = store.getState().user.user;
        if (current) {
          dispatch(setUser({ user: userWithoutCivilPhoto(current, 'back') }));
        }
        toast({ title: t('Civil ID photo removed.') });
      },
    }).finally(() => {
      setRemovingBackId(false);
    });
  }

  function onCivilIdUploaded(res: any, owner: { token: string | null; candidateId: unknown }) {
    if (!stillOwner(owner)) {
      return;
    }
    const current = store.getState().user.user;
    if (!current) {
      return;
    }
    acknowledgedUploads.current += 1;
    const saved = {
      ...current,
      candidate_civil_id: res.candidate_civil_id,
      candidate_civil_expiry_date: res.candidate_civil_expiry_date,
      candidate_civil_photo_back: res.candidate_civil_photo_back,
      candidate_civil_photo_front: res.candidate_civil_photo_front,
    };
    dispatch(setUser({ user: saved }));
    rememberSavedCard(saved);
    if (!editorActive.current) {
      return;
    }

    if (res.candidate_civil_photo_back) {
      form.setValue('candidate_civil_photo_back_url', photoUrl(res.candidate_civil_photo_back));
      form.setValue('candidate_civil_photo_back', res.candidate_civil_photo_back);
      setBackPreviewFailed(false);
      form.trigger('candidate_civil_photo_back_url');
      form.trigger('candidate_civil_photo_back');
    }

    if (res.candidate_civil_photo_front) {
      form.setValue('candidate_civil_photo_front_url', photoUrl(res.candidate_civil_photo_front));
      form.setValue('candidate_civil_photo_front', res.candidate_civil_photo_front);
      setFrontPreviewFailed(false);
      form.trigger('candidate_civil_photo_front_url');
      form.trigger('candidate_civil_photo_front');
    }

    form.setValue('candidate_civil_id', res.candidate_civil_id || '');
    const uploadedExpiry = dateForStoredCivilExpiry(res.candidate_civil_expiry_date);
    form.setValue('candidate_civil_expiry_date', uploadedExpiry as never);
    form.trigger();
    setPhotoSavedNow(true);
    profileReady.current = true;
    markProfilePhase('ready');
    toast({
      title: t('Photo saved'),
      description: t('This photo is already on your profile. Cancel will not remove it. Enter the ID number and expiry again, then choose Save changes.'),
    });
  }

  function beginGuidedUpload(file: File, side: 'front' | 'back') {
    const owner = currentSignIn();
    // The picker stays closed until the opening profile is ready. A change that
    // still arrives is kept: the profile read that started first must not erase it.
    if (!stillOwner(owner) || profilePhase.current === 'failed') {
      return;
    }
    if (side === 'front') {
      setUploadingFrontId(true);
    } else {
      setUploadingBackId(true);
    }
    const upload = uploadFileToTempS3(file, 'civil_id');
    upload.on('httpUploadProgress', () => undefined);
    const stopSpinner = () => {
      if (!editorActive.current) {
        return;
      }
      if (side === 'front') {
        setUploadingFrontId(false);
      } else {
        setUploadingBackId(false);
      }
    };
    upload.done().then((response: any) => {
      if (!stillOwner(owner)) {
        stopSpinner();
        return;
      }
      const request = { ownedSessionToken: owner.token };
      const pending = side === 'front'
        ? updateCivilPhotoFront(response.Key, request)
        : updateCivilPhotoBack(response.Key, request);
      return pending.then((res: any) => {
        if (!stillOwner(owner)) {
          return;
        }
        if (res.operation == 'success') {
          onCivilIdUploaded(res, owner);
        } else {
          alertDialog({
            title: t('Error'),
            description: errorMessage(res.message),
          });
        }
      }).catch((error) => recoverGuidedPhoto(owner, side, response.Key, error)).finally(stopSpinner);
    }).catch((error) => {
      console.error('Upload failed:', error);
      if (!stillOwner(owner) || !editorActive.current) {
        return;
      }
      stopSpinner();
      alertDialog({
        title: t('Error'),
        description: t("We couldn't upload this photo. Choose it again. The other photo is unchanged."),
      });
    });
  }

  async function recoverGuidedPhoto(
    owner: { token: string | null; candidateId: unknown },
    side: 'front' | 'back',
    key: string,
    error: unknown,
  ) {
    if (!stillOwner(owner)) {
      return;
    }
    const status = (error as { response?: { status?: number } })?.response?.status;
    const uncertain = status == null || status >= 500;
    if (uncertain) {
      try {
        const fresh = await profile();
        if (!stillOwner(owner)) {
          return;
        }
        const savedKey = side === 'front' ? fresh?.candidate_civil_photo_front : fresh?.candidate_civil_photo_back;
        if (savedKey && savedKey === key) {
          onCivilIdUploaded(fresh, owner);
          return;
        }
      } catch (refreshError) {
        if (!stillOwner(owner) || refreshError instanceof ProfileSessionError) {
          return;
        }
      }
    }
    if (!stillOwner(owner) || !editorActive.current) {
      return;
    }
    alertDialog({
      title: t('Error'),
      description: t("We couldn't save this photo. Choose it again. The other photo is unchanged."),
    });
  }

  return (
    <Suspense fallback={<Loading />}>
      <AuthLayout>
        { !editingExisting && <OnboardProgress arrProgress={[100, 100, 72]}></OnboardProgress> }

        <h5 className="text-[color:var(--Neutral-100,#0F0F2C)] text-center 
         text-[40px] font-bold leading-[56px] mt-[102px] mb-[38px]">
            {t('Civil ID Information')}
        </h5>
  { /**block-inline max-w-[313px] xs:max-w-full xs:w-full  */}

       <div suppressHydrationWarning={true} className="flex flex-col sm:flex-row max-w-[640px]  min-h-[196px] m-auto mb-[24px]">
            { form.getValues().candidate_civil_photo_front && frontPreviewFailed && !pendingFrontUrl &&
            <div className="xs:max-w-full w-full sm:max-w-[313px] flex-none rounded-2xl mb-[24px] sm:mb-0 sm:me-[24px]">
                <p className="text-sm text-destructive" role="alert">
                    {t('We couldn’t display the saved front photo. It is still on your profile, so you can save without uploading it again.')}
                </p>
                { editingExisting && <>
                  <input type="file" id="frontIdReplaceFailed" className="hidden" accept={CANDIDATE_IMAGE_ACCEPT} onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    const formatError = candidateUploadError(file, 'civil_id');
                    if (formatError) {
                      alertDialog({ title: t("Invalid File Format"), description: formatError });
                      e.target.value = '';
                      return;
                    }
                    rememberPreview('front', file);
                    e.target.value = '';
                  }} />
                  <a onClick={() => document.getElementById('frontIdReplaceFailed')?.click()} className="text-[color:var(--Blue-Tint-Main,#4C70F2)] text-xs font-medium leading-4 mt-[16px] block cursor-pointer text-center">{t('Replace')}</a>
                </> }
            </div> }

            { !form.getValues().candidate_civil_photo_front && !pendingFrontUrl && 
            <div className="xs:max-w-full sm:max-w-[313px]  flex-none text-center py-[24px] px-[46px] shrink-0 border-[color:var(--Neutral-30,#EEEEF0)] 
                [background:var(--Neutral-10,#FAFAFA)] rounded-2xl border-[1.333px] border-dashed mb-[24px] sm:mb-0 sm:me-[24px]">

                <img src="/assets/icons/id-front.svg" className="m-auto"></img>   

                <h6 className="self-stretch text-[color:var(--Neutral-95,#23233D)] text-center 
                    text-base font-semibold leading-6 mt-[8px] mb-[4px] block">
                      {t('ID Photo (Front)')}
                </h6> 

                <p className="self-stretch text-[#4B4B61] text-center text-sm font-normal leading-5 mt-[4x] block">
                    {t('Make sure the image is bright and not blurry')}
                </p>

                <input
                    type="file"
                    id="frontIdUpload"
                    className="hidden"
                    disabled={profileStatus !== 'ready'}
                    accept={CANDIDATE_IMAGE_ACCEPT}
                    onChange={(e) => {
                        const file = e.target.files?.[0];

                        if (file) {
                            const formatError = candidateUploadError(file, 'civil_id');
                            if (formatError) {
                              alertDialog({
                                title: t("Invalid File Format"),
                                description: formatError
                              });
                              e.target.value = '';
                              return;
                            }

                            if (editingExisting) {
                              rememberPreview('front', file);
                              e.target.value = '';
                              return;
                            }

                            beginGuidedUpload(file, 'front');
                            e.target.value = '';
                        }
                    }}
                />

                <a onClick={() => {
                  if (profilePhase.current !== 'ready') {
                    return;
                  }
                  document.getElementById('frontIdUpload')?.click();
                }} 
                  className="text-[color:var(--Blue-Tint-Main,#4C70F2)]  text-xs font-medium leading-4 mt-[16px] block cursor-pointer">
                    { uploadingFrontId ? t("Uploading...") : t("Upload ID Front") }
                </a>
            </div> }

            { form.formState.errors.candidate_civil_photo_front &&
                <p className="text-sm text-destructive mb-2" role="alert">
                    {form.formState.errors.candidate_civil_photo_front.message}
                </p> }

            { (pendingFrontUrl || (form.getValues().candidate_civil_photo_front && !frontPreviewFailed)) && <div className="xs:max-w-full w-full sm:max-w-[313px]  flex-none 
                  rounded-2xl mb-[24px] sm:mb-0 sm:me-[24px]">

                <img onError={() => {
                    if (pendingFrontUrl) {
                        return;
                    }
                    retainCivilPhotoKey(form.getValues().candidate_civil_photo_front);
                    setFrontPreviewFailed(true);
                }} src={pendingFrontUrl || form.getValues().candidate_civil_photo_front_url || ""} className="w-full"></img>   

                { pendingFrontUrl
                  ? <Button type="button" variant={"ghost"} onClick={() => keepOriginal('front')} className="text-[color:var(--Neutral-70,#7D7D8D)] text-sm font-medium leading-5 text-center m-auto mt-[12px]">{t('Keep original')}</Button>
                  : <>
                    { editingExisting && <>
                      <input type="file" id="frontIdReplace" className="hidden" accept={CANDIDATE_IMAGE_ACCEPT} onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        const formatError = candidateUploadError(file, 'civil_id');
                        if (formatError) {
                          alertDialog({ title: t("Invalid File Format"), description: formatError });
                          e.target.value = '';
                          return;
                        }
                        rememberPreview('front', file);
                        e.target.value = '';
                      }} />
                      <a onClick={() => document.getElementById('frontIdReplace')?.click()} className="text-[color:var(--Blue-Tint-Main,#4C70F2)] text-xs font-medium leading-4 mt-[16px] block cursor-pointer text-center">{t('Replace')}</a>
                    </> }
                    <Button variant={"ghost"} disabled={removingFrontId} onClick={resetFrontId} className="text-[color:var(--Neutral-70,#7D7D8D)] text-sm font-medium leading-5 text-center m-auto mt-[12px]">
                        <img src="/assets/icons/trash.svg" className="w-[16px]"></img>  
                        { removingFrontId ? t("Removing...") : t("Remove") }
                    </Button>
                  </> }
            </div> }
            
            { form.getValues().candidate_civil_photo_back && backPreviewFailed && !pendingBackUrl &&
            <div className="xs:max-w-full sm:max-w-[313px] w-full flex-none rounded-2xl mb-[24px] sm:mb-0">
                <p className="text-sm text-destructive" role="alert">
                    {t('We couldn’t display the saved back photo. It is still on your profile, so you can save without uploading it again.')}
                </p>
                { editingExisting && <>
                  <input type="file" id="backIdReplaceFailed" className="hidden" accept={CANDIDATE_IMAGE_ACCEPT} onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    const formatError = candidateUploadError(file, 'civil_id');
                    if (formatError) {
                      alertDialog({ title: t("Invalid File Format"), description: formatError });
                      e.target.value = '';
                      return;
                    }
                    rememberPreview('back', file);
                    e.target.value = '';
                  }} />
                  <a onClick={() => document.getElementById('backIdReplaceFailed')?.click()} className="text-[color:var(--Blue-Tint-Main,#4C70F2)] text-xs font-medium leading-4 mt-[16px] block cursor-pointer text-center">{t('Replace')}</a>
                </> }
            </div> }

            { !form.getValues().candidate_civil_photo_back && !pendingBackUrl && <div className="xs:max-w-full sm:max-w-[313px] flex-none text-center py-[24px] px-[46px] shrink-0 border-[color:var(--Neutral-30,#EEEEF0)] 
                [background:var(--Neutral-10,#FAFAFA)] rounded-2xl border-[1.333px] border-dashed">

                <img src="/assets/icons/id-back.svg" className="m-auto"></img>   

                <h6 className="self-stretch text-[color:var(--Neutral-95,#23233D)] text-center 
                    text-base font-semibold leading-6  mt-[8px] mb-[4px] block">
                    {t("ID Photo (Back)")}
                    </h6> 

                <p className="self-stretch text-[#4B4B61] text-center text-sm font-normal leading-5 mt-[4x] block">
                    {t("Make sure the image is bright and not blurry")}
                </p>
                <input
                    type="file"
                    id="backIdUpload"
                    className="hidden"
                    disabled={profileStatus !== 'ready'}
                    accept={CANDIDATE_IMAGE_ACCEPT}
                    onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) {
                            const formatError = candidateUploadError(file, 'civil_id');
                            if (formatError) {
                              alertDialog({
                                title: t("Invalid File Format"),
                                description: formatError
                              });
                              e.target.value = '';
                              return;
                            }

                            if (editingExisting) {
                              rememberPreview('back', file);
                              e.target.value = '';
                              return;
                            }

                            beginGuidedUpload(file, 'back');
                            e.target.value = '';
                        }
                    }}
                />
                <a onClick={() => {
                  if (profilePhase.current !== 'ready') {
                    return;
                  }
                  document.getElementById('backIdUpload')?.click();
                }} className="text-[color:var(--Blue-Tint-Main,#4C70F2)] text-center text-xs font-medium leading-4 mt-[16px] block cursor-pointer">
                    { uploadingBackId ? t("Uploading...") : t("Upload ID Back") }
                </a>
            </div> }


            { form.formState.errors.candidate_civil_photo_back &&
                <p className="text-sm text-destructive mb-2" role="alert">
                    {form.formState.errors.candidate_civil_photo_back.message}
                </p> }

            { (pendingBackUrl || (form.getValues().candidate_civil_photo_back && !backPreviewFailed)) && <div className="xs:max-w-full sm:max-w-[313px] w-full flex-none 
                  rounded-2xl mb-[24px] sm:mb-0">

                <img onError={() => {
                    if (pendingBackUrl) {
                        return;
                    }
                    retainCivilPhotoKey(form.getValues().candidate_civil_photo_back);
                    setBackPreviewFailed(true);
                }} src={pendingBackUrl || form.getValues().candidate_civil_photo_back_url || ""} className="w-full"></img>   

                { pendingBackUrl
                  ? <Button type="button" variant={"ghost"} onClick={() => keepOriginal('back')} className="text-[color:var(--Neutral-70,#7D7D8D)] text-sm font-medium leading-5 text-center m-auto mt-[12px]">{t('Keep original')}</Button>
                  : <>
                    { editingExisting && <>
                      <input type="file" id="backIdReplace" className="hidden" accept={CANDIDATE_IMAGE_ACCEPT} onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        const formatError = candidateUploadError(file, 'civil_id');
                        if (formatError) {
                          alertDialog({ title: t("Invalid File Format"), description: formatError });
                          e.target.value = '';
                          return;
                        }
                        rememberPreview('back', file);
                        e.target.value = '';
                      }} />
                      <a onClick={() => document.getElementById('backIdReplace')?.click()} className="text-[color:var(--Blue-Tint-Main,#4C70F2)] text-xs font-medium leading-4 mt-[16px] block cursor-pointer text-center">{t('Replace')}</a>
                    </> }
                    <Button variant={ "ghost"} disabled={removingBackId} onClick={resetBackId} className="text-[color:var(--Neutral-70,#7D7D8D)] text-sm font-medium leading-5 text-center m-auto mt-[12px]">
                        <img src="/assets/icons/trash.svg" className="w-[16px]"></img>    
                        { removingBackId ? t("Removing...") : t("Remove") }
                    </Button>
                  </> }
            </div> }
            
        </div> 
    
        <Form   {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-[16px] max-w-[650px] m-auto mb-[100px]">
  
          <p className="self-stretch text-[color:var(--Neutral-95,#23233D)] text-lg font-semibold leading-7">
            {t("ID Details")}
          </p>

          <FormInput
              name="candidate_civil_id"
              label="ID Number"
              form={form as any}
              type="text"
              required={true}
            />
{ /* todo: have date field

            {  
              form.formState.errors.candidate_civil_expiry_date && 
                <p className="text-red-500 text-center mt-0">
                  {form.formState.errors.candidate_civil_expiry_date.message}
                </p> 
            }

            <IonDatetime name='candidate_civil_expiry_date'
                presentation="date"
                value={form.getValues('candidate_civil_expiry_date')?.toISOString()}
                onIonChange={(e) => {
                  const date = new Date(e.detail.value as string || "");
                  if (date)
                    form.setValue('candidate_civil_expiry_date', date);
                    form.trigger('candidate_civil_expiry_date');
                }}
                className="m-auto block"
            ></IonDatetime>*/ }
             
           <FormDateTimeInput
            required={true}
              name="candidate_civil_expiry_date"
              label="Expiry Date"
              form={form as any}
              maxDate={maxCivilIdExpiryDate}
              preserveCalendarDay
            />
 
            {(pendingFrontUrl || pendingBackUrl) &&
              <p className="text-sm text-[#4B4B61]" role="status">
                {t('This is a preview. Save changes stores this photo and the expiry date you enter from the new card. Cancel keeps the original photo, ID number, and expiry.')}
              </p>}
            {photoSavedNow && !pendingFrontUrl && !pendingBackUrl &&
              <p className="text-sm text-[#4B4B61]" role="status">
                {t('This photo is already on your profile. Cancel will not remove it. Enter the ID number and expiry again, then choose Save changes.')}
              </p>}
            {editingExisting && !form.formState.isValid &&
              <div role="alert">
                {[
                  form.formState.errors.candidate_civil_expiry_date?.message,
                  form.formState.errors.candidate_civil_id?.message,
                  form.formState.errors.candidate_civil_photo_front?.message,
                  form.formState.errors.candidate_civil_photo_back?.message,
                ].filter(Boolean).map((reason) => (
                  <p key={reason} className="text-sm text-destructive">{reason}</p>
                ))}
              </div>}
            {profileStatus === 'failed' &&
              <div role="alert">
                <p className="text-sm text-destructive">{t("We couldn't confirm your Civil ID. Try again before saving.")}</p>
                <Button type="button" variant="outline" className="mt-3" onClick={retryProfile}>{t('Try again')}</Button>
              </div>}
            {refreshUnconfirmed &&
              <div role="status">
                <p className="text-sm text-[#4B4B61]">{t('Civil ID was saved, but the profile could not be refreshed. The details you entered are still here.')}</p>
                <Button type="button" variant="outline" className="mt-3" disabled={saving || checkingSavedCard || draftBlocksCheck} onClick={() => { void retryUnconfirmedRefresh.current(); }}>
                  {checkingSavedCard ? t('Checking the saved card...') : t('Check again')}
                </Button>
              </div>}
            <div className="flex flex-col-reverse sm:flex-row sm:justify-end sm:items-start gap-3">
              { editingExisting &&
                <Button type="button" variant="ghost" className="h-[56px] text-base" disabled={saving} onClick={leaveEditor}>
                  {t('Cancel')}
                </Button>
              }
              <SubmitButton disabled={!form.formState.isValid || loading || saving || profileStatus !== 'ready' || uploadingFrontId || uploadingBackId}
                loading={saving || loading}
                label={editingExisting ? t('Save changes') : undefined}></SubmitButton>
            </div>
            
          </form>
        </Form>

        <OnboardFooter ></OnboardFooter>
        </AuthLayout>
    </Suspense>
  );
}
