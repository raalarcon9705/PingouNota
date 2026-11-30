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

  it('renders manual link combobox filtered to exact amount match (including foreignAmountCents) and triggers onManualLink', () => {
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
    const foreignMatchPayment = {
      provider: 'husky' as const,
      recordKey: 'husky_foreign_5000',
      sourcePaymentId: '500',
      identityConfidence: 'high' as const,
      ambiguousIdentity: false,
      identityFingerprint: null,
      payerName: 'Cliente Foreign Match',
      amountCents: 25000,
      foreignAmountCents: 5000,
      currency: 'BRL',
      sourceStatus: 'COMPLETED',
      paymentState: 'recebido' as const,
      declarationState: 'nao_declarado' as const,
      lastObservedAt: '2026-10-17T12:00:00Z',
      manualDeclaredAt: null,
    };
    const nonMatchingPayment = {
      provider: 'asaas' as const,
      recordKey: 'asaas_wrong_amount',
      sourcePaymentId: '888',
      identityConfidence: 'high' as const,
      ambiguousIdentity: false,
      identityFingerprint: null,
      payerName: 'Cliente Valor Diferente',
      amountCents: 9999,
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
        unlinkedPayments={[candidatePayment, foreignMatchPayment, nonMatchingPayment]}
        onManualLink={onManualLink}
      />,
    );

    const select = screen.getByLabelText(/vincular a cobrança asaas/i) as HTMLSelectElement;
    const optionValues = Array.from(select.options).map((o) => o.value);
    expect(optionValues).toContain('asaas_999');
    expect(optionValues).toContain('husky_foreign_5000');
    expect(optionValues).not.toContain('asaas_wrong_amount');

    fireEvent.change(select, { target: { value: 'asaas_999' } });

    const linkBtn = screen.getByRole('button', { name: /vincular/i });
    fireEvent.click(linkBtn);
    expect(onManualLink).toHaveBeenCalledWith(candidatePayment);
  });

  it('renders SuggestionPairCard with Husky badge and falls back to suggestedPayment.amountCents when declaration.amountCents is undefined', () => {
    render(
      <SuggestionPairCard
        declaration={{
          adaflowNfseId: 301,
          nfseNumber: 'Nº 75',
          takerName: 'Agentic Dream',
          amountCents: undefined,
          date: '08/04/2026',
        }}
        suggestedPayment={{
          provider: 'husky',
          recordKey: 'husky_2052275',
          sourcePaymentId: '2052275',
          payerName: 'Modular Teams Co',
          amountCents: 1663524,
          currency: 'BRL',
          paymentDate: '2026-04-08',
        }}
        matchScore={84}
        hasConflict={false}
        onApprove={vi.fn()}
      />,
    );

    expect(screen.getByText('Husky')).toBeInTheDocument();
    expect(screen.getByText('Husky')).toHaveClass('badge-husky');
    const amounts = screen.getAllByText('R$ 16.635,24');
    expect(amounts).toHaveLength(2);
    expect(screen.queryByText('R$ 0,00')).not.toBeInTheDocument();
  });

  it('hides R$ 0,00 in UnmatchedNoteCard when declaration.amountCents is undefined or 0', () => {
    const { rerender } = render(
      <UnmatchedNoteCard
        declaration={{
          adaflowNfseId: 401,
          nfseNumber: 'Nº 80',
          takerName: 'Seedfy Ecosystem SL',
          amountCents: undefined,
        }}
        unlinkedPayments={[]}
      />,
    );

    expect(screen.queryByText('R$ 0,00')).not.toBeInTheDocument();

    rerender(
      <UnmatchedNoteCard
        declaration={{
          adaflowNfseId: 401,
          nfseNumber: 'Nº 80',
          takerName: 'Seedfy Ecosystem SL',
          amountCents: 0,
        }}
        unlinkedPayments={[]}
      />,
    );

    expect(screen.queryByText('R$ 0,00')).not.toBeInTheDocument();
  });
});
