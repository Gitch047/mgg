import type { Metadata } from 'next';
import { IntakeForm } from '@/components/mmg/intake-form';

export const metadata: Metadata = {
  title: 'Client intake — MGG Drive',
  description:
    'Start your matter with the firm: tell us what you need help with, attach your documents, and get your client account in minutes.',
};

// The public intake page — no sign-in, no app shell. The firm's front door:
// a new client describes their matter, attaches documents, chooses a
// password, and leaves with a working Guest account and their own folder.
export default function IntakePage() {
  return <IntakeForm />;
}
