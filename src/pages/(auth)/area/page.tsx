

import { OnboardProgress } from "@/components/on-board/progress";

import { zodResolver } from "@hookform/resolvers/zod"
import { useForm } from "react-hook-form"
import { z } from "zod"
import { Geolocation } from '@capacitor/geolocation';

import {
  Form
} from "@/components/ui/form"
import { FormInput } from "@/components/ui/form-input";
import OnboardFooter from "@/components/on-board/layout/footer";
import { ProfileEditActions } from "@/components/on-board/profile-edit-actions";

import { Suspense, useEffect, useRef, useState } from "react";
import { getAreaByLocation, profile, reportProfileLoadError, updateLocation } from "@/providers/logged-in/account.service";
import { errorMessage, langContent, useQuery } from "@/utils/common";
 
import { store, useAppDispatch, useAppSelector } from "@/store/store";
import { setUser } from "@/store/slices/userSlice";
import { useTranslation } from "react-i18next";
import { page, track } from "@/providers/analytics.service";
import { getPlacePredictions, placeDetail } from "@/providers/logged-in/google-map.service";
import { Country } from "@/models/country";
import { Area } from "@/models/area";
import { alertDialog } from "@/hooks/use-alert-dialog";
import Loading from "./loading";
import { useIonRouter } from "@ionic/react";
import { afterSavedProfileStep, beginEditorAction, commitEditorSave, editorActionCanApply, showsRegistrationProgress } from "@/providers/logged-in/profile-step";
import { useEditorVisit } from "@/providers/logged-in/use-editor-visit";
import { Script } from "@/utils/script";
import AuthLayout from "../layout";


