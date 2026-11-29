import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { db, type PingouNotaDB } from '../../../src/storage/database';
import type { Payment } from '../../../src/domain/payment';
import {
  findBestMatchCandidates,
  type ReconciliationCandidate,
} from '../../../src/services/adaflow-matching-engine';
import {
  getLastReconciliationAudit,
  linkPaymentToNfse,
  unlinkPaymentFromNfse,
  type ReconciliationAuditRecord,
  RECONCILIATION_AUDIT_STORAGE_KEY,
} from '../../../src/services/adaflow-reconciliation';
import {
  getAdaflowSyncState,
  setAdaflowSyncState,
  type AdaflowSyncState,
  ADAFLOW_SYNC_STATE_STORAGE_KEY,
} from '../../../src/services/adaflow-sync-state';
import type { AdaflowReconciledDeclaration } from '../../../src/services/adaflow-scraper';
import { fetchAsaasPaymentById } from '../../../src/services/adapters';
import { processObservedPayments } from '../../../src/services/scan-coordinator';
import SuggestionPairCard, {
  formatCurrencyPtBr,
  formatDisplayDate,
  formatNfseDisplayNumber,
} from '../components/SuggestionPairCard';
import UnmatchedNoteCard from '../components/UnmatchedNoteCard';
import { browser } from 'wxt/browser';

export interface ReconciliationScreenProps {
  dbInstance?: PingouNotaDB;
  declarations?: AdaflowReconciledDeclaration[];
  audit?: ReconciliationAuditRecord | null;
  syncState?: AdaflowSyncState | null;
  onSyncAdaflow?: () => Promise<void> | void;
}

export type ReconciliationSegment = 'sugestoes' | 'pendentes' | 'conciliados';

