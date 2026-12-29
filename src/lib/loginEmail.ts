/**
 * People without a real email sign in with  School code + Login ID + password.
 * Supabase needs an email-shaped name for every account, so we derive a private one from the school code
 * and login ID. Nothing is ever sent to it, and nobody sees it.
 * MUST match LOGIN_EMAIL_DOMAIN in supabase/functions/manage-logins/index.ts.
 */
export const LOGIN_EMAIL_DOMAIN = 'login.classlayer.app'

export function toLoginEmail(schoolCode: string, loginId: string): string {
  return `${loginId.trim().toLowerCase()}@${schoolCode.trim().toLowerCase()}.${LOGIN_EMAIL_DOMAIN}`
}
