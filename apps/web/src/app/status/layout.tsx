import { notFound } from 'next/navigation';

/** Internal API status panel: available in development only. */
export default function StatusLayout({ children }: { children: React.ReactNode }) {
  if (process.env.NODE_ENV === 'production') notFound();
  return children;
}
