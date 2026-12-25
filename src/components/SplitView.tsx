import React from 'react';
import {AlertTriangle, CheckCircle2, Download} from 'lucide-react';
import type {AnnotationRow, SplitSummary} from '../types';
import {serializeSplitCsv} from '../utils/corpusLogic';
import {downloadTextFile} from '../utils/download';

interface SplitViewProps {
  annotations: AnnotationRow[];
  split: SplitSummary;
  seed: number;
  onChangeSeed: (seed: number) => void;
  stratified: boolean;
  onChangeStratified: (stratified: boolean) => void;
}

export function SplitView({
  annotations,
  split,
  seed,
  onChangeSeed,
  stratified,
  onChangeStratified,
}: SplitViewProps) {
  const totalPubs =
    split.counts_by_split.train.publications +
    split.counts_by_split.val.publications +
    split.counts_by_split.test.publications;

  const pct = (n: number) =>
    totalPubs > 0 ? `${((n / totalPubs) * 100).toFixed(1).replace('.', ',')} %` : '—';

  const isClean = split.leakage.is_clean;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Découpage 60 / 20 / 20 sans fuite
          </h1>
          <p className="mt-1 text-sm text-slate-600 max-w-2xl">
            Séparation déterministe <span className="font-semibold">par publication</span>{' '}
            (<span className="font-mono text-[13px]">publication_id</span>) :
            une même publication ne peut jamais apparaître dans deux ensembles
            (Train, Validation, Test).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() =>
              downloadTextFile(
                'splits.json',
                JSON.stringify(split, null, 2),
                'application/json;charset=utf-8',
              )
            }
            disabled={totalPubs === 0}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            Exporter splits.json
          </button>
          <button
            type="button"
            onClick={() =>
              downloadTextFile(
                'annotations_split.csv',
                serializeSplitCsv(annotations, split),
                'text/csv;charset=utf-8',
                true,
              )
            }
            disabled={annotations.length === 0}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#1E3A8A] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#1E40AF] disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            Exporter annotations_split.csv
          </button>
        </div>
      </div>

      {/* Controls */}
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-200 bg-white px-5 py-4">
        <div className="flex flex-wrap items-center gap-6">
          <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700">
            <span>Graine reproductible (seed) :</span>
            <input
              type="number"
              value={seed}
              onChange={(e) => onChangeSeed(Number(e.target.value) || 0)}
              className="w-24 rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs tabular-nums text-slate-900 focus:border-[#1E3A8A] focus:outline-none"
            />
          </label>

          <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={stratified}
              onChange={(e) => onChangeStratified(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-slate-300 text-[#1E3A8A]"
            />
            <span>Stratifier par note dominante (0 / 1 / 2)</span>
          </label>
        </div>

        <div className="flex items-center gap-2 text-xs font-medium">
          {isClean ? (
            <span className="inline-flex items-center gap-1.5 text-emerald-700">
              <CheckCircle2 className="h-4 w-4" />
              Vérification anti-fuite validée (0 chevauchement)
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-red-700">
              <AlertTriangle className="h-4 w-4" />
              Alerte de fuite ou quasi-doublon inter-ensembles
            </span>
          )}
        </div>
      </section>

      {/* Split distribution cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 border border-slate-200 bg-white rounded-lg divide-y md:divide-y-0 md:divide-x divide-slate-200">
        {(['train', 'val', 'test'] as const).map((name) => {
          const info = split.counts_by_split[name];
          const label =
            name === 'train'
              ? 'Train (cible 60 %)'
              : name === 'val'
                ? 'Validation (cible 20 %)'
                : 'Test (cible 20 % — final uniquement)';
          return (
            <div key={name} className="p-5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500">
                  {label}
                </span>
                <span className="font-mono text-xs tabular-nums text-slate-600">
                  {pct(info.publications)}
                </span>
              </div>
              <div className="flex items-baseline gap-2">
                <span className="font-mono text-3xl font-semibold text-slate-900 tabular-nums">
                  {info.publications}
                </span>
                <span className="text-xs text-slate-500 tabular-nums">
                  publications · {info.rows} ligne(s)
                </span>
              </div>
              <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs text-slate-600 tabular-nums">
                <span>
                  Note 0 : <strong className="font-mono">{info.notes[0]}</strong>
                </span>
                <span>
                  Note 1 : <strong className="font-mono">{info.notes[1]}</strong>
                </span>
                <span>
                  Note 2 : <strong className="font-mono">{info.notes[2]}</strong>
                </span>
              </div>
              <button
                type="button"
                onClick={() =>
                  downloadTextFile(
                    `annotations_${name}.csv`,
                    serializeSplitCsv(annotations, split, name),
                    'text/csv;charset=utf-8',
                    true,
                  )
                }
                disabled={annotations.length === 0}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1E3A8A] hover:underline disabled:opacity-40 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                Télécharger annotations_{name}.csv
              </button>
            </div>
          );
        })}
      </div>

      {/* Leakage audit details */}
      <section className="rounded-lg border border-slate-200 bg-white">
        <div className="border-b border-slate-200 px-5 py-4">
          <h2 className="text-sm font-semibold text-slate-900">
            Audit de non-recouvrement (Data Leakage)
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Contrôles exécutés automatiquement entre Train, Validation et Test.
          </p>
        </div>
        <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
          {[
            {
              label: 'IDs publication communs',
              count: split.leakage.overlapping_publication_ids.length,
            },
            {
              label: 'DOIs identiques inter-split',
              count: split.leakage.overlapping_dois.length,
            },
            {
              label: 'Titres normalisés communs',
              count: split.leakage.overlapping_titles.length,
            },
            {
              label: 'Quasi-doublons (≥ 0,85)',
              count: split.leakage.near_duplicate_cross_split.length,
            },
          ].map((row) => (
            <div key={row.label} className="p-4">
              <div className="text-xs text-slate-500">{row.label}</div>
              <div
                className={`mt-1 font-mono text-2xl font-semibold tabular-nums ${
                  row.count === 0 ? 'text-emerald-700' : 'text-red-700'
                }`}
              >
                {row.count}
              </div>
            </div>
          ))}
        </div>

        {split.leakage.near_duplicate_cross_split.length > 0 && (
          <div className="border-t border-slate-200 px-5 py-3 text-xs text-red-800 space-y-1">
            <div className="font-semibold">
              Paires proches placées dans des ensembles différents :
            </div>
            {split.leakage.near_duplicate_cross_split.slice(0, 8).map((p, i) => (
              <div key={i} className="font-mono text-[11px] tabular-nums">
                {p.id_a} ({p.split_a}) ↔ {p.id_b} ({p.split_b}) · sim ={' '}
                {p.similarity.toFixed(3)}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Per-verrou breakdown */}
      {split.per_verrou.length > 0 && (
        <section className="rounded-lg border border-slate-200 bg-white">
          <div className="border-b border-slate-200 px-5 py-3.5">
            <h2 className="text-sm font-semibold text-slate-900">
              Répartition par verrou (couples uniques verrou–publication)
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500">
                  <th className="py-2.5 pl-5 pr-3 font-medium">Verrou</th>
                  <th className="py-2.5 pr-3 font-medium text-right">Train</th>
                  <th className="py-2.5 pr-3 font-medium text-right">Val</th>
                  <th className="py-2.5 pr-3 font-medium text-right">Test</th>
                  <th className="py-2.5 pr-5 font-medium text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {split.per_verrou.map((v) => (
                  <tr key={v.verrou_id}>
                    <td className="py-2.5 pl-5 pr-3 font-mono font-medium text-slate-900">
                      {v.verrou_id}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-slate-700">
                      {v.train}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-slate-700">
                      {v.val}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-slate-700">
                      {v.test}
                    </td>
                    <td className="py-2.5 pr-5 text-right font-mono tabular-nums font-semibold text-slate-900">
                      {v.train + v.val + v.test}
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
