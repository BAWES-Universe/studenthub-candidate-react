

import { OnboardProgress } from "@/components/on-board/progress";
 
import { ProfileEditActions } from "@/components/on-board/profile-edit-actions";
import OnboardFooter from "@/components/on-board/layout/footer";
import { Suspense } from "react";
import { useEffect, useState } from "react";
import { profile, reportProfileLoadError, updateDrivingLicense } from "@/providers/logged-in/account.service";
import { errorMessage, useQuery } from "@/utils/common";
import { store, useAppDispatch, useAppSelector } from "@/store/store";
import { setUser } from "@/store/slices/userSlice";
import { page, track } from "@/providers/analytics.service";
import { alertDialog } from "@/hooks/use-alert-dialog";
import { useTranslation } from "react-i18next";
import Loading from "./loading";
import { useIonRouter } from "@ionic/react";
import { afterSavedProfileStep, beginEditorAction, commitEditorSave, editorActionCanApply, showsRegistrationProgress } from "@/providers/logged-in/profile-step";
import { useEditorVisit } from "@/providers/logged-in/use-editor-visit";
import AuthLayout from "../layout";

 
export default function DriverLicensePage() {
  
  const { t } = useTranslation();
  
  const [loading, setLoading] = useState(false);
  const { user } = useAppSelector(state => state.user);

  const [haveLicense, setHaveLicense] = useState<number | undefined>(user?.candidate_driving_license || undefined);
  const dispatch = useAppDispatch();
  const router = useIonRouter();
  const editorVisit = useEditorVisit();
  
  let query = useQuery();

  useEffect(() => {

    page('Driver License Page');

    setHaveLicense(user?.candidate_driving_license || 0);

    /*if (match && match.params.fromProfile)
      //router.prefetch('/profile');
    else
      //router.prefetch('/personal-photo');*/

    return () => {
      track('page_exit', { page: 'Driver License Page' });
    }
  }, []);

  useEffect(() => {
    if (!user) {
   //  form.setValue('phone', user?.candidate_phone || "");
    //} else {

      setLoading(true);

      profile().then(res => {
        dispatch(setUser({ user: res }));
        setHaveLicense(res.candidate_driving_license || 0);
      }).catch((error) => {
        reportProfileLoadError(error);
      }).finally(() => {
        setLoading(false);
      });
    }
  }, [user]);

  function onSubmit() {

    if (!haveLicense) {
      return;
    }

    setLoading(true);
    const editorAction = beginEditorAction(store.getState(), window.location.pathname, editorVisit.current);
    updateDrivingLicense(haveLicense).then((res: any) => {
        if (!editorActionCanApply(editorAction, store.getState())) {
          return;
        }
        if (res.operation == 'success') {
          commitEditorSave(editorAction, store.getState(), window.location.pathname, () => {
            const current = store.getState().user.user;
            if (current) {
              dispatch(setUser({ 
                user: {
                  ...current,
                  candidate_driving_license: haveLicense
                }
              }));
            }
          }, () => afterSavedProfileStep(router, query, '/personal-photo'));
        } else {
          alertDialog({
            title: t("Error"),
            description: errorMessage(res.message),
          });
        }
    }).finally(() => {
      setLoading(false);
    });
  }

  return (
    <Suspense fallback={<Loading />}>
      <AuthLayout>  
        { showsRegistrationProgress(query) && <OnboardProgress arrProgress={[100, 100, 12]}></OnboardProgress> }

        <h5 className="mt-[102px] mb-[40px] text-center text-[40px] font-bold leading-[56px]">
            {t("Do you have a driver’s license?")}
        </h5>
        
        <div className="max-w-[650px] m-auto">
            <div className="flex items-center justify-center">
            
                <button onClick={ () => setHaveLicense(1) } className={ `flex-[1_0_0] flex-col xs:me-[8px] sm:me-[16px] px-6 py-5 rounded-2xl border-solid
                    
                    ${haveLicense == 1? 'border-[color:var(--Blue-Tint-Main,#4C70F2)] [background:var(--Blue-Tint-1,#F5F7FF)] border-2' :
                        'border border-[color:var(--Neutral-30,#EEEEF0)] background:var(--Neutral-0,#FFF)]' }

                    `}>
                    {t("Yes")}
                </button>
                <button onClick={ () => setHaveLicense(2) } className={ `flex-[1_0_0] flex-col xs:ms-[8px] xs:me-[8px] sm:ms-[16px] sm:me-[16px] px-6 py-5 rounded-2xl border-solid
                    
                    ${haveLicense == 2 ? 'border-[color:var(--Blue-Tint-Main,#4C70F2)] [background:var(--Blue-Tint-1,#F5F7FF)] border-2' :
                        'border border-[color:var(--Neutral-30,#EEEEF0)] background:var(--Neutral-0,#FFF)]' }
                    `}>
                    {t("No")}
                </button>
            </div>

            <ProfileEditActions onClick={onSubmit} disabled={!haveLicense || loading} loading={loading} />
        </div>
        <OnboardFooter></OnboardFooter>
      </AuthLayout>
    </Suspense>
  );
}

