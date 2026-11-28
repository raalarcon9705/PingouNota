import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import App from '../../entrypoints/sidepanel/App';
import { db } from '../../src/storage/database';
import {
  _resetProposedForTesting,
  _resetMemoryAuditForTesting,
  saveProposedTakers,
  saveProposedTemplates,
  saveLastReconciliationAudit,
} from '../../src/services/adaflow-reconciliation';

describe('App Navigation and Tab Integration', () => {
  beforeEach(async () => {
    await db.payments.clear();
    await db.templates.clear();
    await db.takers.clear();
    _resetProposedForTesting();
    _resetMemoryAuditForTesting();
  });

  it('renders tab navigation with Pagamentos, Operações, Modelos, Tomadores, Conciliação, Configurações', async () => {
    render(<App />);

    expect(screen.getByRole('tab', { name: 'Pagamentos' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Operações' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Modelos' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Tomadores' })).toBeInTheDocument();
    expect(
      screen.getByRole('tab', { name: 'Conciliação' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('tab', { name: 'Configurações' }),
    ).toBeInTheDocument();
  });

  it('switches between tabs and displays the respective screens', async () => {
    render(<App />);

    // Initially on Pagamentos tab
    expect(screen.getByRole('tab', { name: 'Pagamentos' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByTestId('payments-screen')).toBeInTheDocument();

    // Switch to Operações
    fireEvent.click(screen.getByRole('tab', { name: 'Operações' }));
    await waitFor(() => {
      expect(screen.getByTestId('operations-screen')).toBeInTheDocument();
    });
    expect(screen.getByRole('tab', { name: 'Operações' })).toHaveAttribute(
      'aria-selected',
      'true',
    );

    // Switch to Modelos
    fireEvent.click(screen.getByRole('tab', { name: 'Modelos' }));
    await waitFor(() => {
      expect(screen.getByTestId('templates-screen')).toBeInTheDocument();
    });
    expect(screen.getByRole('tab', { name: 'Modelos' })).toHaveAttribute(
      'aria-selected',
      'true',
    );

    // Switch to Tomadores
    fireEvent.click(screen.getByRole('tab', { name: 'Tomadores' }));
    await waitFor(() => {
      expect(screen.getByTestId('takers-screen')).toBeInTheDocument();
    });
    expect(screen.getByRole('tab', { name: 'Tomadores' })).toHaveAttribute(
      'aria-selected',
      'true',
    );

    // Switch to Conciliação
    fireEvent.click(screen.getByRole('tab', { name: 'Conciliação' }));
    await waitFor(() => {
      expect(screen.getByTestId('reconciliation-screen')).toBeInTheDocument();
    });
    expect(screen.getByRole('tab', { name: 'Conciliação' })).toHaveAttribute(
      'aria-selected',
      'true',
    );

    // Switch to Configurações
    fireEvent.click(screen.getByRole('tab', { name: 'Configurações' }));
    await waitFor(() => {
      expect(screen.getByText('Integração Adaflow')).toBeInTheDocument();
    });
    expect(screen.getByRole('tab', { name: 'Configurações' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  it('renders notification badges on Modelos, Tomadores, and Conciliação tabs when proposals/actions are pending', async () => {
    await saveProposedTakers([
      {
        id: 'prop-taker-1',
        name: 'Cliente Proposto 1',
        serviceTakerId: '101',
        suggestedAt: new Date().toISOString(),
      },
      {
        id: 'prop-taker-2',
        name: 'Cliente Proposto 2',
        serviceTakerId: '102',
        suggestedAt: new Date().toISOString(),
      },
    ]);

    await saveProposedTemplates([
      {
        id: 'prop-tmpl-1',
        name: 'Modelo Proposto 1',
        description: 'Serviços prestados proposta 1',
        suggestedAt: new Date().toISOString(),
      },
    ]);

    await saveLastReconciliationAudit({
      timestamp: new Date().toISOString(),
      declarationsFound: 5,
      matchedCount: 2,
      updatedCount: 2,
      alreadyDeclaredCount: 0,
      unmatchedCount: 3,
      details: [
        {
          asaasPaymentId: '999',
          adaflowNfseId: 1001,
          status: 'not_found',
          requiresManualAction: true,
        },
      ],
    });

    render(<App />);

    await waitFor(() => {
      const takersBadge = screen.getByTestId('badge-takers');
      expect(takersBadge).toBeInTheDocument();
      expect(takersBadge).toHaveTextContent('2');

      const templatesBadge = screen.getByTestId('badge-templates');
      expect(templatesBadge).toBeInTheDocument();
      expect(templatesBadge).toHaveTextContent('1');

      const reconBadge = screen.getByTestId('badge-reconciliation');
      expect(reconBadge).toBeInTheDocument();
      expect(reconBadge).toHaveTextContent('3');
    });
  });
});
