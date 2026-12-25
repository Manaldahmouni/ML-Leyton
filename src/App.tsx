/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {useCallback, useEffect, useMemo, useState} from 'react';
import {
  CheckSquare,
  Database,
  FileCode2,
  FolderArchive,
  GitBranch,
  Menu,
  Scale,
  X,
} from 'lucide-react';
import type {
  ActiveTab,
  AnnotationRow,
  CollectLog,
  DeduplicationStats,
  ProjectJson,
  Publication,
} from './types';
import {DEFAULT_PROJECT} from './data/defaultProject';
import {
  buildPublicationSplit,
  computeCohenKappa,
  runQualityChecks,
} from './utils/corpusLogic';
import {downloadCompleteSafaePack as downloadCompletePack} from './utils/download';
import {CollecteView} from './components/CollecteView';
import {AnnotationsView} from './components/AnnotationsView';
import {QualiteKappaView} from './components/QualiteKappaView';
import {SplitView} from './components/SplitView';
import {ScriptsDeliverablesView} from './components/ScriptsDeliverablesView';

const STORAGE_KEY = 'corpuslab_sujet2_v1';

interface StoredState {
  project: ProjectJson;
  publications: Publication[];
  annotations: AnnotationRow[];
  lastStats: DeduplicationStats | null;
  logs: CollectLog[];
  seed: number;
  stratified: boolean;
}

function loadInitialState(): StoredState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StoredState>;
      return {
        project: parsed.project?.verrous?.length ? parsed.project : DEFAULT_PROJECT,
        publications: Array.isArray(parsed.publications) ? parsed.publications : [],
        annotations: Array.isArray(parsed.annotations) ? parsed.annotations : [],
        lastStats: parsed.lastStats || null,
        logs: Array.isArray(parsed.logs) ? parsed.logs : [],
        seed: typeof parsed.seed === 'number' ? parsed.seed : 42,
        stratified:
          typeof parsed.stratified === 'boolean' ? parsed.stratified : true,
      };
    }
  } catch {
    // Fallback to clean empty state on corrupted storage
  }
  return {
    project: DEFAULT_PROJECT,
    publications: [],
    annotations: [],
    lastStats: null,
    logs: [],
    seed: 42,
    stratified: true,
  };
}

const NAV_ITEMS: Array<{
  id: ActiveTab;
  label: string;
  icon: typeof Database;
}> = [
  {id: 'collecte', label: 'Collecte & corpus', icon: Database},
  {id: 'annotations', label: 'Annotations', icon: CheckSquare},
  {id: 'qualite', label: 'Qualité & Kappa', icon: Scale},
  {id: 'split', label: 'Découpage 60/20/20', icon: GitBranch},
  {id: 'scripts', label: 'Scripts & livrables', icon: FileCode2},
];

