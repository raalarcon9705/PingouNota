import React, { useEffect, useRef, useState } from 'react';
import type { Payment } from '../../../src/domain/payment';
import type {
  AdaflowSyncState,
  ReconciliationAuditRecord,
} from '../../../src/services/adaflow-reconciliation';
import { formatCurrency } from './PaymentRow';

export interface ReconciliationCardProps {
  syncState?: AdaflowSyncState | null;
  audit?: ReconciliationAuditRecord | null;
  onRefresh?: () => void;
  onManualMarkPayment?: (paymentId: string) => void;
  onDismissAuditWarning?: () => void;
  unlinkedPayments?: Payment[];
  onLinkPaymentToNote?: (
    adaflowNfseId: number,
    nfseNumber: string | undefined,
    payment: Payment,
  ) => Promise<void> | void;
  onSearchAsaasPayment?: (asaasId: string) => Promise<void> | void;
  onNavigateReconciliation?: () => void;
}

export function formatReconciliationTime(isoString?: string): string {
  if (!isoString) return '';
  try {
    const date = new Date(isoString);
    if (isNaN(date.getTime())) return isoString;

    const now = new Date();
    const isToday =
      date.getDate() === now.getDate() &&
      date.getMonth() === now.getMonth() &&
      date.getFullYear() === now.getFullYear();

    const hours = String(date.getHours()).padStart(2, '0');
    const minutes = String(date.getMinutes()).padStart(2, '0');

    if (isToday) {
      return `Hoje às ${hours}:${minutes}`;
    }

    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);
    const isYesterday =
      date.getDate() === yesterday.getDate() &&
      date.getMonth() === yesterday.getMonth() &&
      date.getFullYear() === yesterday.getFullYear();

    if (isYesterday) {
      return `Ontem às ${hours}:${minutes}`;
    }

    const day = String(date.getDate()).padStart(2, '0');
    const month = String(date.getMonth() + 1).padStart(2, '0');
    return `${day}/${month} às ${hours}:${minutes}`;
  } catch {
    return isoString;
  }
}

