import type { Metadata } from 'next';
import { HOME_WAY_OUT } from '@/components/door/DoorMessage';
import { NotFoundDoor } from '@/components/door/NotFoundDoor';

export const metadata: Metadata = { title: 'Page not found' };

/** Any address with no page behind it. Segments with their own words have their own not-found.tsx. */
export default function NotFound() {
  return (
    <NotFoundDoor
      title="Wrong door"
      body="There's no page at this address. The link may be old."
      action={{ label: 'Search stays', href: '/search' }}
      secondary={HOME_WAY_OUT}
    />
  );
}
