import { Button } from '@mantine/core';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Destination } from '../lib/destinations';
import { PlaceCourseModal } from './place-course-modal';

// A course of the user's own shown inside another, from its page: the
// button, and its dialog. `first`, once it's placed, leaves the page, whose
// address is no course's any longer
export function PlaceCourseButton({
  topItemId,
  name,
  first,
}: {
  topItemId: string;
  name: string;
  first?: (into: Destination) => unknown;
}) {
  const { t } = useTranslation('courses');
  const [opened, setOpened] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      <Button
        ref={button}
        variant="default"
        size="sm"
        onClick={() => setOpened(true)}
      >
        {t('place.action')}
      </Button>
      {opened && (
        <PlaceCourseModal
          opened
          onClose={() => {
            setOpened(false);
            // the dialog leaves at once, with no focus to give back
            setTimeout(() => button.current?.focus());
          }}
          topItemId={topItemId}
          name={name}
          first={first}
        />
      )}
    </>
  );
}
