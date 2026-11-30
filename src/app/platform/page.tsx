import { redirect, notFound } from 'next/navigation';
import { platformActor } from '@/lib/platform-auth';
import PlatformSpas from '@/components/platform-spas';
export const dynamic = 'force-dynamic';
export default async function PlatformPage() {
  try { await platformActor(); }
  catch (error) {
    if ((error as { status?: number }).status === 401) redirect('/platform/login');
    if ((error as { status?: number }).status === 403) notFound();
    throw error;
  }
  return <PlatformSpas />;
}
