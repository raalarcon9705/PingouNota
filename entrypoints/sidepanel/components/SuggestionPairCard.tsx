import React from 'react';
import type { Payment } from '../../../src/domain/payment';
import type { AdaflowReconciledDeclaration } from '../../../src/services/adaflow-scraper';

export type SuggestionDeclaration = Partial<AdaflowReconciledDeclaration> & {
  adaflowNfseId: number;
};

export type SuggestionPayment = Partial<Payment> & Pick<Payment, 'recordKey'>;

export interface SuggestionPairCardProps {
  declaration: SuggestionDeclaration;
  suggestedPayment: SuggestionPayment;
  matchScore: number;
  hasConflict?: boolean;
  onApprove: () => void;
  onManualPick?: () => void;
  isApproving?: boolean;
}

export function formatCurrencyPtBr(cents?: number | null): string {
  if (cents == null) return 'R$ 0,00';
  const val = cents / 100;
  return `R$ ${val.toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatDisplayDate(dateStr?: string | null): string {
  if (!dateStr) return '';
  if (dateStr.includes('/')) return dateStr;
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    return d.toLocaleDateString('pt-BR', { timeZone: 'UTC' });
  } catch {
    return dateStr;
  }
}

export function formatNfseDisplayNumber(decl: {
  nfseNumber?: string | null;
  adaflowNfseId: number;
}): string {
  return decl.nfseNumber
    ? decl.nfseNumber.toLowerCase().startsWith('nfse')
      ? decl.nfseNumber
      : decl.nfseNumber.startsWith('Nº') || decl.nfseNumber.startsWith('nº')
        ? `NFSe ${decl.nfseNumber}`
        : `NFSe Nº ${decl.nfseNumber}`
    : `NFSe #${decl.adaflowNfseId}`;
}

export const SuggestionPairCard: React.FC<SuggestionPairCardProps> = ({
  declaration,
  suggestedPayment,
  matchScore,
  hasConflict = false,
  onApprove,
  onManualPick,
  isApproving = false,
}) => {
  const nfseDisplayNumber = formatNfseDisplayNumber(declaration);

  const paymentIdDisplay = suggestedPayment.sourcePaymentId
    ? `#${suggestedPayment.sourcePaymentId}`
    : `#${suggestedPayment.recordKey}`;

  const declAmount = formatCurrencyPtBr(
    declaration.amountCents || suggestedPayment.amountCents,
  );
  const payAmount = formatCurrencyPtBr(suggestedPayment.amountCents);

  const declDate = formatDisplayDate(declaration.date);
  const payDate = formatDisplayDate(
    suggestedPayment.paymentDate || suggestedPayment.lastObservedAt,
  );

  return (
    <article
      className="suggestion-pair-card"
      data-testid={`suggestion-card-${declaration.adaflowNfseId}`}
      aria-label={`Sugestão de correspondência para ${nfseDisplayNumber}`}
    >
      <div className="suggestion-pair-body">
        {/* Left Column: NFSe Adaflow */}
        <div className="suggestion-column suggestion-column-left">
          <header className="suggestion-entity-header">
            <span className="suggestion-badge badge-adaflow">Adaflow</span>
            <span className="suggestion-nfse-title">{nfseDisplayNumber}</span>
          </header>
          <div className="suggestion-entity-details">
            <div className="suggestion-amount">{declAmount}</div>
            {declaration.takerName && (
              <div className="suggestion-participant" title={declaration.takerName}>
                <span className="field-label">Tomador:</span> {declaration.takerName}
              </div>
            )}
            {declDate && (
              <div className="suggestion-date">
                <span className="field-label">Data:</span> {declDate}
              </div>
            )}
            {declaration.description && (
              <div className="suggestion-description" title={declaration.description}>
                {declaration.description}
              </div>
            )}
          </div>
        </div>

        {/* Center: Match Score and Conflict Pill */}
        <div className="suggestion-match-center">
          <div
            className={`suggestion-match-badge ${
              matchScore >= 90
                ? 'match-high'
                : matchScore >= 75
                  ? 'match-medium'
                  : 'match-low'
            }`}
            data-testid="match-score-badge"
          >
            {matchScore}% Match
          </div>

          {hasConflict && (
            <div
              className="suggestion-conflict-badge"
              role="alert"
              data-testid="conflict-warning-badge"
            >
              ⚠️ Disputada por mais de uma nota
            </div>
          )}
        </div>

        {/* Right Column: Asaas / Husky Payment */}
        <div className="suggestion-column suggestion-column-right">
          <header className="suggestion-entity-header">
            <span
              className={`suggestion-badge ${
                suggestedPayment.provider === 'husky' ? 'badge-husky' : 'badge-asaas'
              }`}
            >
              {suggestedPayment.provider === 'husky' ? 'Husky' : 'Asaas'}
            </span>
            <span className="suggestion-payment-title">{paymentIdDisplay}</span>
          </header>
          <div className="suggestion-entity-details">
            <div className="suggestion-amount">{payAmount}</div>
            {suggestedPayment.payerName && (
              <div className="suggestion-participant" title={suggestedPayment.payerName}>
                <span className="field-label">Pagador:</span> {suggestedPayment.payerName}
              </div>
            )}
            {payDate && (
              <div className="suggestion-date">
                <span className="field-label">Data:</span> {payDate}
              </div>
            )}
            {suggestedPayment.sourceStatus && (
              <div className="suggestion-status">
                <span className="field-label">Status:</span> {suggestedPayment.sourceStatus}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Action Footer */}
      <footer className="suggestion-card-actions">
        <button
          type="button"
          className="btn btn-primary btn-sm suggestion-approve-btn"
          onClick={onApprove}
          disabled={isApproving}
          aria-label={`Aprovar união para ${nfseDisplayNumber}`}
        >
          {isApproving ? 'Aprovando...' : 'Aprovar União'}
        </button>
        {onManualPick && (
          <button
            type="button"
            className="btn btn-secondary btn-sm suggestion-manual-btn"
            onClick={onManualPick}
            disabled={isApproving}
          >
            Escolher Outro
          </button>
        )}
      </footer>
    </article>
  );
};

export default SuggestionPairCard;
