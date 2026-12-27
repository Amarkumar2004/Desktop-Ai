type EmailAuthError = { code?: string; status?: number; message?: string };

export function signupErrorMessage(error: EmailAuthError): string {
  if (error.code === 'over_email_send_rate_limit' || /email rate limit/i.test(error.message ?? '')) {
    return 'Confirmation emails are temporarily limited. Wait before retrying. If you already confirmed your email, sign in instead.';
  }
  if (error.status === 429) return 'Too many signup attempts. Wait before trying again.';
  if (error.code === 'email_address_not_authorized') return 'Email signup is unavailable for this address. Contact the SUSI AI administrator.';
  return error.message || 'Signup could not be completed.';
}

export function passwordLoginErrorMessage(error: EmailAuthError): string {
  if (error.code === 'email_not_confirmed') return 'Confirm your email from your inbox before signing in.';
  if (error.status === 429) return 'Too many sign-in attempts. Wait before trying again.';
  return error.message || 'Sign-in could not be completed.';
}
