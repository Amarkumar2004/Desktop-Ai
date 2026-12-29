type EmailAuthError = { code?: string; status?: number; message?: string };

export function signupErrorMessage(error: EmailAuthError): string {
  if (error.code === 'over_email_send_rate_limit' || /email rate limit/i.test(error.message ?? '')) {
    return 'Too many confirmation emails were sent in the last hour. Try again later, or use Google on the sign-in page. If you have confirmed your email already, just sign in.';
  }
  if (error.status === 429) return 'Too many signup attempts. Wait before trying again.';
  if (error.code === 'email_address_not_authorized') return 'SUSI cannot send a confirmation email to this address. Use Google on the sign-in page instead.';
  return error.message || 'Signup could not be completed.';
}

export function passwordLoginErrorMessage(error: EmailAuthError): string {
  if (error.code === 'invalid_credentials') return 'The email address or the password is not right.';
  if (error.code === 'email_not_confirmed') return 'Confirm your email from your inbox before signing in.';
  if (error.status === 429) return 'Too many sign-in attempts. Wait before trying again.';
  return error.message || 'Sign-in could not be completed.';
}
