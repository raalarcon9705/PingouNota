import { browser } from 'wxt/browser';
import { db, type PingouNotaDB } from '../storage/database';
import type { PaymentProvider, ReconciliationMethod } from '../domain/payment';
import {
  type TakerProfile,
  isForeignTakerName,
  isBrazilianCountry,
  extractEmbeddedBrazilianDocument,
} from '../domain/taker';
import type { ServiceTemplate } from '../domain/template';
import { saveTaker } from './takers';
import { saveTemplate } from './templates';
import {
  ADAFLOW_SYNC_STATE_STORAGE_KEY,
  type AdaflowSyncState,
  getAdaflowSyncState,
  setAdaflowSyncState,
  _resetSyncStateForTesting,
} from './adaflow-sync-state';
import { findBestMatchCandidates } from './adaflow-matching-engine';
import { extractPaymentReferenceId } from '../parsers/adaflow-parser';
import {
  fetchAdaflowDeclarations,
  type AdaflowReconciledDeclaration,
  type AdaflowImportedTaker,
  type AdaflowImportedTemplate,
  type FetchAdaflowDeclarationsOptions,
  type FetchAdaflowDeclarationsResult,
} from './adaflow-scraper';

export {
  fetchAdaflowDeclarations,
  type AdaflowReconciledDeclaration,
  type AdaflowImportedTaker,
  type AdaflowImportedTemplate,
  type FetchAdaflowDeclarationsOptions,
  type FetchAdaflowDeclarationsResult,
};

export {
  ADAFLOW_SYNC_STATE_STORAGE_KEY,
  type AdaflowSyncState,
  getAdaflowSyncState,
  setAdaflowSyncState,
  _resetSyncStateForTesting,
};

export const RECONCILIATION_AUDIT_STORAGE_KEY = 'last_reconciliation_audit';
export const PROPOSED_TAKERS_STORAGE_KEY = 'adaflow_proposed_takers';
export const PROPOSED_TEMPLATES_STORAGE_KEY = 'adaflow_proposed_templates';

export interface ProposedTaker {
  id: string;
  serviceTakerId?: string;
  name: string;
  document?: string | null;
  email?: string | null;
  phone?: string | null;
  address?: TakerProfile['address'];
  discoveredFromNfse?: string;
  suggestedAt: string;
}

export interface ProposedTemplate {
  id: string;
  name: string;
  description: string;
  cnae?: string;
  withholdTaxes?: boolean;
  discoveredFromNfse?: string;
  suggestedAt: string;
}

export interface ReconciliationAuditRecord {
  timestamp: string;
  declarationsFound: number;
  matchedCount: number;
  updatedCount: number;
  alreadyDeclaredCount: number;
  unmatchedCount: number;
  details: Array<{
    asaasPaymentId: string;
    paymentReferenceId?: string;
    provider?: PaymentProvider;
    nfseNumber?: string;
    adaflowNfseId: number;
    date?: string;
    amountCents?: number;
    description?: string;
    status: 'updated' | 'already_declared' | 'not_found';
    requiresManualAction?: boolean;
    takerName?: string;
    reason?: string;
  }>;
}

export interface ReconcileAdaflowResult {
  matchedCount: number;
  updatedCount: number;
  declarationsFound: number;
  audit?: ReconciliationAuditRecord;
}

let memoryAuditForTesting: ReconciliationAuditRecord | null = null;
let memoryProposedTakersForTesting: ProposedTaker[] = [];
let memoryProposedTemplatesForTesting: ProposedTemplate[] = [];

/**
 * Recupera o último registro de auditoria de conciliação do storage.
 */
export async function getLastReconciliationAudit(): Promise<ReconciliationAuditRecord | null> {
  try {
    if (typeof browser !== 'undefined' && browser?.storage?.local?.get) {
      const result = await browser.storage.local.get(RECONCILIATION_AUDIT_STORAGE_KEY);
      const audit = result?.[RECONCILIATION_AUDIT_STORAGE_KEY];
      if (audit) return audit as ReconciliationAuditRecord;
      return null;
    }

    if (typeof chrome !== 'undefined' && chrome?.storage?.local?.get) {
      return new Promise<ReconciliationAuditRecord | null>((resolve) => {
        chrome.storage.local.get([RECONCILIATION_AUDIT_STORAGE_KEY], (res: Record<string, unknown>) => {
          const audit = res?.[RECONCILIATION_AUDIT_STORAGE_KEY];
          if (audit) {
            resolve(audit as ReconciliationAuditRecord);
          } else {
            resolve(null);
          }
        });
      });
    }
  } catch (error) {
    console.warn('[PingouNota:Reconciliação] Falha ao recuperar auditoria de storage.local:', error);
  }

  return memoryAuditForTesting;
}

/**
 * Salva o registro de auditoria de conciliação no storage.
 */
export async function saveLastReconciliationAudit(audit: ReconciliationAuditRecord): Promise<void> {
  memoryAuditForTesting = audit;

  try {
    if (typeof browser !== 'undefined' && browser?.storage?.local?.set) {
      await browser.storage.local.set({ [RECONCILIATION_AUDIT_STORAGE_KEY]: audit });
      return;
    }

    if (typeof chrome !== 'undefined' && chrome?.storage?.local?.set) {
      await new Promise<void>((resolve, reject) => {
        chrome.storage.local.set({ [RECONCILIATION_AUDIT_STORAGE_KEY]: audit }, () => {
          if (chrome.runtime?.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
          } else {
            resolve();
          }
        });
      });
      return;
    }
  } catch (error) {
    console.error('[PingouNota:Reconciliação] Falha ao salvar auditoria em storage.local:', error);
  }
}

/**
 * Helper interno para reset em testes de unidade.
 */
export function _resetMemoryAuditForTesting(): void {
  memoryAuditForTesting = null;
  _resetSyncStateForTesting();
}

