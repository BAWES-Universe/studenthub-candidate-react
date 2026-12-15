import { Observable } from "@reduxjs/toolkit";
import axios from "@/providers/AxiosService";
import { store } from "@/store/store";
import { Candidate } from "@/models/candidate";
import { motherKuwaitiAnswer, motherKuwaitiQuestionApplies, residenceNationalityName } from "@/providers/logged-in/nationality-question";
import { beginProfileRead, profileReadIsCurrent, profileRevisionNow, type EditorRequestMark } from "@/providers/logged-in/profile-step";
//import { useSelector } from "react-redux";

const _accountEndpoint = '/account';

/**
 * @returns Candidate
 * load profile details
 */
export class ProfileSessionError extends Error {
  readonly reason: 'sign-in' | 'superseded';

  constructor(reason: 'sign-in' | 'superseded' = 'sign-in') {
    super(reason === 'sign-in'
      ? 'Profile response belonged to a previous sign-in'
      : 'Profile response was superseded');
    this.name = 'ProfileSessionError';
    this.reason = reason;
  }
}

export function profileResponseIsStale(error: unknown) {
  return error instanceof ProfileSessionError;
}

/** A stale sign-in is ignored. A network or server failure is reported on its own. */
export function reportProfileLoadError(error: unknown) {
  if (!profileResponseIsStale(error)) {
    console.error(error);
  }
}

export async function profile(): Promise<any> {
  const url = _accountEndpoint + '/profile?expand=candidateLinks,certificates,certificates.exam,certificates.store,certificates.company,candidateTags,' +
    'candidateEducations,candidateEducations.major,candidateEducations.university,' +
    'candidateEducations.degree,isWorking,bank,area,isProfileCompleted,nationality,country,university,candidateSkills,candidateExperiences,totalInterviewScheduled';
    const ticket = beginProfileRead();
    const tokenAtStart = store.getState().auth.token;
    const revisionAtStart = profileRevisionNow();
    const staleReason = (): 'sign-in' | 'superseded' | null => {
      if (store.getState().auth.token !== tokenAtStart) {
        return 'sign-in';
      }
      if (!profileReadIsCurrent(ticket) || profileRevisionNow() !== revisionAtStart) {
        return 'superseded';
      }
      return null;
    };
    try {
      const response = await axios.get(url, {
        profileReadTicket: ticket,
        profileRevision: revisionAtStart,
      } as any);
      const reason = staleReason();
      if (reason) {
        throw new ProfileSessionError(reason);
      }
      return response.data;
    } catch (error) {
      if (error instanceof ProfileSessionError) {
        throw error;
      }
      const reason = staleReason();
      if (reason) {
        throw new ProfileSessionError(reason);
      }
      throw error;
    }
}

/**
 * return work history
 */
export async function workHistory(): Promise<any> {
  const url = _accountEndpoint + '/work-history?expand=store,company';
  const response = await axios.get(url);
  return response.data;
}

/**
 * @returns 
 */
export async function profileWithBank(): Promise<any> {
  const url = _accountEndpoint + '/profile?expand=bank';
  const response = await axios.get(url);
  return response.data;
}

/**
 * get job search status
 */
export async function getJobSearchStatus(): Promise<any> {
  const url = _accountEndpoint + '/job-search-status?expand=brands';
  const response = await axios.get(url);
  return response.data;
}

/**
 * update job-search-status
 * @param params 
 */
export async function updateJobSearchStatus(params: any): Promise<any> {
  const url = `${_accountEndpoint}` + '/job-search-status';
  const response = await axios.post(url, params);
  return response.data;
}

/**
 * update experiences
 * @param params 
 */
export async function updateExperiences(params: any): Promise<any> {
  const url = `${_accountEndpoint}` + '/update-experiences';
  const response = await axios.post(url, params);
  return response.data;
}

/**
 * update skills
 * @param params 
 */
export async function updateSkills(params: any): Promise<any> {
  const url = `${_accountEndpoint}` + '/update-skills';
  const response = await axios.post(url, params);
  return response.data;
}

/**
 * remove civol id front photo
 */
export async function removeCivilPhotoFront(request?: { ownedSessionToken: string | null }): Promise<any> {
  const url = `${_accountEndpoint}` + '/remove-civil-photo-front';
  const response = await axios.delete(url, request as any);
  return response.data;
}

/**
 * remove civol id back photo
 */
