import { useIonViewWillEnter, useIonViewWillLeave } from "@ionic/react";
import { useEffect, useRef } from "react";
import { beginEditorVisit, editorVisitIsCurrent, endEditorVisit } from "@/providers/logged-in/profile-step";

/**
 * One id for this time on the editor. Leaving ends it even when Ionic keeps the page mounted.
 * Reopening the same pathname starts a different visit, so an abandoned callback cannot match it.
 */
export function useEditorVisit(identity = "") {
  const visitId = useRef(0);

  const enter = () => {
    const path = window.location.pathname;
    if (visitId.current && editorVisitIsCurrent(path, visitId.current)) {
      return;
    }
    visitId.current = beginEditorVisit(path);
  };

  const leave = () => {
    endEditorVisit(visitId.current);
  };

  useIonViewWillEnter(enter);
  useIonViewWillLeave(leave);

  useEffect(() => {
    enter();
    return leave;
  }, [identity]);

  return visitId;
}
