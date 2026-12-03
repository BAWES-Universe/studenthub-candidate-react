import { Button } from "@/components/ui/button";
import SubmitButton from "@/components/ui/submit-button";
import { useQuery } from "@/utils/common";
import { useIonRouter } from "@ionic/react";
import { useTranslation } from "react-i18next";

/**
 * Existing-profile editors save and return to Profile.
 * Onboarding keeps Next and continues the guided steps.
 */
export function ProfileEditActions({
    disabled,
    loading,
    onClick,
}: {
    disabled?: boolean;
    loading?: boolean;
    onClick?: () => void;
}) {
    const { t } = useTranslation();
    const query = useQuery();
    const router = useIonRouter();
    const editingProfile = query.get('fromProfile') === '1' || query.get('from') === 'profile';

    if (!editingProfile) {
        return <SubmitButton disabled={disabled} loading={loading} onClick={onClick} />;
    }

    return (
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end sm:items-center gap-3">
            <Button type="button" variant="ghost" className="h-[56px] text-base" disabled={loading} onClick={() => router.push('/profile')}>
                {t('Back to Profile')}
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