export async function   removeCivilPhotoBack(request?: { ownedSessionToken: string | null }): Promise<any> {
  const url = `${_accountEndpoint}` + '/remove-civil-photo-back';
  const response = await axios.delete(url, request as any);
  return response.data;
}

/**
 * Remove candidate's profile photo 
 */
export async function removePhoto(): Promise<any> {
  const url = `${_accountEndpoint}` + '/remove-photo';
  const response = await axios.delete(url);
  return response.data;
}

/**
 * List of all stores
 * @returns {Observable<any>}
 */
export async function listSalary(page: number): Promise<any> {
  const url = _accountEndpoint + '/salary?page=' + page + '&expand=bank';
  const response = await axios.get(url);
  return response;
}

/**
 * view salary detail
 * @returns {Observable<any>}
 */
export async function viewSalary(tc_id: number): Promise<any> {
  const url = _accountEndpoint + '/salary/' + tc_id + '?expand=bank';
  const response = await axios.get(url);
  return response.data;
}

/**
 * toggle-two-step-auth
 * @returns {Observable<any>}
 */
export async function toggleTwoStepAuth(): Promise<any> {
  const url = `${_accountEndpoint}` + '/toggle-two-step-auth';
  const response = await axios.patch(url, { });
  return response.data;
}

/**
 * Create
 * @param {oldPassword} string
 * @param {newPassword} string
 * @returns {Observable<any>}
 */
export async function changePassword(oldPassword: string, newPassword: string): Promise<any> {
  const postUrl = `${_accountEndpoint}` + '/change-password';
  const params = {
    old_password: oldPassword,
    new_password: newPassword,
  };
  const response = await axios.post(postUrl, params);
  return response.data;
}

/**
 * Update email address 
 * @param email string 
 */
export async function updateEmail(email: string, config?: object): Promise<any> {
  const url = `${_accountEndpoint}` + '/update-email';
  const response = await axios.post(url, { email: email }, config);
  return response.data;
}

/**
 * set user language preference 
 * @param code language code 
 */
export async function setLanguagePref(code: string): Promise<any> {
  const url = `${_accountEndpoint}` + '/language-pref';
  const response = await axios.post(url, {
      language_pref: code
  });
  return response.data;
}

/**
 * update nationality
 * @param country_id number
 */
export async function updateNationality(country_id: number): Promise<any> {
  const url = `${_accountEndpoint}` + '/update-nationality';
  const response = await axios.post(url, {
    country_id: country_id
  });
  return response.data;
}

/**
 * update university
 * @param university_id number
 */
export async function updateUniversity(university_id: number): Promise<any> {
  const url = `${_accountEndpoint}` + '/update-university';
  const response = await axios.post(url, {
    university_id: university_id
  });
  return response.data;
}

/**
 * area by geo cordinates
 * @param latitude 
 * @param longitude 
 */
export async function getAreaByLocation(latitude: number, longitude: number, area = null): Promise<any> {
  let url = `${_accountEndpoint}` + '/area-by-location?latitude=' + latitude + '&longitude=' + longitude;

  if(area)
    url += '&area=' + area;

  const response = await axios.get(url);
  return response.data;
}

/**
 * update intro
 * @param intro string
 */
export async function updateIntro(intro: string): Promise<any> {
  const url = `${_accountEndpoint}` + '/update-intro';
  const response = await axios.post(url, {
    intro: intro
  });
  return response.data;
}

/**
 * update objective
 * @param objective string
 */
export async function updateObjective(
  objective: string,
  request?: { editorRequest: EditorRequestMark; ownedSessionToken: string | null },
): Promise<any> {
  const url = `${_accountEndpoint}` + '/update-objective';
  const response = await axios.post(url, {
    objective: objective
  }, request as any);
  return response.data;
}

/**
 * update gender
 * @param gender number
 */
export async function updateGender(gender: number): Promise<any> {
  const url = `${_accountEndpoint}` + '/update-gender';
  const response = await axios.post(url, {
    gender: gender
  });
  return response.data;
}

export async function updateNames(name_en: string, name_ar: string): Promise<any> {
  const url = `${_accountEndpoint}` + '/update-names';
  const response = await axios.post(url, {
    name_en: name_en,
    name_ar: name_ar
  });
  return response.data;
}

/**
 * update name
 * @param name string
 */
export async function updateName(name: string): Promise<any> {
  const url = `${_accountEndpoint}` + '/update-name';
  const response = await axios.post(url, {
    name: name
  });
  return response.data;
}

/**
 * update arabic name
 * @param name_ar string
 */
