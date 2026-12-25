import express, {type Request, type Response} from 'express';
import path from 'path';
import fs from 'fs';
import {fileURLToPath} from 'url';
import dotenv from 'dotenv';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

// Strict allowlist of public scholarly APIs required for task
const ALLOWED_HOSTS = new Set([
  'export.arxiv.org',
  'api.openalex.org',
  'api.semanticscholar.org',
]);

interface RawCollectedPaper {
  id: string;
  titre: string;
  resume: string;
  auteurs: string[];
  annee: number | null;
  doi: string;
  url: string;
  date_consultation: string;
  source: 'arxiv' | 'openalex' | 'semantic_scholar';
  revue: string;
  type: string;
  requete: string;
  verrou_suggere: string;
  hors_sujet_query: boolean;
}

interface CollectQueryInput {
  verrou_id: string;
  query: string;
  is_off_topic?: boolean;
}

interface CollectRequestBody {
  queries: CollectQueryInput[];
  sources: Array<'arxiv' | 'openalex' | 'semantic_scholar'>;
  max_per_query?: number;
  mailto?: string;
}

function todayISO(): string {
  return new Date().toISOString().slice(0, 10);
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) =>
      String.fromCodePoint(parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&amp;/g, '&');
}

function cleanWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function normalizeDoi(doi: string | null | undefined): string {
  if (!doi) return '';
  return doi
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\/(dx\.)?doi\.org\//, '')
    .replace(/^doi:\s*/, '')
    .trim();
}

function sanitizeExternalUrl(raw: string | null | undefined): string {
  if (!raw) return '';
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return '';
  } catch {
    return '';
  }
}

function reconstructOpenAlexAbstract(
  invertedIndex: Record<string, number[]> | null | undefined,
): string {
  if (!invertedIndex || typeof invertedIndex !== 'object') return '';
  const positions: Array<[number, string]> = [];
  for (const [word, indices] of Object.entries(invertedIndex)) {
    if (!Array.isArray(indices)) continue;
    for (const idx of indices) {
      if (typeof idx === 'number' && Number.isFinite(idx) && idx >= 0) {
        positions.push([idx, word]);
      }
    }
  }
  if (positions.length === 0) return '';
  positions.sort((a, b) => a[0] - b[0]);
  return cleanWhitespace(positions.map(([, word]) => word).join(' '));
}

async function safeFetchJsonOrText(
  urlStr: string,
  headers: Record<string, string>,
  timeoutMs = 20000,
): Promise<{ok: boolean; status: number; text: string}> {
  const parsed = new URL(urlStr);
  if (parsed.protocol !== 'https:' || !ALLOWED_HOSTS.has(parsed.hostname)) {
    throw new Error('Hôte API non autorisé.');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(parsed.toString(), {
      method: 'GET',
      headers,
      signal: controller.signal,
    });
    const text = await resp.text();
    return {ok: resp.ok, status: resp.status, text};
  } finally {
    clearTimeout(timer);
  }
}

