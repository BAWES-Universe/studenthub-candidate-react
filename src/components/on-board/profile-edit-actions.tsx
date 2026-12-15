import { Button } from "@/components/ui/button";
import SubmitButton from "@/components/ui/submit-button";
import { leaveProfileStep, profileStepMode } from "@/providers/logged-in/profile-step";
import { useQuery } from "@/utils/common";
import { useIonRouter } from "@ionic/react";
import { useTranslation } from "react-i18next";

/**
 * Registration keeps Next and continues the guided steps.
 * Resume (from Home) and edit (from Profile) save one field and return.
 * existingAccount is for the name step, where a signed-in student must not
 * continue into new-account registration even if the URL has no flag.
 */
export function ProfileEditActions({
    disabled,
    loading,
    onClick,
    existingAccount = false,
}: {
    disabled?: boolean;
    loading?: boolean;
    onClick?: () => void;
    existingAccount?: boolean;
}) {
    const { t } = useTranslation();
    const query = useQuery();
    const router = useIonRouter();
    const mode = profileStepMode(query);
    const editing = existingAccount || mode !== 'registration';

    if (!editing) {
        return <SubmitButton disabled={disabled} loading={loading} onClick={onClick} />;
    }

    const destination = mode === 'edit' ? '/profile' : '/home';

    return (
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end sm:items-center gap-3">
            <Button type="button" variant="ghost" className="h-[56px] text-base" disabled={loading} onClick={() => leaveProfileStep(router, destination)}>
                {mode === 'edit' ? t('Back to Profile') : t('Back to Home')}
            </Button>
            <SubmitButton
                disabled={disabled}
                loading={loading}
                float={false}
                label={t('Save changes')}
                onClick={onClick}
            />
        </div>
    );
}