export async function updateNameAr(name_ar: string): Promise<any> {
  const url = `${_accountEndpoint}` + '/update-name-ar';
  const response = await axios.post(url, {
    name_ar: name_ar
  });
  return response.data;
}

/**
 * update civil id number
 * @param civil_id 
 */
export async function updateCivilId(civil_id: string): Promise<any> {
  const url = `${_accountEndpoint}` + '/update-civil-id';
  const response = await axios.post(url, {
    civil_id: civil_id
  });
  return response.data;
}

/**
 * update civil id number and civil_expiry_date
 * @param civil_id
 * @param civil_expiry_date
 */
export async function updateCivilIdAndExpiryDate(
  civil_id: string,
  civil_expiry_date: string = "",
  photos?: { civil_photo_front?: string; civil_photo_back?: string },
  request?: { ownedSessionToken: string | null },
): Promise<any> {
  const url = `${_accountEndpoint}` + '/update-civil-id-expiry-date';
  const response = await axios.post(url, {
    civil_id: civil_id,
    civil_expiry_date: civil_expiry_date,
    ...(photos?.civil_photo_front ? { civil_photo_front: photos.civil_photo_front } : {}),
    ...(photos?.civil_photo_back ? { civil_photo_back: photos.civil_photo_back } : {}),
  }, request as any);
  return response.data;
}

/**
 * update resume
 * @param resume string
 */
export async function updateResume(resume: string): Promise<any> {
  const url = `${_accountEndpoint}` + '/update-resume';
  const response = await axios.post(url, {
    resume: resume
  });
  return response.data;
}

/**
 * update candidate location
 * @param params 
 */
export async function updateLocation(params: any): Promise<any> {
  const url = `${_accountEndpoint}` + '/update-location';
  const response = await axios.post(url, params);
  return response.data;
}

/**
 * check cloudinary video status 
 */
export async function checkVideoStatus(): Promise<any> {
  const url = `${_accountEndpoint}` + '/video-status';
  const response = await axios.get(url);
  return response.data;
}

/**
 * update Video to introduct candidate
 * @param candidate_video string
 */
export async function updateVideo(candidate_video: string): Promise<any> {
  const url = `${_accountEndpoint}` + '/video';
  const response = await axios.post(url, {
    video: candidate_video
  });
  return response.data;
}

/**
 * delete Resume 
 */
export async function deleteResume(): Promise<any> {
  const url = `${_accountEndpoint}` + '/remove-resume';
  const response = await axios.delete(url);
  return response.data;
}

/**
 * delete Video 
 */
export async function deleteVideo(): Promise<any> {
  const url = `${_accountEndpoint}` + '/remove-video';
  const response = await axios.delete(url);
  return response.data;
}

/**
 * update profile photo
 * @param personal_photo string
 */
export async function updateProfilePhoto(personal_photo: string): Promise<any> {
  const url = `${_accountEndpoint}` + '/profile-photo';
  const response = await axios.post(url, {
    personal_photo: personal_photo
  });
  return response.data;
  }

/**
 * update birth-date
 * @param birth_date string
 */
export async function updateBirthDate(birth_date: string): Promise<any> {
  const url = `${_accountEndpoint}` + '/update-birth-date';
  const response = await axios.post(url, {
    birth_date: birth_date
  });
  return response.data;
}

/**
 * update back image of civil id
 * @param civil_photo_back 
 */
export async function updateCivilPhotoBack(
  civil_photo_back: string,
  request?: { ownedSessionToken: string | null },
): Promise<any> {
  const url = `${_accountEndpoint}` + '/update-civil-photo-back';
  const response = await axios.post(url, {
    civil_photo_back: civil_photo_back
  }, request as any);
  return response.data;
}

/**
 * update front image of civil id
 * @param civil_photo_front 
 */
export async function updateCivilPhotoFront(
  civil_photo_front: string,
  request?: { ownedSessionToken: string | null },
): Promise<any> {
  const url = `${_accountEndpoint}` + '/update-civil-photo-front';
  const response = await axios.post(url, {
    civil_photo_front: civil_photo_front
  }, request as any);
  return response.data;
}

/**
 * update civil expiry date
 * @param civil_expiry_date 
 */
export async function updateCivilExpiryDate(civil_expiry_date: string): Promise<any> {
  const url = `${_accountEndpoint}` + '/update-civil-expiry-date';
  const response = await axios.post(url, {
    civil_expiry_date: civil_expiry_date
  });
  return response.data;
}

/**
 * update driving license
 * @param driving_license number
 */
