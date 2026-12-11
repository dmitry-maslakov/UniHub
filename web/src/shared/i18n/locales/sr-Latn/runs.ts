import type en from '../en/runs';
import type { Messages } from '../../messages';

export default {
  status: {
    queued: 'Čeka na početak',
    running: 'Čita se',
    succeeded: 'Ažurno',
    partial: 'Pročitano delimično',
    failed: 'Nije uspelo',
    cancelled: 'Zaustavljeno',
  },
  progress: {
    withEstimate:
      'Pročitano zapisa: {{upserts}} od oko {{expected}} · preuzeto fajlova: {{blobs}}',
    plain:
      'Do sada pročitano zapisa: {{upserts}} · preuzeto fajlova: {{blobs}}',
    aria: 'Napredak čitanja',
  },
  firstRun: 'Prvo čitanje',
  failed: {
    auth: 'Izvor je odbio tvoju prijavu. Poveži ga ponovo.',
    not_found: 'Izvor kaže da tamo nema ničega.',
    forbidden: 'Izvor kaže da ne smeš ovo da čitaš.',
    rate_limited: 'Izvor je tražio da usporimo. Pokušava ponovo kasnije.',
    down: 'Izvor ne odgovara. Pokušava ponovo kasnije.',
    other: 'Čitanje nije uspelo.',
    reconnect: 'Poveži ponovo',
  },
  partial: 'Deo nije mogao da se pročita.',
  retryAfter: 'Sledeći pokušaj posle {{when}}',
  history: {
    title: 'Poslednja čitanja',
    aria: 'Poslednja čitanja ove veze',
    empty: 'Još nema čitanja.',
    loading: 'Učitavaju se čitanja',
    trigger: {
      schedule: 'Po rasporedu',
      manual: 'Pokrenuo si ga ti',
      connector: 'Pokrenuo ga je konektor',
      configure: 'Posle povezivanja',
      user: 'Tvoja izmena',
    },
  },
} satisfies Messages<typeof en>;
