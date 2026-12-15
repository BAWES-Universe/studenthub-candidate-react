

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
import { RootState, store, useAppDispatch, useAppSelector } from "@/store/store";
import { useIonRouter, useIonViewWillLeave } from "@ionic/react";
import { errorMessage, useQuery } from "@/utils/common";
import { profile, reportProfileLoadError } from "@/providers/logged-in/account.service";
import { completeEmailCaptcha } from "@/providers/logged-in/email-submission";
import { beginEditorAction, editorActionCanCommit, editorAttemptIsActive, leaveProfileStep, mayCreateAccount, profileStepMode } from "@/providers/logged-in/profile-step";
import { useEditorVisit } from "@/providers/logged-in/use-editor-visit";
import { setUser } from "@/store/slices/userSlice";
import { page, track } from "@/providers/analytics.service";
import { alertDialog } from "@/hooks/use-alert-dialog";
import { useTranslation } from "react-i18next";
import Loading from "./loading";
import AuthLayout from "../layout";

declare let grecaptcha: any;

export default function EmailPage() {

  const [loading, setLoading] = useState(false);
  const editorActive = useRef(true);
  useEffect(() => {
    editorActive.current = true;
    return () => {
      editorActive.current = false;
    };
  }, []);
  
  const dispatch = useAppDispatch();
  const router = useIonRouter();
  const editorVisit = useEditorVisit();
  useIonViewWillLeave(() => {
    setLoading(false);
  });
  
  const { user } = useAppSelector((state: RootState) => state.user);
  const isAuthenticated = useAppSelector((state: RootState) => state.auth.isAuthenticated);

  const { t } = useTranslation();

  const query = useQuery();
  const registering = mayCreateAccount(isAuthenticated, profileStepMode(query));
  
  // 1. Define your form.

  const formSchema = z.object({
    email: z.string({
      required_error: t('Please enter email address')
    }).email(t('Please enter valid email address.'))
    .min(1, t('Please enter email address')),
    password: registering ? z.string({
      required_error: t("Please enter password")
    }).min(1, t("Please enter password")) : z.string().optional().nullable(),
  })

  const form = useForm<z.infer<typeof formSchema>>({
    resolver: zodResolver(formSchema),
    mode: "all",
    //reValidateMode: "onChange",
    defaultValues: {
      password: "",
      email: user?.candidate_new_email || user?.candidate_email || "",
    },
  })

  useEffect(() => {

    page('Email Page');

    //router.prefetch('/login');
    //router.prefetch('/verify-email/[email]');

    return () => {
        track('page_exit', { page: 'Email Page' });
    }
  }, []);

  useEffect(() => {
    if (isAuthenticated && profileStepMode(query) === 'registration') {
      router.push('/home', 'root', 'replace');
    }
  }, [isAuthenticated]);

  useEffect(() => {
    if (!user) {
   //  form.setValue('phone', user?.candidate_phone || "");
    //} else {

      setLoading(true);

      profile().then(res => {
        dispatch(setUser({ user: res }));
        form.setValue('email', res.candidate_new_email || res.candidate_email || "");
      }).catch(error => {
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
    const mode = profileStepMode(query);
    const finish = () => {
      if (editorAttemptIsActive(editorAction)) {
        setLoading(false);
      }
    };
    const report = (error: unknown) => {
      if (!editorActionCanCommit(editorAction, store.getState())) {
        return;
      }
      alertDialog({
        title: t("Error"),
        description: errorMessage(error instanceof Error ? error.message : error),
      });
    };

    try {
      grecaptcha.ready(() => {
        grecaptcha.execute('6Lei9R4pAAAAAEJYoXxoIvP2Uu0oq8iXkCVfmy6V', {action: 'submit'}).then((token: string) => {
           const currentUser = store.getState().user.user;
           return completeEmailCaptcha({
             editorAction,
             values: {
               ...values,
               name: currentUser?.candidate_name,
               name_ar: currentUser?.candidate_name_ar,
               token,
             },
             mode,
             pathname: window.location.pathname,
             editorActive: () => editorActive.current,
             push: (url, direction, action) => router.push(url, direction, action),
             alert: (message) => alertDialog({
               title: t("Error"),
               description: errorMessage(message),
             }),
           });
        }).catch((error: unknown) => {
          report(error);
        }).finally(finish);
      });
    } catch (error) {
      report(error);
      finish();
    }
  } 

  return (
    <Suspense fallback={<Loading />}>
      <AuthLayout>  
        { registering && <OnboardProgress arrProgress={[22, 0, 0]}></OnboardProgress> }

        <h5 className="mt-[102px] mb-[40px] text-center text-[40px] font-bold leading-[56px]">
          {t("What is your email address?")}
        </h5>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-8 max-w-[560px] m-auto mb-[100px]">
  
            <FormInput
              name="email"
              label="Email Address"
              form={form as any}
              type="email"
              required={true}
            />

            { registering && <FormInput
              name="password"
              label="Password"
              form={form as any}
              type="password"
              required={true}
            /> }
 
            {!registering &&
              <Button type="button" variant="ghost" className="h-[56px] text-base" disabled={loading} onClick={() => leaveProfileStep(router, profileStepMode(query) === 'edit' ? '/profile' : '/home')}>
                {profileStepMode(query) === 'edit' ? t('Back to Profile') : t('Back to Home')}
              </Button>}
            <SubmitButton disabled={!form.formState.isValid || loading } loading={loading}></SubmitButton>
            
          </form>
        </Form>

        <OnboardFooter></OnboardFooter>
      </AuthLayout>
    </Suspense>
  );
}
