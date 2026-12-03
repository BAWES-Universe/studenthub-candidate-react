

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
import { describeNextProfileStep, profile, removeCivilPhotoBack, removeCivilPhotoFront, updateCivilIdAndExpiryDate, updateCivilPhotoBack, updateCivilPhotoFront } from "@/providers/logged-in/account.service";
import { civilExpiryProblem, civilIdEditRequest, civilPhotoDisplayUrl, civilPhotoSidePresent, dateForStoredCivilExpiry, kuwaitCalendarDay, retainCivilPhotoKey } from "@/providers/logged-in/civil-id-display";
import { applyCivilRemoval, bindCivilReplacementUploads, runExistingCivilSave, userWithoutCivilPhoto } from "@/providers/logged-in/civil-id-save";
import { store } from "@/store/store";
import { errorMessage, useQuery } from "@/utils/common";
import { useIonRouter } from "@ionic/react";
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
  const [pendingFrontUrl, setPendingFrontUrl] = useState<string | null>(null);
  const [pendingBackUrl, setPendingBackUrl] = useState<string | null>(null);
  const pendingFrontFile = useRef<File | null>(null);
  const pendingBackFile = useRef<File | null>(null);
  const pendingFrontUrlRef = useRef<string | null>(null);
  const pendingBackUrlRef = useRef<string | null>(null);
  const editorActive = useRef(true);
  const savedExpiry = useRef<Date | undefined>(undefined);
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

  useEffect(() => {
    let active = true;
    setLoading(true);

    profile().then(async res => {
      if (!active) {
        return;
      }
      dispatch(setUser({ user: res }));
      setFrontPreviewFailed(false);
      setBackPreviewFailed(false);
      savedExpiry.current = dateForStoredCivilExpiry(res.candidate_civil_expiry_date);
      if (pendingFrontFile.current || pendingBackFile.current) {
        return;
      }
      form.setValue('candidate_civil_id', res.candidate_civil_id || "");
      const storedExpiry = dateForStoredCivilExpiry(res.candidate_civil_expiry_date);
      if (storedExpiry) {
        form.setValue('candidate_civil_expiry_date', storedExpiry);
      }
      form.setValue('candidate_civil_photo_back', res.candidate_civil_photo_back || "");
      form.setValue('candidate_civil_photo_front', res.candidate_civil_photo_front || "");
      form.setValue('candidate_civil_photo_back_url', photoUrl(res.candidate_civil_photo_back) ?? null);
      form.setValue('candidate_civil_photo_front_url', photoUrl(res.candidate_civil_photo_front) ?? null);
      await form.trigger();
    }).finally(() => {
      if (active) {
        setLoading(false);
      }
    });

    return () => {
      active = false;
    };
  }, []);

  function leaveEditor() {
    router.push(origin === 'home' ? '/home' : '/profile');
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
    if (!pendingFrontFile.current && !pendingBackFile.current && savedExpiry.current) {
      form.setValue('candidate_civil_expiry_date', savedExpiry.current);
      form.trigger('candidate_civil_expiry_date');
    }
  }

  async function uploadTemp(file: File) {
    const upload = uploadFileToTempS3(file, 'civil_id');
    const response: any = await upload.done();
    return response.Key as string;
  }

  async function onSubmit(values: z.infer<typeof formSchema>) {
    setLoading(true);
    const date = kuwaitCalendarDay(values.candidate_civil_expiry_date);
    const replacement = bindCivilReplacementUploads({
      front: editingExisting ? pendingFrontFile.current : null,
      back: editingExisting ? pendingBackFile.current : null,
    }, uploadTemp);

    try {
      const outcome = await runExistingCivilSave({
        startedToken: store.getState().auth.token,
        currentToken: () => store.getState().auth.token,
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
            }
          );
        },
        readProfile: () => profile(),
        onSaved: (latest, usedEnteredValues) => {
          const refreshed = usedEnteredValues || !latest
            ? (user ? {
                ...user,
                candidate_civil_id: values.candidate_civil_id,
                candidate_civil_expiry_date: date,
                candidate_civil_photo_front: replacement.keys.front || values.candidate_civil_photo_front,
                candidate_civil_photo_back: replacement.keys.back || values.candidate_civil_photo_back,
              } : user)
            : latest;

          if (refreshed) {
            dispatch(setUser({ user: refreshed }));
          }

          if (pendingFrontUrl) {
            URL.revokeObjectURL(pendingFrontUrl);
          }
          if (pendingBackUrl) {
            URL.revokeObjectURL(pendingBackUrl);
          }
          pendingFrontFile.current = null;
          pendingBackFile.current = null;
          setPendingFrontUrl(null);
          setPendingBackUrl(null);

          const step = describeNextProfileStep(refreshed || null);
          toast({
            title: t('Civil ID saved'),
            description: step
              ? t('Your Civil ID details were updated. Next, add {{step}}.', { step: t(step) })
              : t('Your Civil ID details were updated.'),
          });

          if (!editorActive.current) {
            return;
          }
          if (origin === 'home') {
            router.push('/home');
          } else if (origin === 'profile') {
            router.push('/profile');
          } else {
            router.push('/preferred-time');
          }
        },
      });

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
      alertDialog({
        title: t('Error'),
        description: t('The photo could not be uploaded. Your selected photos are still here, so you can try Save again.'),
      });
    } finally {
      setLoading(false);
    }
  } 

  function resetFrontId() {
    const startedToken = store.getState().auth.token;
    setRemovingFrontId(true);

    applyCivilRemoval({
      startedToken,
      currentToken: () => store.getState().auth.token,
      remove: () => removeCivilPhotoFront(),
      onFailed: () => {
        alertDialog({
          title: t('Error'),
          description: t('The photo could not be removed. It is still on your profile.'),
        });
      },
      onRemoved: () => {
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
    setRemovingBackId(true);

    applyCivilRemoval({
      startedToken,
      currentToken: () => store.getState().auth.token,
      remove: () => removeCivilPhotoBack(),
      onFailed: () => {
        alertDialog({
          title: t('Error'),
          description: t('The photo could not be removed. It is still on your profile.'),
        });
      },
      onRemoved: () => {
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

  function onCivilIdUploaded(res: any) {

    console.log('onCivilIdUploaded', res); 

   // if (res.candidate_civil_id && res.candidate_civil_expiry_date) {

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
      if (uploadedExpiry) {
        form.setValue('candidate_civil_expiry_date', uploadedExpiry);
      } else {
        form.setValue('candidate_civil_expiry_date', undefined as never);
      }
      form.trigger();
      setPhotoSavedNow(true);
      toast({
        title: t('Photo saved'),
        description: t('This photo is already on your profile. Cancel will not remove it. Enter the ID number and expiry again, then choose Save changes.'),
      });
      
      dispatch(setUser({ user: {
        ...user,
        candidate_civil_id: res.candidate_civil_id,
        candidate_civil_expiry_date: res.candidate_civil_expiry_date,
        candidate_civil_photo_back: res.candidate_civil_photo_back,
        candidate_civil_photo_front: res.candidate_civil_photo_front
      } }));
  
    //if got both values 
    /*
    if (match && match.params.fromProfile)
      router.push('/profile');
    else
      router.push('/preferred-time');*/
    //}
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

                            setUploadingFrontId(true);

                            const upload = uploadFileToTempS3(file, 'civil_id');

                            upload.on('httpUploadProgress', (progress: any) => {
                              console.log(progress);
                            });

                            upload.done().then((response: any) => {
                             
                                updateCivilPhotoFront(response.Key).then((res: any) => {
                                   
                                  if (res.operation == 'success') {   

                                    onCivilIdUploaded(res);

                                  } else {
                                    alertDialog({
                                      title: t("Error"),
                                      description: errorMessage(res.message),
                                    });
                                  }

                                }).finally(() => {
                                  setUploadingFrontId(false);
                                }); 
                            }).catch((error) => {
                                // Handle upload error
                                console.error('Upload failed:', error);

                                setUploadingFrontId(false);
                            }).finally(() => {
                              
                            });
                        }
                    }}
                />

                <a onClick={() => document.getElementById('frontIdUpload')?.click()} 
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

                            setUploadingBackId(true);

                            const upload = uploadFileToTempS3(file, 'civil_id');  

                            upload.on('httpUploadProgress', (progress: any) => {
                              console.log(progress);
                            });

                            upload.done().then((response: any) => {
                               
                                // Handle successful upload

                                updateCivilPhotoBack(response.Key).then((res: any) => {
                                   
                                  if (res.operation == 'success') {   

                                    onCivilIdUploaded(res);

                                  } else {
                                    alertDialog({
                                      title: t("Error"),
                                      description: errorMessage(res.message),
                                    });
                                  }

                                }).finally(() => {
                                  setUploadingBackId(false);
                                }); 
                            }).catch((error) => {
                                // Handle upload error
                                console.error('Upload failed:', error);
                                setUploadingBackId(false);
                            }).finally(() => {
                              
                            });
                        }
                    }}
                />
                <a onClick={() => document.getElementById('backIdUpload')?.click()} className="text-[color:var(--Blue-Tint-Main,#4C70F2)] text-center text-xs font-medium leading-4 mt-[16px] block cursor-pointer">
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
            <div className="flex flex-col-reverse sm:flex-row sm:justify-end sm:items-start gap-3">
              { editingExisting &&
                <Button type="button" variant="ghost" className="h-[56px] text-base" disabled={loading} onClick={leaveEditor}>
                  {t('Cancel')}
                </Button>
              }
              <SubmitButton disabled={!form.formState.isValid || loading }
                loading={loading}
                label={editingExisting ? t('Save changes') : undefined}></SubmitButton>
            </div>
            
          </form>
        </Form>

        <OnboardFooter ></OnboardFooter>
        </AuthLayout>
    </Suspense>
  );
}
