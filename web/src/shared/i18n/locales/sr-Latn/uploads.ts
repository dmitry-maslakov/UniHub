import type en from '../en/uploads';
import type { Messages } from '../../messages';

export default {
  title: 'Moji fajlovi',
  description:
    'Fajlovi koje sam otpremaš, u svojim folderima. Čitaš ih samo ti, i tvoje AI aplikacije preko tebe. Prikaži folder u predmetu da ti stoji uz taj predmet.',
  capped:
    'Nisu prikazani svi tvoji fajlovi: jedan predmet ih ima više od 2.000.',
  loading: 'Učitavanje tvojih fajlova',
  aria: {
    top: 'Tvoji folderi',
    contents: 'U folderu {{name}}',
  },
  crumbs: {
    aria: 'Gde se nalaziš',
    root: 'Moji fajlovi',
  },
  usage: {
    label: 'Zauzet prostor',
    bytes: '{{used}} od {{max}}',
    items_one: '{{count}} od {{max}} fajlova i foldera',
    items_few: '{{count}} od {{max}} fajlova i foldera',
    items_other: '{{count}} od {{max}} fajlova i foldera',
  },
  empty: {
    title: 'Još nema fajlova',
    body: 'Prevuci fajlove ispod i otići će u folder Moji fajlovi, ili prvo napravi svoj folder.',
  },
  emptyFolder: {
    title: 'Ovaj folder je prazan',
    body: 'Prevuci fajlove ispod da ih otpremiš ovde, ili napravi folder u njemu.',
  },
  gone: {
    title: 'Nema tog foldera',
    description: 'Možda je premešten ili obrisan.',
    back: 'Nazad na Moje fajlove',
  },
  folder: {
    count_one: '{{count}} fajl',
    count_few: '{{count}} fajla',
    count_other: '{{count}} fajlova',
    shownIn: 'Prikazan u predmetu {{course}}',
  },
  zone: {
    title: 'Prevuci fajlove ovde, ili ih izaberi',
    intoDefault: 'Idu u folder Moji fajlovi.',
    into: 'Idu u folder {{folder}}.',
  },
  upload: {
    aria: 'Otpremanja',
    hashing: 'Priprema · {{percent}}%',
    sending: 'Otpremanje · {{percent}}%',
    retry: 'Pokušaj ponovo',
    retryAria: 'Ponovo otpremi {{name}}',
    cancel: 'Otkaži',
    cancelAria: 'Otkaži otpremanje fajla {{name}}',
    dismiss: 'Skloni',
    dismissAria: 'Skloni {{name}}',
    done_one: 'Otpremljen je {{count}} fajl.',
    done_few: 'Otpremljena su {{count}} fajla.',
    done_other: 'Otpremljeno je {{count}} fajlova.',
  },
  newFolder: {
    action: 'Novi folder',
    title: 'Novi folder',
    titleIn: 'Novi folder u folderu {{folder}}',
    label: 'Ime',
    save: 'Napravi folder',
    done: 'Folder je napravljen.',
  },
  name: {
    required: 'Upiši ime',
  },
  actions: {
    aria: 'Radnje za {{name}}',
    rename: 'Preimenuj',
    move: 'Premesti',
    showIn: 'Prikaži u predmetu',
    takeOut: 'Ukloni iz predmeta {{course}}',
    delete: 'Obriši',
  },
  rename: {
    title: 'Preimenuj „{{name}}”',
    label: 'Ime',
    save: 'Preimenuj',
    done: 'Preimenovano.',
  },
  move: {
    title: 'Premesti „{{name}}”',
    label: 'Folder',
    placeholder: 'Izaberi folder',
    top: 'Najviši nivo',
    save: 'Premesti',
    done: 'Premešteno.',
    none: 'Nema drugog foldera u koji bi ovo išlo. Prvo napravi jedan.',
  },
  show: {
    title: 'Prikaži „{{name}}” u predmetu',
    description:
      'Prikazuje se u tom predmetu samo tebi, uz materijal predmeta, i ostaje u Mojim fajlovima.',
    label: 'Predmet',
    placeholder: 'Izaberi predmet',
    save: 'Prikaži u predmetu',
    done: 'Prikazano u predmetu {{course}}.',
    none: 'Nijedan tvoj predmet nije napravio administrator, pa nema predmeta u kom bi se prikazao.',
  },
  takeOut: {
    done: 'Uklonjeno iz predmeta {{course}}. Folder ostaje u Mojim fajlovima.',
  },
  remove: {
    folderTitle: 'Obrisati „{{name}}” sa svim što je u njemu?',
    fileTitle: 'Obrisati „{{name}}”?',
    folderBody:
      'Brišu se i fajlovi i folderi u njemu. Ovo ne može da se poništi.',
    fileBody: 'Ovo ne može da se poništi.',
    action: 'Obriši',
    done: 'Obrisano.',
  },
  leave: {
    title: 'Napustiti stranicu dok se fajlovi otpremaju?',
    body: 'Otpremanja koja još traju se otkazuju. Završeni fajlovi ostaju.',
    stay: 'Ostani',
    go: 'Napusti i otkaži',
  },
  course: {
    title: 'Moji fajlovi u ovom predmetu',
    description:
      'Tvoji folderi prikazani u ovom predmetu, samo tebi. Fajlovi koje ovde otpremiš idu u jedan od njih.',
    aria: 'Tvoji folderi u ovom predmetu',
    upload: 'Otpremi ovde',
    takeOut: 'Ukloni iz predmeta',
    takeOutAria: 'Ukloni {{name}} iz ovog predmeta',
    empty: 'Još nijedan. Otpremi ovde, ili prikaži folder iz Mojih fajlova.',
  },
  error: {
    tooLarge: 'Fajl je veći nego što UniHub prima.',
    quota:
      'Nema više mesta za njega. Obriši neke svoje fajlove, pa pokušaj ponovo.',
    tooManyUnfinished:
      'Previše tvojih otpremanja nije završeno. Sačekaj da se neka završe, pa pokušaj ponovo.',
    busy: 'Još se čuva druga tvoja izmena. Pokušaj ponovo za trenutak.',
    rateLimited:
      'Previše izmena za kratko vreme. Sačekaj minut, pa pokušaj ponovo.',
    noFolder: 'Tog foldera više nema. Osveži stranicu, pa pokušaj ponovo.',
    changed: 'Fajl se promenio dok se otpremao. Otpremi ga ponovo.',
    invalidName: 'Upiši ime od 1 do 255 znakova, bez / i \\.',
    tooDeep: 'Folderi idu najviše 32 nivoa duboko.',
    intoItself: 'Folder ne može u sebe ni u folder koji je u njemu.',
    notAFolder: 'Fajlove može da drži samo folder.',
    notReadable: 'Ne čitaš taj predmet.',
    unreadable:
      'Fajl ne može da se pročita. Možda je premešten ili promenjen; izaberi ga ponovo.',
    offline: 'Izgleda da nisi na mreži. Proveri vezu, pa pokušaj ponovo.',
    other: 'Nešto nije u redu. Pokušaj ponovo.',
  },
} satisfies Messages<typeof en>;