export function _resetProposedForTesting(): void {
  memoryProposedTakersForTesting = [];
  memoryProposedTemplatesForTesting = [];
}

function normalizeProposedTaker(proposal: ProposedTaker): ProposedTaker {
  let doc = proposal.document || null;
  let phone = proposal.phone || null;

  if (!doc && proposal.name) {
    const embeddedDoc = extractEmbeddedBrazilianDocument(proposal.name);
    if (embeddedDoc) {
      doc = embeddedDoc;
      if (phone) {
        const cleanPhone = phone.replace(/\D/g, '');
        if (cleanPhone && embeddedDoc.startsWith(cleanPhone)) {
          phone = null;
        }
      }
    }
  }

  const isForeign = isForeignTakerName(
    proposal.name,
    doc,
    proposal.address?.country,
  );

  let address = proposal.address;
  const isDefaultImportPlaceholder =
    !address ||
    (address.line1 === 'Importado Adaflow' && isBrazilianCountry(address.country));

  if (isDefaultImportPlaceholder) {
    address = isForeign
      ? {
          line1: 'Exterior',
          number: null,
          neighborhood: null,
          city: 'Exterior',
          state: 'EX',
          postalCode: '00000-000',
          country: 'Exterior',
        }
      : {
          line1: 'Importado Adaflow',
          number: null,
          neighborhood: null,
          city: 'São Paulo',
          state: 'SP',
          postalCode: '01000-000',
          country: 'Brasil',
        };
  }

  return {
    ...proposal,
    document: doc,
    phone,
    address,
  };
}

/**
 * Recupera os tomadores sugeridos (propostas aguardando aprovação) do storage.
 */
export async function getProposedTakers(): Promise<ProposedTaker[]> {
  try {
    if (typeof browser !== 'undefined' && browser?.storage?.local?.get) {
      const res = await browser.storage.local.get(PROPOSED_TAKERS_STORAGE_KEY);
      if (res?.[PROPOSED_TAKERS_STORAGE_KEY]) {
        const list = res[PROPOSED_TAKERS_STORAGE_KEY] as ProposedTaker[];
        return list.map(normalizeProposedTaker);
      }
      return [];
    }
    if (typeof chrome !== 'undefined' && chrome?.storage?.local?.get) {
      return new Promise<ProposedTaker[]>((resolve) => {
        chrome.storage.local.get([PROPOSED_TAKERS_STORAGE_KEY], (res: Record<string, unknown>) => {
          const list = (res?.[PROPOSED_TAKERS_STORAGE_KEY] as ProposedTaker[]) || [];
          resolve(list.map(normalizeProposedTaker));
        });
      });
    }
  } catch (err) {
    console.warn('[PingouNota:Reconciliação] Falha ao recuperar tomadores propostos:', err);
  }
  return memoryProposedTakersForTesting.map(normalizeProposedTaker);
}

/**
 * Salva a lista de tomadores sugeridos no storage.
 */
export async function saveProposedTakers(proposals: ProposedTaker[]): Promise<void> {
  const normalized = proposals.map(normalizeProposedTaker);
  memoryProposedTakersForTesting = [...normalized];
  try {
    if (typeof browser !== 'undefined' && browser?.storage?.local?.set) {
      await browser.storage.local.set({ [PROPOSED_TAKERS_STORAGE_KEY]: normalized });
      return;
    }
    if (typeof chrome !== 'undefined' && chrome?.storage?.local?.set) {
      await new Promise<void>((resolve, reject) => {
        chrome.storage.local.set({ [PROPOSED_TAKERS_STORAGE_KEY]: normalized }, () => {
          if (chrome.runtime?.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
          } else {
            resolve();
          }
        });
      });
      return;
    }
  } catch (err) {
    console.warn('[PingouNota:Reconciliação] Falha ao salvar tomadores propostos:', err);
  }
}

/**
 * Aprova um tomador sugerido, persistindo-o no Dexie e removendo a sugestão.
 */
export async function approveProposedTaker(
  id: string,
  taker: TakerProfile,
  dbInstance: PingouNotaDB = db,
): Promise<void> {
  await saveTaker(taker, dbInstance);
  const current = await getProposedTakers();
  const filtered = current.filter((p) => p.id !== id);
  await saveProposedTakers(filtered);
}

/**
 * Descarta um tomador sugerido sem salvá-lo no Dexie.
 */
export async function dismissProposedTaker(id: string): Promise<void> {
  const current = await getProposedTakers();
  const filtered = current.filter((p) => p.id !== id);
  await saveProposedTakers(filtered);
}

/**
 * Recupera os modelos sugeridos (propostas aguardando aprovação) do storage.
 */
export async function getProposedTemplates(): Promise<ProposedTemplate[]> {
  try {
    if (typeof browser !== 'undefined' && browser?.storage?.local?.get) {
      const res = await browser.storage.local.get(PROPOSED_TEMPLATES_STORAGE_KEY);
      if (res?.[PROPOSED_TEMPLATES_STORAGE_KEY]) {
        return res[PROPOSED_TEMPLATES_STORAGE_KEY] as ProposedTemplate[];
      }
      return [];
    }
    if (typeof chrome !== 'undefined' && chrome?.storage?.local?.get) {
      return new Promise<ProposedTemplate[]>((resolve) => {
        chrome.storage.local.get([PROPOSED_TEMPLATES_STORAGE_KEY], (res: Record<string, unknown>) => {
          resolve((res?.[PROPOSED_TEMPLATES_STORAGE_KEY] as ProposedTemplate[]) || []);
        });
      });
    }
  } catch (err) {
    console.warn('[PingouNota:Reconciliação] Falha ao recuperar modelos propostos:', err);
  }
  return [...memoryProposedTemplatesForTesting];
}

/**
 * Salva a lista de modelos sugeridos no storage.
 */
