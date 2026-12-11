import type en from '../en/admin';
import type { Messages } from '../../messages';

export default {
  title: 'Administracija',
  description: 'Korisnici i predmeti ovog UniHub-a.',
  tabs: {
    users: 'Korisnici',
    courses: 'Predmeti',
    groups: 'Grupe',
    connections: 'Veze',
  },
  users: {
    search: {
      aria: 'Pretraži korisnike',
      placeholder: 'Traži po imejlu ili po imenu kako je napisano',
    },
    count_one: '{{count}} korisnik',
    count_few: '{{count}} korisnika',
    count_other: '{{count}} korisnika',
    aria: 'Korisnici',
    empty: {
      title: 'Nijedan korisnik ne odgovara upitu „{{q}}”',
      body: 'Probaj imejl ili ime kako ga je korisnik napisao.',
      page: {
        title: 'Nema korisnika na ovoj strani',
        action: 'Nazad na prvu stranu',
      },
    },
    badge: {
      admin: 'Administrator',
      banned: 'Blokiran',
      you: 'Ti',
    },
    unconfirmed: 'Imejl nije potvrđen',
    bannedUntil: 'Blokiran do {{date}}',
    joined: 'Nalog od {{date}}',
    actions: {
      aria: 'Radnje za {{name}}',
      makeAdmin: 'Postavi za administratora',
      removeAdmin: 'Ukloni administratora',
      ban: 'Blokiraj…',
      unban: 'Odblokiraj',
    },
    makeAdmin: {
      confirm: {
        title: 'Postaviti korisnika {{name}} za administratora?',
        body: 'Administratori čitaju sve deljene predmete i upravljaju korisnicima i predmetima.',
        action: 'Postavi',
      },
    },
    removeAdmin: {
      confirm: {
        title: 'Ukloniti korisnika {{name}} iz administratora?',
        body: 'Nalog ostaje, a čita samo predmete koji su mu dodeljeni.',
        action: 'Ukloni',
      },
    },
    ban: {
      title: 'Blokirati korisnika {{name}}?',
      body: 'Blokiran korisnik se odjavljuje i ne čita ništa, ni preko ključa ni preko aplikacije, dok se ne odblokira.',
      duration: {
        label: 'Koliko dugo',
        day: 'Jedan dan',
        week: 'Jednu nedelju',
        month: '30 dana',
        forever: 'Dok se ne odblokira',
      },
      reason: {
        label: 'Razlog',
        help: 'Vide ga samo administratori.',
      },
      action: 'Blokiraj',
    },
    notify: {
      madeAdmin: 'Korisnik {{name}} je sada administrator.',
      removedAdmin: 'Korisnik {{name}} više nije administrator.',
      banned: 'Korisnik {{name}} je blokiran.',
      unbanned: 'Korisnik {{name}} je odblokiran.',
    },
    failed: 'To nije prošlo. Pokušaj ponovo.',
  },
  processing: {
    title: 'Obrada',
    description:
      'Šta pozadinski čitači tek treba da urade: tekstovi, slike (modeli) i indeks pretrage.',
    aria: 'Pozadinski redovi',
    queue: 'Red',
    waiting: 'Čeka',
    active: 'Aktivno',
    failed: 'Neuspelo',
  },
  courses: {
    new: {
      title: 'Novi predmet',
      description:
        'Predmet okuplja predmete sa portala pod jednim imenom i adresom.',
      name: {
        label: 'Naziv',
        required: 'Unesi naziv predmeta',
      },
      slug: {
        label: 'Adresa',
        help: 'Mala slova, cifre i crtice.',
        invalid: 'Koristi mala slova, cifre i pojedinačne crtice',
        taken: 'Drugi predmet već ima ovu adresu',
      },
      action: 'Napravi predmet',
    },
    list: {
      title: 'Predmeti',
      aria: 'Predmeti',
      links_one: '{{count}} predmet sa portala',
      links_few: '{{count}} predmeta sa portala',
      links_other: '{{count}} predmeta sa portala',
      readers_one: '{{count}} korisnik s pristupom',
      readers_few: '{{count}} korisnika s pristupom',
      readers_other: '{{count}} korisnika s pristupom',
      empty: {
        title: 'Još nema predmeta',
        body: 'Napravi ga gore, pa poveži predmete sa portala.',
      },
    },
  },
  course: {
    back: 'Svi predmeti',
    notFound: {
      title: 'Predmet nije pronađen',
      description: 'Nijedan predmet nema ovaj id.',
    },
    links: {
      title: 'Predmeti izvora',
      description:
        'Šta ovaj predmet okuplja: predmete i vikije iz veza grupa, koje ovde čita svako ko čita predmet.',
      aria: 'Povezani predmeti izvora',
      year: '{{from}}/{{to}}',
      anyYear: 'Svaka godina',
      empty: {
        title: 'Još ništa nije povezano',
        body: 'Poveži predmet izvora ispod.',
      },
      unlink: {
        action: 'Razveži',
        aria: 'Razveži {{name}}',
        confirm: {
          title: 'Razvezati {{name}}?',
          body: 'Prestaje da se prikazuje u ovom predmetu. Ništa se ne briše.',
          action: 'Razveži',
        },
      },
      form: {
        label: 'Predmet izvora',
        placeholder: 'Traži po naslovu',
        option: {
          plain: '{{name}} · {{source}}',
          elsewhere: '{{name}} · {{source}} (u predmetu {{course}})',
        },
        nothing: 'Nema predmeta izvora s tim naslovom',
        year: {
          label: 'Školska godina',
          placeholder: '2026 za 2026/27',
          invalid: 'Unesi godinu od 1901 do 2999, na primer 2026 za 2026/27.',
        },
        action: 'Poveži',
        moves: 'Predmet izvora povezan s drugim predmetom prelazi ovamo.',
      },
    },
    readers: {
      title: 'Korisnici s pristupom',
      description: 'Korisnici koji čitaju ovaj predmet, pored administratora.',
      empty: {
        title: 'Još niko',
        body: 'Daj pristup korisniku ispod.',
      },
      remove: {
        action: 'Ukloni',
        aria: 'Ukloni pristup korisniku {{name}}',
        confirm: {
          title: 'Ukloniti pristup korisniku {{name}}?',
          body: 'Prestaje da čita ovaj predmet, osim ako ga vidi preko svojih naloga.',
          action: 'Ukloni pristup',
        },
      },
      form: {
        label: 'Korisnik',
        placeholder: 'Traži po imejlu ili imenu',
        nothing: 'Nema korisnika s tim imejlom ili imenom',
        action: 'Daj pristup',
      },
    },
    notify: {
      linked: 'Povezano.',
      unlinked: 'Veza je raskinuta.',
      granted: 'Korisnik {{name}} sada može da čita ovaj predmet.',
      revoked: 'Pristup korisniku {{name}} je uklonjen.',
    },
    failed: 'To nije prošlo. Pokušaj ponovo.',
  },
  groups: {
    back: 'Sve grupe',
    failed: 'Nije uspelo. Pokušaj ponovo.',
    notFound: {
      title: 'Nema takve grupe',
      description: 'Nijedna grupa nema ovaj id.',
    },
    new: {
      title: 'Nova grupa',
      description:
        'Grupa čita veze napravljene za nju. Članovi se dodaju ručno ili ih uzimaju domeni e-pošte ispod.',
      action: 'Napravi grupu',
    },
    form: {
      name: { label: 'Naziv', required: 'Daj grupi naziv.' },
      slug: {
        label: 'Adresa',
        help: 'Mala slova spojena crticama. Ne može se menjati.',
        invalid: 'Koristi mala slova spojena crticama, na primer ftn-staff.',
        taken: 'Druga grupa ima ovu adresu.',
      },
      domains: {
        label: 'Domeni e-pošte',
        help: 'Potvrđena adresa tačno na jednom od ovih domena čini korisnika članom. Razdvoj ih zarezima.',
      },
      save: 'Sačuvaj',
    },
    list: {
      title: 'Grupe',
      aria: 'Grupe',
      noDomains: 'Nema domena e-pošte',
      empty: {
        title: 'Još nema grupa',
        body: 'Napravi je iznad.',
      },
    },
    edit: { title: 'Naziv i domeni' },
    notify: {
      saved: 'Sačuvano',
      added: '{{name}} je u grupi',
      removed: '{{name}} je izvan grupe',
      deleted: 'Grupa je obrisana',
    },
    members: {
      title: 'Članovi',
      description:
        'Oni koje je neko ručno dodao i oni koje uzimaju domeni e-pošte; druge ovde nije moguće ukloniti.',
      byRule: 'Po domenu e-pošte',
      empty: {
        title: 'Nema članova',
        body: 'Dodaj korisnika ispod ili postavi domen e-pošte.',
      },
      remove: {
        action: 'Ukloni',
        aria: 'Ukloni {{name}} iz grupe',
        confirm: {
          title: 'Ukloniti {{name}} iz grupe?',
          body: 'Prestaje da čita ono što grupa čita, osim ako ga ne uzima neki domen e-pošte.',
          action: 'Ukloni',
        },
      },
      form: {
        label: 'Korisnik',
        placeholder: 'Traži po e-pošti ili imenu',
        nothing: 'Nema korisnika s tom e-poštom ili imenom',
        action: 'Dodaj',
      },
    },
    delete: {
      title: 'Obriši grupu',
      description:
        'Grupa i njeni članovi nestaju; njene veze ostaju, a čita ih niko.',
      action: 'Obriši grupu',
      confirm: {
        title: 'Obrisati {{name}}?',
        body: 'Članovi prestaju da čitaju ono što im je dala samo grupa. Ovo se ne može poništiti.',
        action: 'Obriši',
      },
    },
  },
  connections: {
    freshSession:
      'Prijavi se ponovo da bi povezao izvor: za to treba skorašnja prijava.',
    failed: 'Nije uspelo. Pokušaj ponovo.',
    list: {
      title: 'Veze grupa',
      description:
        'Ono što administratori povezuju za grupu: njeni članovi to čitaju; njeni predmeti su svakom članu na početku u pozadini, dok ih ne premesti na Moje predmete ili u pretragu.',
      aria: 'Veze grupa',
      forGroup: 'Za {{group}}',
      empty: {
        title: 'Još nema veza za grupe',
        body: 'Poveži izvor za grupu ispod.',
      },
    },
    add: {
      title: 'Poveži za grupu',
      description: 'Izaberi grupu, izvor i vrstu; formu daje sam izvor.',
      group: 'Grupa',
      connector: 'Izvor',
      kind: 'Vrsta',
      noGroups: 'Još nema grupa',
      noConnectors: 'Nijedan izvor se ne povezuje za grupu',
      action: 'Poveži…',
      dialog: 'Poveži {{connector}}: {{kind}} za {{group}}',
    },
    connectors: {
      title: 'Konektori',
      description:
        'Izvori kroz koje hub čita. Konektor koji vodi operater otvara hub ključem.',
      aria: 'Konektori',
      notDescribed: 'Još nije opisan',
      empty: {
        title: 'Nema konektora',
        body: 'Registruj jedan ispod.',
      },
      transport: {
        builtin: 'Ugrađen',
        grpc: 'gRPC',
        http: 'HTTP',
      },
      trust: {
        trusted: 'Pouzdan: njegove stvari su stvari haba',
        personal: 'Tuđ kod: njegove stvari pripadaju samo njemu',
      },
    },
    keys: {
      title: 'Ključevi konektora {{connector}}',
      description:
        'Ključ se prikazuje jednom, kad se izda; hub čuva samo njegov heš.',
      aria: 'Ključevi konektora {{connector}}',
      empty: 'Još nema ključeva.',
      issuedOn: 'Izdat {{date}}',
      revokedOn: 'Opozvan {{date}}',
      active: 'Otvara hub',
      issue: 'Izdaj ključ za {{connector}}',
      freshSession:
        'Prijavi se ponovo da bi izdao ključ: za to treba skorašnja prijava.',
      created: {
        title: 'Kopiraj ključ sada',
        body: 'Prikazan je samo ovaj put. Stavi ga u konektor, pa zatvori ovo.',
        label: 'Ključ',
      },
      notify: { revoked: 'Opozvan' },
      revoke: {
        action: 'Opozovi',
        aria: 'Opozovi ključ konektora {{connector}}',
        confirm: {
          title: 'Opozvati ovaj ključ?',
          body: 'Više ništa ne otvara; konektor koji ga koristi staje dok ne dobije drugi.',
          action: 'Opozovi',
        },
      },
    },
    register: {
      title: 'Registruj konektor',
      id: {
        label: 'Ime',
        help: 'Ime pod kojim se konektor sam opisuje.',
        invalid: 'Mala slova, cifre, - i _, počinje slovom.',
        taken: 'Konektor tog imena već postoji.',
      },
      transport: 'Dostupan preko',
      url: {
        label: 'Adresa',
        help: 'Gde ga hub zove; nema je za onaj koji samo povlači.',
        invalid: 'Unesi adresu koja počinje sa http:// ili https://',
      },
      action: 'Registruj',
      notify: 'Registrovano',
    },
  },
} satisfies Messages<typeof en>;