function parseArxivAtom(
  xml: string,
  queryMeta: CollectQueryInput,
  dateConsultation: string,
): RawCollectedPaper[] {
  const entries: RawCollectedPaper[] = [];
  const entryRegex = /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi;
  let match: RegExpExecArray | null;

  while ((match = entryRegex.exec(xml)) !== null) {
    const block = match[1];
    const idMatch = block.match(/<id>([\s\S]*?)<\/id>/i);
    const titleMatch = block.match(/<title>([\s\S]*?)<\/title>/i);
    const summaryMatch = block.match(/<summary>([\s\S]*?)<\/summary>/i);
    const publishedMatch = block.match(/<published>([\s\S]*?)<\/published>/i);
    const doiMatch = block.match(/<arxiv:doi[^>]*>([\s\S]*?)<\/arxiv:doi>/i);

    const authors: string[] = [];
    const authorRegex = /<author\b[^>]*>[\s\S]*?<name>([\s\S]*?)<\/name>[\s\S]*?<\/author>/gi;
    let aMatch: RegExpExecArray | null;
    while ((aMatch = authorRegex.exec(block)) !== null) {
      const name = cleanWhitespace(decodeXmlEntities(aMatch[1]));
      if (name) authors.push(name);
    }

    const rawIdUrl = idMatch ? cleanWhitespace(decodeXmlEntities(idMatch[1])) : '';
    const arxivShortId = rawIdUrl
      .replace(/^https?:\/\/arxiv\.org\/abs\//i, '')
      .replace(/v\d+$/i, '')
      .trim();

    const titre = titleMatch
      ? cleanWhitespace(decodeXmlEntities(titleMatch[1]))
      : '';
    const resume = summaryMatch
      ? cleanWhitespace(decodeXmlEntities(summaryMatch[1]))
      : '';
    const yearStr = publishedMatch ? publishedMatch[1].slice(0, 4) : '';
    const annee = /^\d{4}$/.test(yearStr) ? Number(yearStr) : null;
    const doi = doiMatch
      ? normalizeDoi(decodeXmlEntities(doiMatch[1]))
      : '';
    const url = sanitizeExternalUrl(rawIdUrl.replace(/^http:\/\//i, 'https://'));

    if (!titre) continue;

    entries.push({
      id: arxivShortId ? `arxiv:${arxivShortId}` : `arxiv:${entries.length}`,
      titre,
      resume,
      auteurs: authors,
      annee,
      doi,
      url,
      date_consultation: dateConsultation,
      source: 'arxiv',
      revue: 'arXiv (preprint)',
      type: 'preprint',
      requete: queryMeta.query,
      verrou_suggere: queryMeta.verrou_id,
      hors_sujet_query: Boolean(queryMeta.is_off_topic),
    });
  }

  return entries;
}

async function fetchArxiv(
  queryMeta: CollectQueryInput,
  maxResults: number,
  dateConsultation: string,
): Promise<RawCollectedPaper[]> {
  const cleanQ = queryMeta.query.trim();
  const formattedQuery = cleanQ.includes(':') ? cleanQ : `all:${cleanQ}`;
  const params = new URLSearchParams({
    search_query: formattedQuery,
    start: '0',
    max_results: String(maxResults),
    sortBy: 'relevance',
    sortOrder: 'descending',
  });
  const url = `https://export.arxiv.org/api/query?${params.toString()}`;
  const res = await safeFetchJsonOrText(url, {
    'User-Agent': 'CorpusLab-ESISA-Sujet2/1.0 (academic research project)',
    Accept: 'application/atom+xml,text/xml',
  });
  if (!res.ok) {
    throw new Error(`arXiv HTTP ${res.status}`);
  }
  return parseArxivAtom(res.text, queryMeta, dateConsultation);
}

interface OpenAlexWork {
  id?: string;
  doi?: string | null;
  title?: string | null;
  publication_year?: number | null;
  type?: string | null;
  abstract_inverted_index?: Record<string, number[]> | null;
  authorships?: Array<{author?: {display_name?: string | null}}>;
  primary_location?: {
    landing_page_url?: string | null;
    source?: {display_name?: string | null} | null;
  } | null;
}

async function fetchOpenAlex(
  queryMeta: CollectQueryInput,
  maxResults: number,
  dateConsultation: string,
  mailto?: string,
): Promise<RawCollectedPaper[]> {
  const params = new URLSearchParams({
    search: queryMeta.query.trim(),
    'per-page': String(Math.min(maxResults, 50)),
    select:
      'id,doi,title,publication_year,type,abstract_inverted_index,authorships,primary_location',
  });
  const effectiveMailto = (mailto || process.env.OPENALEX_MAILTO || '').trim();
  if (effectiveMailto && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(effectiveMailto)) {
    params.set('mailto', effectiveMailto);
  }
  const openAlexKey = (process.env.OPENALEX_API_KEY || '').trim();
  if (openAlexKey) {
    params.set('api_key', openAlexKey);
  }
  const url = `https://api.openalex.org/works?${params.toString()}`;
  const res = await safeFetchJsonOrText(url, {
    'User-Agent': `CorpusLab-ESISA-Sujet2/1.0${effectiveMailto ? ` (mailto:${effectiveMailto})` : ''}`,
    Accept: 'application/json',
  });
  if (!res.ok) {
    throw new Error(
      res.status === 429
        ? 'OpenAlex limite de requêtes atteinte (429) — ajoutez un email polite pool ou utilisez le script Python en local'
        : `OpenAlex HTTP ${res.status}`,
    );
  }
  const payload = JSON.parse(res.text) as {results?: OpenAlexWork[]};
  const works = Array.isArray(payload.results) ? payload.results : [];

  return works
    .map((w): RawCollectedPaper | null => {
      const titre = cleanWhitespace(w.title || '');
      if (!titre) return null;
      const openAlexId = (w.id || '')
        .replace(/^https?:\/\/openalex\.org\//i, '')
        .trim();
      const doi = normalizeDoi(w.doi);
      const rawUrl =
        w.primary_location?.landing_page_url ||
        (doi ? `https://doi.org/${doi}` : w.id || '');
      const auteurs = (w.authorships || [])
        .map((a) => cleanWhitespace(a.author?.display_name || ''))
        .filter(Boolean);
      const resume = reconstructOpenAlexAbstract(w.abstract_inverted_index);

      return {
        id: openAlexId ? `openalex:${openAlexId}` : `openalex:${titre.slice(0, 20)}`,
        titre,
        resume,
        auteurs,
        annee: typeof w.publication_year === 'number' ? w.publication_year : null,
        doi,
        url: sanitizeExternalUrl(rawUrl),
        date_consultation: dateConsultation,
        source: 'openalex',
        revue: cleanWhitespace(w.primary_location?.source?.display_name || 'OpenAlex'),
        type: cleanWhitespace(w.type || 'article'),
        requete: queryMeta.query,
        verrou_suggere: queryMeta.verrou_id,
        hors_sujet_query: Boolean(queryMeta.is_off_topic),
      };
    })
    .filter((item): item is RawCollectedPaper => item !== null);
}

interface SemanticScholarPaper {
  paperId?: string;
  externalIds?: {DOI?: string; ArXiv?: string};
  title?: string | null;
  abstract?: string | null;
  year?: number | null;
  url?: string | null;
  venue?: string | null;
  authors?: Array<{name?: string | null}>;
}

async function fetchSemanticScholar(
  queryMeta: CollectQueryInput,
  maxResults: number,
  dateConsultation: string,
): Promise<RawCollectedPaper[]> {
  const params = new URLSearchParams({
    query: queryMeta.query.trim(),
    limit: String(Math.min(maxResults, 50)),
    fields: 'paperId,title,abstract,year,authors,externalIds,url,venue',
  });
  const url = `https://api.semanticscholar.org/graph/v1/paper/search?${params.toString()}`;
  const headers: Record<string, string> = {
    'User-Agent': 'CorpusLab-ESISA-Sujet2/1.0',
    Accept: 'application/json',
  };
  if (process.env.SEMANTIC_SCHOLAR_API_KEY) {
    headers['x-api-key'] = process.env.SEMANTIC_SCHOLAR_API_KEY;
  }
  const res = await safeFetchJsonOrText(url, headers);
  if (!res.ok) {
    throw new Error(
      res.status === 429
        ? 'Semantic Scholar limite de requêtes atteinte (429)'
        : `Semantic Scholar HTTP ${res.status}`,
    );
  }
  const payload = JSON.parse(res.text) as {data?: SemanticScholarPaper[]};
  const data = Array.isArray(payload.data) ? payload.data : [];

  return data
    .map((p): RawCollectedPaper | null => {
      const titre = cleanWhitespace(p.title || '');
      if (!titre) return null;
      const doi = normalizeDoi(p.externalIds?.DOI);
      const rawUrl = p.url || (doi ? `https://doi.org/${doi}` : '');
      const auteurs = (p.authors || [])
        .map((a) => cleanWhitespace(a.name || ''))
        .filter(Boolean);

      return {
        id: p.paperId ? `s2:${p.paperId}` : `s2:${titre.slice(0, 20)}`,
        titre,
        resume: cleanWhitespace(p.abstract || ''),
        auteurs,
        annee: typeof p.year === 'number' ? p.year : null,
        doi,
        url: sanitizeExternalUrl(rawUrl),
        date_consultation: dateConsultation,
        source: 'semantic_scholar',
        revue: cleanWhitespace(p.venue || 'Semantic Scholar'),
        type: 'article',
        requete: queryMeta.query,
        verrou_suggere: queryMeta.verrou_id,
        hors_sujet_query: Boolean(queryMeta.is_off_topic),
      };
    })
    .filter((item): item is RawCollectedPaper => item !== null);
}

const app = express();
app.use(express.json({limit: '2mb'}));

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({status: 'ok', date: todayISO()});
});

app.post('/api/collect', async (req: Request, res: Response) => {
  const body = req.body as Partial<CollectRequestBody> | undefined;
  if (!body || !Array.isArray(body.queries) || body.queries.length === 0) {
    res.status(400).json({error: 'Liste de requêtes manquante ou invalide.'});
    return;
  }

  const allowedSources = new Set(['arxiv', 'openalex', 'semantic_scholar']);
  const sources = Array.isArray(body.sources)
    ? body.sources.filter((s): s is 'arxiv' | 'openalex' | 'semantic_scholar' =>
        allowedSources.has(s),
      )
    : ['arxiv', 'openalex'];

  if (sources.length === 0) {
    res.status(400).json({error: 'Sélectionnez au moins une source documentaire.'});
    return;
  }

  const maxPerQuery = Math.max(
    1,
    Math.min(50, Number.isFinite(Number(body.max_per_query)) ? Number(body.max_per_query) : 15),
  );
  const mailto = typeof body.mailto === 'string' ? body.mailto.trim().slice(0, 120) : '';
  const dateConsultation = todayISO();

  const queries: CollectQueryInput[] = body.queries
    .slice(0, 12)
    .map((q) => ({
      verrou_id: typeof q?.verrou_id === 'string' ? q.verrou_id.trim().slice(0, 32) : 'V0',
      query: typeof q?.query === 'string' ? q.query.trim().slice(0, 220) : '',
      is_off_topic: Boolean(q?.is_off_topic),
    }))
    .filter((q) => q.query.length > 0);

  if (queries.length === 0) {
    res.status(400).json({error: 'Aucune requête anglaise valide fournie.'});
    return;
  }

  const results: RawCollectedPaper[] = [];
  const logs: Array<{
    source: string;
    verrou_id: string;
    query: string;
    fetched: number;
    error?: string;
  }> = [];

  for (const q of queries) {
    for (const source of sources) {
      try {
        let fetched: RawCollectedPaper[] = [];
        if (source === 'arxiv') {
          fetched = await fetchArxiv(q, maxPerQuery, dateConsultation);
        } else if (source === 'openalex') {
          fetched = await fetchOpenAlex(q, maxPerQuery, dateConsultation, mailto);
        } else if (source === 'semantic_scholar') {
          fetched = await fetchSemanticScholar(q, maxPerQuery, dateConsultation);
        }
        results.push(...fetched);
        logs.push({
          source,
          verrou_id: q.verrou_id,
          query: q.query,
          fetched: fetched.length,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Erreur réseau';
        logs.push({
          source,
          verrou_id: q.verrou_id,
          query: q.query,
          fetched: 0,
          error: message,
        });
      }
    }
  }

  res.json({
    date_consultation: dateConsultation,
    raw_count: results.length,
    logs,
    papers: results,
  });
});

async function startServer() {
  if (!IS_PROD) {
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {middlewareMode: true},
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req: Request, res: Response) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`CorpusLab server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