export async function saveProposedTemplates(proposals: ProposedTemplate[]): Promise<void> {
  memoryProposedTemplatesForTesting = [...proposals];
  try {
    if (typeof browser !== 'undefined' && browser?.storage?.local?.set) {
      await browser.storage.local.set({ [PROPOSED_TEMPLATES_STORAGE_KEY]: proposals });
      return;
    }
    if (typeof chrome !== 'undefined' && chrome?.storage?.local?.set) {
      await new Promise<void>((resolve, reject) => {
        chrome.storage.local.set({ [PROPOSED_TEMPLATES_STORAGE_KEY]: proposals }, () => {
          if (chrome.runtime?.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
          } else {
            resolve();
          }
        });
      });
      return;
    }
  } catch (err) {
    console.warn('[PingouNota:Reconciliação] Falha ao salvar modelos propostos:', err);
  }
}

/**
 * Aprova um modelo sugerido, persistindo-o no Dexie e removendo a sugestão.
 */
export async function approveProposedTemplate(
  id: string,
  template: ServiceTemplate,
  dbInstance: PingouNotaDB = db,
): Promise<void> {
  await saveTemplate(template, dbInstance);
  const current = await getProposedTemplates();
  const filtered = current.filter((p) => p.id !== id);
  await saveProposedTemplates(filtered);
}

/**
 * Descarta um modelo sugerido sem salvá-lo no Dexie.
 */
export async function dismissProposedTemplate(id: string): Promise<void> {
  const current = await getProposedTemplates();
  const filtered = current.filter((p) => p.id !== id);
  await saveProposedTemplates(filtered);
}

/**
 * Normalizes date string (DD/MM/YYYY or ISO) into an ISO string.
 */
export function normalizeDateIso(dateStr?: string | null): string {
  if (!dateStr) return new Date().toISOString();
  const trimmed = dateStr.trim();
  if (!trimmed) return new Date().toISOString();

  // DD/MM/YYYY or DD-MM-YYYY
  const brMatch = trimmed.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (brMatch && brMatch[1] && brMatch[2] && brMatch[3]) {
    const day = brMatch[1].padStart(2, '0');
    const month = brMatch[2].padStart(2, '0');
    const year = brMatch[3];
    return new Date(`${year}-${month}-${day}T12:00:00.000Z`).toISOString();
  }

  const parsed = new Date(trimmed);
  if (!isNaN(parsed.getTime())) {
    return parsed.toISOString();
  }

  return new Date().toISOString();
}

/**
 * Upserts service takers extracted from Adaflow into db.takers.
 */
export async function importAdaflowTakers(
  takers: Array<{
    serviceTakerId?: string;
    name: string;
    document?: string | null;
    email?: string | null;
    phone?: string | null;
    address?: TakerProfile['address'];
  }>,
  dbInstance: PingouNotaDB = db,
): Promise<number> {
  if (!takers || takers.length === 0) return 0;

  let importedCount = 0;
  await dbInstance.transaction('rw', dbInstance.takers, async () => {
    for (const t of takers) {
      if (!t.name || !t.name.trim()) continue;
      const name = t.name.trim();
      const slug =
        name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '_')
          .replace(/^_+|_+$/g, '') || String(Date.now());
      const id = t.serviceTakerId || `taker_${slug}`;

      let existing = await dbInstance.takers.get(id);
      if (!existing && t.serviceTakerId) {
        existing = await dbInstance.takers
          .filter((taker) => taker.externalId === t.serviceTakerId)
          .first();
      }
      if (!existing) {
        existing = await dbInstance.takers.where('name').equalsIgnoreCase(name).first();
      }

      if (existing) {
        let changed = false;
        if (!existing.name && name) {
          existing.name = name;
          changed = true;
        }
        if (!existing.externalId && t.serviceTakerId) {
          existing.externalId = t.serviceTakerId;
          changed = true;
        }
        if (!existing.document && t.document) {
          existing.document = t.document;
          changed = true;
        }
        if (!existing.email && t.email) {
          existing.email = t.email;
          changed = true;
        }
        if (!existing.phone && t.phone) {
          existing.phone = t.phone;
          changed = true;
        }
        if (changed) {
          existing.updatedAt = new Date().toISOString();
          await dbInstance.takers.put(existing);
          importedCount++;
        }
      } else {
        const embeddedDoc = !t.document ? extractEmbeddedBrazilianDocument(name) : null;
        const resolvedDoc = t.document || embeddedDoc || null;
        let resolvedPhone = t.phone || null;
        if (embeddedDoc && resolvedPhone) {
          const cleanPhone = resolvedPhone.replace(/\D/g, '');
          if (cleanPhone && embeddedDoc.startsWith(cleanPhone)) {
            resolvedPhone = null;
          }
        }
        const isForeign = isForeignTakerName(name, resolvedDoc, t.address?.country);
        const newTaker: TakerProfile = {
          id,
          name,
          document: resolvedDoc,
          externalId: t.serviceTakerId || null,
          email: t.email || null,
          phone: resolvedPhone,
          address:
            t.address ||
            (isForeign
              ? {
                  line1: 'Exterior',
                  number: null,
                  neighborhood: null,
                  city: 'Exterior',
                  state: 'EX',
                  postalCode: '00000-000',
                  country: 'Exterior',
                }
              : {
                  line1: 'Importado Adaflow',
                  number: null,
                  neighborhood: null,
                  city: 'São Paulo',
                  state: 'SP',
                  postalCode: '01000-000',
                  country: 'Brasil',
                }),
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        await dbInstance.takers.put(newTaker);
        importedCount++;
      }
    }
  });

  console.info(`[PingouNota:Tomadores] 👥 ${takers.length} tomadores importados/atualizados da Adaflow.`);
  return importedCount;
}

/**
 * Reconciles parsed Adaflow declarations against Asaas payments in IndexedDB.
 * Updates matching payments in 'nao_declarado' or 'falha_adaflow' state to 'marcado_localmente'
 * with manualDeclaredAt inside an atomic Dexie transaction.
 */
