import { describe, expect, it } from 'vitest';
import {
  calculateMatchScore,
  findBestMatchCandidates,
  type ReconciliationCandidate,
} from '../../src/services/adaflow-matching-engine';
import type { Payment } from '../../src/domain/payment';
import type { AdaflowReconciledDeclaration } from '../../src/services/adaflow-scraper';

describe('Adaflow Matching Engine', () => {
  const basePayment: Payment = {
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
  };

  const baseDecl: AdaflowReconciledDeclaration = {
    asaasPaymentId: '932162415',
    adaflowNfseId: 134525,
    nfseNumber: 'Nº 78',
    takerName: 'SERGIVANDO ALAIR MARTINS',
    amountCents: 790,
    date: '17/10/2026',
    description: 'Consulta judicial referente à cobrança Asaas nº 932162415',
  };

  it('awards 100 points when exact Asaas payment ID matches', () => {
    const result = calculateMatchScore(baseDecl, basePayment);
    expect(result.score).toBe(100);
    expect(result.isExactMatch).toBe(true);
    expect(result.reasons).toContain('id_match');
  });

  it('calculates fuzzy score with exact amount, exact date, and matching name when ID is absent', () => {
    const declNoId: AdaflowReconciledDeclaration = {
      ...baseDecl,
      asaasPaymentId: '',
    };
    const result = calculateMatchScore(declNoId, basePayment);
    // Amount (+50), Same day (+30), Name match (+20) = 100
    expect(result.score).toBeGreaterThanOrEqual(90);
    expect(result.isExactMatch).toBe(false);
    expect(result.reasons).toContain('amount_match');
    expect(result.reasons).toContain('date_proximity');
    expect(result.reasons).toContain('name_similarity');
  });

  it('rejects candidate when amount matches but date is over 15 days apart and names differ', () => {
    const declDifferent: AdaflowReconciledDeclaration = {
      ...baseDecl,
      asaasPaymentId: '',
      takerName: 'Empresa Totalmente Diferente',
      date: '01/01/2026', // months apart
    };
    const result = calculateMatchScore(declDifferent, basePayment);
    expect(result.score).toBeLessThan(70);
  });

  it('finds best match candidates above 70 threshold and flags conflicts', () => {
    const decl1: AdaflowReconciledDeclaration = {
      ...baseDecl,
      adaflowNfseId: 101,
      nfseNumber: 'Nº 1',
      asaasPaymentId: '',
    };
    const decl2: AdaflowReconciledDeclaration = {
      ...baseDecl,
      adaflowNfseId: 102,
      nfseNumber: 'Nº 2',
      asaasPaymentId: '',
    };

    const candidates: ReconciliationCandidate[] = findBestMatchCandidates([decl1, decl2], [basePayment], 70);
    expect(candidates).toHaveLength(2);
    // Both point to basePayment -> conflict flagged
    expect(candidates[0]?.hasConflict).toBe(true);
    expect(candidates[1]?.hasConflict).toBe(true);
  });
});
