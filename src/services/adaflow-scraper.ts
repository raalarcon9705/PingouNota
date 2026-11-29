import {
  parseAdaflowInvoicesPage,
  parseAdaflowSlideover,
} from '../parsers/adaflow-parser';
import type { TakerProfile } from '../domain/taker';

export interface AdaflowReconciledDeclaration {
  asaasPaymentId: string;
  paymentReferenceId?: string;
  adaflowNfseId: number;
  nfseNumber?: string;
  date?: string;
  amountCents?: number;
  pdfUrl?: string;
  description?: string;
  takerName?: string;
  takerDocument?: string;
}

export interface AdaflowImportedTaker {
  serviceTakerId?: string;
  name: string;
  document?: string | null;
  email?: string | null;
  phone?: string | null;
  address?: TakerProfile['address'];
  discoveredFromNfse?: string;
}

export interface AdaflowImportedTemplate {
  id?: string;
  name: string;
  description: string;
  cnae?: string;
  withholdTaxes?: boolean;
  discoveredFromNfse?: string;
}

export interface FetchAdaflowDeclarationsOptions {
  startUrl?: string;
  maxPages?: number;
  fetchFn?: typeof fetch;
  onProgress?: (info: {
    currentPage: number;
    totalPages?: number;
    message?: string;
  }) => void | Promise<void>;
}

export type FetchAdaflowDeclarationsResult = AdaflowReconciledDeclaration[] & {
  declarations: AdaflowReconciledDeclaration[];
  pagesScanned: number;
  totalInvoicesFound: number;
  takers: AdaflowImportedTaker[];
  templates: AdaflowImportedTemplate[];
  unmatchedNotes: Array<{
    adaflowNfseId: number;
    nfseNumber?: string;
    takerName?: string;
    date?: string;
    amountCents?: number;
    asaasPaymentId?: string | null;
    description?: string;
    requiresManualAction: boolean;
    reason?: string;
  }>;
};

/**
 * Traverses Adaflow NFSe pages using a guaranteed queue across all pages,
 * fetches slideover details for each invoice, extracts reconciled declarations
 * with Asaas payment IDs, and collects unique takers for reuse.
 * Independent of Dexie/database so it can be safely bundled into content scripts.
 */