export async function reconcileAdaflowDeclarations(
  declarations: AdaflowReconciledDeclaration[],
  dbInstance: PingouNotaDB = db,
  takers?: AdaflowImportedTaker[],
  templates?: AdaflowImportedTemplate[],
  unmatchedNotes?: Array<{
    adaflowNfseId: number;
    nfseNumber?: string;
    takerName?: string;
    date?: string;
    amountCents?: number;
    asaasPaymentId?: string | null;
    description?: string;
    requiresManualAction?: boolean;
    reason?: string;
  }>,
): Promise<ReconcileAdaflowResult> {
  // Propose takers rather than silent auto-insertion
  if (takers && takers.length > 0) {
    const existingTakers = await dbInstance.takers.toArray();
    const currentProposals = await getProposedTakers();
    const newProposals: ProposedTaker[] = [];

    for (const t of takers) {
      if (!t.name || !t.name.trim()) continue;
      const trimmedName = t.name.trim().toLowerCase();
      const extId = t.serviceTakerId?.trim();

      const inDb = existingTakers.some((dbTaker) => {
        if (extId && dbTaker.externalId === extId) return true;
        return dbTaker.name.trim().toLowerCase() === trimmedName;
      });
      if (inDb) continue;

      const inProposals =
        currentProposals.some((p) => {
          if (extId && p.serviceTakerId === extId) return true;
          return p.name.trim().toLowerCase() === trimmedName;
        }) ||
        newProposals.some((p) => {
          if (extId && p.serviceTakerId === extId) return true;
          return p.name.trim().toLowerCase() === trimmedName;
        });
      if (inProposals) continue;

      const slug =
        trimmedName
          .replace(/[^a-z0-9]+/g, '_')
          .replace(/^_+|_+$/g, '') || String(Date.now());
      const proposalId = extId || `prop_taker_${slug}`;

      newProposals.push(
        normalizeProposedTaker({
          id: proposalId,
          serviceTakerId: extId || undefined,
          name: t.name.trim(),
          document: t.document || null,
          email: t.email || null,
          phone: t.phone || null,
          address: t.address,
          discoveredFromNfse: t.discoveredFromNfse,
          suggestedAt: new Date().toISOString(),
        }),
      );
    }

    if (newProposals.length > 0) {
      await saveProposedTakers([...currentProposals, ...newProposals]);
      console.info(
        `[PingouNota:Tomadores] 💡 ${newProposals.length} novos tomadores sugeridos para aprovação do usuário.`,
      );
    }
  }

  // Propose templates rather than silent auto-insertion
  if (templates && templates.length > 0) {
    const existingTemplates = await dbInstance.templates.toArray();
    const currentProposals = await getProposedTemplates();
    const newProposals: ProposedTemplate[] = [];

    for (const tmpl of templates) {
      if (!tmpl.description || !tmpl.description.trim()) continue;
      const trimmedDesc = tmpl.description.trim().toLowerCase();
      const trimmedName = tmpl.name.trim().toLowerCase();

      const inDb = existingTemplates.some((dbTmpl) => {
        return (
          dbTmpl.description.trim().toLowerCase() === trimmedDesc ||
          dbTmpl.name.trim().toLowerCase() === trimmedName
        );
      });
      if (inDb) continue;

      const inProposals =
        currentProposals.some((p) => {
          return (
            p.description.trim().toLowerCase() === trimmedDesc ||
            p.name.trim().toLowerCase() === trimmedName
          );
        }) ||
        newProposals.some((p) => {
          return (
            p.description.trim().toLowerCase() === trimmedDesc ||
            p.name.trim().toLowerCase() === trimmedName
          );
        });
      if (inProposals) continue;

      const slug =
        trimmedName
          .replace(/[^a-z0-9]+/g, '_')
          .replace(/^_+|_+$/g, '') || String(Date.now());
      const proposalId = tmpl.id || `prop_tmpl_${slug}_${Math.random().toString(36).slice(2, 6)}`;

      newProposals.push({
        id: proposalId,
        name: tmpl.name.trim(),
        description: tmpl.description.trim(),
        cnae: tmpl.cnae || '6201-5/01',
        withholdTaxes: tmpl.withholdTaxes ?? false,
        discoveredFromNfse: tmpl.discoveredFromNfse,
        suggestedAt: new Date().toISOString(),
      });
    }

    if (newProposals.length > 0) {
      await saveProposedTemplates([...currentProposals, ...newProposals]);
      console.info(
        `[PingouNota:Modelos] 💡 ${newProposals.length} novos modelos sugeridos para aprovação do usuário.`,
      );
    }
  }

  // Deduplicate declarations and unmatchedNotes by adaflowNfseId
  const seenDeclIds = new Set<number>();
  const uniqueDeclarations: AdaflowReconciledDeclaration[] = [];
  for (const decl of declarations) {
    if (!seenDeclIds.has(decl.adaflowNfseId)) {
      seenDeclIds.add(decl.adaflowNfseId);
      uniqueDeclarations.push(decl);
    }
  }

  const seenNoteIds = new Set<number>(seenDeclIds);
  const uniqueUnmatchedNotes: NonNullable<typeof unmatchedNotes> = [];
  if (unmatchedNotes) {
    for (const note of unmatchedNotes) {
      if (!seenNoteIds.has(note.adaflowNfseId)) {
        seenNoteIds.add(note.adaflowNfseId);
        uniqueUnmatchedNotes.push(note);
      }
    }
  }

  console.info(
    `[PingouNota:Reconciliação] 🔄 Iniciando conciliação de ${uniqueDeclarations.length} notas com pagamentos locais...`,
  );

  let matchedCount = 0;
  let updatedCount = 0;
  let alreadyDeclaredCount = 0;
  let unmatchedCount = 0;

  const details: ReconciliationAuditRecord['details'] = [];

  await dbInstance.transaction('rw', dbInstance.payments, async () => {
    for (const decl of uniqueDeclarations) {
      const paymentId = (decl.paymentReferenceId || decl.asaasPaymentId)?.trim();
      if (!paymentId) continue;

      const payment = await dbInstance.payments
        .where('sourcePaymentId')
        .equals(paymentId)
        .first();

      if (payment) {
        matchedCount++;
        const providerLabel = payment.provider === 'husky' ? 'Husky' : 'Asaas';
        if (
          payment.declarationState === 'nao_declarado' ||
          payment.declarationState === 'falha_adaflow'
        ) {
          payment.declarationState = 'marcado_localmente';
          payment.manualDeclaredAt = decl.date
            ? normalizeDateIso(decl.date)
            : new Date().toISOString();
          payment.linkedAdaflowId = decl.adaflowNfseId;
          payment.linkedNfseNumber = decl.nfseNumber || String(decl.adaflowNfseId);
          payment.reconciliationMethod = 'exact_id';
          payment.reconciledAt = new Date().toISOString();
          payment.matchScore = 100;
          await dbInstance.payments.put(payment);
          updatedCount++;
          console.info(
            `[PingouNota:Reconciliação] ✅ Pagamento/Transferência ${paymentId} (${providerLabel}): marcada como DECLARADA (Nota ${decl.nfseNumber || decl.adaflowNfseId}, Emissão: ${decl.date || 'N/A'})`,
          );
          const detailItem: ReconciliationAuditRecord['details'][number] = {
            asaasPaymentId: paymentId,
            paymentReferenceId: paymentId,
            provider: payment.provider,
            nfseNumber: decl.nfseNumber,
            adaflowNfseId: decl.adaflowNfseId,
            date: decl.date,
            amountCents: decl.amountCents,
            description: decl.description,
            status: 'updated',
            requiresManualAction: false,
          };
          if (decl.takerName) detailItem.takerName = decl.takerName;
          details.push(detailItem);
        } else {
          if (
            payment.linkedAdaflowId == null ||
            !payment.linkedNfseNumber ||
            !payment.reconciliationMethod
          ) {
            payment.linkedAdaflowId = decl.adaflowNfseId;
            payment.linkedNfseNumber = decl.nfseNumber || String(decl.adaflowNfseId);
            payment.reconciliationMethod = payment.reconciliationMethod || 'exact_id';
            payment.reconciledAt = payment.reconciledAt || new Date().toISOString();
            payment.matchScore = payment.matchScore ?? 100;
            await dbInstance.payments.put(payment);
          }
          alreadyDeclaredCount++;
          console.info(
            `[PingouNota:Reconciliação] ℹ️ Pagamento/Transferência ${paymentId} (${providerLabel}): já estava declarada anteriormente.`,
          );
          const detailItem: ReconciliationAuditRecord['details'][number] = {
            asaasPaymentId: paymentId,
            paymentReferenceId: paymentId,
            provider: payment.provider,
            nfseNumber: decl.nfseNumber,
            adaflowNfseId: decl.adaflowNfseId,
            date: decl.date,
            amountCents: decl.amountCents,
            description: decl.description,
            status: 'already_declared',
            requiresManualAction: false,
          };
          if (decl.takerName) detailItem.takerName = decl.takerName;
          details.push(detailItem);
        }
      } else {
        unmatchedCount++;
        console.warn(
          `[PingouNota:Reconciliação] ⚠️ [Atenção: Ação Manual Requerida] Pagamento/Transferência ${paymentId} (Nota ${decl.nfseNumber || decl.adaflowNfseId}): não encontrada na base local de pagamentos. Requer conferência manual.`,
        );
        const detailItem: ReconciliationAuditRecord['details'][number] = {
          asaasPaymentId: paymentId,
          paymentReferenceId: paymentId,
          nfseNumber: decl.nfseNumber,
          adaflowNfseId: decl.adaflowNfseId,
          date: decl.date,
          amountCents: decl.amountCents,
          description: decl.description,
          status: 'not_found',
          requiresManualAction: true,
        };
        if (decl.takerName) detailItem.takerName = decl.takerName;
        details.push(detailItem);
      }
    }

    if (uniqueUnmatchedNotes.length > 0) {
      const allPayments = await dbInstance.payments.toArray();
      const notesById = new Map<number, { amountCents?: number }>();
      for (const decl of uniqueDeclarations) {
        if (decl.amountCents != null && decl.amountCents > 0) {
          notesById.set(decl.adaflowNfseId, decl);
        }
      }
      for (const note of uniqueUnmatchedNotes) {
        if (note.amountCents != null && note.amountCents > 0) {
          notesById.set(note.adaflowNfseId, note);
        }
      }

      for (const p of allPayments) {
        if (
          p.linkedAdaflowId != null &&
          p.reconciliationMethod === 'user_approved_suggestion'
        ) {
          const linkedNote = notesById.get(p.linkedAdaflowId);
          if (
            linkedNote &&
            linkedNote.amountCents &&
            linkedNote.amountCents > 0 &&
            p.amountCents
          ) {
            const isExactAmt =
              p.amountCents === linkedNote.amountCents ||
              p.foreignAmountCents === linkedNote.amountCents;
            const diffRatio =
              Math.abs(linkedNote.amountCents - p.amountCents) /
              Math.max(linkedNote.amountCents, p.amountCents);
            if (!isExactAmt && diffRatio > 0.001) {
              p.declarationState = 'nao_declarado';
              p.manualDeclaredAt = null;
              delete p.linkedNfseNumber;
              delete p.linkedAdaflowId;
              delete p.reconciliationMethod;
              delete p.reconciledAt;
              delete p.matchScore;
              await dbInstance.payments.put(p);
            }
          }
        }
      }

      const remainingUnmatchedNotes: typeof uniqueUnmatchedNotes = [];

      for (const note of uniqueUnmatchedNotes) {
        const alreadyLinkedPayment = allPayments.find(
          (p) =>
            p.linkedAdaflowId === note.adaflowNfseId &&
            (p.declarationState === 'marcado_localmente' ||
              p.declarationState === 'emitida_adaflow'),
        );

        if (alreadyLinkedPayment) {
          matchedCount++;
          alreadyDeclaredCount++;
          const refId =
            alreadyLinkedPayment.sourcePaymentId || alreadyLinkedPayment.recordKey;
          const detailItem: ReconciliationAuditRecord['details'][number] = {
            asaasPaymentId: note.asaasPaymentId || '',
            paymentReferenceId: refId,
            provider: alreadyLinkedPayment.provider,
            nfseNumber: note.nfseNumber,
            adaflowNfseId: note.adaflowNfseId,
            date: note.date,
            amountCents: note.amountCents,
            description: note.description,
            status: 'already_declared',
            requiresManualAction: false,
          };
          if (note.takerName) detailItem.takerName = note.takerName;
          details.push(detailItem);
        } else {
          remainingUnmatchedNotes.push(note);
        }
      }

      if (remainingUnmatchedNotes.length > 0) {
        const availableUnlinkedPayments = allPayments.filter(
          (p) =>
            p.linkedAdaflowId == null &&
            p.linkedNfseNumber == null &&
            p.declarationState !== 'emitida_adaflow' &&
            (p.declarationState !== 'marcado_localmente' ||
              (p.reconciliationMethod == null &&
                remainingUnmatchedNotes.some(
                  (n) =>
                    n.amountCents != null &&
                    n.amountCents > 0 &&
                    n.amountCents === p.amountCents,
                ))),
        );

        const noteDecls: AdaflowReconciledDeclaration[] = remainingUnmatchedNotes.map((n) => {
          const noteRefId = (n as any).paymentReferenceId || n.asaasPaymentId || '';
          return {
            asaasPaymentId: noteRefId,
            paymentReferenceId: noteRefId,
            adaflowNfseId: n.adaflowNfseId,
            nfseNumber: n.nfseNumber,
            date: n.date,
            amountCents: n.amountCents,
            description: n.description,
            takerName: n.takerName,
          };
        });

        const candidates = findBestMatchCandidates(
          noteDecls,
          availableUnlinkedPayments,
          85,
        );

        for (let i = 0; i < remainingUnmatchedNotes.length; i++) {
          const note = remainingUnmatchedNotes[i]!;
          const candidate = candidates[i];

          if (
            candidate &&
            !candidate.hasConflict &&
            candidate.suggestedPayment &&
            candidate.matchScore >= 85
          ) {
            const payment = candidate.suggestedPayment;
            const wasAlreadyMarkedLocally =
              payment.declarationState === 'marcado_localmente';
            payment.declarationState = 'marcado_localmente';
            payment.manualDeclaredAt = note.date
              ? normalizeDateIso(note.date)
              : new Date().toISOString();
            payment.linkedAdaflowId = note.adaflowNfseId;
            payment.linkedNfseNumber = note.nfseNumber || String(note.adaflowNfseId);
            payment.reconciliationMethod = 'user_approved_suggestion';
            payment.reconciledAt = new Date().toISOString();
            payment.matchScore = candidate.matchScore;
            await dbInstance.payments.put(payment);

            matchedCount++;
            if (wasAlreadyMarkedLocally) {
              alreadyDeclaredCount++;
            } else {
              updatedCount++;
            }
            const refId = payment.sourcePaymentId || payment.recordKey;
            const providerLabel = payment.provider === 'husky' ? 'Husky' : 'Asaas';
            console.info(
              `[PingouNota:Reconciliação] ✅ Auto-conciliada Nota ${note.nfseNumber || note.adaflowNfseId} -> ${providerLabel} ${refId} (${candidate.matchScore}% Match)`,
            );
            const detailItem: ReconciliationAuditRecord['details'][number] = {
              asaasPaymentId: note.asaasPaymentId || '',
              paymentReferenceId: refId,
              provider: payment.provider,
              nfseNumber: note.nfseNumber,
              adaflowNfseId: note.adaflowNfseId,
              date: note.date,
              amountCents: note.amountCents,
              description: note.description,
              status: wasAlreadyMarkedLocally ? 'already_declared' : 'updated',
              requiresManualAction: false,
            };
            if (note.takerName) detailItem.takerName = note.takerName;
            details.push(detailItem);
          } else {
            unmatchedCount++;
            console.warn(
              `[PingouNota:Reconciliação] ⚠️ [Atenção: Ação Manual Requerida] Nota ${note.nfseNumber || note.adaflowNfseId} (${note.takerName || 'sem tomador'}): sem referência identificada na descrição. Requer conferência manual.`,
            );
            const noteRefId = (note as any).paymentReferenceId || note.asaasPaymentId || '';
            const detailItem: ReconciliationAuditRecord['details'][number] = {
              asaasPaymentId: noteRefId,
              paymentReferenceId: noteRefId,
              nfseNumber: note.nfseNumber,
              adaflowNfseId: note.adaflowNfseId,
              date: note.date,
              amountCents: note.amountCents,
              description: note.description,
              status: 'not_found',
              requiresManualAction: true,
              reason: note.reason || 'Pagamento não encontrado na base local de pagamentos.',
            };
            if (note.takerName) detailItem.takerName = note.takerName;
            details.push(detailItem);
          }
        }
      }
    }
  });

  const totalDeclarationsFound =
    uniqueDeclarations.length + uniqueUnmatchedNotes.length;

  const audit: ReconciliationAuditRecord = {
    timestamp: new Date().toISOString(),
    declarationsFound: totalDeclarationsFound,
    matchedCount,
    updatedCount,
    alreadyDeclaredCount,
    unmatchedCount,
    details,
  };

  await saveLastReconciliationAudit(audit);

  console.info(
    `[PingouNota:Reconciliação] 📊 Conciliação finalizada: ${matchedCount} correspondências (${updatedCount} recém-marcadas, ${alreadyDeclaredCount} já declaradas, ${unmatchedCount} não encontradas nos pagamentos locais).`,
  );

  return {
    matchedCount,
    updatedCount,
    declarationsFound: totalDeclarationsFound,
    audit,
  };
}

