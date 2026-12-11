import type en from '../en/account';
import type { Messages } from '../../messages';

export default {
  title: 'Nalog',
  profile: {
    title: 'Profil',
    name: {
      label: 'Ime',
      required: 'Unesi ime',
      tooLong: 'Koristi najviše 100 znakova',
    },
    save: 'Sačuvaj ime',
    email: 'Tvoj imejl je {{email}}. Ovde se ne može promeniti.',
    notify: {
      saved: 'Ime je sačuvano.',
    },
    failed: 'Čuvanje imena nije uspelo. Pokušaj ponovo.',
  },
  password: {
    title: 'Lozinka',
    description:
      'Promena odjavljuje ostale uređaje, opoziva tvoje API ključeve i isključuje AI aplikacije.',
    none: 'Prijavljuješ se preko Google-a, pa ovde nema lozinke za promenu.',
    current: {
      label: 'Trenutna lozinka',
      required: 'Unesi trenutnu lozinku',
    },
    next: {
      label: 'Nova lozinka',
      help: 'Najmanje 8 znakova.',
    },
    confirm: {
      label: 'Nova lozinka ponovo',
    },
    action: 'Promeni lozinku',
    notify: {
      changed: 'Lozinka je promenjena. Ovaj uređaj ostaje prijavljen.',
    },
    failed: 'Promena lozinke nije uspela. Pokušaj ponovo.',
  },
  sessions: {
    title: 'Prijavljeni uređaji',
    description: 'Svi pregledači i ekrani prijavljeni na tvoj nalog.',
    aria: 'Prijavljeni uređaji',
    device: '{{browser}} na sistemu {{os}}',
    unknownDevice: 'Nepoznat uređaj',
    thisDevice: 'Ovaj uređaj',
    signedIn: 'Prijava {{date}}',
    active: 'Aktivnost {{date}}',
    signOut: {
      action: 'Odjavi',
      aria: 'Odjavi {{device}}',
    },
    others: {
      action: 'Odjavi sve ostale',
      confirm: {
        title: 'Odjaviti sve ostale uređaje?',
        body: 'Svi ostali pregledači i ekrani se odjavljuju. Ovaj ostaje.',
        action: 'Odjavi ostale',
      },
      failed: 'Odjava ostalih uređaja nije uspela. Pokušaj ponovo.',
    },
    notify: {
      others: 'Ostali uređaji su odjavljeni.',
    },
    failed: 'Odjava tog uređaja nije uspela. Pokušaj ponovo.',
  },
  schoolEmail: {
    title: 'Fakultetski imejl',
    description:
      'Prijavljuješ se ličnom adresom? Dodaj fakultetski imejl da uđeš u grupu svog fakulteta i čitaš njene materijale. On nikad ne postaje adresa kojom se prijavljuješ.',
    aria: 'Tvoji fakultetski imejlovi',
    verified: 'Potvrđen',
    unverified: 'Nije potvrđen',
    enterCode: 'Unesi kod',
    sendAgain: 'Pošalji novi kod',
    remove: 'Ukloni',
    removeAria: 'Ukloni {{email}}',
    removeFailed: 'Uklanjanje imejla nije uspelo. Pokušaj ponovo.',
    confirm: {
      title: 'Ukloniti {{email}}?',
      body: 'Izlaziš iz grupa u koje te je uveo. Da ga dodaš ponovo, trebaće ti novi kod.',
      action: 'Ukloni imejl',
    },
    add: {
      label: 'Fakultetski imejl',
      help: 'Poslaćemo mu šestocifreni kod.',
      placeholder: 'ime@uns.ac.rs',
      action: 'Pošalji kod',
    },
    code: {
      label:
        'Unesi šestocifreni kod koji smo poslali na {{email}}. Važi 10 minuta.',
      resend: 'Pošalji novi kod',
      cancel: 'Otkaži',
      sentRecently:
        'Na ovu adresu smo poslali kod pre manje od minut. Unesi taj kod.',
    },
    notify: {
      sent: 'Novi kod stiže na {{email}}.',
      verified: '{{email}} je potvrđen.',
      removed: '{{email}} je uklonjen.',
    },
    error: {
      EMAIL_TAKEN: 'Ovaj imejl je potvrdio drugi nalog.',
      EMAIL_IS_PRIMARY: 'Ovo je imejl kojim se prijavljuješ: on se već računa.',
      EMAIL_ALREADY_ADDED: 'Ovaj imejl je već potvrđen.',
      TOO_MANY_EMAILS: 'Možeš dodati najviše 5 imejlova. Prvo ukloni jedan.',
      CODE_SENT_RECENTLY:
        'Kod smo poslali pre manje od minut. Proveri sanduče ili pokušaj ponovo za minut.',
      CODE_WRONG: 'Kod nije dobar. Proveri ga i pokušaj ponovo.',
      CODE_WRONG_LEFT_one: 'Kod nije dobar. Ostao je još {{count}} pokušaj.',
      CODE_WRONG_LEFT_few: 'Kod nije dobar. Ostala su još {{count}} pokušaja.',
      CODE_WRONG_LEFT_other:
        'Kod nije dobar. Ostalo je još {{count}} pokušaja.',
      CODE_WRONG_LAST:
        'Kod nije dobar, a to je bio poslednji pokušaj. Pošalji novi kod.',
      TOO_MANY_CODES: 'Ova adresa je danas dobila 5 kodova. Pokušaj sutra.',
      CODE_EXPIRED:
        'Kod je istekao ili je isproban previše puta. Pošalji novi.',
      TOO_MANY: 'Previše pokušaja. Sačekaj minut pa pokušaj ponovo.',
      FAILED: 'Nije uspelo. Proveri adresu i pokušaj ponovo.',
    },
  },
  screen: {
    title: 'Drugi ekran',
    description:
      'Prijavljuješ se na deljenom računaru ili TV-u? Skeniraj QR kod koji prikazuje ovim telefonom ili unesi njegov kod.',
    action: 'Unesi kod',
  },
  delete: {
    title: 'Brisanje naloga',
    description:
      'Briše nalog sa API ključevima, povezanim nalozima na portalima, izabranim predmetima i povezanim aplikacijama, i ono što su doneli samo tvoji nalozi. Sadržaj predmeta koji drugi vide ostaje.',
    open: 'Obriši nalog…',
    confirm: {
      title: 'Obrisati nalog?',
      body: 'Ovo se ne može poništiti. Sve prijave se završavaju.',
    },
    password: {
      label: 'Tvoja lozinka',
      required: 'Unesi lozinku',
    },
    keep: 'Zadrži nalog',
    action: 'Obriši nalog',
    freshSession:
      'Za brisanje naloga potrebna je prijava u poslednja 24 sata. Vratićeš se pravo ovde.',
    failed: 'Brisanje naloga nije uspelo. Pokušaj ponovo.',
    notify: {
      deleted: 'Tvoj nalog je obrisan.',
    },
  },
} satisfies Messages<typeof en>;