export const ReconciliationCard: React.FC<ReconciliationCardProps> = ({
  syncState,
  audit,
  onRefresh,
  onManualMarkPayment,
  onDismissAuditWarning,
  unlinkedPayments = [],
  onLinkPaymentToNote,
  onSearchAsaasPayment,
  onNavigateReconciliation,
}) => {
  const [isExpanded, setIsExpanded] = useState<boolean>(false);
  const [isDismissed, setIsDismissed] = useState<boolean>(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [selectedPayments, setSelectedPayments] = useState<Record<number, string>>({});
  const [providerFilter, setProviderFilter] = useState<'all' | 'asaas' | 'husky'>('all');
  const [searchingId, setSearchingId] = useState<string | null>(null);
  const [linkingNoteId, setLinkingNoteId] = useState<number | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const isSyncing = Boolean(syncState?.isSyncing);

  if (!isSyncing && !audit) {
    return null;
  }

  const unmatchedNotes = audit?.details.filter(
    (d) => d.requiresManualAction || d.status === 'not_found',
  ) ?? [];

  const unmatchedCount = audit?.unmatchedCount ?? unmatchedNotes.length;
  const hasManualAction = unmatchedCount > 0 || unmatchedNotes.length > 0;

  const handleSearch = async (asaasId: string) => {
    if (!onSearchAsaasPayment) return;
    setSearchingId(asaasId);
    try {
      await onSearchAsaasPayment(asaasId);
    } catch (err) {
      console.error('[PingouNota:ReconciliationCard] Erro ao buscar cobrança no Asaas:', err);
    } finally {
      setSearchingId(null);
    }
  };

  const handleLink = async (note: NonNullable<ReconciliationAuditRecord['details']>[number]) => {
    if (!onLinkPaymentToNote) return;
    const selectedKey = selectedPayments[note.adaflowNfseId];
    if (!selectedKey) return;
    const payment = unlinkedPayments?.find(
      (p) => p.recordKey === selectedKey || p.sourcePaymentId === selectedKey,
    );
    if (!payment) return;
    setLinkingNoteId(note.adaflowNfseId);
    try {
      await onLinkPaymentToNote(note.adaflowNfseId, note.nfseNumber, payment);
      setSelectedPayments((prev) => {
        const next = { ...prev };
        delete next[note.adaflowNfseId];
        return next;
      });
    } catch (err) {
      console.error('[PingouNota:ReconciliationCard] Erro ao vincular pagamento:', err);
    } finally {
      setLinkingNoteId(null);
    }
  };

  const handleCopy = (
    note: NonNullable<ReconciliationAuditRecord['details']>[number],
    itemKey: string,
  ) => {
    const idDisplay = note.paymentReferenceId || note.asaasPaymentId;
    const idText = idDisplay
      ? `ID de Referência (da descrição): ${idDisplay}`
      : 'ID de Referência (da descrição): (não identificado)';
    const nfseText = note.nfseNumber ? `NFSe: ${note.nfseNumber}` : `NFSe ID: ${note.adaflowNfseId}`;
    const descText = note.description ? `Descrição: ${note.description}` : '';
    const textToCopy = [idText, nfseText, descText].filter(Boolean).join('\n');

    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(textToCopy).catch(() => {});
    }

    setCopiedKey(itemKey);
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = setTimeout(() => {
      setCopiedKey((curr) => (curr === itemKey ? null : curr));
      copyTimerRef.current = null;
    }, 2000);
  };

  return (
    <section className="reconciliation-container" data-testid="reconciliation-container">
      {/* Active Sync Progress Banner */}
      {isSyncing && (
        <div
          className="reconciliation-sync-pill"
          role="status"
          aria-live="polite"
          data-testid="reconciliation-sync-indicator"
        >
          <span className="sync-spinner" aria-hidden="true" />
          <span className="sync-message">
            🔄 Sincronizando Adaflow:{' '}
            {syncState?.progressMessage || 'Buscando notas fiscais emitidas...'}
          </span>
        </div>
      )}

      {/* Last Reconciliation Summary Card */}
      {audit && (
        <div className="reconciliation-card" data-testid="reconciliation-summary-card">
          <header className="reconciliation-header">
            <div className="reconciliation-title-group">
              <h4 className="reconciliation-title">Última Conciliação Adaflow</h4>
              <span className="reconciliation-timestamp" data-testid="reconciliation-timestamp">
                {formatReconciliationTime(audit.timestamp)}
              </span>
            </div>
            {onRefresh && (
              <button
                type="button"
                className="btn btn-link refresh-btn-sm"
                onClick={onRefresh}
                aria-label="Atualizar conciliação"
                data-testid="reconciliation-refresh-btn"
              >
                Atualizar
              </button>
            )}
          </header>

          <div className="reconciliation-stats" aria-label="Estatísticas de conciliação">
            <span
              className="reconciliation-stat-pill stat-matched"
              data-testid="stat-matched"
            >
              ✅ {audit.matchedCount} correspondências
            </span>
            <span
              className="reconciliation-stat-pill stat-updated"
              data-testid="stat-updated"
            >
              {audit.updatedCount} recém-marcadas
            </span>
            <span
              className="reconciliation-stat-pill stat-already"
              data-testid="stat-already"
            >
              {audit.alreadyDeclaredCount} já declaradas
            </span>
          </div>

          {/* Manual Action Alert */}
          {hasManualAction && !isDismissed && (
            <div
              className="audit-warning-box"
              role="alert"
              data-testid="audit-warning-box"
            >
              <div className="audit-warning-header">
                <div className="audit-warning-top-bar">
                  <div className="audit-warning-title">
                    ⚠️ {unmatchedCount} nota(s) requerem atenção manual
                  </div>
                  {onDismissAuditWarning && (
                    <button
                      type="button"
                      className="btn-icon-dismiss"
                      onClick={() => {
                        setIsDismissed(true);
                        onDismissAuditWarning();
                      }}
                      aria-label="Dispensar aviso"
                    >
                      ✕
                    </button>
                  )}
                </div>
                <p className="audit-warning-desc">
                  Algumas notas emitidas na Adaflow não foram encontradas nos pagamentos locais (Asaas / Husky).
                </p>
                <div className="audit-warning-actions">
                  {onNavigateReconciliation && (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm btn-nav-reconciliation"
                      onClick={onNavigateReconciliation}
                      data-testid="navigate-reconciliation-btn"
                    >
                      Abrir na Conciliação
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm btn-toggle-details"
                    onClick={() => setIsExpanded((prev) => !prev)}
                    aria-expanded={isExpanded}
                    data-testid="toggle-unmatched-details-btn"
                  >
                    {isExpanded ? 'Ocultar' : `Ver detalhes (${unmatchedCount})`}
                  </button>
                </div>
              </div>

              {isExpanded && (
                <div
                  className="audit-unmatched-list"
                  data-testid="audit-unmatched-list"
                  role="region"
                  aria-label="Lista de notas que requerem atenção manual"
                >
                  {unmatchedNotes.map((note, idx) => {
                    const itemKey = `${note.adaflowNfseId}-${note.asaasPaymentId || idx}`;
                    const isCopied = copiedKey === itemKey;
                    const refIdDisplay =
                      note.paymentReferenceId || note.asaasPaymentId || '(não identificado)';

                    const filteredUnlinkedPayments = unlinkedPayments.filter((p) => {
                      if (providerFilter === 'all') return true;
                      return p.provider === providerFilter;
                    });

                    return (
                      <article
                        key={itemKey}
                        className="audit-unmatched-item"
                        data-testid={`unmatched-item-${note.adaflowNfseId}`}
                      >
                        <header className="unmatched-item-top">
                          <span className="unmatched-nfse-badge">
                            Nota {note.nfseNumber || note.adaflowNfseId}
                            {note.date ? ` • ${note.date}` : ''}
                          </span>
                          {note.takerName && (
                            <span className="unmatched-taker-name">
                              Tomador: {note.takerName}
                            </span>
                          )}
                        </header>

                        <div className="unmatched-item-body">
                          <div className="unmatched-field">
                            <span className="unmatched-field-label">ID de Referência (da descrição):</span>{' '}
                            <code className="unmatched-code">{refIdDisplay}</code>
                          </div>
                          {note.description && (
                            <div className="unmatched-field unmatched-desc">
                              <span className="unmatched-field-label">Descrição do serviço:</span>{' '}
                              <span>{note.description}</span>
                            </div>
                          )}
                          <div className="unmatched-field unmatched-reason">
                            <span className="unmatched-field-label">Motivo:</span>{' '}
                            <span>
                              {note.reason ||
                                'Pagamento não encontrado na base local de pagamentos.'}
                            </span>
                          </div>
                        </div>

                        <footer className="unmatched-item-actions audit-unmatched-actions">
                          <button
                            type="button"
                            className={`btn-copy-sm ${isCopied ? 'btn-copied' : ''}`}
                            onClick={() => handleCopy(note, itemKey)}
                            data-testid={`copy-btn-${note.adaflowNfseId}`}
                          >
                            {isCopied ? '✓ Copiado!' : 'Copiar ID/Descrição'}
                          </button>
                          {note.asaasPaymentId &&
                            note.asaasPaymentId.replace(/\D/g, '').length >= 7 &&
                            onSearchAsaasPayment && (
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm btn-search-asaas"
                                onClick={() => handleSearch(note.asaasPaymentId!)}
                                disabled={searchingId === note.asaasPaymentId}
                                aria-label={`Buscar #${note.asaasPaymentId}`}
                                data-testid={`search-asaas-btn-${note.adaflowNfseId}`}
                              >
                                {searchingId === note.asaasPaymentId
                                  ? 'Buscando...'
                                  : `Buscar #${note.asaasPaymentId}`}
                              </button>
                            )}
                          {note.asaasPaymentId && onManualMarkPayment && (
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() => onManualMarkPayment(note.asaasPaymentId!)}
                            >
                              Marcar pagamento
                            </button>
                          )}
                        </footer>

                        {onLinkPaymentToNote && (
                          <div className="audit-unmatched-link-row">
                            <div className="audit-filter-toggle-group">
                              <select
                                className="audit-provider-filter-select"
                                data-testid={`provider-filter-${note.adaflowNfseId}`}
                                value={providerFilter}
                                onChange={(e) =>
                                  setProviderFilter(e.target.value as 'all' | 'asaas' | 'husky')
                                }
                                aria-label="Filtrar por provedor"
                              >
                                <option value="all">Todos</option>
                                <option value="asaas">Asaas</option>
                                <option value="husky">Husky</option>
                              </select>
                            </div>
                            <select
                              id={`link-select-${note.adaflowNfseId}`}
                              className="audit-select-payment"
                              value={selectedPayments[note.adaflowNfseId] || ''}
                              onChange={(e) =>
                                setSelectedPayments((prev) => ({
                                  ...prev,
                                  [note.adaflowNfseId]: e.target.value,
                                }))
                              }
                              disabled={
                                linkingNoteId === note.adaflowNfseId ||
                                !filteredUnlinkedPayments.length
                              }
                              aria-label={`Vincular nota ${note.nfseNumber || note.adaflowNfseId} a pagamento`}
                              data-testid={`select-payment-${note.adaflowNfseId}`}
                            >
                              <option value="">
                                {!filteredUnlinkedPayments.length
                                  ? 'Nenhum pagamento não vinculado disponível'
                                  : 'Selecione um pagamento...'}
                              </option>
                              {filteredUnlinkedPayments.map((p) => {
                                const providerBadge = p.provider === 'husky' ? '[Husky]' : '[Asaas]';
                                const labelId = p.sourcePaymentId
                                  ? `#${p.sourcePaymentId}`
                                  : p.recordKey;
                                const payer = p.payerName ? ` - ${p.payerName}` : '';
                                const amount =
                                  p.amountCents != null
                                    ? ` (${formatCurrency(p.amountCents, p.currency)})`
                                    : '';
                                return (
                                  <option key={p.recordKey} value={p.recordKey}>
                                    {providerBadge} {labelId}
                                    {payer}
                                    {amount}
                                  </option>
                                );
                              })}
                            </select>
                            <button
                              type="button"
                              className="btn btn-primary btn-sm btn-link-payment"
                              onClick={() => handleLink(note)}
                              disabled={
                                !selectedPayments[note.adaflowNfseId] ||
                                linkingNoteId === note.adaflowNfseId
                              }
                              data-testid={`link-btn-${note.adaflowNfseId}`}
                            >
                              {linkingNoteId === note.adaflowNfseId
                                ? 'Vinculando...'
                                : 'Vincular'}
                            </button>
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
};

export default ReconciliationCard;