/**
 * Self-heals stale mismatched user_approved_suggestion links in IndexedDB
 * using the cached last_reconciliation_audit without needing an active Adaflow re-scrape.
 */
export async function healStaleReconciliationFromAudit(
  dbInstance: PingouNotaDB = db,
): Promise<boolean> {
  const audit = await getLastReconciliationAudit();
  if (!audit || !audit.details || audit.details.length === 0) {
    return false;
  }

  const allHaveKnownAmount = audit.details.every(
    (d) => d.amountCents != null && d.amountCents > 0,
  );
  if (!allHaveKnownAmount) {
    return false;
  }

  const allPayments = await dbInstance.payments.toArray();
  const notesById = new Map<number, ReconciliationAuditRecord['details'][number]>();
  for (const d of audit.details) {
    if (!notesById.has(d.adaflowNfseId)) {
      notesById.set(d.adaflowNfseId, d);
    }
  }

  const hasStaleMismatchedLink = allPayments.some((p) => {
    if (p.linkedAdaflowId == null || p.reconciliationMethod !== 'user_approved_suggestion') {
      return false;
    }
    const note = notesById.get(p.linkedAdaflowId);
    if (!note || !note.amountCents || note.amountCents <= 0 || !p.amountCents) {
      return false;
    }
    const isExactAmt =
      p.amountCents === note.amountCents || p.foreignAmountCents === note.amountCents;
    const diffRatio =
      Math.abs(note.amountCents - p.amountCents) /
      Math.max(note.amountCents, p.amountCents);
    return !isExactAmt && diffRatio > 0.001;
  });

  if (!hasStaleMismatchedLink) {
    return false;
  }

  const declarations: AdaflowReconciledDeclaration[] = [];
  const unmatchedNotes: Array<{
    adaflowNfseId: number;
    nfseNumber?: string;
    takerName?: string;
    date?: string;
    amountCents?: number;
    asaasPaymentId?: string | null;
    description?: string;
    requiresManualAction?: boolean;
    reason?: string;
  }> = [];

  for (const d of notesById.values()) {
    const linkedPayment = allPayments.find((p) => p.linkedAdaflowId === d.adaflowNfseId);
    const extractedId = extractPaymentReferenceId(d.description);
    const isExplicitlyLinked =
      linkedPayment &&
      (linkedPayment.reconciliationMethod === 'exact_id' ||
        linkedPayment.reconciliationMethod === 'manual_link');

    if (isExplicitlyLinked || extractedId) {
      const refId = extractedId || d.paymentReferenceId || d.asaasPaymentId;
      declarations.push({
        asaasPaymentId: refId,
        paymentReferenceId: refId,
        adaflowNfseId: d.adaflowNfseId,
        nfseNumber: d.nfseNumber,
        date: d.date,
        amountCents: d.amountCents,
        description: d.description,
        takerName: d.takerName,
      });
    } else {
      unmatchedNotes.push({
        adaflowNfseId: d.adaflowNfseId,
        nfseNumber: d.nfseNumber,
        takerName: d.takerName,
        date: d.date,
        amountCents: d.amountCents,
        asaasPaymentId: null,
        description: d.description,
        requiresManualAction: d.requiresManualAction,
        reason: d.reason,
      });
    }
  }

  await reconcileAdaflowDeclarations(
    declarations,
    dbInstance,
    undefined,
    undefined,
    unmatchedNotes,
  );
  return true;
}

