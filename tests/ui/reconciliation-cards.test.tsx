import { render, screen, fireEvent } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SuggestionPairCard } from '../../entrypoints/sidepanel/components/SuggestionPairCard';
import { UnmatchedNoteCard } from '../../entrypoints/sidepanel/components/UnmatchedNoteCard';

describe('Reconciliation Interactive Cards', () => {
  it('renders SuggestionPairCard with side-by-side comparison and approves on click', () => {
    const onApprove = vi.fn();
    const onManualPick = vi.fn();

    render(
      <SuggestionPairCard
        declaration={{
          adaflowNfseId: 134525,
          nfseNumber: 'Nº 78',
          takerName: 'SERGIVANDO ALAIR MARTINS',
          amountCents: 790,
          date: '17/10/2026',
          description: 'Consulta judicial Asaas nº 932162415',
        }}
        suggestedPayment={{
          provider: 'asaas',
          recordKey: 'asaas_932162415',
          sourcePaymentId: '932162415',
          identityConfidence: 'high',
          ambiguousIdentity: false,
          identityFingerprint: null,
          payerName: 'SERGIVANDO ALAIR MARTINS',
          amountCents: 790,
          currency: 'BRL',
          paymentDate: '2026-10-17',
          sourceStatus: 'Recebido',
          paymentState: 'recebido',
          declarationState: 'nao_declarado',
          lastObservedAt: '2026-10-17T12:00:00Z',
          manualDeclaredAt: null,
        }}
        matchScore={95}
        hasConflict={false}
        onApprove={onApprove}
        onManualPick={onManualPick}
      />,
    );

    expect(screen.getByText('NFSe Nº 78')).toBeInTheDocument();
    expect(screen.getByText('#932162415')).toBeInTheDocument();
    expect(screen.getByText('95% Match')).toBeInTheDocument();

    const approveBtn = screen.getByRole('button', { name: /aprovar união/i });
    fireEvent.click(approveBtn);
    expect(onApprove).toHaveBeenCalledOnce();

    const manualPickBtn = screen.getByRole('button', { name: /escolher outro/i });
    fireEvent.click(manualPickBtn);
    expect(onManualPick).toHaveBeenCalledOnce();
  });

  it('renders conflict warning badge when hasConflict is true', () => {
    render(
      <SuggestionPairCard
        declaration={{
          adaflowNfseId: 101,
          nfseNumber: 'Nº 1',
          amountCents: 1000,
        }}
        suggestedPayment={{
          provider: 'asaas',
          recordKey: 'asaas_1',
          sourcePaymentId: '1',
          identityConfidence: 'high',
          ambiguousIdentity: false,
          identityFingerprint: null,
          amountCents: 1000,
          currency: 'BRL',
          sourceStatus: 'Recebido',
          paymentState: 'recebido',
          declarationState: 'nao_declarado',
          lastObservedAt: '2026-10-17T12:00:00Z',
          manualDeclaredAt: null,
        }}
        matchScore={85}
        hasConflict={true}
        onApprove={vi.fn()}
      />,
    );

    expect(screen.getByText(/disputada por mais de uma nota/i)).toBeInTheDocument();
  });

  it('renders UnmatchedNoteCard with on-demand Asaas search button when ID is present', () => {
    const onSearchAsaas = vi.fn();

    render(
      <UnmatchedNoteCard
        declaration={{
          adaflowNfseId: 134525,
          nfseNumber: 'Nº 78',
          takerName: 'SERGIVANDO ALAIR MARTINS',
          amountCents: 790,
          date: '17/10/2026',
          description: 'referente à cobrança Asaas nº 932162415',
        }}
        detectedAsaasId="932162415"
        unlinkedPayments={[]}
        onSearchAsaas={onSearchAsaas}
        onManualLink={vi.fn()}
      />,
    );

    const searchBtn = screen.getByRole('button', { name: /buscar cobrança #932162415 no asaas/i });
    expect(searchBtn).toBeInTheDocument();
    fireEvent.click(searchBtn);
    expect(onSearchAsaas).toHaveBeenCalledWith('932162415');
  });

  it('renders manual link combobox and triggers onManualLink', () => {
    const onManualLink = vi.fn();
    const candidatePayment = {
      provider: 'asaas' as const,
      recordKey: 'asaas_999',
      sourcePaymentId: '999',
      identityConfidence: 'high' as const,
      ambiguousIdentity: false,
      identityFingerprint: null,
      payerName: 'Cliente Avulso',
      amountCents: 5000,
      currency: 'BRL',
      sourceStatus: 'Recebido',
      paymentState: 'recebido' as const,
      declarationState: 'nao_declarado' as const,
      lastObservedAt: '2026-10-17T12:00:00Z',
      manualDeclaredAt: null,
    };

    render(
      <UnmatchedNoteCard
        declaration={{
          adaflowNfseId: 200,
          nfseNumber: 'Nº 200',
          amountCents: 5000,
        }}
        unlinkedPayments={[candidatePayment]}
        onManualLink={onManualLink}
      />,
    );

    const select = screen.getByLabelText(/vincular a cobrança asaas/i);
    fireEvent.change(select, { target: { value: 'asaas_999' } });

    const linkBtn = screen.getByRole('button', { name: /vincular/i });
    fireEvent.click(linkBtn);
    expect(onManualLink).toHaveBeenCalledWith(candidatePayment);
  });
});
