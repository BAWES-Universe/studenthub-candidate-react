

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
import { profile, reportProfileLoadError, updateObjective } from "@/providers/logged-in/account.service";
import { errorMessage, useQuery } from "@/utils/common";
import { useIonRouter } from "@ionic/react"; 
import { afterSavedProfileStep, beginEditorAction, commitEditorSave, editorActionCanApply, editorAttemptIsLatestStarted, sameStudent, showsRegistrationProgress, studentSession } from "@/providers/logged-in/profile-step";
import { useEditorVisit } from "@/providers/logged-in/use-editor-visit";
import { store, useAppDispatch, useAppSelector } from "@/store/store";
import { setUser } from "@/store/slices/userSlice";
import { FormTextarea } from "@/components/ui/form-textarea";
import { page, track } from "@/providers/analytics.service";
import { alertDialog } from "@/hooks/use-alert-dialog";
import { useTranslation } from "react-i18next";
import Loading from "./loading";
import AuthLayout from "../layout";

const objectiveWrites = new Map<string, Promise<unknown>>();

/** Same-student saves stay in order. A different sign-in does not wait for an earlier student's request. */
function writeObjectiveInOrder<T>(ownerToken: string | null, work: () => Promise<T>): Promise<T> {
  const key = ownerToken ?? '';
  const previous = objectiveWrites.get(key) ?? Promise.resolve();
  const result = previous.then(work, work);
  objectiveWrites.set(key, result.then(() => undefined, () => undefined));
  return result;
}

export default function ObjectivePage() {

  const [loading, setLoading] = useState(false);
  const { user } = useAppSelector(state => state.user);
  const dispatch = useAppDispatch();
  const router = useIonRouter();
  const editorVisit = useEditorVisit();
  const query = useQuery();

  const { t } = useTranslation();

  // 1. Define your form.

  const formSchema = z.object({
    objective: z.string({
        required_error: t('Please add objective note')
    }).min(1, t('Please add objective note'))
  })

  const form = useForm<z.infer<typeof formSchema>>({
    resolver: zodResolver(formSchema),
    mode: "all",
    defaultValues: {
      objective: user?.candidate_objective || "",
    },
  })

  useEffect(() => {

    page('Objective Page');

    /*if (query.get('fromProfile'))
      //router.prefetch('/profile');
    else
      //router.prefetch('/video');*/

    return () => {
        track('page_exit', { page: 'Objective Page' });
    }
  }, []);

  useEffect(() => {
    if (!user) {

      setLoading(true);

      profile().then(res => {
        dispatch(setUser({ user: res }));
        form.setValue('objective', res.candidate_objective || "");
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
    const showFailure = (description: string) => {
      if (!editorAttemptIsLatestStarted(editorAction)) {
        return;
      }
      if (!editorActionCanApply(editorAction, store.getState())) {
        return;
      }
      alertDialog({
        title: t("Error"),
        description,
      });
    };

    writeObjectiveInOrder(editorAction.session.token, () => {
      const state = store.getState();
      if (!sameStudent(editorAction.session, studentSession(state))) {
        return Promise.resolve({ operation: 'skipped' });
      }
      return updateObjective(values.objective, {
        editorRequest: { kind: 'attempt', action: editorAction },
        ownedSessionToken: editorAction.session.token,
      });
    }).then(res => {
      if (!res || res.operation === 'skipped') {
        return;
      }
      if (!editorActionCanApply(editorAction, store.getState())) {
        return;
      }
      if (res.operation == 'success') {
        commitEditorSave(editorAction, store.getState(), window.location.pathname, () => {
          const current = store.getState().user.user;
          if (current) {
            dispatch(setUser({ user: {
              ...current,
              candidate_objective: values.objective
            } }));
          }
        }, () => afterSavedProfileStep(router, query, '/video'));
      } else {
        showFailure(errorMessage(res.message));
      }
    }).catch(() => {
      showFailure(t('Could not save your objective. Try again.'));
    }).finally(() => {
      if (editorAttemptIsLatestStarted(editorAction)) {
        setLoading(false);
      }
    });
  } 

  return (
    <Suspense fallback={<Loading />}>
      <AuthLayout>  
      { showsRegistrationProgress(query) && <OnboardProgress arrProgress={[100, 100, 48]}></OnboardProgress> }

      <h5 className="mt-[102px] mb-[0px] text-center text-[40px] font-bold leading-[56px]">
        {t("What’s your objective?")}
      </h5>

      <p className="text-[#4B4B61] text-center text-base font-normal leading-6 mb-[40px] mt-[8px]">
        {t("Tell us a bit about what you hope to achieve")}
      </p>

      <Form {...form}>
        <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-8 max-w-[560px] m-auto mb-[100px]">

          <FormTextarea
          required={true}
            label={t("Small brief about yourself")}
            name="objective"
            placeholder=""
            form={form as any}
          />

          <ProfileEditActions disabled={!form.formState.isValid || loading } loading={loading} />
          
        </form>
      </Form>

      <OnboardFooter></OnboardFooter>
      </AuthLayout>
    </Suspense>
  );
}