export interface LinkPaymentToNfseParams {
  provider: PaymentProvider;
  recordKey: string;
  nfseNumber?: string;
  adaflowNfseId?: number;
  method: ReconciliationMethod;
  matchScore?: number;
  dbInstance?: PingouNotaDB;
}

export interface UnlinkPaymentFromNfseParams {
  provider: PaymentProvider;
  recordKey: string;
  dbInstance?: PingouNotaDB;
}

function recomputeAuditCounts(audit: ReconciliationAuditRecord): void {
  let matchedCount = 0;
  let updatedCount = 0;
  let alreadyDeclaredCount = 0;
  let unmatchedCount = 0;

  for (const d of audit.details) {
    if (d.status === 'updated') {
      matchedCount++;
      updatedCount++;
    } else if (d.status === 'already_declared') {
      matchedCount++;
      alreadyDeclaredCount++;
    } else {
      unmatchedCount++;
    }
  }

  audit.matchedCount = matchedCount;
  audit.updatedCount = updatedCount;
  audit.alreadyDeclaredCount = alreadyDeclaredCount;
  audit.unmatchedCount = unmatchedCount;
}

/**
 * Links a payment to an NFSe declaration in Dexie atomically with audit metadata.
 */
export async function linkPaymentToNfse(params: LinkPaymentToNfseParams): Promise<void> {
  const targetDb = params.dbInstance || db;
  await targetDb.transaction('rw', targetDb.payments, async () => {
    const payment = await targetDb.payments.get([params.provider, params.recordKey]);
    if (!payment) {
      throw new Error(`Payment [${params.provider}, ${params.recordKey}] not found`);
    }
    payment.declarationState = 'marcado_localmente';
    payment.manualDeclaredAt = new Date().toISOString();
    payment.linkedNfseNumber = params.nfseNumber;
    payment.linkedAdaflowId = params.adaflowNfseId;
    payment.reconciliationMethod = params.method;
    payment.reconciledAt = new Date().toISOString();
    if (params.matchScore !== undefined) {
      payment.matchScore = params.matchScore;
    } else {
      delete payment.matchScore;
    }
    await targetDb.payments.put(payment);
  });

  if (params.adaflowNfseId != null) {
    const currentAudit = await getLastReconciliationAudit();
    if (currentAudit) {
      let modified = false;
      for (const d of currentAudit.details) {
        if (d.adaflowNfseId === params.adaflowNfseId && d.status === 'not_found') {
          d.status = 'updated';
          d.requiresManualAction = false;
          d.provider = params.provider;
          modified = true;
        }
      }
      if (modified) {
        recomputeAuditCounts(currentAudit);
        await saveLastReconciliationAudit(currentAudit);
      }
    }
  }
}

