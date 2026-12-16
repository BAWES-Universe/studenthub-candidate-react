

import { OnboardProgress } from "@/components/on-board/progress";

import { zodResolver } from "@hookform/resolvers/zod"
import { useForm } from "react-hook-form"
import { z } from "zod"
 
import {
  Form,
  FormControl,
  FormField,
  FormItem,
} from "@/components/ui/form"
import { Input } from "@/components/ui/input"
import OnboardFooter from "@/components/on-board/layout/footer";
import SubmitButton from "@/components/ui/submit-button";
import { Suspense, useEffect, useState } from "react";
import { useParams } from "react-router-dom";  
import { completeEmailVerification, completeResendVerification } from "@/providers/logged-in/email-submission";
import { errorMessage, useQuery } from "@/utils/common";
import { store } from "@/store/store";
import { page, track } from "@/providers/analytics.service";
import { alertDialog } from "@/hooks/use-alert-dialog";
import { useTranslation } from "react-i18next";
import Loading from "./loading";
import { useIonRouter, useIonViewWillLeave } from "@ionic/react";
import { beginEditorAction, beginResendOperation, editorAttemptIsActive, finishResendOperation, resendOperationIsCurrent, resendOperationOwnsScreen, showsRegistrationProgress, type ResendOperation } from "@/providers/logged-in/profile-step";
import { useEditorVisit } from "@/providers/logged-in/use-editor-visit";
import AuthLayout from "../../layout";
 
declare global {
  interface Window {
    grecaptcha: any;
  }
}
 
