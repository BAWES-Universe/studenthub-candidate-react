

import { OnboardProgress } from "@/components/on-board/progress";

import { zodResolver } from "@hookform/resolvers/zod"
import { useForm } from "react-hook-form"
import { z } from "zod"
 
import {
  Form,
} from "@/components/ui/form";
import OnboardFooter from "@/components/on-board/layout/footer";
import { ProfileEditActions } from "@/components/on-board/profile-edit-actions";
import { Suspense, useEffect, useState } from "react";
import { setUser } from "@/store/slices/userSlice";
import { errorMessage, useQuery } from "@/utils/common";
import { profile, reportProfileLoadError, updateBirthDate } from "@/providers/logged-in/account.service";
import { useAppSelector } from "@/store/store";
import { store, useAppDispatch } from "@/store/store";
import { IonDatetime, useIonRouter } from "@ionic/react";
import { afterSavedProfileStep, beginEditorAction, commitEditorSave, editorActionCanApply, showsRegistrationProgress } from "@/providers/logged-in/profile-step";
import { useEditorVisit } from "@/providers/logged-in/use-editor-visit";
import { page, track } from "@/providers/analytics.service";
import { alertDialog } from "@/hooks/use-alert-dialog";
import { useTranslation } from "react-i18next";
import Loading from "./loading";
import AuthLayout from "../layout";


export default function DobPage() {
  const { t } = useTranslation();

  const [loading, setLoading] = useState(false);
  const { user } = useAppSelector(state => state.user);
  const dispatch = useAppDispatch();
  const router = useIonRouter();
  const editorVisit = useEditorVisit();
  // 1. Define your form.

  let query = useQuery();
  
  const formSchema = z.object({
    candidate_birth_date: z.date().min(new Date(new Date().setFullYear(new Date().getFullYear() - 25)), {
      message: t("Candidate age should be between 16 to 25."),
    }).max(new Date(new Date().setFullYear(new Date().getFullYear() - 16)), {
      message: t("Candidate age should be between 16 to 25."),
    }),
  })

  const form = useForm<z.infer<typeof formSchema>>({
    resolver: zodResolver(formSchema),
    mode: "all",
    defaultValues: {
      candidate_birth_date: user?.candidate_birth_date? 
        new Date(user?.candidate_birth_date || "") : undefined,
    },
  })

  useEffect(() => {

    page('DOB Page');


    /*if (match && match.params.fromProfile)
      //router.prefetch('/profile');
    else
      //router.prefetch('/gender');*/

    return () => {
        track('page_exit', { page: 'DOB Page' });
    }
  }, []);

  useEffect(() => {
    if (!user) {
   //  form.setValue('phone', user?.candidate_phone || "");
    //} else {

      setLoading(true);

      profile().then(res => {
        dispatch(setUser({ user: res }));
        form.setValue('candidate_birth_date', res.candidate_birth_date || "");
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

    updateBirthDate(values.candidate_birth_date.toISOString()).then(res => {
      if (!editorActionCanApply(editorAction, store.getState())) {
        return;
      }
      if (res.operation == 'success') {
        commitEditorSave(editorAction, store.getState(), window.location.pathname, () => {
          const current = store.getState().user.user;
          if (current) {
            dispatch(setUser({ user: {
              ...current,
              candidate_birth_date: values.candidate_birth_date.toISOString()
            } }));
          }
        }, () => afterSavedProfileStep(router, query, '/gender'));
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
        { showsRegistrationProgress(query) && <OnboardProgress arrProgress={[55, 0, 0]}></OnboardProgress> }

        <h5 className="mt-[102px] mb-[40px] text-center text-[40px] font-bold leading-[56px]">
            {t("When were you born?")}
        </h5>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-8 max-w-[560px] m-auto mb-[100px]">
            { 
              form.formState.errors.candidate_birth_date && 
                <p className="text-red-500 text-center mt-0">
                  {form.formState.errors.candidate_birth_date.message}
                </p> 
            }

            <IonDatetime name='candidate_birth_date'
                presentation="date"
                value={form.getValues('candidate_birth_date')?.toISOString()}
                onIonChange={(e) => {
                  const date = new Date(e.detail.value as string || "");
                  if (date)
                    form.setValue('candidate_birth_date', date);
                    form.trigger('candidate_birth_date');
                }}
                className="m-auto block"
            ></IonDatetime>
            

            <ProfileEditActions disabled={!form.formState.isValid || loading } loading={loading} />
            
          </form>
        </Form>

        <OnboardFooter></OnboardFooter>
      </AuthLayout>  
    </Suspense>
  );
}