/**
 * Unlinks a payment from an NFSe declaration in Dexie atomically, reverting state and clearing audit metadata.
 */
export async function unlinkPaymentFromNfse(params: UnlinkPaymentFromNfseParams): Promise<void> {
  const targetDb = params.dbInstance || db;
  let oldLinkedAdaflowId: number | undefined;

  await targetDb.transaction('rw', targetDb.payments, async () => {
    const payment = await targetDb.payments.get([params.provider, params.recordKey]);
    if (!payment) return;
    oldLinkedAdaflowId = payment.linkedAdaflowId;
    payment.declarationState = 'nao_declarado';
    payment.manualDeclaredAt = null;
    delete payment.linkedNfseNumber;
    delete payment.linkedAdaflowId;
    delete payment.reconciliationMethod;
    delete payment.reconciledAt;
    delete payment.matchScore;
    await targetDb.payments.put(payment);
  });

  if (oldLinkedAdaflowId != null) {
    const currentAudit = await getLastReconciliationAudit();
    if (currentAudit) {
      let modified = false;
      for (const d of currentAudit.details) {
        if (d.adaflowNfseId === oldLinkedAdaflowId) {
          d.status = 'not_found';
          d.requiresManualAction = true;
          modified = true;
        }
      }
      if (modified) {
        recomputeAuditCounts(currentAudit);
        await saveLastReconciliationAudit(currentAudit);
      }
    }
  }
}

