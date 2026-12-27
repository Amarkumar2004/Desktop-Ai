import ForgotPasswordForm from './ForgotPasswordForm';

export default async function ForgotPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ recoveryError?: string }>;
}) {
  const { recoveryError } = await searchParams;
  return <ForgotPasswordForm invalidLink={recoveryError === '1'} />;
}
