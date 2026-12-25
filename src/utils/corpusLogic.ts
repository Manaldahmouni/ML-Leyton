import {
  TEAM_MEMBERS,
  type AnnotationNote,
  type AnnotationRow,
  type DeduplicationStats,
  type DisagreementItem,
  type KappaResult,
  type NearDuplicatePair,
  type ProjectJson,
  type Publication,
  type PublicationExchange,
  type QualityCheckItem,
  type SplitName,
  type SplitSummary,
  type TeamMember,
  type Verrou,
} from '../types';

export function todayISO(): string {
  return new Date().toISOString().slice(0, 10);
}

export function normalizeDoi(doi: string | null | undefined): string {
  if (!doi) return '';
  return doi
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\/(dx\.)?doi\.org\//, '')
    .replace(/^doi:\s*/, '')
    .trim();
}

export function normalizeTitle(title: string | null | undefined): string {
  if (!title) return '';
  return title
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function sanitizeExternalUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const u = new URL(trimmed);
    if (u.protocol === 'https:' || u.protocol === 'http:') {
      return u.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function safeDoiUrl(doi: string): string | null {
  const norm = normalizeDoi(doi);
  if (!norm || !norm.startsWith('10.')) return null;
  return sanitizeExternalUrl(`https://doi.org/${norm}`);
}

/**
 * Deduplicate publications strictly per Safae's brief:
 * 1) Drop entries without abstract
 * 2) Drop duplicates by normalized DOI
 * 3) Drop duplicates by normalized title
 */
export function deduplicatePublications(
  incoming: Publication[],
  existing: Publication[] = [],
): {kept: Publication[]; stats: DeduplicationStats} {
  const seenDois = new Set<string>();
  const seenTitles = new Set<string>();
  const kept: Publication[] = [];

  for (const pub of existing) {
    const d = normalizeDoi(pub.doi);
    const t = normalizeTitle(pub.titre);
    if (d) seenDois.add(d);
    if (t) seenTitles.add(t);
    kept.push(pub);
  }

  let droppedEmptyAbstract = 0;
  let droppedDoiDuplicate = 0;
  let droppedTitleDuplicate = 0;

  for (const raw of incoming) {
    const resume = (raw.resume || '').trim();
    const titre = (raw.titre || '').trim();
    if (!titre || resume.length < 20) {
      droppedEmptyAbstract += 1;
      continue;
    }

    const d = normalizeDoi(raw.doi);
    const t = normalizeTitle(titre);

    if (d && seenDois.has(d)) {
      droppedDoiDuplicate += 1;
      continue;
    }

    if (t && seenTitles.has(t)) {
      droppedTitleDuplicate += 1;
      continue;
    }

    if (d) seenDois.add(d);
    if (t) seenTitles.add(t);

    kept.push({
      ...raw,
      titre,
      resume,
      doi: d,
      auteurs: Array.isArray(raw.auteurs) ? raw.auteurs.filter(Boolean) : [],
      date_consultation: raw.date_consultation || todayISO(),
    });
  }

  return {
    kept,
    stats: {
      raw_total: incoming.length,
      dropped_empty_abstract: droppedEmptyAbstract,
      dropped_doi_duplicate: droppedDoiDuplicate,
      dropped_title_duplicate: droppedTitleDuplicate,
      kept_total: kept.length,
      timestamp: new Date().toISOString(),
    },
  };
}

/**
 * Token Jaccard similarity on normalized titles to flag quasi-duplicates
 * (avoiding train/test leakage on near-identical preprints vs journal versions).
 */
export function titleJaccardSimilarity(a: string, b: string): number {
  const tokensA = new Set(
    normalizeTitle(a)
      .split(' ')
      .filter((w) => w.length > 2),
  );
  const tokensB = new Set(
    normalizeTitle(b)
      .split(' ')
      .filter((w) => w.length > 2),
  );
  if (tokensA.size === 0 || tokensB.size === 0) return 0;
  let intersection = 0;
  for (const tok of tokensA) {
    if (tokensB.has(tok)) intersection += 1;
  }
  const union = tokensA.size + tokensB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

export function findNearDuplicates(
  publications: Publication[],
  threshold = 0.85,
): NearDuplicatePair[] {
  const pairs: NearDuplicatePair[] = [];
  for (let i = 0; i < publications.length; i += 1) {
    for (let j = i + 1; j < publications.length; j += 1) {
      const sim = titleJaccardSimilarity(
        publications[i].titre,
        publications[j].titre,
      );
      if (sim >= threshold) {
        pairs.push({
          id_a: publications[i].id,
          id_b: publications[j].id,
          titre_a: publications[i].titre,
          titre_b: publications[j].titre,
          similarity: Math.round(sim * 1000) / 1000,
        });
      }
    }
  }
  return pairs.sort((a, b) => b.similarity - a.similarity);
}

/**
 * Strict 8-field JSONL export matching Page 1 of the group PDF:
 * id, titre, resume, auteurs, annee, doi, url, date_consultation
 */
export function toStrictExchangeObject(pub: Publication): PublicationExchange {
  return {
    id: pub.id,
    titre: pub.titre,
    resume: pub.resume,
    auteurs: pub.auteurs,
    annee: pub.annee,
    doi: pub.doi,
    url: pub.url,
    date_consultation: pub.date_consultation,
  };
}

export function serializePublicationsJsonl(
  publications: Publication[],
  strict = true,
): string {
  return publications
    .map((p) => JSON.stringify(strict ? toStrictExchangeObject(p) : p))
    .join('\n');
}

export function parsePublicationsJsonl(text: string): {
  publications: Publication[];
  errors: string[];
} {
  const lines = text.split(/\r?\n/);
  const publications: Publication[] = [];
  const errors: string[] = [];

  lines.forEach((rawLine, idx) => {
    const line = rawLine.trim();
    if (!line) return;
    try {
      const obj = JSON.parse(line) as Record<string, unknown>;
      const id = String(obj.id || `imp:${idx + 1}`).trim();
      const titre = String(obj.titre || obj.title || '').trim();
      const resume = String(obj.resume || obj.abstract || '').trim();
      const auteursRaw = obj.auteurs ?? obj.authors ?? [];
      const auteurs = Array.isArray(auteursRaw)
        ? auteursRaw.map((a) => String(a).trim()).filter(Boolean)
        : String(auteursRaw)
            .split(';')
            .map((a) => a.trim())
            .filter(Boolean);
      const anneeVal = obj.annee ?? obj.year;
      const annee =
        typeof anneeVal === 'number' && Number.isFinite(anneeVal)
          ? anneeVal
          : typeof anneeVal === 'string' && /^\d{4}$/.test(anneeVal.trim())
            ? Number(anneeVal.trim())
            : null;
      const doi = normalizeDoi(String(obj.doi || ''));
      const url = String(obj.url || '').trim();
      const dateConsultation = String(
        obj.date_consultation || todayISO(),
      ).trim();

      if (!titre) {
        errors.push(`Ligne ${idx + 1} : titre manquant.`);
        return;
      }

      const sourceRaw = String(obj.source || 'import');
      const source =
        sourceRaw === 'arxiv' ||
        sourceRaw === 'openalex' ||
        sourceRaw === 'semantic_scholar'
          ? sourceRaw
          : 'import';

      publications.push({
        id,
        titre,
        resume,
        auteurs,
        annee,
        doi,
        url,
        date_consultation: dateConsultation,
        source,
        revue: String(obj.revue || ''),
        type: String(obj.type || 'article'),
        requete: String(obj.requete || ''),
        verrou_suggere: String(obj.verrou_suggere || ''),
        hors_sujet_query: Boolean(obj.hors_sujet_query),
      });
    } catch {
      errors.push(`Ligne ${idx + 1} : JSON invalide.`);
    }
  });

  return {publications, errors};
}

/**
 * RFC-4180 CSV helpers (safe escaping & parsing of quoted values).
 */
export function escapeCsvCell(value: unknown): string {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\n\r;]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function serializeAnnotationsCsv(rows: AnnotationRow[]): string {
  const header = 'verrou_id,publication_id,note,annotateur';
  const lines = rows.map((r) =>
    [
      escapeCsvCell(r.verrou_id),
      escapeCsvCell(r.publication_id),
      escapeCsvCell(r.note === null ? '' : r.note),
      escapeCsvCell(r.annotateur),
    ].join(','),
  );
  return [header, ...lines].join('\n');
}

export function serializeMemberSheetCsv(
  rows: AnnotationRow[],
  publicationsById: Map<string, Publication>,
  verrousById: Map<string, Verrou>,
): string {
  const header =
    'verrou_id,verrou_texte_fr,publication_id,titre,resume,annee,doi,url,note,annotateur,double_annotation,consigne';
  const lines = rows.map((r) => {
    const p = publicationsById.get(r.publication_id);
    const v = verrousById.get(r.verrou_id);
    return [
      escapeCsvCell(r.verrou_id),
      escapeCsvCell(v?.texte_fr || ''),
      escapeCsvCell(r.publication_id),
      escapeCsvCell(p?.titre || ''),
      escapeCsvCell(p?.resume || ''),
      escapeCsvCell(p?.annee ?? ''),
      escapeCsvCell(p?.doi || ''),
      escapeCsvCell(p?.url || ''),
      escapeCsvCell(r.note === null ? '' : r.note),
      escapeCsvCell(r.annotateur),
      escapeCsvCell(r.is_double ? 'oui' : 'non'),
      escapeCsvCell('2=direct | 1=indirect | 0=hors sujet'),
    ].join(',');
  });
  return [header, ...lines].join('\n');
}

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  // Detect semicolon vs comma from first line if not inside quotes
  const firstLine = text.split(/\r?\n/)[0] || '';
  const commaCount = (firstLine.match(/,/g) || []).length;
  const semiCount = (firstLine.match(/;/g) || []).length;
  const delim = semiCount > commaCount ? ';' : ',';

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delim) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && next === '\n') i += 1;
      row.push(cell);
      if (row.some((c) => c.trim() !== '')) {
        rows.push(row);
      }
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    if (row.some((c) => c.trim() !== '')) {
      rows.push(row);
    }
  }
  return rows;
}

