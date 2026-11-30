import React, { useState } from 'react';
import type { Payment } from '../../../src/domain/payment';
import type { AdaflowReconciledDeclaration } from '../../../src/services/adaflow-scraper';
import {
  formatCurrencyPtBr,
  formatDisplayDate,
  formatNfseDisplayNumber,
} from './SuggestionPairCard';

export type UnmatchedDeclaration = Partial<AdaflowReconciledDeclaration> & {
  adaflowNfseId: number;
};

export type UnmatchedPaymentCandidate = Partial<Payment> & Pick<Payment, 'recordKey'>;

export interface UnmatchedNoteCardProps<T extends UnmatchedPaymentCandidate = Payment> {
  declaration: UnmatchedDeclaration;
  detectedAsaasId?: string | null;
  unlinkedPayments?: T[];
  onSearchAsaas?: (asaasId: string) => void | Promise<void>;
  isSearchingAsaas?: boolean;
  onManualLink?: (payment: T) => void | Promise<void>;
  isLinking?: boolean;
}

export function UnmatchedNoteCard<T extends UnmatchedPaymentCandidate = Payment>({
  declaration,
  detectedAsaasId,
  unlinkedPayments = [],
  onSearchAsaas,
  isSearchingAsaas = false,
  onManualLink,
  isLinking = false,
}: UnmatchedNoteCardProps<T>): React.ReactElement {
  const [selectedKey, setSelectedKey] = useState<string>('');

  const nfseDisplayNumber = formatNfseDisplayNumber(declaration);

  const declAmount = formatCurrencyPtBr(declaration.amountCents);
  const declDate = formatDisplayDate(declaration.date);

  const selectId = `unmatched-select-payment-${declaration.adaflowNfseId}`;

  const exactAmountPayments =
    declaration.amountCents != null && declaration.amountCents > 0
      ? unlinkedPayments.filter(
          (p) =>
            p.amountCents === declaration.amountCents ||
            (p.foreignAmountCents != null && p.foreignAmountCents === declaration.amountCents),
        )
      : unlinkedPayments;

  const handleLink = () => {
    if (!selectedKey || !onManualLink) return;
    const payment = exactAmountPayments.find((p) => p.recordKey === selectedKey);
    if (payment) {
      onManualLink(payment);
      setSelectedKey('');
    }
  };

  return (
    <article
      className="unmatched-note-card"
      data-testid={`unmatched-card-${declaration.adaflowNfseId}`}
      aria-label={`Nota fiscal pendente de conciliação ${nfseDisplayNumber}`}
    >
      {/* Header */}
      <header className="unmatched-card-header">
        <div className="unmatched-header-left">
          <span className="unmatched-status-pill">Pendente</span>
          <span className="unmatched-nfse-title">{nfseDisplayNumber}</span>
        </div>
        {declaration.amountCents != null && declaration.amountCents > 0 && (
          <div className="unmatched-header-right">
            <span className="unmatched-amount">{declAmount}</span>
          </div>
        )}
      </header>

      {/* Details */}
      <div className="unmatched-card-details">
        {declaration.takerName && (
          <div className="unmatched-detail-row">
            <span className="field-label">Tomador:</span>
            <span className="field-value">{declaration.takerName}</span>
          </div>
        )}
        {declDate && (
          <div className="unmatched-detail-row">
            <span className="field-label">Emissão:</span>
            <span className="field-value">{declDate}</span>
          </div>
        )}
        {declaration.description && (
          <div className="unmatched-detail-row unmatched-description-row">
            <span className="field-label">Descrição:</span>
            <span className="field-value">{declaration.description}</span>
          </div>
        )}
      </div>

      {/* On-Demand Asaas Search Button */}
      {detectedAsaasId && onSearchAsaas && (
        <div className="unmatched-action-section unmatched-search-section">
          <button
            type="button"
            className="btn btn-secondary btn-sm unmatched-search-asaas-btn"
            onClick={() => onSearchAsaas(detectedAsaasId)}
            disabled={isSearchingAsaas}
            aria-label={`Buscar cobrança #${detectedAsaasId} no Asaas`}
          >
            {isSearchingAsaas ? (
              'Buscando...'
            ) : (
              `Buscar cobrança #${detectedAsaasId} no Asaas`
            )}
          </button>
        </div>
      )}

      {/* Manual Link Section */}
      {onManualLink && (
        <div className="unmatched-action-section unmatched-link-section">
          <label htmlFor={selectId} className="unmatched-select-label">
            Vincular a cobrança / transferência (Asaas / Husky)
          </label>
          <div className="unmatched-link-controls">
            <select
              id={selectId}
              className="unmatched-payment-select"
              value={selectedKey}
              onChange={(e) => setSelectedKey(e.target.value)}
              disabled={isLinking || exactAmountPayments.length === 0}
              aria-label="Vincular a cobrança Asaas"
            >
              <option value="">
                {exactAmountPayments.length === 0
                  ? 'Nenhuma cobrança não vinculada disponível'
                  : 'Selecione uma cobrança...'}
              </option>
              {exactAmountPayments.map((p) => {
                const providerTag =
                  p.provider === 'husky'
                    ? '[Husky] '
                    : p.provider === 'asaas'
                      ? '[Asaas] '
                      : '';
                const labelId = p.sourcePaymentId ? `#${p.sourcePaymentId}` : p.recordKey;
                const payer = p.payerName ? ` - ${p.payerName}` : '';
                const amount = p.amountCents != null ? ` (${formatCurrencyPtBr(p.amountCents)})` : '';
                return (
                  <option key={p.recordKey} value={p.recordKey}>
                    {providerTag}
                    {labelId}
                    {payer}
                    {amount}
                  </option>
                );
              })}
            </select>
            <button
              type="button"
              className="btn btn-primary btn-sm unmatched-link-btn"
              onClick={handleLink}
              disabled={!selectedKey || isLinking}
            >
              {isLinking ? 'Vinculando...' : 'Vincular'}
            </button>
          </div>
        </div>
      )}
    </article>
  );
};

export default UnmatchedNoteCard;
