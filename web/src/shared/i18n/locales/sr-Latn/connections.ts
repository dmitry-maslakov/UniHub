import type en from '../en/connections';
import type { Messages } from '../../messages';

export default {
  title: 'Veze',
  description:
    'Odakle UniHub čita tvoje predmete. Poveži svoj nalog nekog izvora i UniHub čita ono što tamo vidiš; zajednički izvori koje je škola podesila su pod Pretplatama.',
  list: { aria: 'Tvoje veze' },
  loading: 'Učitavaju se tvoje veze',
  empty: {
    title: 'Još nema veza',
    body: 'Poveži nalog ispod i tvoji predmeti će se pojaviti za nekoliko minuta.',
  },
  status: {
    rejected: 'Treba ponovo povezati',
    disabled: 'Isključeno',
  },
  expires: 'Pristup važi do {{date}}',
  kindOf: '{{connector}}, {{kind}}',
  add: {
    title: 'Poveži izvor',
    description: 'Izaberi šta da povežeš. Formu daje sam izvor.',
    aria: 'Izvori koje možeš da povežeš',
    loading: 'Učitavaju se izvori koje možeš da povežeš',
    empty: {
      title: 'Nema šta da se poveže',
      body: 'Na ovom UniHub-u nema izvora čiji nalog možeš da povežeš.',
    },
    action: 'Poveži {{kind}}',
    actionAria: 'Poveži {{kind}} izvora {{connector}}',
    personal:
      'Vodi ga neko drugi: ono što čita pripada samo njemu i ne ide nikome drugom.',
    haveOne: 'Ovo već imaš povezano.',
    dialog: 'Poveži {{connector}}: {{kind}}',
  },
  action: {
    connect: 'Poveži',
    continue: 'Nastavi',
    reconnect: 'Poveži ponovo',
    reconnectAria: 'Poveži {{label}} ponovo',
    sync: 'Pročitaj sada',
    syncAria: 'Pročitaj {{label}} sada',
    remove: 'Ukloni',
    removeAria: 'Ukloni {{label}}',
  },
  reconnect: {
    dialog: 'Poveži {{label}} ponovo',
    gone: 'Ovaj izvor više nije dostupan, pa se ne može ponovo povezati.',
  },
  remove: {
    confirm: {
      title: 'Ukloniti {{label}}?',
      body: 'Pristup se zaboravlja, a ono što je UniHub preko njega pročitao nestaje iz tvojih predmeta.',
      action: 'Ukloni',
    },
  },
  field: {
    required: 'Ovo je potrebno',
    number: 'Unesi broj',
  },
  freshSession:
    'Prijavi se ponovo da bi povezao nalog: za to treba skorašnja prijava.',
  notify: {
    connected: 'Povezano',
    removed: 'Uklonjeno',
    syncAsked: 'Uskoro se čita',
    failed: 'Nije uspelo. Pokušaj ponovo.',
  },
  error: {
    bad: 'UniHub ne može da prihvati te odgovore. Proveri ih i pokušaj ponovo.',
    gone: 'Ovaj izvor nije dostupan. Možda je uklonjen.',
    accountConnected: 'Ovaj nalog je već povezan, kao druga vrsta.',
    onePerOwner: 'Ovo već imaš povezano; poveži to ponovo.',
    refused: 'Izvor je odbio te odgovore.',
    tooMany:
      'Previše pokušaja u kratkom roku. Sačekaj minut, pa pokušaj ponovo.',
    unavailable: 'Izvor nije dostupan. Pokušaj ponovo za malo.',
    other: 'Nešto nije u redu. Pokušaj ponovo.',
  },
  subscriptions: {
    title: 'Pretplate',
    description:
      'Izvori koje škola drži za sve u tvojim grupama. Čitaš ih bez obzira da li si pretplaćen; pretplata znači da ih pretraga podrazumevano obuhvata.',
    aria: 'Izvori tvojih grupa',
    loading: 'Učitavaju se izvori tvojih grupa',
    empty: {
      title: 'Nema na šta da se pretplatiš',
      body: 'Nijedna tvoja grupa još nema izvor.',
    },
    switchAria: 'Podrazumevano pretraži {{label}}',
    subscribed: 'U tvojim pretragama',
    notSubscribed: 'Nije podrazumevano u pretragama',
    failed: 'Nije moguće promeniti. Pokušaj ponovo.',
  },
} satisfies Messages<typeof en>;
