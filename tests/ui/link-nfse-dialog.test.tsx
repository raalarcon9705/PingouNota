import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { Payment } from '../../src/domain/payment';
import LinkNfseDialog, { type LinkNfseDialogProps } from '../../entrypoints/sidepanel/components/LinkNfseDialog';

describe('LinkNfseDialog Component', () => {
  const dummyPayment: Payment = {
    provider: 'asaas',
    recordKey: 'rec_1',
    sourcePaymentId: 'pay_123456',
    identityConfidence: 'high',
    ambiguousIdentity: false,
    identityFingerprint: null,
    payerName: 'Empresa Alpha Ltda',
    amountCents: 150000, // R$ 1.500,00
    currency: 'BRL',
    paymentDate: '2026-10-15',
    sourceStatus: 'RECEIVED',
    paymentState: 'recebido',
    declarationState: 'nao_declarado',
    lastObservedAt: '2026-10-15T12:00:00Z',
    manualDeclaredAt: null,
  };

  const dummyUnmatchedNotes: NonNullable<LinkNfseDialogProps['unmatchedNotes']> = [
    {
      adaflowNfseId: 1067,
      nfseNumber: '67',
      takerName: 'Empresa Alpha Ltda',
      date: '15/10/2026',
      amountCents: 150000,
      description: 'Consultoria dev Asaas',
    },
    {
      adaflowNfseId: 1068,
      nfseNumber: '68',
      takerName: 'Beta Corp',
      date: '16/10/2026',
      amountCents: 200000,
      description: 'Desenvolvimento web',
    },
  ];

  it('does not render when isOpen is false', () => {
    const { container } = render(
      <LinkNfseDialog
        isOpen={false}
        payments={[dummyPayment]}
        onClose={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );
    expect(container.firstChild).toBeNull();
  });

  it('renders modal dialog with header, close button, and payment details when open', () => {
    render(
      <LinkNfseDialog
        isOpen={true}
        payments={[dummyPayment]}
        unmatchedNotes={dummyUnmatchedNotes}
        onClose={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );

    const dialog = screen.getByRole('dialog');
    expect(dialog).toBeInTheDocument();
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(screen.getByText('Vincular Pagamento a NFSe')).toBeInTheDocument();

    // Check payment summary
    expect(screen.getByTestId('summary-provider')).toHaveTextContent('[Asaas]');
    expect(screen.getByText('Empresa Alpha Ltda')).toBeInTheDocument();
    expect(screen.getByText('R$ 1.500,00')).toBeInTheDocument();
    expect(screen.getByText(/pay_123456/)).toBeInTheDocument();
  });

  it('displays [Husky] badge and formats USD amount properly', () => {
    const huskyPayment: Payment = {
      ...dummyPayment,
      provider: 'husky',
      currency: 'USD',
      amountCents: 330000,
      payerName: 'Modular Teams Co',
      sourcePaymentId: '2052275',
    };

    render(
      <LinkNfseDialog
        isOpen={true}
        payments={[huskyPayment]}
        onClose={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );

    expect(screen.getByTestId('summary-provider')).toHaveTextContent('[Husky]');
    expect(screen.getByTestId('summary-amount')).toHaveTextContent('$ 3,300.00');
    expect(screen.getByTestId('summary-payer')).toHaveTextContent('Modular Teams Co');
    expect(screen.getByTestId('summary-id')).toHaveTextContent('#2052275');
  });

  it('allows selecting an Adaflow note from dropdown and submitting', async () => {
    const handleConfirm = vi.fn().mockResolvedValue(undefined);
    render(
      <LinkNfseDialog
        isOpen={true}
        payments={[dummyPayment]}
        unmatchedNotes={dummyUnmatchedNotes}
        onClose={vi.fn()}
        onConfirm={handleConfirm}
      />,
    );

    const confirmBtn = screen.getByTestId('btn-confirm-link');
    // Initially no note is selected, confirm button is disabled
    expect(confirmBtn).toBeDisabled();

    // Select note 1067 (only exact amount match 150000 is listed, 1068 with 200000 is excluded)
    const select = screen.getByTestId('link-nfse-select') as HTMLSelectElement;
    const optionValues = Array.from(select.options).map((o) => o.value);
    expect(optionValues).toContain('1067');
    expect(optionValues).not.toContain('1068');

    fireEvent.change(select, { target: { value: '1067' } });

    expect(confirmBtn).not.toBeDisabled();

    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(handleConfirm).toHaveBeenCalledWith({
        type: 'adaflow_note',
        adaflowNfseId: 1067,
        nfseNumber: '67',
      });
    });
  });

  it('allows switching to manual NFSe entry, typing number, and submitting', async () => {
    const handleConfirm = vi.fn().mockResolvedValue(undefined);
    render(
      <LinkNfseDialog
        isOpen={true}
        payments={[dummyPayment]}
        unmatchedNotes={dummyUnmatchedNotes}
        onClose={vi.fn()}
        onConfirm={handleConfirm}
      />,
    );

    // Switch to manual mode
    const manualRadio = screen.getByLabelText('Digitar número de NFSe manualmente');
    fireEvent.click(manualRadio);

    const confirmBtn = screen.getByTestId('btn-confirm-link');
    expect(confirmBtn).toBeDisabled();

    const manualInput = screen.getByPlaceholderText('Ex: Nº 67 ou 2026001');
    fireEvent.change(manualInput, { target: { value: 'Nº 67' } });

    expect(confirmBtn).not.toBeDisabled();

    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(handleConfirm).toHaveBeenCalledWith({
        type: 'manual_nfse',
        nfseNumber: 'Nº 67',
      });
    });
  });

  it('calls onClose when Cancel button or close button is clicked', () => {
    const handleClose = vi.fn();
    render(
      <LinkNfseDialog
        isOpen={true}
        payments={[dummyPayment]}
        unmatchedNotes={dummyUnmatchedNotes}
        onClose={handleClose}
        onConfirm={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId('btn-cancel-link'));
    expect(handleClose).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByLabelText('Fechar modal'));
    expect(handleClose).toHaveBeenCalledTimes(2);
  });

  it('displays error message if onConfirm rejects', async () => {
    const handleConfirm = vi.fn().mockRejectedValue(new Error('Falha ao vincular no banco'));
    render(
      <LinkNfseDialog
        isOpen={true}
        payments={[dummyPayment]}
        unmatchedNotes={dummyUnmatchedNotes}
        onClose={vi.fn()}
        onConfirm={handleConfirm}
      />,
    );

    // Select manual mode and type
    fireEvent.click(screen.getByLabelText('Digitar número de NFSe manualmente'));
    fireEvent.change(screen.getByPlaceholderText('Ex: Nº 67 ou 2026001'), {
      target: { value: '2026001' },
    });

    fireEvent.click(screen.getByTestId('btn-confirm-link'));

    await waitFor(() => {
      expect(screen.getByText('Falha ao vincular no banco')).toBeInTheDocument();
    });
  });

  it('defaults to manual_nfse mode and disables select when no unmatchedNote matches payment amount, and includes notes matching foreignAmountCents', () => {
    const paymentNoMatch: Payment = {
      ...dummyPayment,
      amountCents: 99999,
    };

    const { unmount } = render(
      <LinkNfseDialog
        isOpen={true}
        payments={[paymentNoMatch]}
        unmatchedNotes={dummyUnmatchedNotes}
        onClose={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );

    // Since neither 150000 nor 200000 matches 99999, it defaults to manual_nfse mode
    expect(screen.getByTestId('link-nfse-manual-input')).toBeInTheDocument();
    unmount();

    // When a single payment has foreignAmountCents matching a note's amountCents, that note is included
    const huskyForeignPayment: Payment = {
      ...dummyPayment,
      provider: 'husky',
      amountCents: 950000,
      foreignAmountCents: 200000,
    };

    render(
      <LinkNfseDialog
        isOpen={true}
        payments={[huskyForeignPayment]}
        unmatchedNotes={dummyUnmatchedNotes}
        onClose={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );

    const select = screen.getByTestId('link-nfse-select') as HTMLSelectElement;
    const optionValues = Array.from(select.options).map((o) => o.value);
    expect(optionValues).toContain('1068');
    expect(optionValues).not.toContain('1067');
  });
});
