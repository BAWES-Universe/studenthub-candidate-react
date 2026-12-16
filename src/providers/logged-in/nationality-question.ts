/**
 * Backend isInCompleteProfile asks this only when the student lives in Kuwait
 * and their nationality is not Kuwaiti. Yes is 1 and No is 2. Anything else
 * is unanswered, including the old empty value.
 */
/**
 * The profile returns the residence country beside area. Area itself does not
 * include that country. An older fixture nested it; either shape is accepted.
 */
export function residenceNationalityName(user: {
  country?: { country_nationality_name_en?: string | null } | null;
  area?: unknown;
} | null | undefined) {
  const residence = user?.country?.country_nationality_name_en;
  if (residence) {
    return residence;
  }
  const nested = (user?.area as { country?: { country_nationality_name_en?: string | null } | null } | null | undefined)
    ?.country?.country_nationality_name_en;
  return nested || null;
}

export function motherKuwaitiQuestionApplies(input: {
  areaNationality?: string | null;
  nationality?: string | null;
}) {
  return input.areaNationality === 'Kuwaiti'
    && Boolean(input.nationality)
    && input.nationality !== 'Kuwaiti';
}

export function motherKuwaitiAnswer(value: unknown): 1 | 2 | null {
  const number = typeof value === 'number' ? value : Number(value);
  if (number === 1 || number === 2) {
    return number;
  }
  return null;
}
