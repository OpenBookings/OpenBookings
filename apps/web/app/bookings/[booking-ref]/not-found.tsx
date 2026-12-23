import type { Metadata } from 'next';
import { NotFoundDoor } from '@/components/door/NotFoundDoor';

export const metadata: Metadata = { title: 'Booking not found' };

/** No booking at this reference for the signed-in guest (page.tsx). */
export default function BookingNotFound() {
  return (
    <NotFoundDoor
      title="We can't find that booking"
      body="Bookings open for the account they were made with."
      action={{ label: 'Your bookings', href: '/account/bookings' }}
    />
  );
}
