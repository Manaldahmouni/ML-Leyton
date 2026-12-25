import React, {useMemo, useRef, useState} from 'react';
import {
  AlertCircle,
  Download,
  ExternalLink,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  CollectLog,
  DeduplicationStats,
  ProjectJson,
  Publication,
  SourceName,
  Verrou,
} from '../types';
import {
  deduplicatePublications,
  parsePublicationsJsonl,
  safeDoiUrl,
  sanitizeExternalUrl,
  serializePublicationsJsonl,
} from '../utils/corpusLogic';
import {DEFAULT_OFF_TOPIC_QUERIES} from '../data/defaultProject';
import {downloadTextFile} from '../utils/download';

interface CollecteViewProps {
  project: ProjectJson;
  onUpdateProject: (next: ProjectJson) => void;
  publications: Publication[];
  onSetPublications: (next: Publication[]) => void;
  lastStats: DeduplicationStats | null;
  onSetLastStats: (stats: DeduplicationStats | null) => void;
  logs: CollectLog[];
  onSetLogs: (logs: CollectLog[]) => void;
  notify: (message: string, tone?: 'info' | 'success' | 'error') => void;
}

const SOURCE_LABELS: Record<SourceName, string> = {
  arxiv: 'arXiv',
  openalex: 'OpenAlex',
  semantic_scholar: 'Semantic Scholar',
  import: 'Import',
};

