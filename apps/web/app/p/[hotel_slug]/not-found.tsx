import { BRAND_NAME } from '@openbookings/site-config';
import type { Metadata } from 'next';
import { NotFoundDoor } from '@/components/door/NotFoundDoor';

export const metadata: Metadata = { title: 'Hotel not found' };

/** No published hotel at this slug (page.tsx). */
export default function HotelNotFound() {
  return (
    <NotFoundDoor
      title="This hotel isn't here"
      body={`It may have left ${BRAND_NAME}, or the link has a typo.`}
      action={{ label: 'Search stays', href: '/search' }}
    />
  );
}
