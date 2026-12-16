'use client';

import * as Sentry from '@sentry/nextjs';
import { useEffect } from 'react';
import { DoorFrame } from '@/components/door/DoorFrame';
import { DoorMessage, HOME_WAY_OUT, errorReference } from '@/components/door/DoorMessage';
import { useSavedBackdrop } from '@/components/door/use-saved-backdrop';

/**
 * A page that threw: nobody answers door 500, and a "back in a minute" hanger
 * swings on the handle. Below the root layout, so the nav stays. The error
 * goes to Sentry, as global-error.tsx does.
 */
export default function RouteError({ error, retry }: { error: unknown; retry: () => void }) {
  const backdrop = useSavedBackdrop();
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  return (
    <DoorFrame backdrop={backdrop} state="away" room="500">
      <DoorMessage
        title="No answer"
        body="This page didn't load. Try again in a moment."
        action={{ label: 'Try again', onClick: () => retry() }}
        secondary={HOME_WAY_OUT}
        reference={errorReference(error)}
      />
    </DoorFrame>
  );
}