export function CollecteView({
  project,
  onUpdateProject,
  publications,
  onSetPublications,
  lastStats,
  onSetLastStats,
  logs,
  onSetLogs,
  notify,
}: CollecteViewProps) {
  const [selectedSources, setSelectedSources] = useState<
    Array<'arxiv' | 'openalex' | 'semantic_scholar'>
  >(['arxiv', 'openalex']);
  const [maxPerQuery, setMaxPerQuery] = useState<number>(15);
  const [includeOffTopic, setIncludeOffTopic] = useState<boolean>(true);
  const [mailto, setMailto] = useState<string>('');
  const [collecting, setCollecting] = useState<boolean>(false);
  const [showProjectEditor, setShowProjectEditor] = useState<boolean>(false);
  const [showLogs, setShowLogs] = useState<boolean>(false);

  const [searchQuery, setSearchQuery] = useState<string>('');
  const [sourceFilter, setSourceFilter] = useState<string>('all');
  const [verrouFilter, setVerrouFilter] = useState<string>('all');
  const [selectedPub, setSelectedPub] = useState<Publication | null>(null);

  const jsonlInputRef = useRef<HTMLInputElement>(null);
  const projectInputRef = useRef<HTMLInputElement>(null);

  const toggleSource = (s: 'arxiv' | 'openalex' | 'semantic_scholar') => {
    setSelectedSources((prev) =>
      prev.includes(s) ? prev.filter((item) => item !== s) : [...prev, s],
    );
  };

  const runCollection = async (mode: 'milestone30' | 'full200') => {
    if (selectedSources.length === 0) {
      notify('Sélectionnez au moins une source documentaire.', 'error');
      return;
    }
    const validVerrous = project.verrous.filter(
      (v) => v.id.trim() && v.requete_en.trim(),
    );
    if (validVerrous.length === 0) {
      notify('Ajoutez au moins un verrou avec sa requête anglaise.', 'error');
      return;
    }

    const perQuery = mode === 'milestone30' ? 8 : Math.max(maxPerQuery, 20);
    const queries = validVerrous.map((v) => ({
      verrou_id: v.id,
      query: v.requete_en,
      is_off_topic: false,
    }));

    if (includeOffTopic) {
      const offCount = mode === 'milestone30' ? 1 : DEFAULT_OFF_TOPIC_QUERIES.length;
      DEFAULT_OFF_TOPIC_QUERIES.slice(0, offCount).forEach((q, idx) => {
        queries.push({
          verrou_id: `HS${idx + 1}`,
          query: q,
          is_off_topic: true,
        });
      });
    }

    setCollecting(true);
    try {
      const response = await fetch('/api/collect', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          queries,
          sources: selectedSources,
          max_per_query: perQuery,
          mailto: mailto.trim(),
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || `Erreur serveur HTTP ${response.status}`);
      }

      const incoming = (data.papers || []) as Publication[];
      const {kept, stats} = deduplicatePublications(incoming, publications);
      const nextLogs: CollectLog[] = (data.logs || []).map((l: CollectLog) => ({
        ...l,
        timestamp: new Date().toLocaleTimeString('fr-FR', {
          hour: '2-digit',
          minute: '2-digit',
        }),
      }));

      onSetPublications(kept);
      onSetLastStats(stats);
      onSetLogs([...nextLogs, ...logs].slice(0, 40));

      const errorLogs = nextLogs.filter((l) => l.error);
      if (incoming.length === 0 && errorLogs.length > 0) {
        notify(`Aucun résultat récupéré : ${errorLogs[0].error}`, 'error');
      } else {
        notify(
          `${incoming.length} brut(s) collecté(s) · ${kept.length} publication(s) unique(s) dans le corpus.`,
          'success',
        );
      }
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Erreur pendant la collecte.',
        'error',
      );
    } finally {
      setCollecting(false);
    }
  };

  const handleImportJsonl = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const {publications: parsed, errors} = parsePublicationsJsonl(text);
      const {kept, stats} = deduplicatePublications(parsed, publications);
      onSetPublications(kept);
      onSetLastStats(stats);
      if (errors.length > 0) {
        notify(
          `${parsed.length} lue(s), ${kept.length - publications.length} ajoutée(s) (${errors.length} erreur(s) de ligne).`,
          'info',
        );
      } else {
        notify(
          `${kept.length - publications.length} nouvelle(s) publication(s) importée(s) après déduplication.`,
          'success',
        );
      }
    } catch {
      notify('Impossible de lire ce fichier JSONL.', 'error');
    }
  };

  const handleImportProjectJson = async (
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Partial<ProjectJson>;
      if (!Array.isArray(parsed.verrous) || parsed.verrous.length === 0) {
        notify('project.json invalide : le tableau verrous[] est requis.', 'error');
        return;
      }
      const next: ProjectJson = {
        titre: String(parsed.titre || project.titre),
        domaine: String(parsed.domaine || project.domaine),
        objectif: String(parsed.objectif || project.objectif),
        verrous: parsed.verrous.map((v, idx) => ({
          id: String(v.id || `V${idx + 1}`),
          texte_fr: String(v.texte_fr || ''),
          requete_en: String(v.requete_en || ''),
          mots_cles: Array.isArray(v.mots_cles)
            ? v.mots_cles.map((k) => String(k))
            : [],
        })),
      };
      onUpdateProject(next);
      notify(`project.json chargé (${next.verrous.length} verrou(s)).`, 'success');
    } catch {
      notify('Fichier JSON invalide.', 'error');
    }
  };

  const updateVerrou = (index: number, patch: Partial<Verrou>) => {
    const nextVerrous = project.verrous.map((v, i) =>
      i === index ? {...v, ...patch} : v,
    );
    onUpdateProject({...project, verrous: nextVerrous});
  };

  const addVerrou = () => {
    const nextId = `V${project.verrous.length + 1}`;
    onUpdateProject({
      ...project,
      verrous: [
        ...project.verrous,
        {id: nextId, texte_fr: '', requete_en: '', mots_cles: []},
      ],
    });
  };

  const removeVerrou = (index: number) => {
    if (project.verrous.length <= 1) return;
    onUpdateProject({
      ...project,
      verrous: project.verrous.filter((_, i) => i !== index),
    });
  };

  const removePublication = (id: string) => {
    onSetPublications(publications.filter((p) => p.id !== id));
    if (selectedPub?.id === id) setSelectedPub(null);
  };

  const filteredPublications = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return publications.filter((p) => {
      if (sourceFilter !== 'all' && p.source !== sourceFilter) return false;
      if (verrouFilter === 'off_topic' && !p.hors_sujet_query) return false;
      if (
        verrouFilter !== 'all' &&
        verrouFilter !== 'off_topic' &&
        p.verrou_suggere !== verrouFilter
      ) {
        return false;
      }
      if (!q) return true;
      return (
        p.titre.toLowerCase().includes(q) ||
        p.resume.toLowerCase().includes(q) ||
        p.doi.toLowerCase().includes(q) ||
        p.auteurs.some((a) => a.toLowerCase().includes(q))
      );
    });
  }, [publications, searchQuery, sourceFilter, verrouFilter]);

  const sourceCounts = useMemo(() => {
    return {
      arxiv: publications.filter((p) => p.source === 'arxiv').length,
      openalex: publications.filter((p) => p.source === 'openalex').length,
      semantic_scholar: publications.filter((p) => p.source === 'semantic_scholar')
        .length,
      offTopic: publications.filter((p) => p.hors_sujet_query).length,
    };
  }, [publications]);

  const milestoneReady = publications.length >= 30;

  return (
    <div className="space-y-6">
      {/* Page header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Collecte et corpus scientifique
          </h1>
          <p className="mt-1 text-sm text-slate-600 max-w-2xl">
            Interrogez arXiv, OpenAlex et Semantic Scholar à partir des requêtes
            anglaises de <span className="font-mono text-[13px]">project.json</span>,
            supprimez les doublons et les entrées sans résumé, puis exportez{' '}
            <span className="font-mono text-[13px]">publications.jsonl</span>.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() =>
              downloadTextFile(
                'publications_30.jsonl',
                serializePublicationsJsonl(publications.slice(0, 30), true),
                'application/x-ndjson;charset=utf-8',
              )
            }
            disabled={publications.length === 0}
            className="inline-flex items-center gap-2 rounded-md border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            Exporter 30 (jalon 29 déc.)
          </button>
          <button
            type="button"
            onClick={() =>
              downloadTextFile(
                'publications.jsonl',
                serializePublicationsJsonl(publications, true),
                'application/x-ndjson;charset=utf-8',
              )
            }
            disabled={publications.length === 0}
            className="inline-flex items-center gap-2 rounded-md bg-[#1E3A8A] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#1E40AF] disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            Exporter publications.jsonl
          </button>
        </div>
      </div>

      {/* KPI summary strip (clean single-level hairline surface) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 border border-slate-200 bg-white rounded-lg divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
        <div className="p-4">
          <div className="text-xs text-slate-500">Publications uniques</div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="font-mono text-2xl font-semibold text-slate-900 tabular-nums">
              {publications.length}
            </span>
            <span className="text-xs text-slate-500 tabular-nums">/ 200 ciblées</span>
          </div>
          <div
            className={`mt-1 text-xs ${milestoneReady ? 'text-emerald-700' : 'text-amber-700'}`}
          >
            {milestoneReady
              ? 'Jalon 30 atteint (29 déc.)'
              : `Encore ${Math.max(0, 30 - publications.length)} pour le jalon 29 déc.`}
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs text-slate-500">Répartition sources</div>
          <div className="mt-1 flex items-baseline gap-3 text-sm font-mono tabular-nums text-slate-900">
            <span>{sourceCounts.arxiv}</span>
            <span className="text-slate-300">·</span>
            <span>{sourceCounts.openalex}</span>
            <span className="text-slate-300">·</span>
            <span>{sourceCounts.semantic_scholar}</span>
          </div>
          <div className="mt-1 text-xs text-slate-500">
            arXiv · OpenAlex · Semantic Scholar
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs text-slate-500">Exemples hors sujet</div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="font-mono text-2xl font-semibold text-slate-900 tabular-nums">
              {sourceCounts.offTopic}
            </span>
            <span className="text-xs text-slate-500">négatifs contrôlés</span>
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Pour tester la classe 0 en ML
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs text-slate-500">Dernière déduplication</div>
          {lastStats ? (
            <>
              <div className="mt-1 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                {lastStats.dropped_empty_abstract +
                  lastStats.dropped_doi_duplicate +
                  lastStats.dropped_title_duplicate}
                <span className="ml-1.5 font-sans text-xs font-normal text-slate-500">
                  rejetées
                </span>
              </div>
              <div className="mt-1 text-xs text-slate-500 tabular-nums">
                {lastStats.dropped_empty_abstract} sans résumé ·{' '}
                {lastStats.dropped_doi_duplicate} DOI ·{' '}
                {lastStats.dropped_title_duplicate} titre
              </div>
            </>
          ) : (
            <>
              <div className="mt-1 font-mono text-2xl font-semibold text-slate-400 tabular-nums">
                —
              </div>
              <div className="mt-1 text-xs text-slate-500">
                Lancez une collecte ou un import
              </div>
            </>
          )}
        </div>
      </div>

      {/* Collection controls */}
      <section className="rounded-lg border border-slate-200 bg-white">
        <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Collecte en direct (APIs publiques)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              {project.verrous.length} verrou(s) actif(s) · Domaine :{' '}
              {project.domaine}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowProjectEditor((v) => !v)}
              className="rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {showProjectEditor
                ? 'Masquer project.json'
                : 'Modifier project.json'}
            </button>
            <button
              type="button"
              onClick={() => projectInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Upload className="h-3.5 w-3.5" />
              Importer project.json
            </button>
            <input
              ref={projectInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={handleImportProjectJson}
            />
            <button
              type="button"
              onClick={() => jsonlInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Upload className="h-3.5 w-3.5" />
              Importer .jsonl
            </button>
            <input
              ref={jsonlInputRef}
              type="file"
              accept=".jsonl,.json,.ndjson"
              className="hidden"
              onChange={handleImportJsonl}
            />
          </div>
        </div>

        {/* Inline project.json editor (editable verrous + requete_en) */}
        {showProjectEditor && (
          <div className="border-b border-slate-200 bg-slate-50/70 px-5 py-4 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Titre du projet (fourni par Adil / Manal)
                </label>
                <input
                  type="text"
                  value={project.titre}
                  onChange={(e) =>
                    onUpdateProject({...project, titre: e.target.value})
                  }
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-[#1E3A8A] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Domaine
                </label>
                <input
                  type="text"
                  value={project.domaine}
                  onChange={(e) =>
                    onUpdateProject({...project, domaine: e.target.value})
                  }
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-[#1E3A8A] focus:outline-none"
                />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-700">
                  Verrous techniques et requêtes anglaises (requete_en)
                </span>
                <button
                  type="button"
                  onClick={addVerrou}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#1E3A8A] hover:underline cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Ajouter un verrou
                </button>
              </div>
              {project.verrous.map((v, idx) => (
                <div
                  key={`${v.id}-${idx}`}
                  className="grid grid-cols-1 md:grid-cols-12 gap-2 items-start rounded-md border border-slate-200 bg-white p-3"
                >
                  <input
                    type="text"
                    value={v.id}
                    onChange={(e) => updateVerrou(idx, {id: e.target.value})}
                    placeholder="V1"
                    className="md:col-span-1 rounded border border-slate-300 px-2 py-1.5 font-mono text-xs text-slate-900 focus:border-[#1E3A8A] focus:outline-none"
                  />
                  <input
                    type="text"
                    value={v.texte_fr}
                    onChange={(e) =>
                      updateVerrou(idx, {texte_fr: e.target.value})
                    }
                    placeholder="Description du verrou en français"
                    className="md:col-span-5 rounded border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 focus:border-[#1E3A8A] focus:outline-none"
                  />
                  <input
                    type="text"
                    value={v.requete_en}
                    onChange={(e) =>
                      updateVerrou(idx, {requete_en: e.target.value})
                    }
                    placeholder="Requête anglaise (ex: &quot;bearing fault diagnosis&quot;)"
                    className="md:col-span-5 rounded border border-slate-300 px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-[#1E3A8A] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => removeVerrou(idx)}
                    disabled={project.verrous.length <= 1}
                    className="md:col-span-1 flex items-center justify-center rounded p-1.5 text-slate-400 hover:text-red-700 disabled:opacity-30 cursor-pointer"
                    title="Supprimer ce verrou"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() =>
                  downloadTextFile(
                    'project.json',
                    JSON.stringify(project, null, 2),
                    'application/json;charset=utf-8',
                  )
                }
                className="text-xs font-medium text-slate-600 hover:text-slate-900 underline cursor-pointer"
              >
                Télécharger ce project.json
              </button>
            </div>
          </div>
        )}

        {/* Query options row */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 px-5 py-4 items-end">
          <div className="lg:col-span-4 space-y-1.5">
            <span className="block text-xs font-medium text-slate-700">
              Sources à interroger
            </span>
            <div className="flex flex-wrap items-center gap-3 text-xs text-slate-700">
              {(['arxiv', 'openalex', 'semantic_scholar'] as const).map((s) => (
                <label
                  key={s}
                  className="inline-flex items-center gap-1.5 cursor-pointer select-none"
                >
                  <input
                    type="checkbox"
                    checked={selectedSources.includes(s)}
                    onChange={() => toggleSource(s)}
                    className="h-3.5 w-3.5 rounded border-slate-300 text-[#1E3A8A] focus:ring-[#1E3A8A]"
                  />
                  <span>{SOURCE_LABELS[s]}</span>
                </label>
              ))}
            </div>
          </div>

          <div className="lg:col-span-2">
            <label className="block text-xs font-medium text-slate-700">
              Max / requête
            </label>
            <input
              type="number"
              min={5}
              max={50}
              value={maxPerQuery}
              onChange={(e) =>
                setMaxPerQuery(
                  Math.max(5, Math.min(50, Number(e.target.value) || 15)),
                )
              }
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 font-mono text-xs tabular-nums text-slate-900 focus:border-[#1E3A8A] focus:outline-none"
            />
          </div>

          <div className="lg:col-span-3">
            <label className="block text-xs font-medium text-slate-700">
              Email polite pool OpenAlex (opt.)
            </label>
            <input
              type="email"
              value={mailto}
              onChange={(e) => setMailto(e.target.value)}
              placeholder="prenom.nom@esisa.ac.ma"
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 text-xs text-slate-900 focus:border-[#1E3A8A] focus:outline-none"
            />
          </div>

          <div className="lg:col-span-3 flex flex-col gap-2">
            <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeOffTopic}
                onChange={(e) => setIncludeOffTopic(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300 text-[#1E3A8A]"
              />
              <span>Inclure des requêtes hors sujet (classe 0)</span>
            </label>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-5 py-3 bg-slate-50/50 rounded-b-lg">
          <div className="text-xs text-slate-600">
            Les doublons DOI / titre et les entrées sans résumé sont retirés
            automatiquement à chaque collecte.
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {logs.length > 0 && (
              <button
                type="button"
                onClick={() => setShowLogs((v) => !v)}
                className="text-xs font-medium text-slate-600 hover:text-slate-900 underline whitespace-nowrap shrink-0 cursor-pointer mr-2"
              >
                {showLogs ? 'Masquer journal' : `Journal (${logs.length})`}
              </button>
            )}
            <button
              type="button"
              onClick={() => runCollection('milestone30')}
              disabled={collecting}
              className="rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {collecting ? 'Collecte en cours...' : 'Collecte rapide (~30–60)'}
            </button>
            <button
              type="button"
              onClick={() => runCollection('full200')}
              disabled={collecting}
              className="rounded-md bg-[#1E3A8A] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#1E40AF] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {collecting ? 'Interrogation APIs...' : 'Collecte complète (~200)'}
            </button>
          </div>
        </div>

        {showLogs && logs.length > 0 && (
          <div className="border-t border-slate-200 px-5 py-3 max-h-44 overflow-y-auto bg-white">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="text-slate-500 border-b border-slate-100">
                  <th className="py-1 pr-3 font-medium">Heure</th>
                  <th className="py-1 pr-3 font-medium">Source</th>
                  <th className="py-1 pr-3 font-medium">Verrou</th>
                  <th className="py-1 pr-3 font-medium">Requête</th>
                  <th className="py-1 text-right font-medium">Résultats</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {logs.map((l, i) => (
                  <tr key={`${l.source}-${l.verrou_id}-${i}`}>
                    <td className="py-1.5 pr-3 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                      {l.timestamp || '—'}
                    </td>
                    <td className="py-1.5 pr-3 text-slate-700 whitespace-nowrap">
                      {l.source}
                    </td>
                    <td className="py-1.5 pr-3 font-mono text-slate-700 whitespace-nowrap">
                      {l.verrou_id}
                    </td>
                    <td className="py-1.5 pr-3 text-slate-600 truncate max-w-xs">
                      {l.query}
                    </td>
                    <td className="py-1.5 text-right font-mono tabular-nums whitespace-nowrap">
                      {l.error ? (
                        <span className="text-red-700">{l.error}</span>
                      ) : (
                        <span className="text-emerald-700">{l.fetched}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Corpus table + filters */}
      <section className="rounded-lg border border-slate-200 bg-white">
        <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-3.5 md:flex-row md:items-center md:justify-between">
          <div className="relative w-full md:max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Rechercher titre, résumé, auteur ou DOI..."
              className="w-full rounded-md border border-slate-300 bg-white pl-9 pr-3 py-1.5 text-xs text-slate-900 focus:border-[#1E3A8A] focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value)}
              className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-[#1E3A8A] focus:outline-none"
            >
              <option value="all">Toutes sources</option>
              <option value="arxiv">arXiv</option>
              <option value="openalex">OpenAlex</option>
              <option value="semantic_scholar">Semantic Scholar</option>
              <option value="import">Import JSONL</option>
            </select>

            <select
              value={verrouFilter}
              onChange={(e) => setVerrouFilter(e.target.value)}
              className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-[#1E3A8A] focus:outline-none"
            >
              <option value="all">Tous verrous</option>
              {project.verrous.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.id}
                </option>
              ))}
              <option value="off_topic">Hors sujet (HS)</option>
            </select>

            {publications.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  onSetPublications([]);
                  onSetLastStats(null);
                  notify('Corpus vidé.', 'info');
                }}
                className="rounded-md px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 cursor-pointer whitespace-nowrap shrink-0"
              >
                Vider
              </button>
            )}
          </div>
        </div>

        {publications.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
            <AlertCircle className="h-8 w-8 text-slate-300" />
            <h3 className="mt-3 text-sm font-semibold text-slate-900">
              Aucune publication dans le corpus
            </h3>
            <p className="mt-1 max-w-md text-xs text-slate-500">
              Cliquez sur « Collecte rapide (~30–60) » pour interroger
              réellement arXiv et OpenAlex dès maintenant, ou importez un
              fichier <span className="font-mono">publications.jsonl</span> existant.
            </p>
            <button
              type="button"
              onClick={() => runCollection('milestone30')}
              disabled={collecting}
              className="mt-4 rounded-md bg-[#1E3A8A] px-4 py-2 text-xs font-medium text-white hover:bg-[#1E40AF] disabled:opacity-50 cursor-pointer"
            >
              {collecting ? 'Collecte en cours...' : 'Lancer la collecte 30+'}
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500">
                  <th className="py-2.5 pl-5 pr-3 font-medium">ID / Source</th>
                  <th className="py-2.5 pr-3 font-medium">Publication</th>
                  <th className="py-2.5 pr-3 font-medium">Verrou</th>
                  <th className="py-2.5 pr-3 font-medium text-right">Année</th>
                  <th className="py-2.5 pr-3 font-medium">DOI / Lien</th>
                  <th className="py-2.5 pr-5 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredPublications.map((pub) => {
                  const doiLink = safeDoiUrl(pub.doi);
                  const extLink = doiLink || sanitizeExternalUrl(pub.url);
                  return (
                    <tr
                      key={pub.id}
                      onClick={() => setSelectedPub(pub)}
                      className="hover:bg-slate-50 cursor-pointer transition-colors"
                    >
                      <td className="py-2.5 pl-5 pr-3 align-top whitespace-nowrap">
                        <div className="font-mono text-[11px] text-slate-900">
                          {pub.id.length > 20 ? `${pub.id.slice(0, 20)}…` : pub.id}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {SOURCE_LABELS[pub.source]}
                        </div>
                      </td>
                      <td className="py-2.5 pr-3 align-top max-w-md">
                        <div className="font-medium text-slate-900 line-clamp-1">
                          {pub.titre}
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-500 line-clamp-1">
                          {pub.auteurs.slice(0, 3).join(', ')}
                          {pub.auteurs.length > 3 ? ` +${pub.auteurs.length - 3}` : ''}
                          {' · '}
                          {pub.resume.slice(0, 95)}…
                        </div>
                      </td>
                      <td className="py-2.5 pr-3 align-top whitespace-nowrap font-mono text-[11px]">
                        <span
                          className={
                            pub.hors_sujet_query
                              ? 'text-amber-700'
                              : 'text-slate-700'
                          }
                        >
                          {pub.hors_sujet_query
                            ? `${pub.verrou_suggere} (HS)`
                            : pub.verrou_suggere || '—'}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3 align-top text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {pub.annee ?? '—'}
                      </td>
                      <td
                        className="py-2.5 pr-3 align-top whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {extLink ? (
                          <a
                            href={extLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-mono text-[11px] text-[#1E3A8A] hover:underline"
                          >
                            {pub.doi ? pub.doi.slice(0, 18) : 'Ouvrir'}
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td
                        className="py-2.5 pr-5 align-top text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() => removePublication(pub.id)}
                          className="rounded p-1 text-slate-400 hover:text-red-700 cursor-pointer"
                          title="Retirer du corpus"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <div className="border-t border-slate-100 px-5 py-2.5 text-xs text-slate-500 flex items-center justify-between">
              <span className="tabular-nums">
                {filteredPublications.length} / {publications.length} affichée(s)
              </span>
              <span>Cliquez sur une ligne pour lire le résumé complet</span>
            </div>
          </div>
        )}
      </section>

      {/* Publication detail drawer */}
      {selectedPub && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-slate-900/25"
          onClick={() => setSelectedPub(null)}
        >
          <div
            className="h-full w-full max-w-lg overflow-y-auto border-l border-slate-200 bg-white p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4">
              <div>
                <div className="font-mono text-xs text-slate-500">
                  {selectedPub.id} · {SOURCE_LABELS[selectedPub.source]} ·{' '}
                  {selectedPub.annee ?? 'n.d.'}
                </div>
                <h3 className="mt-1.5 text-base font-semibold leading-snug text-slate-900">
                  {selectedPub.titre}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedPub(null)}
                className="rounded p-1 text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-4 text-sm">
              <div>
                <div className="text-xs font-medium text-slate-500">Auteurs</div>
                <div className="mt-1 text-xs text-slate-800">
                  {selectedPub.auteurs.join(', ') || 'Non renseignés'}
                </div>
              </div>

              <div>
                <div className="text-xs font-medium text-slate-500">
                  Résumé (source vérifiée)
                </div>
                <p className="mt-1 text-xs leading-relaxed text-slate-700 whitespace-pre-wrap">
                  {selectedPub.resume}
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3 border-t border-slate-100 pt-4 text-xs">
                <div>
                  <div className="text-slate-500">Date consultation</div>
                  <div className="mt-0.5 font-mono tabular-nums text-slate-900">
                    {selectedPub.date_consultation}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Revue / source</div>
                  <div className="mt-0.5 text-slate-900">
                    {selectedPub.revue || '—'}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">DOI</div>
                  <div className="mt-0.5 font-mono text-slate-900 break-all">
                    {selectedPub.doi || 'Aucun'}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Requête d’origine</div>
                  <div className="mt-0.5 font-mono text-slate-700 break-words">
                    {selectedPub.requete || 'Import manuel'}
                  </div>
                </div>
              </div>

              {sanitizeExternalUrl(selectedPub.url) && (
                <div className="pt-2">
                  <a
                    href={sanitizeExternalUrl(selectedPub.url) || '#'}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-md bg-[#1E3A8A] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#1E40AF]"
                  >
                    Consulter la source officielle
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