export default function AreaPage() {

  const [loading, setLoading] = useState(false);
  const [lookupLoading, setLookupLoading] = useState(false);
  const { user } = useAppSelector(state => state.user);
  const dispatch = useAppDispatch();
  const router = useIonRouter();
  const editorVisit = useEditorVisit();

  const { t } = useTranslation();
  let query = useQuery();
  
  const [places, setPlaces] = useState<any[]>([]);
  const searchId = useRef(0);
  const detailId = useRef(0);
  const selectedLabel = useRef(
    user?.candidate_area_uuid
      ? (langContent(user?.area?.area_name_en, user?.area?.area_name_ar) || "")
      : ""
  );
 
  const placeholders : {
    [key: string]: string;
  } = {
    'Kuwait' : 'Mishref / Salmiya / Jabriya / etc.',
    'Bahrain' : 'Manama / Riffa / Muharraq / etc.',
    'KSA': 'Riyadh / Jeddah / Mecca / etc.',
    'Saudi Arabia': 'Riyadh / Jeddah / Mecca / etc.',
    'UAE': 'Dubai / Abu Dhabi / Sharjah / etc.',
    'United Arab Emirates': 'Dubai / Abu Dhabi / Sharjah / etc.',
    'Qatar': 'Doha / Al Rayyan Municipality/ Al Wakrah / etc.',
  }
 
  const countryOptions = [
    { key: 'Kuwait', value: langContent('Kuwait', 'الكويت') },
    { key: 'Bahrain', value: langContent('Bahrain', 'البحرين') },
    { key: 'Saudi Arabia', value: langContent('Saudi Arabia', 'المملكة العربية السعودية') },
    { key: 'United Arab Emirates', value: langContent('United Arab Emirates', 'الإمارات العربية المتحدة') },
    { key: 'Qatar', value: langContent('Qatar', 'دولة قطر') },
  ];

   // const searchInput = useRef<HTMLInputElement>(null);
   const formSchema = z.object({
      area_uuid: z.string({
          required_error: t('Please select your location')
      }).min(1, t('Please select your location')),
      latitude: z.string({    
          required_error: t('Please select your location')
      }).min(1, t('Please select your location')), 
      longitude: z.string({
          required_error: t('Please select your location')
      }).min(1, t('Please select your location')),
      country_name: z.string({
      }),
      query: z.string({
      }),
  })

  // 1. Define your form.
  const form = useForm<z.infer<typeof formSchema>>({
    resolver: zodResolver(formSchema),
    mode: "all",
    defaultValues: {
      country_name: user?.country?.country_name_en || 'Kuwait',//, 'الكويت'), langContent(user?.country?.country_name_en, 
      //user?.country?.country_name_ar)
      query: langContent(user?.area?.area_name_en, 
            user?.area?.area_name_ar) || "",  
      area_uuid: user?.candidate_area_uuid || "",
      latitude: user?.candidate_latitude || "",
      longitude: user?.candidate_longitude || "",    
    },
  })

  useEffect(() => {

    page('Area Page');

    /*if (match && match.params.fromProfile)
      //router.prefetch('/profile');
    else
      //router.prefetch('/personal-info-complete');*/

    return () => {
      track('page_exit', { page: 'Area Page' });
    }
  }, []);

  useEffect(() => {
    if (!user) {

      setLoading(true);

      profile().then(res => {
        dispatch(setUser({ user: res }));
        form.setValue('country_name', res?.country?.country_name_en);
        //langContent(res?.country?.country_name_en, 
         //   res?.country?.country_name_ar));
        form.trigger('country_name');    
        form.setValue('area_uuid', res.candidate_area_uuid || "");
        form.trigger('area_uuid');
        form.setValue('latitude', res.candidate_latitude || "");
        form.trigger('latitude');

        form.setValue('longitude', res.candidate_longitude || "");
        form.trigger('longitude');

        const savedLabel = langContent(res?.area?.area_name_en, res?.area?.area_name_ar) || "";
        selectedLabel.current = res.candidate_area_uuid ? savedLabel : "";
        form.setValue('query', savedLabel);
        form.trigger('query');  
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

    updateLocation(values).then(res => {
      if (!editorActionCanApply(editorAction, store.getState())) {
        return;
      }
      if (res.operation == 'success') {
        commitEditorSave(editorAction, store.getState(), window.location.pathname, () => {
          const current = store.getState().user.user;
          if (current) {
            dispatch(setUser({ user: {
              ...current,
              candidate_area_uuid: values.area_uuid,
              candidate_latitude: values.latitude,
              candidate_longitude: values.longitude,
              area: res.area,
              country: res.country,
            } }));
          }
        }, () => afterSavedProfileStep(router, query, '/personal-info-complete'));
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

  function clearChosenArea() {
    selectedLabel.current = "";
    form.setValue('area_uuid', "");
    form.setValue('latitude', "");
    form.setValue('longitude', "");
    form.trigger(['area_uuid', 'latitude', 'longitude']);
  }

  /**
   * A changed query must not keep the previously selected place.
   * The saved profile stays as it is until the student saves a new selection.
   */
  function onQueryEdited() {
    const text = (form.getValues('query') || "").trim();
    setPlaces([]);
    if (text === "" || text !== selectedLabel.current.trim()) {
      clearChosenArea();
    }
    const id = ++searchId.current;
    detailId.current += 1;
    if (text === "") {
      setLookupLoading(false);
    }
    window.setTimeout(() => {
      loadPredictions(id);
    }, 500);
  }

  function loadPredictions(id: number) {
    const { query, country_name } = form.getValues();
    if (id !== searchId.current) {
      return;
    }
    if (!query) {
      setPlaces([]);
      clearChosenArea();
      setLookupLoading(false);
      return;
    }

    setLookupLoading(true);
    getPlacePredictions(query, country_name).then(result => {
      if (id !== searchId.current) {
        return;
      }
      if (!result || result.length == 0) {
        setPlaces([]);
        return;
      }

      const seen: string[] = [];
      const filteredPlaces = [];
      for (const place of result) {
        if (!place?.types || place.types.indexOf('country') > -1) {
          continue;
        }
        const key = place.structured_formatting.main_text + place.terms[place.terms.length - 1].value;
        if (seen.indexOf(key) > -1) {
          continue;
        }
        seen.push(key);
        filteredPlaces.push(place);
      }
      if (id !== searchId.current) {
        return;
      }
      setPlaces(filteredPlaces);
    }).catch(() => {
      if (id === searchId.current) {
        setPlaces([]);
      }
    }).finally(() => {
      if (id === searchId.current) {
        setLookupLoading(false);
      }
    });
  }

  /**
   * Place selected from search result
   * @param place
   */
  function placeSelected(place: any) {
    const detailToken = detailId.current;
    setLookupLoading(true);

    placeDetail(place).then((result: any) => {
      if (detailToken !== detailId.current) {
        return;
      }
      if (result.operation == 'success') {
        setArea(result.country, result.area, result.area.area_latitude, result.area.area_longitude);
      }
      else
      {
        setPlaces([]);
        alertDialog({
          title: t("Error"),
          description: errorMessage(result.message),
        });
      }
    }).catch(() => {
      if (detailToken === detailId.current) {
        setPlaces([]);
      }
    }).finally(() => {
      if (detailToken === detailId.current) {
        setLookupLoading(false);
      }
    });
  }

  function getUserLocation() {

    const locationOptions = { enableHighAccuracy: false, maximumAge: Infinity, timeout: 60000 };

    Geolocation.getCurrentPosition(locationOptions).then((resp: any) => {
      if (resp && resp.coords) {
        areaByLocation(resp.coords.latitude, resp.coords.longitude);
      }
    }).catch((error: any) => {
      alertDialog({
        title: t("Error"),
        description: error,
      });
    });
  }

  function areaByLocation(latitude: number, longitude: number, area = null) {

    setLoading(true);

    getAreaByLocation(latitude, longitude, area).then((result: any) => {

        setLoading(false); 

      if (result.operation == 'success' && result.area) {

        setArea(result.country, result.area, latitude, longitude);

      } else {
        alertDialog({
          title: t("Error"),
          description: result.message,
        });
      }
    }).finally(() => {
        setLoading(false); 
    });
  }

  function setArea(country: Country, area: Area, latitude: number, longitude: number) {

    if(!country || !area) {
      return null;
    }

    searchId.current += 1;
    setPlaces([]);

    const label = langContent(area.area_name_en, area.area_name_ar) || "";
    selectedLabel.current = label;
    form.setValue('query', label);
    form.trigger('query');

    /*this.area = area;

    this.country = country;

    if (
        area.area_name_en &&
        country.country_name_en
    ){
      setSelected(true);
    }*/

    //if ([country.country_name_en, country.country_name_ar].includes(form.getValues()['country_name'])) {
     // form.setValue('country_name', langContent(country.country_name_en, country.country_name_ar));
      //form.trigger('country_name');
    //}

    form.setValue('area_uuid', area.area_uuid || ''); 
    form.trigger('area_uuid');
    form.setValue('latitude', latitude + '');
    form.trigger('latitude');
    form.setValue('longitude', longitude + '');
    form.trigger('longitude');
 
    //save changes

    //onSubmit();
  }

  function onCountryChange(e: any) {
   
    setPlaces([]);

    form.setValue('area_uuid', "");
    form.trigger('area_uuid');
    form.setValue('query', "");
    form.trigger('query');    
    form.setValue('latitude', "");
    form.trigger('latitude');
    form.setValue('longitude', "");
    form.trigger('longitude');
    form.setValue('country_name', e);
    form.trigger('country_name');
    /*setTimeout(() => {
      if(this.searchInput)
        this.searchInput.setFocus();
    }, 500);*/

    //form.trigger();

  }

  return (
    
    <Suspense fallback={<Loading />}> 
    <AuthLayout>
        { showsRegistrationProgress(query) && <OnboardProgress arrProgress={[88, 0, 0]}></OnboardProgress> }

        <h5 className="mt-[102px] mb-0 text-center text-[40px] font-bold leading-[56px]">
           { t("In which area do you currently live?") }
        </h5>
 
        <p className="text-[#4B4B61] text-center text-base font-normal leading-6 mb-[40px] mt-[8px]">
            { t("This will help us link you to jobs that are close to where you live") }</p>

        <Form {...form} >
          <form suppressHydrationWarning={true} onSubmit={form.handleSubmit(onSubmit)} className="space-y-8 max-w-[560px] m-auto mb-[100px]">
        
            { /*form.getValues().area_uuid.length == 0 && <> */}
                
                {/*<FormSelect
                    name="country_name"
                    label="Select country"
                    form={form as any}
                    options={countryOptions}
                    onChange={(e: any) => onCountryChange(e)}
                />*/}
                    
                <FormInput
                    name="query"
                    //label="Profile Url"
                    form={form as any}
                    required={true}
                    type="text"
                    label={getPlaceholderText()}
                    autoComplete="off"
                    onChange={() => onQueryEdited()}
                    />
             
                { !loading && !lookupLoading && places.length > 0 && <div className="border border-gray-300 rounded-lg overflow-hidden">
                    { places.map((place, index) => (
                        <div key={index} className="p-4 border-b border-gray-300 cursor-pointer"
                            onClick={() => placeSelected(place)}>
                            { /*<img src="/assets/images/ic_location.svg" className="w-6 inline me-2" />&nbsp;&nbsp;*/}
                            { place.structured_formatting.main_text } 
                            <div className="text-sm">{ place.structured_formatting.secondary_text }</div>
                        </div>
                    ))}
                </div> }
 
            <ProfileEditActions disabled={!form.formState.isValid || loading || lookupLoading } 
                loading={loading || lookupLoading} />
            
          </form>
        </Form>

        <OnboardFooter></OnboardFooter>

    </AuthLayout>
    </Suspense>
  );

  function getPlaceholderText() {
    const country = form.getValues().country_name as string;
    return placeholders[country] || t('Select Area');
  }
}
