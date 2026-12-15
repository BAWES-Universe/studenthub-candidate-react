

import { OnboardProgress } from "@/components/on-board/progress";

import { zodResolver } from "@hookform/resolvers/zod"
import { useForm } from "react-hook-form"
import { z } from "zod"
 
import {
  Form
} from "@/components/ui/form"
import OnboardFooter from "@/components/on-board/layout/footer";
import { ProfileEditActions } from "@/components/on-board/profile-edit-actions";
import { Suspense, useEffect, useState } from "react";
import { profile, reportProfileLoadError, updateIntro } from "@/providers/logged-in/account.service";
import { errorMessage, useQuery } from "@/utils/common";
import { store, useAppDispatch, useAppSelector } from "@/store/store";
import { setUser } from "@/store/slices/userSlice";
import { FormTextarea } from "@/components/ui/form-textarea";
import { page, track } from "@/providers/analytics.service";
import { alertDialog } from "@/hooks/use-alert-dialog";
import { useTranslation } from "react-i18next";
import Loading from "./loading";
import { useIonRouter } from "@ionic/react";
import { afterSavedProfileStep, beginEditorAction, commitEditorSave, editorActionCanApply, showsRegistrationProgress } from "@/providers/logged-in/profile-step";
import { useEditorVisit } from "@/providers/logged-in/use-editor-visit";
import AuthLayout from "../layout";
 

export default function AboutYourselfPage() {

  const { t } = useTranslation();
  
  //const params = useSearchParams();
  let query = useQuery();

  const [loading, setLoading] = useState(false);
  const { user } = useAppSelector(state => state.user);
  const dispatch = useAppDispatch();
  const router = useIonRouter();
  const editorVisit = useEditorVisit();

  const formSchema = z.object({
    candidate_intro: z.string({
      required_error: t('Please add introduction note')
    }).min(1, t('Please add introduction note'))
  })
  
  // 1. Define your form.
  const form = useForm<z.infer<typeof formSchema>>({
    resolver: zodResolver(formSchema),
    mode: "all",
    defaultValues: {
      candidate_intro: user?.candidate_intro || "",
    },
  })

  useEffect(() => {

    page('About Yourself Page');

    /*if (match && match.params.fromProfile)
      router.prefetch('/profile');
    else
      router.prefetch('/objective');*/

    return () => {
      track('page_exit', { page: 'About Yourself Page' });
    }
  }, []);

  useEffect(() => {
    if (!user) {
      setLoading(true);

      profile().then(res => {
        dispatch(setUser({ user: res }));
        form.setValue('candidate_intro', res.candidate_intro || "");
        form.trigger('candidate_intro');
      }).catch((error) => {
        reportProfileLoadError(error);
      }).finally(() => {
        setLoading(false);
      });
    }
  }, [user]);

  // 2. Define a submit handler.
  function onSubmit(values: z.infer<typeof formSchema>) {
    
    setLoading(true);
    const editorAction = beginEditorAction(store.getState(), window.location.pathname, editorVisit.current);

    updateIntro(values.candidate_intro).then(res => {
      if (!editorActionCanApply(editorAction, store.getState())) {
        return;
      }
      if (res.operation == 'success') {
        commitEditorSave(editorAction, store.getState(), window.location.pathname, () => {
          const current = store.getState().user.user;
          if (current) {
            dispatch(setUser({ user: {
              ...current,
              candidate_intro: values.candidate_intro
            } }));
          }
        }, () => afterSavedProfileStep(router, query, '/objective'));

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
        { showsRegistrationProgress(query) && <OnboardProgress arrProgress={[100, 100, 36]}></OnboardProgress> }
         
        <h5 className="mt-[102px] mb-[0px] text-center text-[40px] font-bold leading-[56px]">
            {t("Tell us about yourself")}
        </h5>

        <p className="text-[#4B4B61] text-center text-base font-normal leading-6 mb-[40px] mt-[8px]">
            {t("We know it’s hard, but you can do it!")}
        </p>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-8 max-w-[560px] m-auto mb-[100px]">
  
            <FormTextarea
              required={true}
              label={t("Small brief about yourself")}
              name="candidate_intro"
              placeholder=""
              form={form as any}
            />
 
            <ProfileEditActions disabled={!form.formState.isValid || loading } 
              loading={loading} />
            
          </form>
        </Form>

        <OnboardFooter></OnboardFooter>
        </AuthLayout>
      </Suspense>
  );
}
