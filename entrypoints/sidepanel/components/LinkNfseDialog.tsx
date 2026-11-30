import React, { useState, useEffect, useMemo } from 'react';
import type { Payment } from '../../../src/domain/payment';
import { formatCurrency, formatDatePtBr } from './PaymentRow';

export interface LinkNfseDialogProps {
  isOpen: boolean;
  payments: Payment[];
  unmatchedNotes?: Array<{
    adaflowNfseId: number;
    nfseNumber?: string;
    takerName?: string;
    date?: string;
    amountCents?: number;
    description?: string;
  }>;
  onClose: () => void;
  onConfirm: (target: {
    type: 'adaflow_note' | 'manual_nfse';
    adaflowNfseId?: number;
    nfseNumber: string;
  }) => Promise<void> | void;
}

export const LinkNfseDialog: React.FC<LinkNfseDialogProps> = ({
  isOpen,
  payments,
  unmatchedNotes = [],
  onClose,
  onConfirm,
}) => {
  const totalAmountCents = payments.reduce(
    (sum, p) => sum + (p.amountCents || 0),
    0,
  );
  const singlePayment = payments[0];

  const matchingUnmatchedNotes = useMemo(() => {
    if (totalAmountCents <= 0) return unmatchedNotes;
    return unmatchedNotes.filter((note) => {
      if (note.amountCents != null && note.amountCents > 0) {
        return (
          note.amountCents === totalAmountCents ||
          (payments.length === 1 &&
            singlePayment?.foreignAmountCents != null &&
            note.amountCents === singlePayment.foreignAmountCents)
        );
      }
      return true;
    });
  }, [unmatchedNotes, totalAmountCents, payments.length, singlePayment?.foreignAmountCents]);

  const [linkMode, setLinkMode] = useState<'adaflow_note' | 'manual_nfse'>(
    matchingUnmatchedNotes.length > 0 ? 'adaflow_note' : 'manual_nfse',
  );
  const [selectedAdaflowNfseId, setSelectedAdaflowNfseId] = useState<string>('');
  const [manualNfseNumber, setManualNfseNumber] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setLinkMode(matchingUnmatchedNotes.length > 0 ? 'adaflow_note' : 'manual_nfse');
      setSelectedAdaflowNfseId('');
      setManualNfseNumber('');
      setIsSubmitting(false);
      setErrorMessage(null);
    }
  }, [isOpen, matchingUnmatchedNotes.length]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const isConfirmDisabled =
    isSubmitting ||
    payments.length === 0 ||
    (linkMode === 'adaflow_note' && !selectedAdaflowNfseId) ||
    (linkMode === 'manual_nfse' && manualNfseNumber.trim() === '');

  const handleConfirm = async () => {
    if (isConfirmDisabled) return;
    setIsSubmitting(true);
    setErrorMessage(null);

    try {
      if (linkMode === 'adaflow_note') {
        const noteIdNum = Number(selectedAdaflowNfseId);
        const note = matchingUnmatchedNotes.find((n) => n.adaflowNfseId === noteIdNum);
        if (!note) {
          throw new Error('Nota fiscal selecionada não encontrada.');
        }
        await onConfirm({
          type: 'adaflow_note',
          adaflowNfseId: note.adaflowNfseId,
          nfseNumber: note.nfseNumber || String(note.adaflowNfseId),
        });
      } else {
        await onConfirm({
          type: 'manual_nfse',
          nfseNumber: manualNfseNumber.trim(),
        });
      }
      onClose();
    } catch (err) {
      console.error('[PingouNota] Erro ao vincular NFSe:', err);
      setErrorMessage(
        err instanceof Error ? err.message : 'Erro ao vincular pagamento à NFSe.',
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="dialog-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSubmitting) {
          onClose();
        }
      }}
    >
      <div
        className="dialog-modal link-nfse-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="link-nfse-dialog-title"
        data-testid="link-nfse-dialog"
      >
        <header className="dialog-header">
          <h2 id="link-nfse-dialog-title">Vincular Pagamento a NFSe</h2>
          <button
            type="button"
            className="dialog-close-btn"
            onClick={onClose}
            aria-label="Fechar modal"
            disabled={isSubmitting}
          >
            ✕
          </button>
        </header>

        <div className="dialog-body">
          {errorMessage && (
            <div className="dialog-error-banner" role="alert">
              {errorMessage}
            </div>
          )}

          {/* Payment Summary */}
          <section
            className="dialog-summary link-nfse-summary"
            aria-label="Resumo do pagamento selecionado"
          >
            {payments.length === 1 && singlePayment ? (
              <div className="summary-single-payment">
                <div className="summary-row">
                  <span className="summary-label">Provedor:</span>
                  <span className="summary-value" data-testid="summary-provider">
                    <span className="provider-badge">
                      {singlePayment.provider === 'husky' ? '[Husky]' : '[Asaas]'}
                    </span>
                  </span>
                </div>
                <div className="summary-row">
                  <span className="summary-label">Pagador:</span>
                  <span className="summary-value" data-testid="summary-payer">
                    {singlePayment.payerName || 'Não identificado'}
                  </span>
                </div>
                <div className="summary-row">
                  <span className="summary-label">Valor:</span>
                  <span className="summary-value summary-amount" data-testid="summary-amount">
                    {formatCurrency(singlePayment.amountCents, singlePayment.currency)}
                  </span>
                </div>
                <div className="summary-row">
                  <span className="summary-label">Data:</span>
                  <span className="summary-value" data-testid="summary-date">
                    {formatDatePtBr(singlePayment.paymentDate || singlePayment.lastObservedAt)}
                  </span>
                </div>
                <div className="summary-row">
                  <span className="summary-label">ID de Referência:</span>
                  <span className="summary-value payment-id-tag" data-testid="summary-id">
                    #{singlePayment.sourcePaymentId || singlePayment.recordKey}
                  </span>
                </div>
              </div>
            ) : (
              <div className="summary-multiple-payments">
                <div className="summary-row">
                  <span className="summary-label">Provedores:</span>
                  <span className="summary-value" data-testid="summary-providers">
                    {Array.from(
                      new Set(
                        payments.map((p) => (p.provider === 'husky' ? '[Husky]' : '[Asaas]')),
                      ),
                    ).join(' ')}
                  </span>
                </div>
                <div className="summary-row">
                  <span className="summary-label">Quantidade:</span>
                  <span className="summary-value">
                    {payments.length} pagamentos selecionados
                  </span>
                </div>
                <div className="summary-row">
                  <span className="summary-label">Valor total:</span>
                  <span className="summary-value summary-amount">
                    {formatCurrency(totalAmountCents, payments[0]?.currency || 'BRL')}
                  </span>
                </div>
              </div>
            )}
          </section>

          {/* Mode Choice */}
          <div className="link-nfse-choice-group" role="radiogroup" aria-label="Modo de vinculação">
            <label className={`link-nfse-choice-card ${linkMode === 'adaflow_note' ? 'selected' : ''}`}>
              <div className="choice-header">
                <input
                  type="radio"
                  name="link-mode"
                  value="adaflow_note"
                  checked={linkMode === 'adaflow_note'}
                  onChange={() => setLinkMode('adaflow_note')}
                  disabled={isSubmitting}
                />
                <span className="choice-title">Selecionar nota pendente da Adaflow</span>
              </div>
              {linkMode === 'adaflow_note' && (
                <div className="choice-content">
                  <select
                    className="link-nfse-select"
                    data-testid="link-nfse-select"
                    value={selectedAdaflowNfseId}
                    onChange={(e) => setSelectedAdaflowNfseId(e.target.value)}
                    disabled={isSubmitting || matchingUnmatchedNotes.length === 0}
                    aria-label="Notas pendentes da Adaflow"
                  >
                    <option value="">
                      {matchingUnmatchedNotes.length === 0
                        ? 'Nenhuma nota pendente disponível'
                        : 'Selecione uma nota pendente...'}
                    </option>
                    {matchingUnmatchedNotes.map((note) => {
                      const amountText =
                        note.amountCents != null
                          ? ` (${formatCurrency(note.amountCents, 'BRL')})`
                          : '';
                      const dateText = note.date ? ` • ${note.date}` : '';
                      const takerText = note.takerName ? ` - ${note.takerName}` : '';
                      return (
                        <option key={note.adaflowNfseId} value={String(note.adaflowNfseId)}>
                          Nota Nº {note.nfseNumber || note.adaflowNfseId}
                          {dateText}
                          {takerText}
                          {amountText}
                        </option>
                      );
                    })}
                  </select>
                </div>
              )}
            </label>

            <label className={`link-nfse-choice-card ${linkMode === 'manual_nfse' ? 'selected' : ''}`}>
              <div className="choice-header">
                <input
                  type="radio"
                  name="link-mode"
                  value="manual_nfse"
                  checked={linkMode === 'manual_nfse'}
                  onChange={() => setLinkMode('manual_nfse')}
                  disabled={isSubmitting}
                />
                <span className="choice-title">Digitar número de NFSe manualmente</span>
              </div>
              {linkMode === 'manual_nfse' && (
                <div className="choice-content">
                  <input
                    type="text"
                    className="link-nfse-input"
                    data-testid="link-nfse-manual-input"
                    placeholder="Ex: Nº 67 ou 2026001"
                    value={manualNfseNumber}
                    onChange={(e) => setManualNfseNumber(e.target.value)}
                    disabled={isSubmitting}
                    aria-label="Número da NFSe manual"
                  />
                </div>
              )}
            </label>
          </div>
        </div>

        <footer className="dialog-footer">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={onClose}
            disabled={isSubmitting}
            data-testid="btn-cancel-link"
          >
            Cancelar
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleConfirm}
            disabled={isConfirmDisabled}
            data-testid="btn-confirm-link"
          >
            {isSubmitting ? 'Vinculando...' : 'Confirmar Vínculo'}
          </button>
        </footer>
      </div>
    </div>
  );
};

export default LinkNfseDialog;
