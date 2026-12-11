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
      'Predmeti koje pratiš: tvojih veza, grupa na koje si pretplaćen i oni koje ti je dodelio administrator. Tvoje AI aplikacije čitaju njih, one koje sakriješ i sve predmete koje smeš da čitaš.',
    descriptionEmpty:
      'Još nema šta da se čita. Poveži izvor ili se pretplati na grupu, i njeni predmeti će se pojaviti ovde.',
    aria: 'Tvoji predmeti',
    noSource: 'Još nema izvora',
    allHidden: 'Svi tvoji predmeti su sakriveni. Prikaži neki sa liste ispod.',
    noneOwn_one:
      'Još nemaš svoj predmet: dostupan je {{count}} predmet iz tvojih grupa. Uključi prekidač da ga vidiš.',
    noneOwn_few:
      'Još nemaš svoj predmet: dostupna su {{count}} predmeta iz tvojih grupa. Uključi prekidač da ih vidiš.',
    noneOwn_other:
      'Još nemaš svoj predmet: dostupno je {{count}} predmeta iz tvojih grupa. Uključi prekidač da ih vidiš.',
    loading: 'Učitavaju se tvoji predmeti',
    empty: {
      title: 'Još nema predmeta',
      body: 'Poveži izvor u Izvorima, i njegovi predmeti će se pojaviti ovde. Administrator ti može i dodeliti predmet.',
      action: 'Poveži izvor',
    },
    everything: {
      label: 'Prikaži sve dostupno',
      description_one: 'Još {{count}} predmet iz tvojih grupa',
      description_few: 'Još {{count}} predmeta iz tvojih grupa',
      description_other: 'Još {{count}} predmeta iz tvojih grupa',
    },
    runs: {
      title: 'Tvoji izvori',
    },
    firstRun: {
      title: 'Prvi put čitamo tvoj {{label}}',
      body: 'Tvoji predmeti će se pojaviti ovde za nekoliko minuta. Možeš da ostaviš ovu stranicu otvorenu.',
    },
  },
  hidden: {
    title: 'Sakriveni',
    description:
      'Predmeti koje ne držiš na listi iznad. I dalje ih čitaš, pretraga može da gleda u njih, a tvoje AI aplikacije ih čitaju kao i pre.',
    aria: 'Sakriveni predmeti',
  },
  hide: {
    action: 'Sakrij',
    aria: 'Sakrij {{name}} iz Mojih predmeta',
    show: 'Prikaži',
    showLong: 'Prikaži u Mojim predmetima',
    showAria: 'Prikaži {{name}} u Mojim predmetima',
    note: 'Nije u Mojim predmetima.',
    failed: 'Sakrivanje predmeta nije uspelo. Pokušaj ponovo.',
    showFailed: 'Prikazivanje predmeta nije uspelo. Pokušaj ponovo.',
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
      subscribed: 'preko grupe na koju si pretplaćen',
      group: 'preko jedne od tvojih grupa',
      other: 'dodelio ti je administrator',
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