/**
 * Deterministic PRNG (Mulberry32) so Safae's distribution and 60/20/20 split
 * are 100% reproducible given the same seed.
 */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function seededShuffle<T>(arr: T[], seed: number): T[] {
  const copy = [...arr];
  const rand = mulberry32(seed);
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * Build annotation sheet matching Safae's brief:
 * - Every publication associated with at least one verrou
 * - Balanced ~40 base rows per team member (Manal, Safae, Mohamed, Adil, Mouad)
 * - 50 rows double-annotated by a second distinct member for Cohen's Kappa
 */
export function buildAnnotationPlan(
  publications: Publication[],
  verrous: Verrou[],
  options?: {
    doubleCount?: number;
    seed?: number;
    members?: readonly TeamMember[];
  },
): AnnotationRow[] {
  if (publications.length === 0 || verrous.length === 0) return [];
  const members = options?.members?.length ? options.members : TEAM_MEMBERS;
  const seed = options?.seed ?? 42;
  const validVerrouIds = new Set(verrous.map((v) => v.id));

  const shuffledPubs = seededShuffle(publications, seed);

  // Assign each publication to at least one verrou (preferring its suggested verrou)
  const basePairs = shuffledPubs.map((pub, idx) => {
    const verrouId =
      pub.verrou_suggere && validVerrouIds.has(pub.verrou_suggere)
        ? pub.verrou_suggere
        : verrous[idx % verrous.length].id;
    const annotateur = members[idx % members.length];
    const rowId = `ann_${idx + 1}_a`;
    const pairGroupId = `pair_${verrouId}_${pub.id}`;

    return {
      row_id: rowId,
      verrou_id: verrouId,
      publication_id: pub.id,
      note: null as AnnotationNote | null,
      annotateur,
      is_double: false,
      pair_group_id: pairGroupId,
    };
  });

  // Designate up to 50 rows (or total if fewer than 50) for double annotation
  const targetDouble = Math.min(options?.doubleCount ?? 50, basePairs.length);
  const doubleRows: AnnotationRow[] = [];

  for (let i = 0; i < targetDouble; i += 1) {
    const first = basePairs[i];
    first.is_double = true;
    const firstMemberIdx = members.indexOf(first.annotateur as TeamMember);
    const secondMember =
      members[(firstMemberIdx >= 0 ? firstMemberIdx + 1 : 1) % members.length];

    doubleRows.push({
      row_id: `ann_${i + 1}_b`,
      verrou_id: first.verrou_id,
      publication_id: first.publication_id,
      note: null,
      annotateur: secondMember,
      is_double: true,
      pair_group_id: first.pair_group_id,
    });
  }

  return [...basePairs, ...doubleRows];
}

/**
 * Exact Cohen's Kappa matching sklearn.metrics.cohen_kappa_score
 * Supports unweighted, linear weighted, and quadratic weighted diagnostics.
 */
export function computeCohenKappa(rows: AnnotationRow[]): KappaResult {
  const byPair = new Map<string, AnnotationRow[]>();
  for (const r of rows) {
    if (r.note === null || r.note === undefined) continue;
    const key = r.pair_group_id || `pair_${r.verrou_id}_${r.publication_id}`;
    const list = byPair.get(key) || [];
    list.push(r);
    byPair.set(key, list);
  }

  const confusion = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  const disagreements: DisagreementItem[] = [];
  let nPairs = 0;
  let nAgreed = 0;

  for (const [pairKey, pairRows] of byPair.entries()) {
    // Require at least two distinct annotators with valid notes 0/1/2
    const distinct: AnnotationRow[] = [];
    const seenAnnot = new Set<string>();
    for (const r of pairRows) {
      const aName = (r.annotateur || '').trim().toLowerCase();
      if (!aName || seenAnnot.has(aName)) continue;
      if (r.note === 0 || r.note === 1 || r.note === 2) {
        seenAnnot.add(aName);
        distinct.push(r);
      }
      if (distinct.length === 2) break;
    }
    if (distinct.length < 2) continue;

    // Sort deterministically by annotator name
    const [a, b] = distinct.sort((x, y) =>
      x.annotateur.localeCompare(y.annotateur),
    );
    const na = a.note as AnnotationNote;
    const nb = b.note as AnnotationNote;
    confusion[na][nb] += 1;
    nPairs += 1;
    if (na === nb) {
      nAgreed += 1;
    } else {
      disagreements.push({
        pair_group_id: pairKey,
        verrou_id: a.verrou_id,
        publication_id: a.publication_id,
        annotateur_a: a.annotateur,
        note_a: na,
        annotateur_b: b.annotateur,
        note_b: nb,
        ecart: Math.abs(na - nb),
      });
    }
  }

  if (nPairs === 0) {
    return {
      n_pairs: 0,
      n_agreed: 0,
      po: 0,
      pe: 0,
      kappa: 0,
      kappa_linear: 0,
      kappa_quadratic: 0,
      confusion,
      disagreements: [],
      passes_threshold: false,
      label_interpretation: 'Aucune paire double-annotée complète',
    };
  }

  const rowSums = [0, 1, 2].map((i) => confusion[i][0] + confusion[i][1] + confusion[i][2]);
  const colSums = [0, 1, 2].map((j) => confusion[0][j] + confusion[1][j] + confusion[2][j]);

  const po = nAgreed / nPairs;
  const pe =
    (rowSums[0] * colSums[0] + rowSums[1] * colSums[1] + rowSums[2] * colSums[2]) /
    (nPairs * nPairs);

  const kappa = pe === 1 ? (po === 1 ? 1 : 0) : (po - pe) / (1 - pe);

  // Linear & Quadratic weighted Kappa
  let obsLin = 0;
  let expLin = 0;
  let obsQuad = 0;
  let expQuad = 0;
  for (let i = 0; i < 3; i += 1) {
    for (let j = 0; j < 3; j += 1) {
      const wLin = Math.abs(i - j) / 2;
      const wQuad = Math.pow(i - j, 2) / 4;
      const e = (rowSums[i] * colSums[j]) / (nPairs * nPairs);
      const o = confusion[i][j] / nPairs;
      obsLin += wLin * o;
      expLin += wLin * e;
      obsQuad += wQuad * o;
      expQuad += wQuad * e;
    }
  }
  const kappaLinear = expLin === 0 ? 1 : 1 - obsLin / expLin;
  const kappaQuadratic = expQuad === 0 ? 1 : 1 - obsQuad / expQuad;

  let interpretation = 'Accord faible (< 0,20) — revoir la règle';
  if (kappa >= 0.81) interpretation = 'Accord presque parfait (≥ 0,81)';
  else if (kappa >= 0.6) interpretation = 'Accord substantiel (≥ 0,60) — seuil validé';
  else if (kappa >= 0.4) interpretation = 'Accord modéré (0,40–0,59) — clarifier la règle';
  else if (kappa >= 0.2) interpretation = 'Accord passable (0,20–0,39) — clarifier la règle';

  return {
    n_pairs: nPairs,
    n_agreed: nAgreed,
    po: Math.round(po * 1000) / 1000,
    pe: Math.round(pe * 1000) / 1000,
    kappa: Math.round(kappa * 1000) / 1000,
    kappa_linear: Math.round(kappaLinear * 1000) / 1000,
    kappa_quadratic: Math.round(kappaQuadratic * 1000) / 1000,
    confusion,
    disagreements: disagreements.sort((a, b) => b.ecart - a.ecart),
    passes_threshold: kappa >= 0.6,
    label_interpretation: interpretation,
  };
}

/**
 * Deterministic 60/20/20 group split strictly by publication_id
 * (a publication NEVER appears in two splits).
 */
export function buildPublicationSplit(
  publications: Publication[],
  annotations: AnnotationRow[],
  options?: {seed?: number; stratified?: boolean},
): SplitSummary {
  const seed = options?.seed ?? 42;
  const stratified = options?.stratified ?? true;

  // Map each publication to its dominant label (max note among annotated rows, or -1 if unannotated)
  const dominantLabel = new Map<string, number>();
  for (const r of annotations) {
    if (r.note === null || r.note === undefined) continue;
    const prev = dominantLabel.get(r.publication_id);
    if (prev === undefined || r.note > prev) {
      dominantLabel.set(r.publication_id, r.note);
    }
  }

  const pubIds = Array.from(new Set(publications.map((p) => p.id)));
  const publicationToSplit: Record<string, SplitName> = {};

  if (stratified && dominantLabel.size > 0) {
    // Group by dominant label (0, 1, 2, or -1) then split each group 60/20/20
    const buckets = new Map<number, string[]>();
    for (const id of pubIds) {
      const lbl = dominantLabel.has(id) ? (dominantLabel.get(id) as number) : -1;
      const list = buckets.get(lbl) || [];
      list.push(id);
      buckets.set(lbl, list);
    }
    let bucketOffset = 0;
    for (const [, ids] of Array.from(buckets.entries()).sort((a, b) => a[0] - b[0])) {
      const shuffled = seededShuffle(ids, seed + bucketOffset * 17);
      bucketOffset += 1;
      const n = shuffled.length;
      const nTest = n >= 3 ? Math.max(1, Math.round(n * 0.2)) : 0;
      const nVal = n >= 2 ? Math.max(1, Math.round(n * 0.2)) : 0;
      const nTrain = Math.max(0, n - nVal - nTest);
      shuffled.forEach((id, idx) => {
        if (idx < nTrain) publicationToSplit[id] = 'train';
        else if (idx < nTrain + nVal) publicationToSplit[id] = 'val';
        else publicationToSplit[id] = 'test';
      });
    }
  } else {
    const shuffled = seededShuffle(pubIds, seed);
    const n = shuffled.length;
    const nTrain = Math.round(n * 0.6);
    const nVal = Math.round(n * 0.2);
    shuffled.forEach((id, idx) => {
      if (idx < nTrain) publicationToSplit[id] = 'train';
      else if (idx < nTrain + nVal) publicationToSplit[id] = 'val';
      else publicationToSplit[id] = 'test';
    });
  }

  // Deduplicate annotation rows to one record per (verrou_id, publication_id) using latest non-null or first note
  const counts = {
    train: {publications: 0, rows: 0, notes: {0: 0, 1: 0, 2: 0} as Record<0 | 1 | 2, number>},
    val: {publications: 0, rows: 0, notes: {0: 0, 1: 0, 2: 0} as Record<0 | 1 | 2, number>},
    test: {publications: 0, rows: 0, notes: {0: 0, 1: 0, 2: 0} as Record<0 | 1 | 2, number>},
  };

  for (const id of pubIds) {
    const s = publicationToSplit[id] || 'train';
    counts[s].publications += 1;
  }

  const perVerrouMap = new Map<string, {train: number; val: number; test: number}>();
  const seenPairsBySplit = new Map<string, Set<string>>();

  for (const r of annotations) {
    const s = publicationToSplit[r.publication_id];
    if (!s) continue;
    counts[s].rows += 1;
    if (r.note === 0 || r.note === 1 || r.note === 2) {
      counts[s].notes[r.note] += 1;
    }
    if (!perVerrouMap.has(r.verrou_id)) {
      perVerrouMap.set(r.verrou_id, {train: 0, val: 0, test: 0});
    }
    const pairKey = `${r.verrou_id}::${r.publication_id}`;
    if (!seenPairsBySplit.has(s)) seenPairsBySplit.set(s, new Set());
    if (!seenPairsBySplit.get(s)!.has(pairKey)) {
      seenPairsBySplit.get(s)!.add(pairKey);
      perVerrouMap.get(r.verrou_id)![s] += 1;
    }
  }

  // Zero-leakage audit across publication_id, DOI, normalized title, and near-duplicates
  const idSplits = new Map<string, Set<SplitName>>();
  const doiSplits = new Map<string, Set<SplitName>>();
  const titleSplits = new Map<string, Set<SplitName>>();
  for (const p of publications) {
    const s = publicationToSplit[p.id];
    if (!s) continue;
    if (!idSplits.has(p.id)) idSplits.set(p.id, new Set());
    idSplits.get(p.id)!.add(s);
    const d = normalizeDoi(p.doi);
    if (d) {
      if (!doiSplits.has(d)) doiSplits.set(d, new Set());
      doiSplits.get(d)!.add(s);
    }
    const t = normalizeTitle(p.titre);
    if (t) {
      if (!titleSplits.has(t)) titleSplits.set(t, new Set());
      titleSplits.get(t)!.add(s);
    }
  }

  const overlappingIds = Array.from(idSplits.entries())
    .filter(([, ss]) => ss.size > 1)
    .map(([k]) => k);
  const overlappingDois = Array.from(doiSplits.entries())
    .filter(([, ss]) => ss.size > 1)
    .map(([k]) => k);
  const overlappingTitles = Array.from(titleSplits.entries())
    .filter(([, ss]) => ss.size > 1)
    .map(([k]) => k);

  const nearDups = findNearDuplicates(publications, 0.85);
  const nearDuplicateCrossSplit = nearDups
    .filter(
      (pair) =>
        publicationToSplit[pair.id_a] &&
        publicationToSplit[pair.id_b] &&
        publicationToSplit[pair.id_a] !== publicationToSplit[pair.id_b],
    )
    .map((pair) => ({
      id_a: pair.id_a,
      split_a: publicationToSplit[pair.id_a],
      id_b: pair.id_b,
      split_b: publicationToSplit[pair.id_b],
      similarity: pair.similarity,
    }));

  const isClean =
    overlappingIds.length === 0 &&
    overlappingDois.length === 0 &&
    overlappingTitles.length === 0 &&
    nearDuplicateCrossSplit.length === 0;

  return {
    seed,
    stratified,
    ratios: {train: 0.6, val: 0.2, test: 0.2},
    publication_to_split: publicationToSplit,
    counts_by_split: counts,
    per_verrou: Array.from(perVerrouMap.entries())
      .map(([verrou_id, c]) => ({verrou_id, ...c}))
      .sort((a, b) => a.verrou_id.localeCompare(b.verrou_id)),
    leakage: {
      overlapping_publication_ids: overlappingIds,
      overlapping_dois: overlappingDois,
      overlapping_titles: overlappingTitles,
      near_duplicate_cross_split: nearDuplicateCrossSplit,
      is_clean: isClean,
    },
  };
}

export function serializeSplitCsv(
  annotations: AnnotationRow[],
  split: SplitSummary,
  subset?: SplitName,
): string {
  const header = 'verrou_id,publication_id,note,annotateur,split';
  const filtered = annotations.filter((r) => {
    const s = split.publication_to_split[r.publication_id];
    if (!s) return false;
    return subset ? s === subset : true;
  });
  const lines = filtered.map((r) =>
    [
      escapeCsvCell(r.verrou_id),
      escapeCsvCell(r.publication_id),
      escapeCsvCell(r.note === null ? '' : r.note),
      escapeCsvCell(r.annotateur),
      escapeCsvCell(split.publication_to_split[r.publication_id]),
    ].join(','),
  );
  return [header, ...lines].join('\n');
}

/**
 * Full checklist / quality control audit mapped strictly to Safae's PDF acceptance criteria.
 */
export function runQualityChecks(
  project: ProjectJson,
  publications: Publication[],
  annotations: AnnotationRow[],
  kappa: KappaResult,
  split: SplitSummary,
): QualityCheckItem[] {
  const emptyAbstracts = publications.filter((p) => !p.resume || p.resume.trim().length < 20).length;
  const missingFields = publications.filter(
    (p) => !p.id || !p.titre || !p.resume || !p.url || !p.date_consultation,
  ).length;

  const doiSet = new Set<string>();
  let doiDupCount = 0;
  const titleSet = new Set<string>();
  let titleDupCount = 0;
  for (const p of publications) {
    const d = normalizeDoi(p.doi);
    if (d) {
      if (doiSet.has(d)) doiDupCount += 1;
      else doiSet.add(d);
    }
    const t = normalizeTitle(p.titre);
    if (t) {
      if (titleSet.has(t)) titleDupCount += 1;
      else titleSet.add(t);
    }
  }

  const annotatedPubIds = new Set(annotations.map((r) => r.publication_id));
  const unmappedPubs = publications.filter((p) => !annotatedPubIds.has(p.id)).length;
  const annotatedCount = annotations.filter((r) => r.note !== null).length;
  const nearDups = findNearDuplicates(publications, 0.85);
  const offTopicCount = publications.filter((p) => p.hors_sujet_query).length;

  const hasValidProject =
    project.verrous.length >= 1 &&
    project.verrous.every((v) => v.id.trim() && v.requete_en.trim());

  return [
    {
      id: 'project_input',
      label: 'Entrée project.json valide (verrous + requêtes anglaises)',
      status: hasValidProject ? 'pass' : 'fail',
      detail: `${project.verrous.length} verrou(s) configuré(s)`,
      count: project.verrous.length,
    },
    {
      id: 'milestone_30',
      label: 'Jalon 29 déc. : ≥ 30 publications uniques collectées',
      status: publications.length >= 30 ? 'pass' : publications.length > 0 ? 'warn' : 'fail',
      detail: `${publications.length} / 30 minimum`,
      count: publications.length,
    },
    {
      id: 'target_200',
      label: 'Corpus cible : ~200 publications (avec hors sujet)',
      status:
        publications.length >= 180
          ? 'pass'
          : publications.length >= 30
            ? 'warn'
            : 'fail',
      detail: `${publications.length} / 200 ciblées · ${offTopicCount} issue(s) de requêtes hors sujet`,
      count: publications.length,
    },
    {
      id: 'no_empty_abstract',
      label: 'Zéro publication sans résumé',
      status: emptyAbstracts === 0 ? 'pass' : 'fail',
      detail:
        emptyAbstracts === 0
          ? 'Tous les résumés sont renseignés'
          : `${emptyAbstracts} entrée(s) à retirer`,
      count: emptyAbstracts,
    },
    {
      id: 'mandatory_fields',
      label: 'Champs obligatoires publications.jsonl complets (8 clés)',
      status:
        publications.length === 0
          ? 'warn'
          : missingFields === 0
            ? 'pass'
            : 'warn',
      detail:
        missingFields === 0
          ? 'id, titre, resume, auteurs, annee, doi, url, date_consultation présents'
          : `${missingFields} entrée(s) avec champ manquant`,
      count: missingFields,
    },
    {
      id: 'no_duplicates',
      label: 'Zéro doublon exact (DOI et titre normalisé)',
      status: doiDupCount === 0 && titleDupCount === 0 ? 'pass' : 'fail',
      detail: `${doiDupCount} doublon(s) DOI · ${titleDupCount} doublon(s) titre`,
      count: doiDupCount + titleDupCount,
    },
    {
      id: 'near_duplicates',
      label: 'Contrôle quasi-doublons (similarité titre Jaccard ≥ 0,85)',
      status: nearDups.length === 0 ? 'pass' : 'warn',
      detail:
        nearDups.length === 0
          ? 'Aucun quasi-doublon détecté'
          : `${nearDups.length} paire(s) proche(s) à vérifier`,
      count: nearDups.length,
    },
    {
      id: 'coverage',
      label: 'Chaque publication associée à au moins un verrou',
      status:
        publications.length === 0
          ? 'warn'
          : unmappedPubs === 0
            ? 'pass'
            : 'warn',
      detail:
        unmappedPubs === 0
          ? 'Couverture 100 %'
          : `${unmappedPubs} publication(s) non affectée(s)`,
      count: unmappedPubs,
    },
    {
      id: 'annotations_done',
      label: 'Annotations renseignées (jalon complet avant le 8 janv.)',
      status:
        annotations.length === 0
          ? 'fail'
          : annotatedCount === annotations.length
            ? 'pass'
            : 'warn',
      detail: `${annotatedCount} / ${annotations.length} ligne(s) notée(s)`,
      count: annotatedCount,
    },
    {
      id: 'kappa_50',
      label: 'Double annotation : 50 paires et κ ≥ 0,60',
      status:
        kappa.n_pairs >= 50 && kappa.passes_threshold
          ? 'pass'
          : kappa.n_pairs > 0 && !kappa.passes_threshold
            ? 'fail'
            : 'warn',
      detail:
        kappa.n_pairs === 0
          ? 'En attente de paires annotées par 2 personnes'
          : `${kappa.n_pairs} paire(s) · κ = ${kappa.kappa.toFixed(3).replace('.', ',')} (${kappa.passes_threshold ? 'validé' : 'règle à clarifier'})`,
      count: kappa.n_pairs,
    },
    {
      id: 'split_clean',
      label: 'Découpage 60/20/20 par publication sans fuite',
      status:
        publications.length === 0
          ? 'warn'
          : split.leakage.is_clean
            ? 'pass'
            : 'fail',
      detail: split.leakage.is_clean
        ? `0 fuite (ID / DOI / titre) · Train ${split.counts_by_split.train.publications} / Val ${split.counts_by_split.val.publications} / Test ${split.counts_by_split.test.publications}`
        : `${split.leakage.overlapping_publication_ids.length} ID · ${split.leakage.overlapping_dois.length} DOI · ${split.leakage.near_duplicate_cross_split.length} quasi-doublon(s) inter-ensembles`,
    },
  ];
}
