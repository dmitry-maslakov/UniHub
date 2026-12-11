import type en from '../en/courses';
import type { Messages } from '../../messages';

export default {
  schoolEmailHint: {
    title: 'Studiraš na: {{groups}}?',
    body: 'Potvrdi fakultetski imejl, adresu koja se završava na {{domains}}, da vidiš materijale svog fakulteta.',
    action: 'Dodaj ga na nalogu',
    dismiss: 'Sakrij ovaj savet',
  },
  list: {
    title: 'Moji predmeti',
    description:
      'Predmeti koje držiš ovde, a ispod njih oni koje držiš samo u pretrazi ili u pozadini. Gde god da držiš predmet, možeš da ga otvoriš, pretraga svuda ga pronalazi, a tvoje AI aplikacije ga čitaju.',
    descriptionEmpty:
      'Još nema šta da se čita. Poveži izvor, i njegovi predmeti će se pojaviti ovde.',
    aria: 'Tvoji predmeti',
    noSource: 'Još nema izvora',
    loading: 'Učitavaju se tvoji predmeti',
    empty: {
      title: 'Još nema predmeta',
      body: 'Poveži izvor u Izvorima, i njegovi predmeti će se pojaviti ovde. Administrator ti može i dodeliti predmet.',
      action: 'Poveži izvor',
    },
    noneMain: {
      title: 'Još ništa nije na Mojim predmetima',
      background_one:
        '{{count}} predmet koji čitaš je u pozadini, kao što su predmeti tvojih grupa na početku. Premesti ovde one koje pratiš.',
      background_few:
        '{{count}} predmeta koja čitaš su u pozadini, kao što su predmeti tvojih grupa na početku. Premesti ovde one koje pratiš.',
      background_other:
        '{{count}} predmeta koje čitaš je u pozadini, kao što su predmeti tvojih grupa na početku. Premesti ovde one koje pratiš.',
      search_one:
        '{{count}} predmet koji čitaš je samo u pretrazi. Premesti ovde one koje pratiš.',
      search_few:
        '{{count}} predmeta koja čitaš su samo u pretrazi. Premesti ovde one koje pratiš.',
      search_other:
        '{{count}} predmeta koje čitaš je samo u pretrazi. Premesti ovde one koje pratiš.',
      show: {
        background: 'Prikaži predmete u pozadini',
        search: 'Prikaži predmete samo u pretrazi',
      },
    },
    runs: {
      title: 'Tvoji izvori',
    },
    firstRun: {
      title: 'Prvi put čitamo tvoj {{label}}',
      body: 'Tvoji predmeti će se pojaviti ovde za nekoliko minuta. Možeš da ostaviš ovu stranicu otvorenu.',
    },
  },
  sections: {
    search: {
      title: 'Samo u pretrazi ({{n}})',
      description:
        'Nisu na listi iznad, ali ih pretraga obuhvata kao i predmete na Mojim predmetima.',
      aria: 'Predmeti samo u pretrazi',
    },
    background: {
      title: 'U pozadini ({{n}})',
      description:
        'Sklonjeni su: pretraga ih obuhvata samo kad tražiš svuda. I dalje možeš da ih otvoriš, a tvoje AI aplikacije ih čitaju.',
      aria: 'Predmeti u pozadini',
    },
  },
  mode: {
    title: 'Gde držiš predmet',
    action: 'Premesti',
    rowAria: 'Premesti {{name}} (sada: {{mode}})',
    pageAria: '{{mode}}: gde držiš {{name}}',
    default: 'Podrazumevano',
    reset: 'Vrati na podrazumevano: {{mode}}',
    failed: 'Premeštanje predmeta nije uspelo. Pokušaj ponovo.',
    main: {
      label: 'Na Mojim predmetima',
      hint: 'Na listi Mojih predmeta, i u pretrazi',
    },
    search: {
      label: 'Samo u pretrazi',
      hint: 'Nije na listi, ali se pretražuje',
    },
    background: {
      label: 'U pozadini',
      hint: 'Pretražuje se samo kad tražiš svuda',
    },
    moved: {
      main: 'Sada je na Mojim predmetima',
      search: 'Sada je samo u pretrazi',
      background: 'Sada je u pozadini',
      reset: 'Vraćen na podrazumevano',
    },
  },
  course: {
    head: 'Predmet',
    notFound: {
      title: 'Predmet nije pronađen',
      description: 'Možda je uklonjen ili nije tvoj.',
      back: 'Nazad na Moje predmete',
    },
    processing: {
      text_one: 'Još se obrađuje: spremno {{done}} od {{count}} fajla',
      text_few: 'Još se obrađuje: spremno {{done}} od {{count}} fajla',
      text_other: 'Još se obrađuje: spremno {{done}} od {{count}} fajlova',
      pictures_one:
        'Tekst je spreman; slike se obrađuju u pozadini: gotovo {{done}} od {{count}} fajla',
      pictures_few:
        'Tekst je spreman; slike se obrađuju u pozadini: gotovo {{done}} od {{count}} fajla',
      pictures_other:
        'Tekst je spreman; slike se obrađuju u pozadini: gotovo {{done}} od {{count}} fajlova',
    },
    tabs: {
      files: 'Fajlovi',
      filesCount: 'Fajlovi ({{count}})',
      posts: 'Objave',
    },
    search: {
      label: 'Pretraži ovaj predmet',
      placeholder: 'Pretraži njegove fajlove i objave',
    },
  },
  sources: {
    aria: 'Izvori',
    withYear: '{{name}} ({{year}})',
    via: {
      own: 'preko tvoje veze',
      group: 'preko jedne od tvojih grupa',
      granted: 'dodelio ti je administrator',
      admin: 'kao administrator',
    },
  },
  posts: {
    aria: 'Objave',
    loading: 'Učitavaju se objave',
    empty: {
      title: 'Još nema objava',
      body: 'Objave sa portala ovog predmeta pojavljuju se ovde kad ih UniHub pročita.',
    },
    more: 'Prikaži još objava',
  },
  files: {
    aria: 'Fajlovi po folderima',
    count_one: '{{count}} fajl',
    count_few: '{{count}} fajla',
    count_other: '{{count}} fajlova',
    capped: 'Prikazano je prvih 2.000. Pretraga nalazi i ostale.',
    folderCount_one: '{{count}} fajl',
    folderCount_few: '{{count}} fajla',
    folderCount_other: '{{count}} fajlova',
    loading: 'Učitavaju se fajlovi',
    empty: {
      title: 'Još nema fajlova',
      body: 'Fajlovi sa portala ovog predmeta pojavljuju se ovde kad ih UniHub pročita.',
    },
    view: {
      label: 'Prikaz fajlova',
      folders: 'Po folderima',
      newest: 'Najnovije',
    },
    newest: {
      aria: 'Fajlovi, najnoviji prvi',
    },
  },
} satisfies Messages<typeof en>;