export default function VerifyEmailPage() {

  const { t } = useTranslation();
  
  const [loading, setLoading] = useState(false);
  const [resendOp, setResendOp] = useState<ResendOperation | null>(null);

  const router = useIonRouter();
  useIonViewWillLeave(() => {
    setLoading(false);
    setResendOp(null);
  });

  //const params = useParams();
  const query = useQuery();
  
  const params = useParams() as { email: string, code: string | null };
 
  const email: string = decodeURIComponent(params.email as string); // Access the dynamic parameter
  const editorVisit = useEditorVisit(email);
  const code: string = params.code? decodeURIComponent(params.code as string): "";

  // 1. Define your form.

  const formSchema = z.object({
    c1: z.string({
      required_error: t('Please enter code'),
    }).min(1, t('Please enter code')),
    c2: z.string({
      required_error: t('Please enter code'),
    }).min(1, t('Please enter code')),
    c3: z.string({
      required_error: t('Please enter code'),
    }).min(1, t('Please enter code')),
    c4: z.string({
      required_error: t('Please enter code'),
    }).min(1, t('Please enter code')),
  })

  const form = useForm<z.infer<typeof formSchema>>({
    resolver: zodResolver(formSchema),
    mode: "all",
    defaultValues: {
      c1: code[0] || "",
      c2: code[1] || "",  
      c3: code[2] || "",
      c4: code[3] || "",
    },
  })

  useEffect(() => {

    page('Verify Email Page');

    /*if (sparams && sparams.fromProfile)
      //router.prefetch('/profile');
    else
      //router.prefetch('/phone-number');*/

    return () => {
        track('page_exit', { page: 'Verify Email Page' });
    }
  }, []);

  const resending = !!resendOp && resendOperationIsCurrent(resendOp, store.getState());

  function resendCode() {
    const visitId = editorVisit.current;
    const pathname = window.location.pathname;
    const operation = beginResendOperation(visitId, pathname, store.getState());
    if (!operation) {
      return;
    }
    setResendOp(operation);
    const report = (error: unknown) => {
      if (!resendOperationIsCurrent(operation, store.getState())) {
        return;
      }
      alertDialog({
        title: t("Error"),
        description: errorMessage(error instanceof Error ? error.message : error),
      });
    };
    const finish = () => {
      const owned = resendOperationOwnsScreen(operation);
      finishResendOperation(operation);
      setResendOp((current) => {
        if (current && current.id !== operation.id) {
          return current;
        }
        return owned ? null : current;
      });
    };
    try {
      window.grecaptcha.ready(() => {
        window.grecaptcha.execute('6Lei9R4pAAAAAEJYoXxoIvP2Uu0oq8iXkCVfmy6V', {action: 'submit'}).then((token: any ) => {
          if (!resendOperationIsCurrent(operation, store.getState())) {
            return;
          }
          return completeResendVerification({
            visitId,
            session: operation.session,
            pathname,
            email,
            captchaToken: token,
            operation,
            push: (url) => router.push(url),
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

  // 2. Define a submit handler.
  function onSubmit(values: z.infer<typeof formSchema>) {
    
    setLoading(true);
    const editorAction = beginEditorAction(store.getState(), window.location.pathname, editorVisit.current);

    const code = values.c1 + values.c2 + values.c3 + values.c4;

    completeEmailVerification({
      editorAction,
      pathname: window.location.pathname,
      email,
      code,
      fromHome: query.get('from') === 'home',
      fromProfile: query.get('fromProfile') === '1',
      fromLogin: query.get('from') === 'login',
      push: (url, direction, action) => router.push(url, direction, action),
      alert: (message) => alertDialog({
        title: t("Error"),
        description: errorMessage(message),
      }),
    }).finally(() => {
      if (editorAttemptIsActive(editorAction)) {
        setLoading(false);
      }
    });

    /**
     * .catch(err => {
      console.log("err:" + err);
      alert("err:" + err);
    }).finally(() => {
      setLoading(false);
    })
     */
  } 

  function onKeyUp(e: any) {
  
    // Get current input value
    const value = e.currentTarget.value;
    
    // If a character was entered
    if (value.length === 1) {
        // Find next input element
        const nextInput = e.currentTarget.parentElement?.nextElementSibling?.querySelector('input');
        
        // Focus next input if it exists
        if (nextInput) {
            nextInput.focus();
        }
    } else if (value.length === 0) {
      // Find previous input element
      const prevInput = e.currentTarget.parentElement?.previousElementSibling?.querySelector('input');
      if (prevInput) {
        prevInput.focus();
      }
    }
  }
  
  return (
    <Suspense fallback={<Loading />}>
      <AuthLayout>  
      { showsRegistrationProgress(query) && <OnboardProgress arrProgress={[22, 0, 0]}></OnboardProgress> }

      <h5 className="mt-[102px] mb-[8px] text-center text-[40px] font-bold leading-[56px]">
        {t('We’ve sent you a code on your email')}
      </h5>

      <p className="self-stretch text-[#4B4B61] text-center text-base font-normal leading-6 mb-[40px] ">
        {t("Please check your email address and type the code here")}    
      </p>

      <Form {...form}>
        <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-8 max-w-[560px] m-auto mb-[100px]">

          <div className="flex" dir="ltr">
            <FormField 
                  control={form.control}
                  name="c1"
                  render={({ field }) => (
                      <FormItem className="flex-col ms-[16px] me-[16px]">
                          <FormControl>
                              <Input
                              onKeyUp={(e) => onKeyUp(e)}
                              maxLength={1}
                              className="text-center flex h-[72px] flex-col justify-center items-center gap-2.5 flex-[1_0_0] border border-[color:var(--Neutral-30,#EEEEF0)] [background:var(--Neutral-0,#FFF)] px-6 py-5 rounded-2xl border-solid"
                              {...field}  
                              />
                          </FormControl> 
                      </FormItem>
                  )}
                  />
                      <FormField 
                  control={form.control}
                  name="c2"
                  render={({ field }) => (
                      <FormItem className="flex-col ms-[16px] me-[16px]">
                          <FormControl>
                              <Input
                              onKeyUp={(e) => onKeyUp(e)}
                              maxLength={1}
                              className="text-center flex h-[72px] flex-col justify-center items-center gap-2.5 flex-[1_0_0] border border-[color:var(--Neutral-30,#EEEEF0)] [background:var(--Neutral-0,#FFF)] px-6 py-5 rounded-2xl border-solid"
                              {...field}  
                              />
                          </FormControl> 
                      </FormItem>
                  )}
                  />
                      <FormField 
                  control={form.control}
                  name="c3"
                  render={({ field }) => (
                      <FormItem className="flex-col ms-[16px] me-[16px]">
                          <FormControl>
                              <Input
                              onKeyUp={(e) => onKeyUp(e)}
                              maxLength={1}
                              className="text-center flex h-[72px] flex-col justify-center items-center gap-2.5 flex-[1_0_0] border border-[color:var(--Neutral-30,#EEEEF0)] [background:var(--Neutral-0,#FFF)] px-6 py-5 rounded-2xl border-solid"
                              {...field}  
                              />
                          </FormControl> 
                      </FormItem>
                  )}
                  />
                  <FormField 
                  control={form.control}
                  name="c4"
                  render={({ field }) => (
                      <FormItem className="flex-col ms-[16px] me-[16px]">
                          <FormControl>
                              <Input
                              onKeyUp={(e) => onKeyUp(e)}
                              maxLength={1}
                              className="text-center flex h-[72px] flex-col justify-center items-center gap-2.5 flex-[1_0_0] border border-[color:var(--Neutral-30,#EEEEF0)] [background:var(--Neutral-0,#FFF)] px-6 py-5 rounded-2xl border-solid"
                              {...field}  
                              />
                          </FormControl> 
                      </FormItem>
                  )}
                  />

          </div>

          <p className="text-[color:var(--Neutral-95,#23233D)] text-sm font-normal leading-5">
              {t("Didn’t receive a code?")}  &nbsp;
              <a
                onClick={() => resendCode()}
                aria-busy={resending}
                className={resending ? "pointer-events-none opacity-60 no-underline text-primary" : "cursor-pointer no-underline text-primary"}
              >
                {resending ? t("Loading...") : t("Resend Code")}
              </a>
          </p>

          <SubmitButton disabled={!form.formState.isValid || loading || 
            (form.watch('c1') == '' || form.watch('c2') == '' || form.watch('c3') == '' || form.watch('c4') == '') } loading={loading}></SubmitButton>
          
        </form>
      </Form>

      <OnboardFooter></OnboardFooter>
      </AuthLayout>
    </Suspense>
  );
}
