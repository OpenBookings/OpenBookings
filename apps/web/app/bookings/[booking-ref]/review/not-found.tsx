import type { Metadata } from 'next';
import { NotFoundDoor } from '@/components/door/NotFoundDoor';

export const metadata: Metadata = { title: 'Review not found' };

/** No review to write for this booking and guest (page.tsx). */
export default function ReviewNotFound() {
  return (
    <NotFoundDoor
      title="This review link doesn't work"
      body="It may have been used already. Your bookings have the latest one."
      action={{ label: 'Your bookings', href: '/account/bookings' }}
    />
  );
}
