import type {ProjectJson} from '../types';

/**
 * Editable starter example matching the proposed domain in the group PDF
 * (maintenance prédictive de moteurs industriels par analyse des vibrations).
 * Safae can replace it at any time by importing project.json from Manal/Adil.
 */
export const DEFAULT_PROJECT: ProjectJson = {
  titre: 'Maintenance prédictive de moteurs industriels par analyse vibratoire',
  domaine: 'Maintenance prédictive / Traitement du signal industriel',
  objectif:
    'Détecter et anticiper les défauts de moteurs électriques industriels (roulements, déséquilibre, défauts électriques) à partir de signaux vibratoires, même avec peu de données de panne.',
  verrous: [
    {
      id: 'V1',
      texte_fr:
        'Détecter un défaut de roulement à partir de signaux vibratoires avec peu de données de panne étiquetées.',
      requete_en: '"bearing fault diagnosis" "few-shot" OR "limited data" vibration',
      mots_cles: ['bearing', 'vibration', 'few-shot', 'fault diagnosis', 'limited data'],
    },
    {
      id: 'V2',
      texte_fr:
        'Transférer un modèle de diagnostic vibratoire d’une machine ou d’un régime de vitesse vers un autre (domain adaptation).',
      requete_en: '"domain adaptation" "rotating machinery" fault diagnosis vibration',
      mots_cles: ['domain adaptation', 'transfer learning', 'rotating machinery', 'speed'],
    },
    {
      id: 'V3',
      texte_fr:
        'Extraire des indicateurs fiables en environnement industriel bruité et non stationnaire.',
      requete_en: '"vibration signal" denoising industrial motor fault diagnosis',
      mots_cles: ['noise', 'denoising', 'non-stationary', 'spectral', 'wavelet'],
    },
    {
      id: 'V4',
      texte_fr:
        'Estimer la durée de vie utile restante (RUL) d’un roulement ou moteur avant défaillance critique.',
      requete_en: '"remaining useful life" bearing degradation vibration prediction',
      mots_cles: ['RUL', 'remaining useful life', 'prognostics', 'degradation'],
    },
  ],
};

/**
 * Controlled off-topic queries so the collected corpus includes genuine
 * negative examples (note = 0), as required in the PDF ("dont des hors sujet").
 */
export const DEFAULT_OFF_TOPIC_QUERIES: string[] = [
  'sentiment analysis social media transformer',
  'crop yield prediction satellite imagery agriculture',
  'protein folding deep learning biology',
];

export const ANNOTATION_RULES = [
  {
    note: 2 as const,
    label: 'Direct',
    shortDesc: 'Traite directement le verrou technique',
    criteria:
      'Le résumé propose une méthode, un jeu d’essais ou des résultats répondant directement au problème posé par ce verrou (même domaine et même objectif).',
  },
  {
    note: 1 as const,
    label: 'Indirect',
    shortDesc: 'Utile mais indirect',
    criteria:
      'Méthode transférable, revue générale, ou même domaine industriel mais sans cibler précisément la contrainte du verrou (ex. diagnostic sans contrainte de peu de données).',
  },
  {
    note: 0 as const,
    label: 'Hors sujet',
    shortDesc: 'Non pertinent pour ce verrou',
    criteria:
      'Autre domaine scientifique, autre tâche ou absence de lien méthodologique exploitable pour justifier ce verrou technique.',
  },
];