export async function updateDrivingLicense(driving_license: number): Promise<any> {
  const url = `${_accountEndpoint}` + '/update-driving-license';
  const response = await axios.post(url, {
    driving_license: driving_license
  });
  return response.data;
}

/**
 * update kuwaiti National Status with country id
 * @param country_id number
 * @param candidate_mom_kuwaiti number
 */
export async function updateNationalityWithKuwaitiStatus(country_id: number, candidate_mom_kuwaiti: number): Promise<any> {
  const url = `${_accountEndpoint}` + '/update-nationality-with-kuwaiti-status'; 
  const response = await axios.post(url, {
    country_id: country_id,
    candidate_mom_kuwaiti: candidate_mom_kuwaiti
  });
  return response.data;
}

/**
 * update kuwaiti National Status
 * @param candidate_mom_kuwaiti number
 */
export async function updateKuwaitiNationalStatus(candidate_mom_kuwaiti: number): Promise<any> {
  const url = `${_accountEndpoint}` + '/update-kuwaiti-national';
  const response = await axios.post(url, {
    candidate_mom_kuwaiti: candidate_mom_kuwaiti
  });
  return response.data;
}

/**
 * update bank detail
 * @param params 
 */
export async function updateBankDetail(params: any): Promise<any> {
  const url = `${_accountEndpoint}` + '/update-bank-detail';
  const response = await axios.post(url, params);
  return response.data;
}

/**
 * update phone number
 * @param params 
 */
export async function updatePhoneDetail(params: any): Promise<any> {
  const url = `${_accountEndpoint}` + '/update-phone';
  const response = await axios.post(url, params);
  return response.data;
}

/**
 * update preferred time
 * @param params 
 */
export async function updatePreferredTime(params: any): Promise<any> {
  const url = `${_accountEndpoint}` + '/update-preferred-time';
  const response = await axios.post(url, params);
  return response.data;
}

/**
 * update profile url
 * @param params 
 */
export async function updateProfileUrl(params: any): Promise<any> {
  const url = `${_accountEndpoint}` + '/update-profile-url';
  const response = await axios.post(url, params);
  return response.data;
}

/**
 * discard session
 */
export async function discardSession(): Promise<any> {
  const url = `${_accountEndpoint}` + '/discard-session';
  const response = await axios.delete(url);
  return response.data;
}

/**
 * start work
 * @param lat number
 * @param long number
 */
export async function startWork(lat: number, long: number): Promise<any> {
  const url = `${_accountEndpoint}` + '/start-time';
  const response = await axios.post(url, { lat, long });
  return response.data;
}

/**
 * stop work
 * @param lat number
 * @param long number
 */
export async function stopWork(lat: number, long: number): Promise<any> {
  const url = `${_accountEndpoint}` + '/stop-time';
  const response = await axios.post(url, { lat, long });
  return response.data;
}

/**
 * check work status
 */
export async function checkWorkStatus(): Promise<any> {
  const url = `${_accountEndpoint}` + '/current-status';
  const response = await axios.post(url, {});
  return response.data;
}

/**
 * remove profile
 */
export async function removeProfile(): Promise<any> {
  const url = `${_accountEndpoint}` + '/remove-candidate-profile';
  const response = await axios.delete(url);
  return response.data;
}

/**
 * Update password
 * @returns {Observable<any>}
 */
export async function validatePassword(params: any): Promise<any> {
  const url = `${_accountEndpoint}` + '/validate-password';
  const response = await axios.post(url, params);
  return response.data;
}

const pendingFieldRoutes: Record<string, string> = {
  country: 'nationality',
  name: 'name',
  'Name Arabic': 'name',
  gender: 'gender',
  objective: 'objective',
  'personal photo': 'personal-photo',
  email: 'email',
  phone: 'phone-number',
  'birth date': 'dob',
  'civil id': 'civil-id',
  'civil expiry date': 'civil-id',
  'civil photo front': 'civil-id',
  'civil photo back': 'civil-id',
  'driving license': 'driver-license',
  location: 'area',
  candidate_mom_kuwaiti: 'nationality',
  education: 'educations',
  skill: 'skills',
};

function profileIsMarkedComplete(user: Candidate) {
  const flag = user.isProfileCompleted as unknown;
  return flag === true || flag === 1 || flag === '1';
}

function profileIsMarkedIncomplete(user: Candidate) {
  const flag = user.isProfileCompleted as unknown;
  return flag === false || flag === 0 || flag === '0';
}