export function useLiveQuery<T>(
  querier: () => Promise<T> | T,
  deps: React.DependencyList = [],
  defaultValue?: T,
): T | undefined {
  const [value, setValue] = useState<T | undefined>(defaultValue);

  useEffect(() => {
    let mounted = true;
    Promise.resolve(querier())
      .then((res) => {
        if (mounted) setValue(res);
      })
      .catch((err) => {
        console.warn('[PingouNota:useLiveQuery] Erro na consulta inicial:', err);
      });

    const subscription = liveQuery(querier).subscribe({
      next: (val) => {
        if (mounted) setValue(val);
      },
      error: (err) => {
        console.warn('[PingouNota:useLiveQuery] Erro no liveQuery:', err);
      },
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, deps);

  return value;
}

export const ReconciliationScreen: React.FC<ReconciliationScreenProps> = ({
  dbInstance,
  declarations: propDeclarations,
  audit: propAudit,
  syncState: propSyncState,
  onSyncAdaflow,
}) => {
  const targetDb = useMemo(() => dbInstance || db, [dbInstance]);

  const [activeSegment, setActiveSegment] = useState<ReconciliationSegment>('sugestoes');
  const [internalAudit, setInternalAudit] = useState<ReconciliationAuditRecord | null>(null);
  const [internalSyncState, setInternalSyncState] = useState<AdaflowSyncState | null>(null);
  const [isSyncingLocal, setIsSyncingLocal] = useState<boolean>(false);
  const [isApprovingBatch, setIsApprovingBatch] = useState<boolean>(false);
  const [approvingId, setApprovingId] = useState<number | null>(null);
  const [linkingDeclId, setLinkingDeclId] = useState<number | null>(null);
  const [searchingAsaasId, setSearchingAsaasId] = useState<string | null>(null);
  const [unlinkingKey, setUnlinkingKey] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Live query for all payments in Dexie
  const livePayments = useLiveQuery(() => targetDb.payments.toArray(), [targetDb], []);
  const allPayments = livePayments ?? [];

  const isControlledAudit = propAudit !== undefined;
  const activeAudit = isControlledAudit ? propAudit : internalAudit;

  const isControlledSync = propSyncState !== undefined;
  const activeSyncState = isControlledSync ? propSyncState : internalSyncState;

  const loadStorageData = useCallback(async () => {
    try {
      const [auditData, syncData] = await Promise.all([
        getLastReconciliationAudit(),
        getAdaflowSyncState(),
      ]);
      if (!isControlledAudit) setInternalAudit(auditData);
      if (!isControlledSync) setInternalSyncState(syncData);
    } catch (err) {
      console.warn('[PingouNota:ReconciliationScreen] Falha ao carregar estado do storage:', err);
    }
  }, [isControlledAudit, isControlledSync]);

  useEffect(() => {
    loadStorageData();

    const onStorageChanged = (changes: Record<string, unknown>) => {
      if (changes[RECONCILIATION_AUDIT_STORAGE_KEY] || changes[ADAFLOW_SYNC_STATE_STORAGE_KEY]) {
        loadStorageData();
      }
    };

    const onRuntimeMessage = (message: unknown) => {
      if (!message || typeof message !== 'object') return;
      const msg = message as { type?: string };
      if (
        msg.type === 'ADAFLOW_RECONCILIATION_COMPLETED' ||
        msg.type === 'ADAFLOW_RECONCILIATION_OBSERVED'
      ) {
        loadStorageData();
      }
    };

    try {
      browser?.storage?.onChanged?.addListener?.(onStorageChanged);
      browser?.runtime?.onMessage?.addListener?.(onRuntimeMessage);
    } catch {
      // Ignore in non-extension environments
    }

    return () => {
      try {
        browser?.storage?.onChanged?.removeListener?.(onStorageChanged);
        browser?.runtime?.onMessage?.removeListener?.(onRuntimeMessage);
      } catch {
        // Ignore
      }
    };
  }, [loadStorageData]);

  // Derive declarations to process
  const declarations = useMemo<AdaflowReconciledDeclaration[]>(() => {
    if (propDeclarations) return propDeclarations;
    if (!activeAudit?.details) return [];
    const seen = new Set<number>();
    const result: AdaflowReconciledDeclaration[] = [];
    for (const d of activeAudit.details) {
      if (seen.has(d.adaflowNfseId)) continue;
      seen.add(d.adaflowNfseId);
      result.push({
        asaasPaymentId: d.asaasPaymentId,
        paymentReferenceId: d.paymentReferenceId || d.asaasPaymentId,
        adaflowNfseId: d.adaflowNfseId,
        nfseNumber: d.nfseNumber,
        date: d.date,
        amountCents: d.amountCents,
        description: d.description,
        takerName: d.takerName,
      });
    }
    return result;
  }, [propDeclarations, activeAudit]);

  // Set of linked Adaflow IDs
  const linkedAdaflowIds = useMemo(() => {
    const ids = new Set<number>();
    for (const p of allPayments) {
      if (p.linkedAdaflowId != null) {
        ids.add(p.linkedAdaflowId);
      }
    }

    const declaredPayments = allPayments.filter(
      (p) =>
        p.declarationState === 'marcado_localmente' ||
        p.declarationState === 'emitida_adaflow',
    );
    const declaredSourceIds = new Set(
      declaredPayments
        .map((p) => p.sourcePaymentId?.trim())
        .filter((id): id is string => Boolean(id)),
    );
    const declaredRecordKeys = new Set(
      declaredPayments.map((p) => p.recordKey.trim()).filter(Boolean),
    );

    for (const d of activeAudit?.details ?? []) {
      const refId = (d.paymentReferenceId || d.asaasPaymentId)?.trim();
      const isDeclaredInDb =
        (refId && (declaredSourceIds.has(refId) || declaredRecordKeys.has(refId))) ||
        declaredPayments.some((p) => p.linkedAdaflowId === d.adaflowNfseId);

      if (
        (d.status === 'updated' ||
          d.status === 'already_declared' ||
          (refId && declaredSourceIds.has(refId))) &&
        isDeclaredInDb
      ) {
        ids.add(d.adaflowNfseId);
      }
    }

    return ids;
  }, [allPayments, activeAudit]);

  // Unlinked declarations (not yet linked to any payment in Dexie)
  const unlinkedDeclarations = useMemo(() => {
    return declarations.filter((d) => !linkedAdaflowIds.has(d.adaflowNfseId));
  }, [declarations, linkedAdaflowIds]);

  // Payments available for linking
  const unlinkedPayments = useMemo(() => {
    return allPayments.filter(
      (p) =>
        p.linkedAdaflowId == null &&
        p.linkedNfseNumber == null &&
        p.declarationState !== 'marcado_localmente' &&
        p.declarationState !== 'emitida_adaflow',
    );
  }, [allPayments]);

  // Candidates computed by matching engine
  const candidates = useMemo(() => {
    return findBestMatchCandidates(unlinkedDeclarations, unlinkedPayments);
  }, [unlinkedDeclarations, unlinkedPayments]);

  const suggestions = useMemo(() => {
    return candidates.filter((c) => c.suggestedPayment !== null);
  }, [candidates]);

  const safeSuggestions = useMemo(() => {
    return suggestions.filter((c) => !c.hasConflict && c.suggestedPayment !== null);
  }, [suggestions]);

  const pendentes = useMemo(() => {
    return candidates.filter((c) => c.suggestedPayment === null);
  }, [candidates]);

  const conciliados = useMemo(() => {
    return allPayments.filter(
      (p) =>
        p.linkedNfseNumber != null ||
        p.linkedAdaflowId != null ||
        p.declarationState === 'marcado_localmente' ||
        p.declarationState === 'emitida_adaflow',
    );
  }, [allPayments]);

  const isSyncing = Boolean(activeSyncState?.isSyncing || isSyncingLocal);

  const handleSync = async () => {
    setIsSyncingLocal(true);
    try {
      if (onSyncAdaflow) {
        await onSyncAdaflow();
      } else {
        await setAdaflowSyncState({
          isSyncing: true,
          updatedAt: new Date().toISOString(),
        });
        try {
          await browser.runtime.sendMessage({ type: 'TRIGGER_ADAFLOW_SYNC' });
        } catch {
          // Fallback or ignore
        }
      }
    } catch (err) {
      console.warn('[PingouNota:ReconciliationScreen] Erro na sincronização Adaflow:', err);
    } finally {
      setIsSyncingLocal(false);
    }
  };

  const handleApproveSuggestion = async (candidate: ReconciliationCandidate) => {
    if (!candidate.suggestedPayment) return;
    setActionError(null);
    setApprovingId(candidate.declaration.adaflowNfseId);
    try {
      await linkPaymentToNfse({
        provider: candidate.suggestedPayment.provider,
        recordKey: candidate.suggestedPayment.recordKey,
        nfseNumber: candidate.declaration.nfseNumber,
        adaflowNfseId: candidate.declaration.adaflowNfseId,
        method: 'user_approved_suggestion',
        matchScore: candidate.matchScore,
        dbInstance: targetDb,
      });
    } catch (err) {
      console.error('[PingouNota:ReconciliationScreen] Falha ao aprovar união:', err);
      setActionError('Não foi possível aprovar a união. Tente novamente.');
    } finally {
      setApprovingId(null);
    }
  };

  const handleBatchApprove = async () => {
    if (safeSuggestions.length === 0) return;
    setActionError(null);
    setIsApprovingBatch(true);
    try {
      const approvedKeys = new Set<string>();
      for (const item of safeSuggestions) {
        if (!item.suggestedPayment) continue;
        const key = item.suggestedPayment.recordKey;
        if (approvedKeys.has(key)) continue;
        approvedKeys.add(key);

        await linkPaymentToNfse({
          provider: item.suggestedPayment.provider,
          recordKey: item.suggestedPayment.recordKey,
          nfseNumber: item.declaration.nfseNumber,
          adaflowNfseId: item.declaration.adaflowNfseId,
          method: 'user_approved_suggestion',
          matchScore: item.matchScore,
          dbInstance: targetDb,
        });
      }
    } catch (err) {
      console.error('[PingouNota:ReconciliationScreen] Falha ao aprovar em lote:', err);
      setActionError('Ocorreu um erro ao aprovar algumas sugestões em lote.');
    } finally {
      setIsApprovingBatch(false);
    }
  };

  const handleSearchAsaas = async (asaasId: string) => {
    setActionError(null);
    setSearchingAsaasId(asaasId);
    try {
      const observed = await fetchAsaasPaymentById(asaasId);
      if (observed) {
        await processObservedPayments([observed], new Date().toISOString(), targetDb);
      } else {
        setActionError(`Cobrança #${asaasId} não foi encontrada no Asaas.`);
      }
    } catch (err) {
      console.warn('[PingouNota:ReconciliationScreen] Erro ao buscar cobrança no Asaas:', err);
      setActionError(`Erro ao buscar cobrança #${asaasId}. Verifique se você está autenticado no Asaas.`);
    } finally {
      setSearchingAsaasId(null);
    }
  };

  const handleManualLink = async (
    decl: AdaflowReconciledDeclaration,
    payment: Payment,
  ) => {
    setActionError(null);
    setLinkingDeclId(decl.adaflowNfseId);
    try {
      await linkPaymentToNfse({
        provider: payment.provider,
        recordKey: payment.recordKey,
        nfseNumber: decl.nfseNumber,
        adaflowNfseId: decl.adaflowNfseId,
        method: 'manual_link',
        dbInstance: targetDb,
      });
    } catch (err) {
      console.error('[PingouNota:ReconciliationScreen] Falha ao vincular manualmente:', err);
      setActionError('Falha ao vincular o pagamento. Tente novamente.');
    } finally {
      setLinkingDeclId(null);
    }
  };

  const handleUnlinkPayment = async (payment: Payment) => {
    setActionError(null);
    setUnlinkingKey(payment.recordKey);
    try {
      await unlinkPaymentFromNfse({
        provider: payment.provider,
        recordKey: payment.recordKey,
        dbInstance: targetDb,
      });
    } catch (err) {
      console.error('[PingouNota:ReconciliationScreen] Falha ao desvincular pagamento:', err);
      setActionError('Falha ao desvincular o pagamento.');
    } finally {
      setUnlinkingKey(null);
    }
  };

  return (
    <div className="reconciliation-screen" data-testid="reconciliation-screen">
      {/* Header and KPI bar */}
      <header className="reconciliation-header" data-testid="reconciliation-header">
        <div className="reconciliation-header-top">
          <div>
            <h2 className="reconciliation-title">Conciliação de Notas Fiscais</h2>
            <p className="reconciliation-subtitle">
              Conecte notas emitidas na Adaflow com recebimentos do Asaas e da Husky.
            </p>
          </div>
          <div className="reconciliation-header-actions">
            <button
              type="button"
              className="btn btn-primary sync-adaflow-btn"
              onClick={handleSync}
              disabled={isSyncing}
              aria-label="Sincronizar Adaflow"
            >
              {isSyncing ? 'Sincronizando...' : 'Sincronizar Adaflow'}
            </button>
          </div>
        </div>

        {isSyncing && (
          <div
            className="reconciliation-sync-indicator"
            role="status"
            aria-live="polite"
            data-testid="reconciliation-sync-indicator"
          >
            Sincronizando notas fiscais com Adaflow...
          </div>
        )}

        {/* Top KPI Bar */}
        <div className="reconciliation-kpi-bar" data-testid="reconciliation-kpi-bar">
          <button
            type="button"
            className={`kpi-card kpi-conciliados ${activeSegment === 'conciliados' ? 'kpi-active' : ''}`}
            data-testid="kpi-conciliados"
            aria-pressed={activeSegment === 'conciliados'}
            aria-label={`Ver Conciliados (${conciliados.length})`}
            onClick={() => setActiveSegment('conciliados')}
          >
            <span className="kpi-label">Conciliados</span>
            <span className="kpi-value">{conciliados.length}</span>
          </button>
          <button
            type="button"
            className={`kpi-card kpi-sugestoes ${activeSegment === 'sugestoes' ? 'kpi-active' : ''}`}
            data-testid="kpi-sugestoes"
            aria-pressed={activeSegment === 'sugestoes'}
            aria-label={`Ver Sugestões (${suggestions.length})`}
            onClick={() => setActiveSegment('sugestoes')}
          >
            <span className="kpi-label">Sugestões</span>
            <span className="kpi-value">{suggestions.length}</span>
          </button>
          <button
            type="button"
            className={`kpi-card kpi-pendentes ${activeSegment === 'pendentes' ? 'kpi-active' : ''}`}
            data-testid="kpi-pendentes"
            aria-pressed={activeSegment === 'pendentes'}
            aria-label={`Ver Pendentes (${pendentes.length})`}
            onClick={() => setActiveSegment('pendentes')}
          >
            <span className="kpi-label">Pendentes</span>
            <span className="kpi-value">{pendentes.length}</span>
          </button>
        </div>
      </header>

      {/* Action Error Banner */}
      {actionError && (
        <div
          className="reconciliation-action-error"
          role="alert"
          data-testid="reconciliation-action-error"
        >
          <span>{actionError}</span>
          <button
            type="button"
            className="reconciliation-action-error-dismiss"
            aria-label="Dispensar aviso de erro"
            onClick={() => setActionError(null)}
          >
            ✕
          </button>
        </div>
      )}

      {/* Segmented Control Navigation */}
      <div className="segmented-control" role="tablist" aria-label="Abas de conciliação">
        <button
          type="button"
          role="tab"
          className={`segmented-btn ${activeSegment === 'sugestoes' ? 'segmented-btn-active' : ''}`}
          aria-selected={activeSegment === 'sugestoes'}
          aria-controls="panel-sugestoes"
          id="tab-sugestoes"
          onClick={() => setActiveSegment('sugestoes')}
        >
          Sugestões ({suggestions.length})
        </button>
        <button
          type="button"
          role="tab"
          className={`segmented-btn ${activeSegment === 'pendentes' ? 'segmented-btn-active' : ''}`}
          aria-selected={activeSegment === 'pendentes'}
          aria-controls="panel-pendentes"
          id="tab-pendentes"
          onClick={() => setActiveSegment('pendentes')}
        >
          Pendentes ({pendentes.length})
        </button>
        <button
          type="button"
          role="tab"
          className={`segmented-btn ${activeSegment === 'conciliados' ? 'segmented-btn-active' : ''}`}
          aria-selected={activeSegment === 'conciliados'}
          aria-controls="panel-conciliados"
          id="tab-conciliados"
          onClick={() => setActiveSegment('conciliados')}
        >
          Conciliados ({conciliados.length})
        </button>
      </div>

      {/* Tab Panels */}
      <div className="reconciliation-content">
        {/* Sugestões Tab */}
        {activeSegment === 'sugestoes' && (
          <div
            role="tabpanel"
            id="panel-sugestoes"
            aria-labelledby="tab-sugestoes"
            className="reconciliation-tabpanel"
          >
            {safeSuggestions.length > 0 && (
              <div className="reconciliation-batch-bar">
                <button
                  type="button"
                  className="btn btn-primary batch-approve-btn"
                  onClick={handleBatchApprove}
                  disabled={isApprovingBatch}
                >
                  {isApprovingBatch
                    ? 'Aprovando sugestões...'
                    : safeSuggestions.length < suggestions.length
                      ? `Aprovar Sugestões Seguras (${safeSuggestions.length})`
                      : `Aprovar Todas as Sugestões (${safeSuggestions.length})`}
                </button>
              </div>
            )}

            {suggestions.length === 0 ? (
              <div className="reconciliation-empty-state" data-testid="empty-sugestoes">
                <p className="empty-title">Nenhuma sugestão pendente</p>
                <p className="empty-subtitle">
                  Todas as notas fiscais identificadas foram reconciliadas ou estão pendentes de conferência.
                </p>
              </div>
            ) : (
              <div className="reconciliation-cards-list">
                {suggestions.map((c) => (
                  <SuggestionPairCard
                    key={c.declaration.adaflowNfseId}
                    declaration={c.declaration}
                    suggestedPayment={c.suggestedPayment!}
                    matchScore={c.matchScore}
                    hasConflict={c.hasConflict}
                    onApprove={() => handleApproveSuggestion(c)}
                    onManualPick={() => setActiveSegment('pendentes')}
                    isApproving={isApprovingBatch || approvingId === c.declaration.adaflowNfseId}
                  />
                ))}
              </div>
            )}
          </div>
        )}

        {/* Pendentes Tab */}
        {activeSegment === 'pendentes' && (
          <div
            role="tabpanel"
            id="panel-pendentes"
            aria-labelledby="tab-pendentes"
            className="reconciliation-tabpanel"
          >
            {pendentes.length === 0 ? (
              <div className="reconciliation-empty-state" data-testid="empty-pendentes">
                <p className="empty-title">Nenhuma nota fiscal pendente</p>
                <p className="empty-subtitle">
                  Todas as notas fiscais escaneadas possuem correspondência ou já foram conciliadas.
                </p>
              </div>
            ) : (
              <div className="reconciliation-cards-list">
                {pendentes.map((c) => (
                  <UnmatchedNoteCard
                    key={c.declaration.adaflowNfseId}
                    declaration={c.declaration}
                    detectedAsaasId={c.declaration.asaasPaymentId || null}
                    unlinkedPayments={unlinkedPayments}
                    onSearchAsaas={(asaasId) => handleSearchAsaas(asaasId)}
                    isSearchingAsaas={searchingAsaasId === c.declaration.asaasPaymentId}
                    onManualLink={(payment) => handleManualLink(c.declaration, payment)}
                    isLinking={linkingDeclId === c.declaration.adaflowNfseId}
                  />
                ))}
              </div>
            )}
          </div>
        )}

        {/* Conciliados Tab */}
        {activeSegment === 'conciliados' && (
          <div
            role="tabpanel"
            id="panel-conciliados"
            aria-labelledby="tab-conciliados"
            className="reconciliation-tabpanel"
          >
            {conciliados.length === 0 ? (
              <div className="reconciliation-empty-state" data-testid="empty-conciliados">
                <p className="empty-title">Nenhum pagamento conciliado</p>
                <p className="empty-subtitle">
                  Cobranças vinculadas a notas fiscais aparecerão aqui.
                </p>
              </div>
            ) : (
              <div className="reconciled-list">
                {conciliados.map((p) => {
                  const matchedDetail =
                    p.linkedNfseNumber == null &&
                    p.linkedAdaflowId == null &&
                    p.sourcePaymentId
                      ? activeAudit?.details?.find(
                          (d) =>
                            (d.paymentReferenceId || d.asaasPaymentId) ===
                            p.sourcePaymentId,
                        )
                      : undefined;
                  const nfseDisplay = formatNfseDisplayNumber({
                    nfseNumber: p.linkedNfseNumber ?? matchedDetail?.nfseNumber,
                    adaflowNfseId:
                      p.linkedAdaflowId ?? matchedDetail?.adaflowNfseId ?? 0,
                  });
                  const paymentDisplay = p.sourcePaymentId
                    ? `#${p.sourcePaymentId}`
                    : `#${p.recordKey}`;
                  const amountDisplay = formatCurrencyPtBr(p.amountCents);
                  const dateDisplay = formatDisplayDate(p.paymentDate || p.lastObservedAt);

                  return (
                    <article
                      key={`${p.provider}_${p.recordKey}`}
                      className="reconciled-card"
                      data-testid={`reconciled-card-${p.recordKey}`}
                    >
                      <div className="reconciled-card-left">
                        <div className="reconciled-title-row">
                          <span className="reconciled-badge">Conciliado</span>
                          <span className="reconciled-nfse-title">{nfseDisplay}</span>
                          <span className="reconciled-payment-id">{paymentDisplay}</span>
                        </div>
                        <div className="reconciled-meta-row">
                          {p.payerName && (
                            <span className="reconciled-payer">{p.payerName}</span>
                          )}
                          {dateDisplay && (
                            <span className="reconciled-date">{dateDisplay}</span>
                          )}
                          {p.reconciliationMethod && (
                            <span className="reconciled-method-tag">
                              {p.reconciliationMethod === 'exact_id'
                                ? 'ID Exato'
                                : p.reconciliationMethod === 'user_approved_suggestion'
                                  ? 'Sugestão Aprovada'
                                  : 'Vínculo Manual'}
                            </span>
                          )}
                          {p.matchScore != null && (
                            <span className="reconciled-score-tag">
                              {p.matchScore}% Match
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="reconciled-card-right">
                        <span className="reconciled-amount">{amountDisplay}</span>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm btn-unlink"
                          onClick={() => handleUnlinkPayment(p)}
                          disabled={unlinkingKey === p.recordKey}
                          aria-label={`Desvincular pagamento ${paymentDisplay}`}
                        >
                          {unlinkingKey === p.recordKey ? 'Desvinculando...' : 'Desvincular'}
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export default ReconciliationScreen;
