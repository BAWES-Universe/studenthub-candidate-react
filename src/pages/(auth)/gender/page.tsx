;

import { OnboardProgress } from "@/components/on-board/progress";
 
import { ProfileEditActions } from "@/components/on-board/profile-edit-actions";
import OnboardFooter from "@/components/on-board/layout/footer";
import { Suspense } from "react";
import { useEffect, useState } from "react";
import { profile, reportProfileLoadError, updateGender } from "@/providers/logged-in/account.service";
import { errorMessage, useQuery } from "@/utils/common";
import { useIonRouter } from "@ionic/react"; 
import { afterSavedProfileStep, beginEditorAction, commitEditorSave, editorActionCanApply, showsRegistrationProgress } from "@/providers/logged-in/profile-step";
import { useEditorVisit } from "@/providers/logged-in/use-editor-visit";
import { store, useAppDispatch, useAppSelector } from "@/store/store";
import { setUser } from "@/store/slices/userSlice";
import { page, track } from "@/providers/analytics.service";
import { alertDialog } from "@/hooks/use-alert-dialog";
import { useTranslation } from "react-i18next";
import Loading from "./loading";
import AuthLayout from "../layout";
 
 
export default function GenderPage() {
  
  const dispatch = useAppDispatch();
  const router = useIonRouter();
  const editorVisit = useEditorVisit();
  const query = useQuery();
  
  const { user } = useAppSelector(state => state.user);
  
  const [gender, setGender] = useState<number>(user?.candidate_gender || 0);
  const [loading, setLoading] = useState(false);
  
  const { t } = useTranslation();

  useEffect(() => {
      
    if (!user) {
      
      setLoading(true);

      profile().then(res => {
        dispatch(setUser({ user: res }));
        setGender(res.candidate_gender);
      }).catch((error) => {
        reportProfileLoadError(error);
      }).finally(() => {
        setLoading(false);
      });
    }
  }, [user]);
  
  useEffect(() => {
    setGender(user?.candidate_gender || 0);
  
    page('Gender Page');

    /*if (match && match.params.fromProfile)
      //router.prefetch('/profile');
    else
      //router.prefetch('/nationality');*/

    return () => {
        track('page_exit', { page: 'Gender Page' });
    }
  }, []);

  function onSubmit() {
    if (gender) {

      setLoading(true);
      const editorAction = beginEditorAction(store.getState(), window.location.pathname, editorVisit.current);

      updateGender(gender).then(res => {
        setLoading(false);

        if (!editorActionCanApply(editorAction, store.getState())) {
          return;
        }
        if (res.operation == 'success') {
          commitEditorSave(editorAction, store.getState(), window.location.pathname, () => {
            const current = store.getState().user.user;
            if (current) {
              dispatch(setUser({ user: {
                ...current,
                candidate_gender: gender
              } }));
            }
          }, () => afterSavedProfileStep(router, query, '/nationality'));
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
  }
  
  return (
    <Suspense fallback={<Loading />}>
      <AuthLayout>  
        { showsRegistrationProgress(query) && <OnboardProgress arrProgress={[66, 0, 0]}></OnboardProgress> }

        <h5 className="mt-[102px] mb-[40px] text-center text-[40px] font-bold leading-[56px]">
            {t("What is your gender?")}
        </h5>
        
        <div suppressHydrationWarning={true} className="max-w-[650px] m-auto">
            <div className="flex items-center justify-center">
            
                <button onClick={ () => setGender(1) } className={ `flex-[1_0_0] flex-col xs:me-[8px] sm:me-[16px] px-6 py-5 rounded-2xl border-solid
                    
                    ${ gender == 1 ? 'border-[color:var(--Blue-Tint-Main,#4C70F2)] [background:var(--Blue-Tint-1,#F5F7FF)] border-2' :
                        'border border-[color:var(--Neutral-30,#EEEEF0)] background:var(--Neutral-0,#FFF)' }

                    `}>
                    {t("Male")}
                </button>
                <button onClick={ () => setGender(2) } className={ `flex-[1_0_0] flex-col xs:ms-[8px] xs:me-[8px] sm:ms-[16px] sm:me-[16px] px-6 py-5 rounded-2xl border-solid
                    
                    ${gender == 2 ? 'border-[color:var(--Blue-Tint-Main,#4C70F2)] [background:var(--Blue-Tint-1,#F5F7FF)] border-2' :
                        'border border-[color:var(--Neutral-30,#EEEEF0)] background:var(--Neutral-0,#FFF)' }
                    `}>
                    {t("Female")}
                </button>
                <button onClick={ () => setGender(3) } className={ `flex-[1_0_0] flex-col xs:ms-[8px] sm:ms-[16px] px-6 py-5 rounded-2xl border-solid 
                    
                    ${gender == 3 ? 'border-[color:var(--Blue-Tint-Main,#4C70F2)] [background:var(--Blue-Tint-1,#F5F7FF)] border-2' :
                        'border border-[color:var(--Neutral-30,#EEEEF0)] background:var(--Neutral-0,#FFF)' }

                    `}>
                    {t("Other")}
                </button>
            </div>

            <ProfileEditActions onClick={onSubmit} disabled={loading || !gender} loading={loading} />
        </div>
        <OnboardFooter></OnboardFooter>
      </AuthLayout>
    </Suspense>
  );
}