/**
 * Unmarks and unlinks all declared/linked payments in Dexie atomically, reverting them to nao_declarado.
 */
export async function unlinkAllPaymentsFromNfse(
  dbInstance: PingouNotaDB = db,
): Promise<number> {
  let unmarkedCount = 0;

  await dbInstance.transaction('rw', dbInstance.payments, async () => {
    const allPayments = await dbInstance.payments.toArray();
    for (const p of allPayments) {
      if (
        p.declarationState === 'marcado_localmente' ||
        p.linkedAdaflowId != null ||
        p.linkedNfseNumber != null
      ) {
        p.declarationState = 'nao_declarado';
        p.manualDeclaredAt = null;
        delete p.linkedNfseNumber;
        delete p.linkedAdaflowId;
        delete p.reconciliationMethod;
        delete p.reconciledAt;
        delete p.matchScore;
        await dbInstance.payments.put(p);
        unmarkedCount++;
      }
    }
  });

  const currentAudit = await getLastReconciliationAudit();
  if (currentAudit) {
    for (const d of currentAudit.details) {
      d.status = 'not_found';
      d.requiresManualAction = true;
    }
    currentAudit.matchedCount = 0;
    currentAudit.updatedCount = 0;
    currentAudit.alreadyDeclaredCount = 0;
    currentAudit.unmatchedCount = currentAudit.details.length;
    await saveLastReconciliationAudit(currentAudit);
  }

  return unmarkedCount;
}

/**
 * Triggers a direct Adaflow NFSe fetch and reconciliation from the extension context (sidepanel/background),
 * falling back to TRIGGER_ADAFLOW_SYNC if no invoices are returned directly.
 */
export async function syncAdaflowFromExtension(
  dbInstance: PingouNotaDB = db,
): Promise<ReconcileAdaflowResult | null> {
  await setAdaflowSyncState({
    isSyncing: true,
    progressMessage: 'Sincronizando notas fiscais emitidas na Adaflow...',
    updatedAt: new Date().toISOString(),
  });

  try {
    const scraped = await fetchAdaflowDeclarations({
      startUrl: 'https://app.adaflow.com/nfses',
      onProgress: async ({ currentPage }) => {
        await setAdaflowSyncState({
          isSyncing: true,
          progressMessage: `Escaneando página ${currentPage} de notas na Adaflow...`,
          currentPage,
          updatedAt: new Date().toISOString(),
        });
      },
    });

    if (scraped.declarations.length > 0 || scraped.unmatchedNotes.length > 0) {
      const res = await reconcileAdaflowDeclarations(
        scraped.declarations,
        dbInstance,
        scraped.takers,
        scraped.templates,
        scraped.unmatchedNotes,
      );

      await setAdaflowSyncState({
        isSyncing: false,
        updatedAt: new Date().toISOString(),
      });

      try {
        await browser.runtime.sendMessage({
          type: 'ADAFLOW_RECONCILIATION_COMPLETED',
          matchedCount: res.matchedCount,
          updatedCount: res.updatedCount,
          declarationsFound: res.declarationsFound,
        });
      } catch {
        // Ignore if no listeners
      }

      return res;
    }

    if (scraped.totalInvoicesFound === 0) {
      try {
        await browser.runtime.sendMessage({ type: 'TRIGGER_ADAFLOW_SYNC' });
      } catch {
        await setAdaflowSyncState({
          isSyncing: false,
          updatedAt: new Date().toISOString(),
        });
      }
      return null;
    }

    await setAdaflowSyncState({
      isSyncing: false,
      updatedAt: new Date().toISOString(),
    });
    return null;
  } catch (err) {
    console.warn('[PingouNota:Reconciliação] Falha no sync direto Adaflow, acionando fallback:', err);
    try {
      await browser.runtime.sendMessage({ type: 'TRIGGER_ADAFLOW_SYNC' });
    } catch {
      await setAdaflowSyncState({
        isSyncing: false,
        updatedAt: new Date().toISOString(),
      });
    }
    return null;
  }
}