export default function App() {
  const initial = useMemo(() => loadInitialState(), []);

  const [activeTab, setActiveTab] = useState<ActiveTab>('collecte');
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);

  const [project, setProject] = useState<ProjectJson>(initial.project);
  const [publications, setPublications] = useState<Publication[]>(
    initial.publications,
  );
  const [annotations, setAnnotations] = useState<AnnotationRow[]>(
    initial.annotations,
  );
  const [lastStats, setLastStats] = useState<DeduplicationStats | null>(
    initial.lastStats,
  );
  const [logs, setLogs] = useState<CollectLog[]>(initial.logs);
  const [seed, setSeed] = useState<number>(initial.seed);
  const [stratified, setStratified] = useState<boolean>(initial.stratified);

  const [toast, setToast] = useState<{
    message: string;
    tone: 'info' | 'success' | 'error';
  } | null>(null);
  const [packing, setPacking] = useState<boolean>(false);

  const notify = useCallback(
    (message: string, tone: 'info' | 'success' | 'error' = 'info') => {
      setToast({message, tone});
    },
    [],
  );

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4200);
    return () => clearTimeout(t);
  }, [toast]);

  // Persist locally so  never loses collected corpus or annotations
  useEffect(() => {
    try {
      const payload: StoredState = {
        project,
        publications,
        annotations,
        lastStats,
        logs,
        seed,
        stratified,
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Storage quota exceeded — silently ignore
    }
  }, [project, publications, annotations, lastStats, logs, seed, stratified]);

  const kappa = useMemo(() => computeCohenKappa(annotations), [annotations]);
  const split = useMemo(
    () => buildPublicationSplit(publications, annotations, {seed, stratified}),
    [publications, annotations, seed, stratified],
  );
  const checks = useMemo(
    () => runQualityChecks(project, publications, annotations, kappa, split),
    [project, publications, annotations, kappa, split],
  );

  const passCount = checks.filter((c) => c.status === 'pass').length;
  const activeNav = NAV_ITEMS.find((item) => item.id === activeTab)!;

  const handlePackDownload = async () => {
    setPacking(true);
    try {
      await downloadCompletePack(
        project,
        publications,
        annotations,
        kappa,
        split,
      );
      notify('Pack complet (.zip) téléchargé.', 'success');
    } catch {
      notify('Impossible de créer l’archive .zip.', 'error');
    } finally {
      setPacking(false);
    }
  };

  const renderSidebarContent = () => (
    <div className="flex h-full flex-col">
      <div className="border-b border-slate-200 px-5 py-4">
        <div className="font-display text-base font-bold tracking-tight text-slate-900">
          CorpusLab
        </div>
        <div className="mt-0.5 text-xs text-slate-500">
          Collecte & données 
        </div>
      </div>

      <nav className="flex-1 px-3 py-4 space-y-1">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = item.id === activeTab;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setActiveTab(item.id);
                setMobileMenuOpen(false);
              }}
              className={`w-full flex items-center gap-2.5 rounded-md px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                active
                  ? 'bg-[#1E3A8A]/8 text-[#1E3A8A]'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Quiet factual progress summary */}
      <div className="border-t border-slate-200 px-5 py-4 space-y-2.5 text-xs">
        <div className="font-medium text-slate-700">Avancement</div>
        <div className="flex items-center justify-between text-slate-600 tabular-nums">
          <span>Corpus unique</span>
          <span className="font-mono font-medium text-slate-900">
            {publications.length} / 200
          </span>
        </div>
        <div className="flex items-center justify-between text-slate-600 tabular-nums">
          <span>Annotations</span>
          <span className="font-mono font-medium text-slate-900">
            {annotations.filter((r) => r.note !== null).length} / {annotations.length}
          </span>
        </div>
        <div className="flex items-center justify-between text-slate-600 tabular-nums">
          <span>Cohen’s Kappa</span>
          <span className="font-mono font-medium text-slate-900">
            {kappa.n_pairs === 0 ? '—' : kappa.kappa.toFixed(2).replace('.', ',')}
          </span>
        </div>
        <div className="flex items-center justify-between text-slate-600 tabular-nums">
          <span>Contrôles validés</span>
          <span className="font-mono font-medium text-slate-900">
            {passCount} / {checks.length}
          </span>
        </div>
        <div className="pt-2 border-t border-slate-100 text-[11px] text-slate-500 leading-relaxed">
          Jalon 30 pubs : avant le 29 déc.
          <br />
          Annotations : avant le 8 janv.
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] flex">
      {/* Desktop sidebar */}
      <aside className="hidden lg:block w-[248px] shrink-0 border-r border-slate-200 bg-white sticky top-0 h-screen">
        {renderSidebarContent()}
      </aside>

      {/* Mobile sidebar drawer */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-50 lg:hidden flex bg-slate-900/30"
          onClick={() => setMobileMenuOpen(false)}
        >
          <aside
            className="w-[260px] bg-white h-full border-r border-slate-200"
            onClick={(e) => e.stopPropagation()}
          >
            {renderSidebarContent()}
          </aside>
        </div>
      )}

      {/* Main viewport */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top bar */}
        <header className="sticky top-0 z-30 flex items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 sm:px-6 lg:px-8 h-14">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden rounded-md p-1.5 text-slate-600 hover:bg-slate-100 cursor-pointer"
              aria-label="Ouvrir le menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-2 text-xs text-slate-500 min-w-0 whitespace-nowrap">
              <span className="hidden sm:inline">Sujet 2 · Branche collecte</span>
              <span className="hidden sm:inline" aria-hidden="true">
                /
              </span>
              <span className="font-medium text-slate-900 truncate">
                {activeNav.label}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={handlePackDownload}
            disabled={packing}
            className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FolderArchive className="h-3.5 w-3.5" />
            {packing ? 'Export…' : 'Pack complet (.zip)'}
          </button>
        </header>

        {/* Main content */}
        <main className="flex-1 w-full max-w-[1200px] mx-auto px-4 sm:px-6 lg:px-8 py-6">
          {activeTab === 'collecte' && (
            <CollecteView
              project={project}
              onUpdateProject={setProject}
              publications={publications}
              onSetPublications={setPublications}
              lastStats={lastStats}
              onSetLastStats={setLastStats}
              logs={logs}
              onSetLogs={setLogs}
              notify={notify}
            />
          )}

          {activeTab === 'annotations' && (
            <AnnotationsView
              project={project}
              publications={publications}
              annotations={annotations}
              onSetAnnotations={setAnnotations}
              notify={notify}
            />
          )}

          {activeTab === 'qualite' && (
            <QualiteKappaView
              project={project}
              publications={publications}
              annotations={annotations}
              kappa={kappa}
              checks={checks}
            />
          )}

          {activeTab === 'split' && (
            <SplitView
              annotations={annotations}
              split={split}
              seed={seed}
              onChangeSeed={setSeed}
              stratified={stratified}
              onChangeStratified={setStratified}
            />
          )}

          {activeTab === 'scripts' && (
            <ScriptsDeliverablesView
              project={project}
              publications={publications}
              annotations={annotations}
              kappa={kappa}
              split={split}
              notify={notify}
            />
          )}
        </main>
      </div>

      {/* Non-blocking toast feedback */}
      {toast && (
        <div
          className={`fixed bottom-5 right-5 z-50 flex items-center gap-3 rounded-lg border px-4 py-3 text-xs font-medium shadow-sm max-w-sm ${
            toast.tone === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : toast.tone === 'error'
                ? 'border-red-200 bg-red-50 text-red-900'
                : 'border-slate-200 bg-white text-slate-900'
          }`}
        >
          <span>{toast.message}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="text-current opacity-60 hover:opacity-100 cursor-pointer"
            aria-label="Fermer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