function pendingFieldList(value: unknown): string[] | null {
  if (value == null) {
    return null;
  }
  if (Array.isArray(value)) {
    return value
      .filter((item) => item != null && String(item).trim() !== '')
      .map((item) => String(item));
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) {
      return [];
    }
    return trimmed.split(',').map((item) => item.trim()).filter(Boolean);
  }
  return null;
}

function localCompletionRoute(user: Candidate) {
  if (!user.candidate_email) {
    return 'email';
  }
  if (!user.country_id && !user.nationality) {
    return 'nationality';
  }
  if (!user.candidate_name || !user.candidate_name_ar) {
    return 'name';
  }
  if (!user.candidate_gender) {
    return 'gender';
  }
  if (!user.candidate_objective) {
    return 'objective';
  }
  if (!user.candidate_personal_photo) {
    return 'personal-photo';
  }
  if (!user.candidate_phone) {
    return 'phone-number';
  }
  if (!user.candidate_birth_date) {
    return 'dob';
  }
  if (
    !user.candidate_civil_id ||
    !user.candidate_civil_expiry_date ||
    !user.candidate_civil_photo_front ||
    !user.candidate_civil_photo_back
  ) {
    return 'civil-id';
  }
  if (!user.candidate_driving_license) {
    return 'driver-license';
  }
  const area = user.area as { area_uuid?: string; country?: { country_nationality_name_en?: string } } | undefined;
  if (!area && !user.candidate_area_uuid && !user.candidate_latitude && !user.candidate_longitude) {
    return 'area';
  }
  if (motherKuwaitiQuestionApplies({
    areaNationality: residenceNationalityName(user),
    nationality: user.nationality?.country_nationality_name_en,
  }) && !motherKuwaitiAnswer(user.candidate_mom_kuwaiti)) {
    return 'nationality';
  }
  if (!user.candidateEducations || user.candidateEducations.length === 0) {
    return 'educations';
  }
  if (!user.candidateSkills || user.candidateSkills.length === 0) {
    return 'skills';
  }
  return undefined;
}

/**
 * Next required detail, using the backend pendingField list when the profile
 * response includes one. Bio and preferred contact time stay editable and are
 * not required for completion. An unknown gap opens Profile for review.
 */
export function getNextRouteToCompleteProfile(user: Candidate | null) {
  if (!user) {
    return 'profile';
  }
  if (profileIsMarkedComplete(user)) {
    return undefined;
  }

  const pending = pendingFieldList(user.pendingField);
  if (user.pendingField != null && pending == null) {
    return 'profile';
  }
  if (pending) {
    if (pending.length === 0) {
      return profileIsMarkedIncomplete(user) ? 'profile' : undefined;
    }
    return pendingFieldRoutes[pending[0]] || 'profile';
  }

  const local = localCompletionRoute(user);
  if (local) {
    return local;
  }
  if (profileIsMarkedIncomplete(user)) {
    return 'profile';
  }
  return undefined;
}

/**
 * Where Complete profile goes.
 * A known gap opens that one step and returns to Home (`from=home`).
 * Civil ID keeps its own editor URL.
 * When the profile is incomplete but no step matches, Profile is the fallback.
 */
export function completionRoute(nextRoute: string | undefined): string {
  if (!nextRoute || nextRoute === 'profile') {
    return '/profile';
  }
  if (nextRoute === 'civil-id') {
    return '/civil-id?from=home';
  }
  return '/' + nextRoute + '?from=home';
}

const profileStepLabels: Record<string, string> = {
  'name': 'your name',
  'phone-number': 'your phone number',
  'dob': 'your date of birth',
  'gender': 'your gender',
  'nationality': 'your nationality',
  'area': 'where you live',
  'educations': 'your education',
  'skills': 'your skills',
  'driver-license': 'your driving licence',
  'personal-photo': 'your profile photo',
  'about-yourself': 'a short bio',
  'objective': 'your objective',
  'civil-id': 'your Civil ID',
  'preferred-time': 'the best time to contact you',
};

/**
 * Plain-language name of the next profile gap, when one is still required.
 */
export function describeNextProfileStep(user: Candidate | null) {
  const route = getNextRouteToCompleteProfile(user);
  if (!route || route === 'profile') {
    return undefined;
  }
  return profileStepLabels[route];
}

/**
 * Home does not reopen a registration step on its own.
 * A verified student can stay on Home and use Complete profile for the next gap.
 */
export function resumesGuidedRegistration(_route: string | null | undefined) {
  return false;
}