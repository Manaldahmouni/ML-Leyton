import JSZip from 'jszip';
import type {
  AnnotationRow,
  KappaResult,
  ProjectJson,
  Publication,
  SplitSummary,
} from '../types';
import {
  serializeAnnotationsCsv,
  serializeMemberSheetCsv,
  serializePublicationsJsonl,
  serializeSplitCsv,
} from './corpusLogic';
import {generateSafaeDeliverables} from './pythonDeliverables';
import {TEAM_MEMBERS} from '../types';

export function downloadTextFile(
  filename: string,
  content: string,
  mimeType = 'text/plain;charset=utf-8',
  addBom = false,
): void {
  const payload = addBom ? `\uFEFF${content}` : content;
  const blob = new Blob([payload], {type: mimeType});
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/**
 * Generates and downloads a complete .zip bundle strictly matching
 * Safae's repository directories (src/retrieval, data/corpus_sources, data/annotations, docs/usage_ia.md).
 */
export async function downloadCompleteSafaePack(
  project: ProjectJson,
  publications: Publication[],
  annotations: AnnotationRow[],
  kappa: KappaResult,
  split: SplitSummary,
): Promise<void> {
  const zip = new JSZip();

  // Scripts & documentation strictly for Safae
  const deliverables = generateSafaeDeliverables(project, publications, kappa, split);
  for (const file of deliverables) {
    zip.file(file.path, file.content);
  }

  // Input contract copy for reproducibility
  zip.file('data/project.json', JSON.stringify(project, null, 2));

  // Corpus JSONL deliverables (exact 8 fields)
  if (publications.length > 0) {
    zip.file(
      'data/corpus_sources/publications.jsonl',
      serializePublicationsJsonl(publications, true),
    );
    zip.file(
      'data/corpus_sources/publications_30.jsonl',
      serializePublicationsJsonl(publications.slice(0, 30), true),
    );
    zip.file(
      'data/corpus_sources/corpus_enrichi.json',
      JSON.stringify(publications, null, 2),
    );
  }

  // Annotation deliverables & per-member Excel-friendly sheets
  if (annotations.length > 0) {
    zip.file(
      'data/annotations/annotations.csv',
      `\uFEFF${serializeAnnotationsCsv(annotations)}`,
    );

    const pubsById = new Map(publications.map((p) => [p.id, p]));
    const verrousById = new Map(project.verrous.map((v) => [v.id, v]));

    for (const member of TEAM_MEMBERS) {
      const mRows = annotations.filter((r) => r.annotateur === member);
      if (mRows.length > 0) {
        zip.file(
          `data/annotations/feuilles_membres/annotations_${member}.csv`,
          `\uFEFF${serializeMemberSheetCsv(mRows, pubsById, verrousById)}`,
        );
      }
    }

    // 60/20/20 split outputs
    zip.file(
      'data/annotations/annotations_train.csv',
      `\uFEFF${serializeSplitCsv(annotations, split, 'train')}`,
    );
    zip.file(
      'data/annotations/annotations_val.csv',
      `\uFEFF${serializeSplitCsv(annotations, split, 'val')}`,
    );
    zip.file(
      'data/annotations/annotations_test.csv',
      `\uFEFF${serializeSplitCsv(annotations, split, 'test')}`,
    );
    zip.file(
      'data/annotations/annotations_split.csv',
      `\uFEFF${serializeSplitCsv(annotations, split)}`,
    );
    zip.file('data/annotations/splits.json', JSON.stringify(split, null, 2));
  }

  // Kappa summary report
  zip.file('data/annotations/kappa_report.json', JSON.stringify(kappa, null, 2));

  const blob = await zip.generateAsync({type: 'blob'});
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `safae_collecte_donnees_sujet2_${new Date().toISOString().slice(0, 10)}.zip`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
