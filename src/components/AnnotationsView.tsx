import React, {useMemo, useRef, useState} from 'react';
import {Download, RefreshCw, Upload} from 'lucide-react';
import {
  TEAM_MEMBERS,
  type AnnotationNote,
  type AnnotationRow,
  type ProjectJson,
  type Publication,
  type TeamMember,
} from '../types';
import {ANNOTATION_RULES} from '../data/defaultProject';
import {
  buildAnnotationPlan,
  parseCsv,
  serializeAnnotationsCsv,
  serializeMemberSheetCsv,
} from '../utils/corpusLogic';
import {downloadTextFile} from '../utils/download';

interface AnnotationsViewProps {
  project: ProjectJson;
  publications: Publication[];
  annotations: AnnotationRow[];
  onSetAnnotations: (rows: AnnotationRow[]) => void;
  notify: (message: string, tone?: 'info' | 'success' | 'error') => void;
}

export function AnnotationsView({
  project,
  publications,
  annotations,
  onSetAnnotations,
  notify,
}: AnnotationsViewProps) {
  const [doubleTarget, setDoubleTarget] = useState<number>(50);
  const [memberFilter, setMemberFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'todo' | 'done' | 'double'>('all');
  const [verrouFilter, setVerrouFilter] = useState<string>('all');
  const [expandedRowId, setExpandedRowId] = useState<string | null>(null);
  const importRef = useRef<HTMLInputElement>(null);

  const pubsById = useMemo(
    () => new Map(publications.map((p) => [p.id, p])),
    [publications],
  );
  const verrousById = useMemo(
    () => new Map(project.verrous.map((v) => [v.id, v])),
    [project.verrous],
  );

  const generatePlan = () => {
    if (publications.length === 0) {
      notify('Collectez ou importez d’abord des publications.', 'error');
      return;
    }
    const plan = buildAnnotationPlan(publications, project.verrous, {
      doubleCount: doubleTarget,
      seed: 42,
      members: TEAM_MEMBERS,
    });
    onSetAnnotations(plan);
    notify(
      `${plan.length} lignes créées (dont ${Math.min(doubleTarget, publications.length)} paires double-annotées).`,
      'success',
    );
  };

  const setRowNote = (rowId: string, note: AnnotationNote | null) => {
    onSetAnnotations(
      annotations.map((r) => (r.row_id === rowId ? {...r, note} : r)),
    );
  };

  const handleImportCsv = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const matrix = parseCsv(text);
      if (matrix.length < 2) {
        notify('Fichier CSV vide ou invalide.', 'error');
        return;
      }
      const headers = matrix[0].map((h) => h.trim().toLowerCase());
      const vIdx = headers.indexOf('verrou_id');
      const pIdx = headers.indexOf('publication_id');
      const nIdx = headers.indexOf('note');
      const aIdx = headers.indexOf('annotateur');

      if (vIdx === -1 || pIdx === -1 || nIdx === -1 || aIdx === -1) {
        notify(
          'Colonnes requises manquantes : verrou_id, publication_id, note, annotateur.',
          'error',
        );
        return;
      }

      const nextMap = new Map(
        annotations.map((r) => [
          `${r.verrou_id}::${r.publication_id}::${r.annotateur.toLowerCase()}`,
          r,
        ]),
      );
      let updated = 0;
      let added = 0;

      for (let i = 1; i < matrix.length; i += 1) {
        const line = matrix[i];
        const verrouId = (line[vIdx] || '').trim();
        const pubId = (line[pIdx] || '').trim();
        const annotateur = (line[aIdx] || '').trim();
        const rawNote = (line[nIdx] || '').trim();
        if (!verrouId || !pubId || !annotateur) continue;

        let parsedNote: AnnotationNote | null = null;
        if (rawNote === '0' || rawNote === '1' || rawNote === '2') {
          parsedNote = Number(rawNote) as AnnotationNote;
        }

        const key = `${verrouId}::${pubId}::${annotateur.toLowerCase()}`;
        const existing = nextMap.get(key);
        if (existing) {
          if (parsedNote !== null) {
            nextMap.set(key, {...existing, note: parsedNote});
            updated += 1;
          }
        } else {
          nextMap.set(key, {
            row_id: `imp_${i}_${Date.now()}`,
            verrou_id: verrouId,
            publication_id: pubId,
            note: parsedNote,
            annotateur,
            is_double: false,
            pair_group_id: `pair_${verrouId}_${pubId}`,
          });
          added += 1;
        }
      }

      // Recompute is_double based on distinct annotators sharing (verrou_id, publication_id)
      const pairCounts = new Map<string, Set<string>>();
      const allRows = Array.from(nextMap.values());
      for (const r of allRows) {
        const k = `${r.verrou_id}::${r.publication_id}`;
        if (!pairCounts.has(k)) pairCounts.set(k, new Set());
        pairCounts.get(k)!.add(r.annotateur.toLowerCase());
      }
      const finalized = allRows.map((r) => {
        const k = `${r.verrou_id}::${r.publication_id}`;
        return {
          ...r,
          pair_group_id: `pair_${r.verrou_id}_${r.publication_id}`,
          is_double: (pairCounts.get(k)?.size || 0) >= 2,
        };
      });

      onSetAnnotations(finalized);
      notify(
        `CSV fusionné : ${updated} note(s) mise(s) à jour, ${added} nouvelle(s) ligne(s).`,
        'success',
      );
    } catch {
      notify('Erreur de lecture du CSV.', 'error');
    }
  };

  const memberStats = useMemo(() => {
    return TEAM_MEMBERS.map((member) => {
      const assigned = annotations.filter((r) => r.annotateur === member);
      const done = assigned.filter((r) => r.note !== null);
      const doubles = assigned.filter((r) => r.is_double);
      return {member, total: assigned.length, done: done.length, doubles: doubles.length};
    });
  }, [annotations]);

  const filteredRows = useMemo(() => {
    return annotations.filter((r) => {
      if (memberFilter !== 'all' && r.annotateur !== memberFilter) return false;
      if (verrouFilter !== 'all' && r.verrou_id !== verrouFilter) return false;
      if (statusFilter === 'todo' && r.note !== null) return false;
      if (statusFilter === 'done' && r.note === null) return false;
      if (statusFilter === 'double' && !r.is_double) return false;
      return true;
    });
  }, [annotations, memberFilter, verrouFilter, statusFilter]);

  const totalAnnotated = annotations.filter((r) => r.note !== null).length;

  const downloadMemberSheet = (member: TeamMember) => {
    const rows = annotations.filter((r) => r.annotateur === member);
    if (rows.length === 0) return;
    downloadTextFile(
      `annotations_${member}.csv`,
      serializeMemberSheetCsv(rows, pubsById, verrousById),
      'text/csv;charset=utf-8',
      true,
    );
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Annotations et répartition équipe
          </h1>
          <p className="mt-1 text-sm text-slate-600 max-w-2xl">
            Associez chaque publication à au moins un verrou, répartissez ~40
            lignes par membre et préparez 50 paires en double annotation avant le
            8 janvier.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => importRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Upload className="h-3.5 w-3.5" />
            Importer CSV annoté
          </button>
          <input
            ref={importRef}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={handleImportCsv}
          />
          <button
            type="button"
            onClick={() =>
              downloadTextFile(
                'annotations.csv',
                serializeAnnotationsCsv(annotations),
                'text/csv;charset=utf-8',
                true,
              )
            }
            disabled={annotations.length === 0}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#1E3A8A] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#1E40AF] disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            Exporter annotations.csv
          </button>
        </div>
      </div>

      {/* Rubric strip (exact rule defined with Manal) */}
      <div className="grid grid-cols-1 md:grid-cols-3 border border-slate-200 bg-white rounded-lg divide-y md:divide-y-0 md:divide-x divide-slate-200">
        {ANNOTATION_RULES.map((rule) => (
          <div key={rule.note} className="p-4">
            <div className="flex items-baseline gap-2">
              <span className="font-mono text-lg font-semibold text-slate-900 tabular-nums">
                {rule.note}
              </span>
              <span className="text-sm font-semibold text-slate-800">
                {rule.label}
              </span>
              <span className="text-xs text-slate-500">· {rule.shortDesc}</span>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
              {rule.criteria}
            </p>
          </div>
        ))}
      </div>

      {/* Plan generator + per-member distribution */}
      <section className="rounded-lg border border-slate-200 bg-white">
        <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Répartition entre les 5 membres
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
              {totalAnnotated} / {annotations.length} ligne(s) annotée(s) ·{' '}
              {publications.length} publication(s) disponible(s)
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-2 text-xs text-slate-600">
              <span>Paires double annotation :</span>
              <input
                type="number"
                min={0}
                max={Math.max(50, publications.length)}
                value={doubleTarget}
                onChange={(e) =>
                  setDoubleTarget(Math.max(0, Number(e.target.value) || 0))
                }
                className="w-16 rounded-md border border-slate-300 px-2 py-1 font-mono text-xs tabular-nums text-slate-900"
              />
            </label>
            <button
              type="button"
              onClick={generatePlan}
              disabled={publications.length === 0}
              className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              {annotations.length > 0 ? 'Régénérer le plan' : 'Générer le tableur'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
          {memberStats.map(({member, total, done, doubles}) => {
            const pct = total > 0 ? Math.round((done / total) * 100) : 0;
            return (
              <div key={member} className="p-4 flex flex-col justify-between gap-2">
                <div>
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold text-slate-900">
                      {member}
                    </span>
                    <span className="font-mono text-xs tabular-nums text-slate-600">
                      {done}/{total}
                    </span>
                  </div>
                  <div className="mt-2 h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full bg-[#1E3A8A] transition-all"
                      style={{width: `${pct}%`}}
                    />
                  </div>
                  <div className="mt-1.5 text-[11px] text-slate-500 tabular-nums">
                    {pct}% annoté · {doubles} en double
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => downloadMemberSheet(member)}
                  disabled={total === 0}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[#1E3A8A] hover:underline disabled:opacity-35 cursor-pointer self-start"
                >
                  <Download className="h-3 w-3" />
                  Feuille CSV Excel
                </button>
              </div>
            );
          })}
        </div>
      </section>

      {/* Inline annotation workbench */}
      <section className="rounded-lg border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3">
          <div className="flex items-center gap-1 rounded-md bg-slate-100 p-1">
            {(
              [
                ['all', 'Toutes'],
                ['todo', 'À noter'],
                ['done', 'Notées'],
                ['double', 'Double annotation'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setStatusFilter(key)}
                className={`rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  statusFilter === key
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={memberFilter}
              onChange={(e) => setMemberFilter(e.target.value)}
              className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700"
            >
              <option value="all">Tous annotateurs</option>
              {TEAM_MEMBERS.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>

            <select
              value={verrouFilter}
              onChange={(e) => setVerrouFilter(e.target.value)}
              className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700"
            >
              <option value="all">Tous verrous</option>
              {project.verrous.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.id}
                </option>
              ))}
            </select>
          </div>
        </div>

        {annotations.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <p className="text-sm font-medium text-slate-900">
              Aucun tableur d’annotation généré
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Cliquez sur « Générer le tableur » ci-dessus pour répartir le
              corpus entre Manal, Safae, Mohamed, Adil et Mouad.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500">
                  <th className="py-2.5 pl-5 pr-3 font-medium">Verrou</th>
                  <th className="py-2.5 pr-3 font-medium">Publication</th>
                  <th className="py-2.5 pr-3 font-medium">Annotateur</th>
                  <th className="py-2.5 pr-5 font-medium text-right">Note (0 / 1 / 2)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredRows.map((row) => {
                  const pub = pubsById.get(row.publication_id);
                  const verrou = verrousById.get(row.verrou_id);
                  const isExpanded = expandedRowId === row.row_id;

                  return (
                    <React.Fragment key={row.row_id}>
                      <tr className="hover:bg-slate-50 transition-colors">
                        <td className="py-2.5 pl-5 pr-3 align-top whitespace-nowrap">
                          <div className="font-mono font-medium text-slate-900">
                            {row.verrou_id}
                          </div>
                          {row.is_double && (
                            <div className="text-[11px] text-[#1E3A8A]">
                              Paire ×2
                            </div>
                          )}
                        </td>
                        <td
                          className="py-2.5 pr-3 align-top max-w-lg cursor-pointer"
                          onClick={() =>
                            setExpandedRowId(isExpanded ? null : row.row_id)
                          }
                        >
                          <div className="font-medium text-slate-900">
                            {pub?.titre || row.publication_id}
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500 line-clamp-2">
                            {pub?.resume || 'Résumé non chargé dans le corpus actuel.'}
                          </div>
                        </td>
                        <td className="py-2.5 pr-3 align-top whitespace-nowrap text-slate-700">
                          {row.annotateur}
                        </td>
                        <td className="py-2.5 pr-5 align-top text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1 rounded-md bg-slate-100 p-0.5">
                            {([0, 1, 2] as const).map((val) => {
                              const active = row.note === val;
                              return (
                                <button
                                  key={val}
                                  type="button"
                                  onClick={() =>
                                    setRowNote(row.row_id, active ? null : val)
                                  }
                                  className={`h-7 w-8 rounded font-mono text-xs font-semibold transition-colors cursor-pointer ${
                                    active
                                      ? val === 2
                                        ? 'bg-emerald-700 text-white'
                                        : val === 1
                                          ? 'bg-amber-600 text-white'
                                          : 'bg-slate-800 text-white'
                                      : 'text-slate-600 hover:bg-white hover:text-slate-900'
                                  }`}
                                >
                                  {val}
                                </button>
                              );
                            })}
                          </div>
                        </td>
                      </tr>
                      {isExpanded && (
                        <tr className="bg-slate-50/70">
                          <td colSpan={4} className="px-5 py-3 text-xs space-y-2">
                            {verrou && (
                              <div>
                                <span className="font-semibold text-slate-700">
                                  Verrou {verrou.id} :{' '}
                                </span>
                                <span className="text-slate-700">
                                  {verrou.texte_fr}
                                </span>
                              </div>
                            )}
                            {pub && (
                              <div className="leading-relaxed text-slate-600">
                                <span className="font-semibold text-slate-700">
                                  Résumé complet :{' '}
                                </span>
                                {pub.resume}
                              </div>
                            )}
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
            <div className="border-t border-slate-100 px-5 py-2.5 text-xs text-slate-500 tabular-nums">
              {filteredRows.length} / {annotations.length} ligne(s) affichée(s) · Cliquez
              sur un titre pour lire le verrou et le résumé complet.
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