export async function fetchAdaflowDeclarations(
  options: FetchAdaflowDeclarationsOptions = {},
): Promise<FetchAdaflowDeclarationsResult> {
  const startUrl = options.startUrl ?? '/nfses';
  const maxPages = options.maxPages ?? 50;
  const fetchFn = options.fetchFn ?? globalThis.fetch;

  console.info('[PingouNota:Adaflow] 🔍 Iniciando auditoria de notas fiscais emitidas...');

  const isHttp = startUrl.startsWith('http');
  const normalizeUrl = (href: string): string => {
    const url = new URL(href, 'https://app.adaflow.com');
    if (url.searchParams.get('page') === '1') {
      url.searchParams.delete('page');
    }
    return isHttp
      ? new URL(url.pathname + url.search, startUrl).toString()
      : url.pathname + url.search;
  };

  const initialUrl = normalizeUrl(startUrl);
  const pageQueue: string[] = [initialUrl];
  const visited = new Set<string>();
  const seenInvoiceIds = new Set<number>();
  const reconciledDeclarations: AdaflowReconciledDeclaration[] = [];
  const uniqueTakersMap = new Map<string, AdaflowImportedTaker>();
  const uniqueTemplatesMap = new Map<string, AdaflowImportedTemplate>();
  const allScannedNotes: Array<{
    adaflowNfseId: number;
    nfseNumber?: string;
    takerName?: string;
    date?: string;
    amountCents?: number;
    asaasPaymentId?: string | null;
    description?: string;
    requiresManualAction: boolean;
    reason?: string;
  }> = [];

  let pagesFetched = 0;

  while (pageQueue.length > 0 && pagesFetched < maxPages) {
    const currentUrl = pageQueue.shift()!;
    if (visited.has(currentUrl)) {
      continue;
    }
    visited.add(currentUrl);
    pagesFetched++;

    let html: string;
    try {
      const response = await fetchFn(currentUrl, {
        credentials: isHttp ? 'include' : 'same-origin',
      });
      if (!response.ok) {
        console.warn(
          `[PingouNota] Failed to fetch Adaflow page: ${currentUrl} (HTTP ${response.status})`,
        );
        continue;
      }
      html = await response.text();
    } catch (err) {
      console.warn(`[PingouNota] Error fetching Adaflow page: ${currentUrl}`, err);
      continue;
    }

    const { invoices, pagination } = parseAdaflowInvoicesPage(html);
    const currentPage = pagination.currentPage || pagesFetched;
    const nextHref = pagination.nextHref;

    const totalPages =
      pagination.pageHrefs.length > 0
        ? Math.max(
            currentPage,
            ...pagination.pageHrefs.map((h) => {
              const match = h.match(/page=(\d+)/);
              return match && match[1] ? parseInt(match[1], 10) : 0;
            }),
          )
        : undefined;

    await options.onProgress?.({
      currentPage,
      totalPages,
      message: `Escaneando página ${currentPage} de notas na Adaflow...`,
    });

    console.info(
      `[PingouNota:Adaflow] 📄 Página ${currentPage}: ${invoices.length} notas encontradas. Próxima: ${nextHref || 'fim'}`,
    );

    // Queue discovered next and page links
    const discoveredHrefs: string[] = [];
    if (pagination.nextHref) {
      discoveredHrefs.push(pagination.nextHref);
    }
    if (pagination.pageHrefs) {
      discoveredHrefs.push(...pagination.pageHrefs);
    }

    for (const href of discoveredHrefs) {
      const norm = normalizeUrl(href);
      if (!visited.has(norm) && !pageQueue.includes(norm)) {
        pageQueue.push(norm);
      }
    }

    for (const invoice of invoices) {
      if (seenInvoiceIds.has(invoice.adaflowNfseId)) {
        continue;
      }
      seenInvoiceIds.add(invoice.adaflowNfseId);

      const nfseIdentifier = invoice.nfseNumber || `ID ${invoice.adaflowNfseId}`;

      if (invoice.takerName && invoice.takerName.trim()) {
        const name = invoice.takerName.trim();
        const key = invoice.serviceTakerId || name.toLowerCase();
        if (!uniqueTakersMap.has(key)) {
          uniqueTakersMap.set(key, {
            serviceTakerId: invoice.serviceTakerId,
            name,
            discoveredFromNfse: nfseIdentifier,
          });
        }
      }

      try {
        const detailPath = `/nfses/${invoice.adaflowNfseId}`;
        const detailUrl = currentUrl.startsWith('http')
          ? new URL(detailPath, currentUrl).toString()
          : detailPath;

        const detailResponse = await fetchFn(detailUrl, {
          headers: { 'Turbo-Frame': 'slideover_body' },
          credentials: isHttp ? 'include' : 'same-origin',
        });

        if (!detailResponse.ok) {
          console.warn(
            `[PingouNota] Failed to fetch slideover for nfse ${invoice.adaflowNfseId} (HTTP ${detailResponse.status})`,
          );
          allScannedNotes.push({
            adaflowNfseId: invoice.adaflowNfseId,
            nfseNumber: invoice.nfseNumber || undefined,
            takerName: invoice.takerName || undefined,
            date: invoice.date || undefined,
            amountCents: invoice.amountCents,
            asaasPaymentId: null,
            description: undefined,
            requiresManualAction: true,
          });
          continue;
        }

        const detailHtml = await detailResponse.text();
        const slideoverDetail = parseAdaflowSlideover(detailHtml);

        // Merge enriched taker details from slideover
        const takerName = slideoverDetail.taker?.name || invoice.takerName?.trim();
        if (takerName) {
          const key = invoice.serviceTakerId || takerName.toLowerCase();
          const existing = uniqueTakersMap.get(key) || {
            serviceTakerId: invoice.serviceTakerId,
            name: takerName,
          };

          uniqueTakersMap.set(key, {
            ...existing,
            serviceTakerId: existing.serviceTakerId || invoice.serviceTakerId,
            name: takerName,
            document: slideoverDetail.taker?.document ?? existing.document ?? null,
            email: slideoverDetail.taker?.email ?? existing.email ?? null,
            phone: slideoverDetail.taker?.phone ?? existing.phone ?? null,
            address: slideoverDetail.taker?.address ?? existing.address,
            discoveredFromNfse: existing.discoveredFromNfse || nfseIdentifier,
          });
        }

        // Discover template candidates from slideover description if meaningful (>15 chars)
        if (slideoverDetail.description && slideoverDetail.description.trim().length > 15) {
          const rawDesc = slideoverDetail.description.trim();
          const cleanedDesc = rawDesc
            .replace(/[-–—,]?\s*referente [aà] (?:cobran[çc]a Asaas|transfer[eê]ncia Husky)\s*(?:n[º°o\.]|num\.?|#)?\s*[0-9][0-9\.\s\-_/]*[0-9]?/gi, '')
            .replace(/[-–—,]?\s*(?:cobran[çc]a Asaas|transfer[eê]ncia Husky|transfer[eê]ncia internacional)\s*(?:n[º°o\.]|num\.?|#)?\s*[0-9][0-9\.\s\-_/]*[0-9]?/gi, '')
            .replace(/[-–—,]?\s*(?:Asaas|Husky)\s*(?:n[º°o\.]|num\.?|#|id)?\s*[0-9][0-9\.\s\-_/]*[0-9]?/gi, '')
            .replace(/\s{2,}/g, ' ')
            .trim()
            .replace(/[,\-–—\.\s]+$/, '');

          const descCandidate = cleanedDesc.length >= 10 ? cleanedDesc : rawDesc;
          const firstLine = descCandidate.split('\n')[0] || descCandidate;
          const shortName = firstLine.length > 40 ? firstLine.slice(0, 37) + '...' : firstLine;
          const templateName = `Modelo - ${shortName}`;
          const templateKey = descCandidate.toLowerCase();

          if (!uniqueTemplatesMap.has(templateKey)) {
            uniqueTemplatesMap.set(templateKey, {
              name: templateName,
              description: descCandidate,
              discoveredFromNfse: nfseIdentifier,
            });
          }
        }

        const refId = slideoverDetail.paymentReferenceId || slideoverDetail.asaasPaymentId;
        const hasRefId = Boolean(refId);
        allScannedNotes.push({
          adaflowNfseId: invoice.adaflowNfseId,
          nfseNumber: invoice.nfseNumber || undefined,
          takerName: takerName || invoice.takerName || undefined,
          date: invoice.date || undefined,
          amountCents: invoice.amountCents,
          asaasPaymentId: refId,
          description: slideoverDetail.description,
          requiresManualAction: !hasRefId,
          reason: !hasRefId ? 'Pagamento/Transferência não encontrado na base local de pagamentos.' : undefined,
        });

        if (refId) {
          console.info(
            `[PingouNota:Adaflow] ✅ Nota ${invoice.nfseNumber || invoice.adaflowNfseId} -> Vinculada à referência nº ${refId}`,
          );
          if (slideoverDetail.description) {
            console.debug(
              `[PingouNota:Adaflow] 📝 Descrição da nota ${invoice.nfseNumber || invoice.adaflowNfseId}: ${slideoverDetail.description}`,
            );
          }
          const declItem: AdaflowReconciledDeclaration = {
            asaasPaymentId: refId,
            paymentReferenceId: refId,
            adaflowNfseId: invoice.adaflowNfseId,
            nfseNumber: invoice.nfseNumber || undefined,
            date: invoice.date || undefined,
            amountCents: invoice.amountCents,
            pdfUrl: invoice.pdfUrl,
            description: slideoverDetail.description,
          };
          if (takerName || invoice.takerName) {
            declItem.takerName = takerName || invoice.takerName || undefined;
          }
          if (slideoverDetail.taker?.document) {
            declItem.takerDocument = slideoverDetail.taker.document;
          }
          reconciledDeclarations.push(declItem);
        } else {
          console.debug(
            `[PingouNota:Adaflow] ℹ️ Nota ${invoice.nfseNumber || invoice.adaflowNfseId} (${invoice.takerName || 'sem tomador'}): sem referência identificada`,
          );
          console.warn(
            `⚠️ [Atenção: Ação Manual Requerida] Nota ${invoice.nfseNumber || invoice.adaflowNfseId} (${invoice.takerName || 'sem tomador'}): sem referência identificada na descrição.`,
          );
          if (slideoverDetail.description) {
            console.debug(
              `[PingouNota:Adaflow] 📝 Descrição da nota ${invoice.nfseNumber || invoice.adaflowNfseId}: ${slideoverDetail.description}`,
            );
          }
        }
      } catch (err) {
        console.warn(
          `[PingouNota] Unexpected error fetching slideover for nfse ${invoice.adaflowNfseId}`,
          err,
        );
      }
    }
  }

  const summary = reconciledDeclarations.map((item) => ({
    'ID Asaas': item.asaasPaymentId,
    'NFSe Nº': item.nfseNumber || `ID ${item.adaflowNfseId}`,
    'Data': item.date || 'N/A',
    'Valor (R$)': item.amountCents !== undefined ? (item.amountCents / 100).toFixed(2) : 'N/A',
    'Descrição': item.description || '',
  }));

  console.groupCollapsed('[PingouNota:Adaflow] 📊 Resumo de notas com referência Asaas encontradas');
  console.table(summary);
  console.groupEnd();

  console.group('[PingouNota:Adaflow] 📋 Detalhe das Notas Fiscais Escaneadas');
  console.table(
    allScannedNotes.map((n) => ({
      'NFSe Nº': n.nfseNumber || `ID ${n.adaflowNfseId}`,
      'Tomador': n.takerName || 'N/A',
      'ID Asaas': n.asaasPaymentId || '(nenhum)',
      'Descrição': n.description || '',
      'Ação Manual': n.requiresManualAction ? '⚠️ Sim' : 'Não',
    })),
  );
  console.groupEnd();

  const takers = Array.from(uniqueTakersMap.values());
  const templates = Array.from(uniqueTemplatesMap.values());
  const unmatchedNotes = allScannedNotes.filter((n) => n.requiresManualAction);

  const result = Object.assign(reconciledDeclarations, {
    declarations: reconciledDeclarations,
    pagesScanned: pagesFetched,
    totalInvoicesFound: allScannedNotes.length,
    takers,
    templates,
    unmatchedNotes,
  });

  return result as FetchAdaflowDeclarationsResult;
}
