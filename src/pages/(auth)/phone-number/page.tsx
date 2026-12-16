

import { OnboardProgress } from "@/components/on-board/progress";

import { zodResolver } from "@hookform/resolvers/zod"
import { useForm } from "react-hook-form"
import { z } from "zod"
 
import {
  Form,
  FormField,
  FormItem,
  FormMessage,
} from "@/components/ui/form"
import { PhoneInput } from "@/components/ui/phone-input";
import OnboardFooter from "@/components/on-board/layout/footer";
import { ProfileEditActions } from "@/components/on-board/profile-edit-actions";
import { Suspense, useEffect, useState } from "react";
import { profile, profileResponseIsStale, updatePhoneDetail } from "@/providers/logged-in/account.service";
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


export default function PhoneNumberPage() {

  const [loading, setLoading] = useState(false);
  const { user } = useAppSelector(state => state.user);
  const dispatch = useAppDispatch();
  const router = useIonRouter();
  const editorVisit = useEditorVisit();
  const query = useQuery();

  const { t } = useTranslation();

  const formSchema = z.object({
    phone: z.string({
      required_error: t('Please enter phone number')
    }).min(1, t('Please enter phone number'))   
  })
  
  const form = useForm<z.infer<typeof formSchema>>({
    resolver: zodResolver(formSchema),
    mode: "all",
    defaultValues: {
      phone: user?.candidate_phone || "",
    },
  })

  useEffect(() => {

    page('Phone Number Page');

    /*if (query.get('fromProfile'))
      //router.prefetch('/profile');
    else
      //router.prefetch('/dob');*/

    return () => {
        track('page_exit', { page: 'Phone Number Page' });
    }
  }, []);

  useEffect(() => {
    if (!user) {
   //  form.setValue('phone', user?.candidate_phone || "");
    //} else {

      setLoading(true);

      profile().then(res => {
        dispatch(setUser({ user: res }));
        form.setValue('phone', res.candidate_phone || "");
      }).catch(error => {
        if (!profileResponseIsStale(error)) {
          console.error(error);
        }
      }).finally(() => {
        setLoading(false);
      });
    }
  }, [user]);

  // 2. Define a submit handler.
  function onSubmit(values: z.infer<typeof formSchema>) {

    setLoading(true);
    const editorAction = beginEditorAction(store.getState(), window.location.pathname, editorVisit.current);

    updatePhoneDetail(values).then(res => {
      if (!editorActionCanApply(editorAction, store.getState())) {
        return;
      }
      if (res.operation == 'success') {
        commitEditorSave(editorAction, store.getState(), window.location.pathname, () => {
          const current = store.getState().user.user;
          if (current) {
            dispatch(setUser({ user: {
              ...current,
              candidate_phone: values.phone
            } }));
          }
        }, () => afterSavedProfileStep(router, query, '/dob'));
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
 
  const handlePhoneChange = (value: string | undefined) => {
     form.setValue('phone', value || '');
     form.trigger();
  }

  return (
    <Suspense fallback={<Loading />}>
      <AuthLayout>  
        { showsRegistrationProgress(query) && <OnboardProgress arrProgress={[44, 0, 0]}></OnboardProgress> }

        <h5 className="mt-[102px] mb-[40px] text-center text-[40px] font-bold leading-[56px]">
          {t("What about your phone number?")}
        </h5>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-8 max-w-[560px] m-auto mb-[100px]">

            <FormField
                control={form.control}
                name="phone"
                render={({ field }) => (
                  <FormItem className="relative">
                    <PhoneInput
                      required={true}
                      value={form.watch('phone')}
                      onChange={handlePhoneChange}
                      defaultCountry="KW"
                      international
                    />
                    <FormMessage />
                  </FormItem>
                )}
              />

            <ProfileEditActions disabled={!form.formState.isValid || loading } loading={loading} />

          </form>
        </Form>

        <OnboardFooter></OnboardFooter>
      </AuthLayout>
    </Suspense>
  );
}
