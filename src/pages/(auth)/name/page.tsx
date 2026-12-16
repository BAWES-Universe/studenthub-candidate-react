

import { OnboardProgress } from "@/components/on-board/progress";

import { zodResolver } from "@hookform/resolvers/zod"
import { useForm } from "react-hook-form"
import { z } from "zod"
 
import {
  Form
} from "@/components/ui/form"
import { FormInput } from "@/components/ui/form-input";
import OnboardFooter from "@/components/on-board/layout/footer";
import { ProfileEditActions } from "@/components/on-board/profile-edit-actions";
import { Suspense, useEffect, useState } from "react";
import { store, useAppDispatch, useAppSelector } from "@/store/store";
import { setUser } from "@/store/slices/userSlice";
import { useIonRouter } from "@ionic/react"; 
import { profile, reportProfileLoadError, updateNames } from "@/providers/logged-in/account.service";
import { beginEditorAction, commitEditorSave, editorActionCanApply, leaveProfileStep, mayCreateAccount, profileStepMode } from "@/providers/logged-in/profile-step";
import { useEditorVisit } from "@/providers/logged-in/use-editor-visit";
import { page, track } from "@/providers/analytics.service";
import { useTranslation } from "react-i18next";
import Loading from "./loading";
import { useQuery } from "@/utils/common";
import AuthLayout from "../layout";
import { alertDialog } from "@/hooks/use-alert-dialog";

export default function NamePage() {

  const { user } = useAppSelector(state => state.user);
  const isAuthenticated = useAppSelector(state => state.auth.isAuthenticated);

  const dispatch = useAppDispatch();
  const router = useIonRouter();
  const editorVisit = useEditorVisit();

  const [loading, setLoading] = useState(false);
  const query = useQuery();

  const { t } = useTranslation();

  // 1. Define your form.

  const formSchema = z.object({
    name_en: z.string({
      required_error: t("Please enter your first and last name.")
    })
    .max(200, t("Name must be at most 200 characters"))
    .refine((data: any) => {
      const nameParts = data.split(' ');
      return nameParts.length >= 2 && nameParts[0] && nameParts[1];
    }, {
      message: t("Please enter your first and last name."),
    }),  
    name_ar: z.string({
      required_error: t("Please enter your first and last name in Arabic.")
    })
    .max(200, t("Name must be at most 200 characters"))
    .refine((data: any) => {
      const nameParts = data.split(' ');
      return nameParts.length >= 2 && nameParts[0] && nameParts[1];
    }, {
      message: t("Please enter your first and last name in Arabic."),
    }),/*.min(2, {
      message: t("Name in Arabic must be at least 2 characters."),
    })*/
  })

  const form = useForm<z.infer<typeof formSchema>>({
    resolver: zodResolver(formSchema),
    mode: "all",
    defaultValues: {
      name_en: user?.candidate_name || "",
      name_ar: user?.candidate_name_ar || "",
    },
  })


  useEffect(() => {

    page('Name Page');

    /*if (match && match.params.fromProfile)
      //router.prefetch('/profile');
    else
      //router.prefetch('/email');*/

    return () => {
        track('page_exit', { page: 'Name Page' });
    }
  }, []);

  useEffect(() => {
    if (!user && isAuthenticated) {

      setLoading(true);

      profile().then(res => {
        dispatch(setUser({ user: res }));
        form.setValue('name_en', res.candidate_name || "");

        form.setValue('name_ar', res.candidate_name_ar || "");
      }).catch(error => {
        reportProfileLoadError(error);
      }).finally(() => {
        setLoading(false);
      });
    }
  }, [user, isAuthenticated]);
  
  // 2. Define a submit handler.
  function onSubmit(values: z.infer<typeof formSchema>) {
    //setLoading(true); 

    const nameParts = values.name_en.split(' ');
    if (nameParts.length < 2 || !nameParts[0] || !nameParts[1]) {
      form.setError('name_en', { message: t("Please enter your first and last name.") });
      return;
    }

    const namePartsAr = values.name_ar.split(' ');
    if (namePartsAr.length < 2 || !namePartsAr[0] || !namePartsAr[1]) {
      form.setError('name_ar', { message: t("Please enter your first and last name in Arabic.") });
      return;
    }
     
    const mode = profileStepMode(query);

    if (mayCreateAccount(isAuthenticated, mode)) {

      dispatch(setUser({
        user: {
          candidate_name: values.name_en,
          candidate_name_ar: values.name_ar,
        }
      }));
      
      router.push("/email");
      return;
    }

    setLoading(true);
    const editorAction = beginEditorAction(store.getState(), window.location.pathname, editorVisit.current);

    updateNames(values.name_en, values.name_ar).then(res => {
      if (!editorActionCanApply(editorAction, store.getState())) {
        return;
      }

      if (res.operation == 'success') {
        commitEditorSave(editorAction, store.getState(), window.location.pathname, () => {
          const current = store.getState().user.user;
          if (!current) {
            return;
          }
          dispatch(setUser({
            user: {
              ...current,
              candidate_name: values.name_en,
              candidate_name_ar: values.name_ar,
            }
          }));
        }, () => leaveProfileStep(router, mode === 'edit' ? '/profile' : '/home'));
      } else {
        alertDialog({
          title: t("Error"),
          description: res.message,
        });
      }
    }).catch(() => {
      if (!editorActionCanApply(editorAction, store.getState())) {
        return;
      }
      alertDialog({
        title: t("Error"),
        description: t("We couldn't save your name. Try again."),
      });
    }).finally(() => {
      setLoading(false);
    });
  } 

  return (
    <Suspense fallback={<Loading />}> 
    <AuthLayout>  
      { mayCreateAccount(isAuthenticated, profileStepMode(query)) && <OnboardProgress arrProgress={[11, 0, 0]}></OnboardProgress> }

      <h5 className="mt-[102px] mb-[40px] text-center text-[40px] font-bold leading-[56px]">
        {t("What’s your name, hero?")}
      </h5>

      <Form {...form} >
        <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-8 max-w-[560px] m-auto mb-[100px]">

          <FormInput
            name="name_en"
            label="Name in English"
            form={form as any}
            required={true}
          />

          <FormInput 
            name="name_ar"
            label=" الإسم بالعربي"
            form={form as any}
            helper="It should match what’s on your civil ID."
            inputDir="rtl"
            required={true}
          />

          <ProfileEditActions existingAccount={!mayCreateAccount(isAuthenticated, profileStepMode(query))} disabled={!form.formState.isValid || loading } loading={loading} />  
          
        </form>
      </Form>

      <OnboardFooter></OnboardFooter>
    </AuthLayout>  
    </Suspense>
  );
}
