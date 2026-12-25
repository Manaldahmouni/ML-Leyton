import React, {useMemo, useState} from 'react';
import {AlertTriangle, CheckCircle2, Download, XCircle} from 'lucide-react';
import type {
  AnnotationRow,
  KappaResult,
  ProjectJson,
  Publication,
  QualityCheckItem,
} from '../types';
import {findNearDuplicates} from '../utils/corpusLogic';
import {downloadTextFile} from '../utils/download';

interface QualiteKappaViewProps {
  project: ProjectJson;
  publications: Publication[];
  annotations: AnnotationRow[];
  kappa: KappaResult;
  checks: QualityCheckItem[];
}

export function QualiteKappaView({
  project,
  publications,
  kappa,
  checks,
}: QualiteKappaViewProps) {
  const [selectedCell, setSelectedCell] = useState<[number, number] | null>(null);

  const pubsById = useMemo(
    () => new Map(publications.map((p) => [p.id, p])),
    [publications],
  );
  const verrousById = useMemo(
    () => new Map(project.verrous.map((v) => [v.id, v])),
    [project.verrous],
  );

  const nearDups = useMemo(
    () => findNearDuplicates(publications, 0.85),
    [publications],
  );

  const visibleDisagreements = useMemo(() => {
    if (!selectedCell) return kappa.disagreements;
    const [r, c] = selectedCell;
    return kappa.disagreements.filter(
      (d) =>
        (d.note_a === r && d.note_b === c) || (d.note_a === c && d.note_b === r),
    );
  }, [kappa.disagreements, selectedCell]);

  const exportDisagreementsCsv = () => {
    const header =
      'verrou_id,publication_id,annotateur_a,note_a,annotateur_b,note_b,ecart';
    const lines = kappa.disagreements.map((d) =>
      [
        d.verrou_id,
        d.publication_id,
        d.annotateur_a,
        d.note_a,
        d.annotateur_b,
        d.note_b,
        d.ecart,
      ].join(','),
    );
    downloadTextFile(
      'desaccords_kappa.csv',
      [header, ...lines].join('\n'),
      'text/csv;charset=utf-8',
      true,
    );
  };

  const passCount = checks.filter((c) => c.status === 'pass').length;
  const warnCount = checks.filter((c) => c.status === 'warn').length;
  const failCount = checks.filter((c) => c.status === 'fail').length;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Qualité des données et Cohen’s Kappa
          </h1>
          <p className="mt-1 text-sm text-slate-600 max-w-2xl">
            Mesure exacte de l’accord inter-annotateurs (formule identique à{' '}
            <span className="font-mono text-[13px]">
              sklearn.metrics.cohen_kappa_score
            </span>
            ) sur les paires double-annotées. Seuil requis : κ ≥ 0,60.
          </p>
        </div>
        <button
          type="button"
          onClick={() =>
            downloadTextFile(
              'kappa_report.json',
              JSON.stringify(kappa, null, 2),
              'application/json;charset=utf-8',
            )
          }
          className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="h-3.5 w-3.5" />
          Exporter rapport Kappa (.json)
        </button>
      </div>

      {/* Kappa metrics strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 border border-slate-200 bg-white rounded-lg divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
        <div className="p-4">
          <div className="text-xs text-slate-500">Cohen’s Kappa (non pondéré)</div>
          <div className="mt-1 flex items-baseline gap-2">
            <span
              className={`font-mono text-2xl font-semibold tabular-nums ${
                kappa.n_pairs === 0
                  ? 'text-slate-400'
                  : kappa.passes_threshold
                    ? 'text-emerald-700'
                    : 'text-red-700'
              }`}
            >
              {kappa.n_pairs === 0
                ? '—'
                : kappa.kappa.toFixed(3).replace('.', ',')}
            </span>
          </div>
          <div className="mt-1 text-xs text-slate-600">
            {kappa.label_interpretation}
          </div>
        </div>

        <div className="p-4">
          <div className="text-xs text-slate-500">Paires comparées</div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="font-mono text-2xl font-semibold text-slate-900 tabular-nums">
              {kappa.n_pairs}
            </span>
            <span className="text-xs text-slate-500">/ 50 ciblées</span>
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            {kappa.n_agreed} accord(s) · {kappa.disagreements.length} désaccord(s)
          </div>
        </div>

        <div className="p-4">
          <div className="text-xs text-slate-500">Accord observé / hasard</div>
          <div className="mt-1 font-mono text-xl font-semibold text-slate-900 tabular-nums">
            {kappa.n_pairs === 0
              ? '—'
              : `${(kappa.po * 100).toFixed(1).replace('.', ',')}% / ${(kappa.pe * 100).toFixed(1).replace('.', ',')}%`}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            p₀ (observé) · pₑ (aléatoire)
          </div>
        </div>

        <div className="p-4">
          <div className="text-xs text-slate-500">Kappa pondéré (ordinal)</div>
          <div className="mt-1 font-mono text-xl font-semibold text-slate-900 tabular-nums">
            {kappa.n_pairs === 0
              ? '—'
              : `${kappa.kappa_linear.toFixed(2).replace('.', ',')} · ${kappa.kappa_quadratic.toFixed(2).replace('.', ',')}`}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Linéaire · Quadratique (échelle 0/1/2)
          </div>
        </div>
      </div>

      {/* Warning banner if κ < 0.60 */}
      {kappa.n_pairs > 0 && !kappa.passes_threshold && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-5 py-3.5 text-xs text-amber-900">
          <span className="font-semibold">
            Action requise — κ inférieur à 0,60 :{' '}
          </span>
          conformément aux consignes, clarifiez la règle d’annotation avec Manal
          (frontière entre note 1 « indirect » et note 2 « direct ») sur la base
          des désaccords ci-dessous, puis ré-annotez les cas ambigus.
        </div>
      )}

      {/* Confusion matrix + Checklist 2-column split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* 3x3 Confusion matrix */}
        <section className="lg:col-span-5 rounded-lg border border-slate-200 bg-white">
          <div className="border-b border-slate-200 px-5 py-4 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Matrice de confusion (3×3)
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Lignes : Annotateur A · Colonnes : Annotateur B
              </p>
            </div>
            {selectedCell && (
              <button
                type="button"
                onClick={() => setSelectedCell(null)}
                className="text-xs font-medium text-[#1E3A8A] hover:underline cursor-pointer"
              >
                Tout afficher
              </button>
            )}
          </div>
          <div className="p-5">
            <table className="w-full border-collapse text-center text-xs">
              <thead>
                <tr className="text-slate-500">
                  <th className="p-2 text-left font-medium">A \ B</th>
                  <th className="p-2 font-mono font-medium">0</th>
                  <th className="p-2 font-mono font-medium">1</th>
                  <th className="p-2 font-mono font-medium">2</th>
                </tr>
              </thead>
              <tbody>
                {[0, 1, 2].map((r) => (
                  <tr key={r}>
                    <td className="p-2 text-left font-mono font-medium text-slate-700">
                      {r}
                    </td>
                    {[0, 1, 2].map((c) => {
                      const val = kappa.confusion[r][c];
                      const isDiag = r === c;
                      const isSelected =
                        selectedCell?.[0] === r && selectedCell?.[1] === c;
                      return (
                        <td key={c} className="p-1">
                          <button
                            type="button"
                            onClick={() =>
                              setSelectedCell(isSelected ? null : [r, c])
                            }
                            className={`w-full rounded-md py-3 font-mono text-sm font-semibold tabular-nums border transition-colors cursor-pointer ${
                              isSelected
                                ? 'border-[#1E3A8A] bg-[#1E3A8A] text-white'
                                : isDiag
                                  ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900 hover:bg-emerald-100/70'
                                  : val > 0
                                    ? 'border-amber-200 bg-amber-50/70 text-amber-900 hover:bg-amber-100/70'
                                    : 'border-slate-100 bg-slate-50/50 text-slate-400'
                            }`}
                          >
                            {val}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-3 text-[11px] text-slate-500">
              Cliquez sur une case hors diagonale pour filtrer les désaccords
              correspondants.
            </p>
          </div>
        </section>

        {/* Quality control checklist */}
        <section className="lg:col-span-7 rounded-lg border border-slate-200 bg-white">
          <div className="border-b border-slate-200 px-5 py-4 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Contrôle qualité automatisé
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                {passCount} validé(s) · {warnCount} en cours · {failCount} bloquant(s)
              </p>
            </div>
          </div>
          <ul className="divide-y divide-slate-100">
            {checks.map((item) => (
              <li
                key={item.id}
                className="flex items-start justify-between gap-4 px-5 py-3 text-xs"
              >
                <div className="flex items-start gap-2.5">
                  {item.status === 'pass' ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
                  ) : item.status === 'warn' ? (
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  ) : (
                    <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" />
                  )}
                  <div>
                    <div className="font-medium text-slate-900">{item.label}</div>
                    <div className="mt-0.5 text-slate-500">{item.detail}</div>
                  </div>
                </div>
                <span
                  className={`shrink-0 font-medium ${
                    item.status === 'pass'
                      ? 'text-emerald-700'
                      : item.status === 'warn'
                        ? 'text-amber-700'
                        : 'text-red-700'
                  }`}
                >
                  {item.status === 'pass'
                    ? 'Validé'
                    : item.status === 'warn'
                      ? 'À suivre'
                      : 'Bloquant'}
                </span>
              </li>
            ))}
          </ul>
        </section>
      </div>

      {/* Disagreements table */}
      <section className="rounded-lg border border-slate-200 bg-white">
        <div className="border-b border-slate-200 px-5 py-3.5 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Désaccords entre annotateurs
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
              {visibleDisagreements.length} paire(s) affichée(s)
            </p>
          </div>
          {kappa.disagreements.length > 0 && (
            <button
              type="button"
              onClick={exportDisagreementsCsv}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              Exporter désaccords CSV
            </button>
          )}
        </div>

        {visibleDisagreements.length === 0 ? (
          <div className="px-6 py-10 text-center text-xs text-slate-500">
            {kappa.n_pairs === 0
              ? 'Complétez au moins deux notes distinctes sur une même paire (verrou, publication) dans l’onglet Annotations pour calculer le Kappa.'
              : 'Aucun désaccord pour la sélection actuelle.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500">
                  <th className="py-2.5 pl-5 pr-3 font-medium">Verrou</th>
                  <th className="py-2.5 pr-3 font-medium">Publication</th>
                  <th className="py-2.5 pr-3 font-medium">Annotateur A</th>
                  <th className="py-2.5 pr-3 font-medium">Annotateur B</th>
                  <th className="py-2.5 pr-5 font-medium text-right">Écart</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleDisagreements.map((d) => {
                  const pub = pubsById.get(d.publication_id);
                  const verrou = verrousById.get(d.verrou_id);
                  return (
                    <tr key={d.pair_group_id}>
                      <td className="py-2.5 pl-5 pr-3 align-top font-mono text-slate-900 whitespace-nowrap">
                        {d.verrou_id}
                      </td>
                      <td className="py-2.5 pr-3 align-top max-w-md">
                        <div className="font-medium text-slate-900 line-clamp-1">
                          {pub?.titre || d.publication_id}
                        </div>
                        {verrou && (
                          <div className="mt-0.5 text-[11px] text-slate-500 line-clamp-1">
                            {verrou.texte_fr}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 pr-3 align-top whitespace-nowrap">
                        <span className="text-slate-700">{d.annotateur_a}</span>
                        <span className="ml-2 font-mono font-semibold text-slate-900">
                          {d.note_a}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3 align-top whitespace-nowrap">
                        <span className="text-slate-700">{d.annotateur_b}</span>
                        <span className="ml-2 font-mono font-semibold text-slate-900">
                          {d.note_b}
                        </span>
                      </td>
                      <td className="py-2.5 pr-5 align-top text-right font-mono tabular-nums font-semibold">
                        <span
                          className={
                            d.ecart >= 2 ? 'text-red-700' : 'text-amber-700'
                          }
                        >
                          {d.ecart}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Near-duplicate warning table */}
      {nearDups.length > 0 && (
        <section className="rounded-lg border border-amber-200 bg-white">
          <div className="border-b border-amber-100 bg-amber-50/50 px-5 py-3.5">
            <h2 className="text-sm font-semibold text-amber-900">
              Quasi-doublons de titres détectés ({nearDups.length})
            </h2>
            <p className="mt-0.5 text-xs text-amber-800">
              Ces paires dépassent 0,85 de similarité lexicale Jaccard (par ex.
              preprint arXiv + version revue). Vérifiez qu’elles ne se
              retrouvent pas dans deux ensembles différents (train / test).
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <tbody className="divide-y divide-slate-100">
                {nearDups.slice(0, 15).map((pair, idx) => (
                  <tr key={`${pair.id_a}-${pair.id_b}-${idx}`}>
                    <td className="py-2.5 pl-5 pr-3 align-top max-w-sm">
                      <div className="font-mono text-[11px] text-slate-500">
                        {pair.id_a}
                      </div>
                      <div className="text-slate-900 line-clamp-1">
                        {pair.titre_a}
                      </div>
                    </td>
                    <td className="py-2.5 pr-3 align-top max-w-sm">
                      <div className="font-mono text-[11px] text-slate-500">
                        {pair.id_b}
                      </div>
                      <div className="text-slate-900 line-clamp-1">
                        {pair.titre_b}
                      </div>
                    </td>
                    <td className="py-2.5 pr-5 align-top text-right font-mono tabular-nums font-semibold text-amber-700 whitespace-nowrap">
                      {(pair.similarity * 100).toFixed(1).replace('.', ',')} %
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
