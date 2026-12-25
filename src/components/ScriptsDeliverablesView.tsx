import React, {useMemo, useState} from 'react';
import {Check, Copy, Download, FolderArchive} from 'lucide-react';
import type {
  AnnotationRow,
  KappaResult,
  ProjectJson,
  Publication,
  SplitSummary,
} from '../types';
import {generateSafaeDeliverables} from '../utils/pythonDeliverables';
import {downloadCompleteSafaePack, downloadTextFile} from '../utils/download';

interface ScriptsDeliverablesViewProps {
  project: ProjectJson;
  publications: Publication[];
  annotations: AnnotationRow[];
  kappa: KappaResult;
  split: SplitSummary;
  notify: (message: string, tone?: 'info' | 'success' | 'error') => void;
}

export function ScriptsDeliverablesView({
  project,
  publications,
  annotations,
  kappa,
  split,
  notify,
}: ScriptsDeliverablesViewProps) {
  const deliverables = useMemo(
    () => generateSafaeDeliverables(project, publications, kappa, split),
    [project, publications, kappa, split],
  );

  const [activePath, setActivePath] = useState<string>(deliverables[0].path);
  const [copied, setCopied] = useState<boolean>(false);
  const [zipping, setZipping] = useState<boolean>(false);

  const currentFile =
    deliverables.find((f) => f.path === activePath) || deliverables[0];

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(currentFile.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
      notify(`${currentFile.label} copié dans le presse-papiers.`, 'success');
    } catch {
      notify('Impossible de copier automatiquement.', 'error');
    }
  };

  const handleDownloadZip = async () => {
    setZipping(true);
    try {
      await downloadCompleteSafaePack(
        project,
        publications,
        annotations,
        kappa,
        split,
      );
      notify('Pack complet (.zip) généré pour la branche collecte.', 'success');
    } catch {
      notify('Erreur lors de la création de l’archive .zip.', 'error');
    } finally {
      setZipping(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Scripts Python et livrables GitHub
          </h1>
          <p className="mt-1 text-sm text-slate-600 max-w-2xl">
            Tous les fichiers prêts à commiter sur votre branche{' '}
            <span className="font-mono text-[13px]">collecte</span>, limités
            exclusivement à vos dossiers (<span className="font-mono text-[13px]">src/retrieval/</span>,{' '}
            <span className="font-mono text-[13px]">data/corpus_sources/</span>,{' '}
            <span className="font-mono text-[13px]">data/annotations/</span> et{' '}
            <span className="font-mono text-[13px]">docs/usage_ia.md</span>).
          </p>
        </div>

        <button
          type="button"
          onClick={handleDownloadZip}
          disabled={zipping}
          className="inline-flex items-center gap-2 rounded-md bg-[#1E3A8A] px-4 py-2 text-xs font-medium text-white hover:bg-[#1E40AF] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <FolderArchive className="h-4 w-4" />
          {zipping
            ? 'Préparation du .zip…'
            : 'Télécharger le pack complet (.zip)'}
        </button>
      </div>

      {/* File browser + preview */}
      <div className="grid grid-cols-1 lg:grid-cols-12 rounded-lg border border-slate-200 bg-white overflow-hidden">
        <aside className="lg:col-span-4 border-b lg:border-b-0 lg:border-r border-slate-200 bg-slate-50/60">
          <div className="border-b border-slate-200 px-4 py-3 text-xs font-semibold text-slate-700">
            Arborescence (Safae uniquement)
          </div>
          <ul className="divide-y divide-slate-100">
            {deliverables.map((file) => {
              const active = file.path === currentFile.path;
              return (
                <li key={file.path}>
                  <button
                    type="button"
                    onClick={() => setActivePath(file.path)}
                    className={`w-full px-4 py-3 text-left transition-colors cursor-pointer ${
                      active
                        ? 'bg-white text-[#1E3A8A]'
                        : 'text-slate-700 hover:bg-white/70'
                    }`}
                  >
                    <div className="font-mono text-xs font-medium truncate">
                      {file.path}
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-500 line-clamp-2">
                      {file.description}
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        </aside>

        <div className="lg:col-span-8 flex flex-col min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-3 bg-white">
            <div className="min-w-0">
              <div className="font-mono text-xs font-semibold text-slate-900 truncate">
                {currentFile.path}
              </div>
              <div className="text-[11px] text-slate-500">
                {currentFile.description}
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                {copied ? (
                  <Check className="h-3.5 w-3.5 text-emerald-700" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                {copied ? 'Copié' : 'Copier'}
              </button>
              <button
                type="button"
                onClick={() =>
                  downloadTextFile(currentFile.label, currentFile.content)
                }
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                Télécharger
              </button>
            </div>
          </div>
          <pre className="flex-1 overflow-x-auto bg-[#0F172A] p-5 font-mono text-[12px] leading-relaxed text-slate-100 max-h-[560px]">
            <code>{currentFile.content}</code>
          </pre>
        </div>
      </div>

      {/* Scope clarification note */}
      <section className="rounded-lg border border-slate-200 bg-white px-5 py-4">
        <h2 className="text-sm font-semibold text-slate-900">
          Périmètre strict respecté (rôle Safae uniquement)
        </h2>
        <p className="mt-1 text-xs leading-relaxed text-slate-600">
          Ce pack n’inclut aucune tâche des autres membres : pas de cadrage ni
          3 PDF ni rapport manuel (Manal), pas de modèle TF-IDF / embeddings /
          SVM ni <span className="font-mono">ranking.json</span> (Mohamed), pas
          d’API FastAPI / PyMuPDF / génération LLM ni DOCX (Adil), et pas
          d’interface Streamlit / pytest / diapositives (Mouad).
        </p>
      </section>
    </div>
  );
}
