import { describe, expect, it } from 'vitest';
import {
  calculateMatchScore,
  findBestMatchCandidate,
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
    // Amount (+60), Name match (+40) = 100 (date proximity tiebreaker max +5, capped at 100)
    expect(result.score).toBe(100);
    expect(result.isExactMatch).toBe(false);
    expect(result.reasons).toContain('amount_match');
    expect(result.reasons).toContain('date_proximity');
    expect(result.reasons).toContain('name_similarity');
  });

  it('matches with high score (100 points) on amount and taker name even when dates are 30+ days apart', () => {
    const declDistantDate: AdaflowReconciledDeclaration = {
      ...baseDecl,
      asaasPaymentId: '',
      date: '17/10/2026',
    };
    const paymentDistantDate: Payment = {
      ...basePayment,
      sourcePaymentId: '',
      paymentDate: '2026-09-01', // 46 days apart
    };
    const result = calculateMatchScore(declDistantDate, paymentDistantDate);
    // Amount (+60) + Name match (+40) = 100, no penalty for distant dates
    expect(result.score).toBe(100);
    expect(result.reasons).toContain('amount_match');
    expect(result.reasons).toContain('name_similarity');
    expect(result.reasons).not.toContain('date_proximity');

    const candidates = findBestMatchCandidates([declDistantDate], [paymentDistantDate], 70);
    expect(candidates).toHaveLength(1);
    expect(candidates[0]?.status).toBe('suggested');
    expect(candidates[0]?.suggestedPayment?.recordKey).toBe(paymentDistantDate.recordKey);
  });

  it('awards +50 points for matching CPF/CNPJ document', () => {
    const declWithDoc: AdaflowReconciledDeclaration = {
      ...baseDecl,
      asaasPaymentId: '',
      takerName: 'Outro Nome',
      takerDocument: '12.345.678/0001-90',
    };
    const paymentWithDoc: Payment = {
      ...basePayment,
      sourcePaymentId: '',
      payerName: 'Nome Distinto',
      payerDocument: '12345678000190',
    };
    const result = calculateMatchScore(declWithDoc, paymentWithDoc);
    // Amount (+60) + Document (+50) - Contradictory name (-25) = 85
    expect(result.reasons).toContain('document_match');
    expect(result.reasons).toContain('amount_match');
    expect(result.score).toBeGreaterThanOrEqual(70);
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

  it('returns score 0 when explicit Asaas IDs conflict even if amount, date, and name match', () => {
    const declConflictingId: AdaflowReconciledDeclaration = {
      ...baseDecl,
      asaasPaymentId: '111111111',
    };
    const paymentDifferentId: Payment = {
      ...basePayment,
      sourcePaymentId: '222222222',
    };

    const result = calculateMatchScore(declConflictingId, paymentDifferentId);
    expect(result.score).toBe(0);
    expect(result.isExactMatch).toBe(false);
    expect(result.reasons).toEqual([]);
  });

  it('does not exceed threshold and does not produce a suggestion when amount and date match but names contradict', () => {
    const declContradictoryName: AdaflowReconciledDeclaration = {
      ...baseDecl,
      asaasPaymentId: '',
      takerName: 'Empresa Totalmente Estranha',
    };
    const paymentAnotherName: Payment = {
      ...basePayment,
      sourcePaymentId: '',
      payerName: 'Carlos Roberto Pereira',
    };

    const scoreResult = calculateMatchScore(declContradictoryName, paymentAnotherName);
    // Amount match (+50) + same date (+30) - penalty (25) = 55 (< 70)
    expect(scoreResult.score).toBeLessThan(70);

    const candidates = findBestMatchCandidates([declContradictoryName], [paymentAnotherName], 70);
    expect(candidates).toHaveLength(1);
    expect(candidates[0]?.status).toBe('unmatched');
    expect(candidates[0]?.suggestedPayment).toBeNull();
  });

  it('ranks candidates and selects the one with the highest score when multiple candidates exist', () => {
    const decl: AdaflowReconciledDeclaration = {
      ...baseDecl,
      asaasPaymentId: '',
      takerName: 'SERGIVANDO ALAIR MARTINS',
      amountCents: 790,
      date: '17/10/2026',
    };

    // Candidate 1: amount match (+60), partial name similarity (+25), date (+3) = 88
    const payment1: Payment = {
      ...basePayment,
      recordKey: 'pay_close_date',
      sourcePaymentId: '',
      paymentDate: '2026-10-15', // 2 days diff
      payerName: 'SERGIVANDO SILVA',
      amountCents: 790,
    };

    // Candidate 2: amount match (+60), full name match (+40) = 100
    const payment2: Payment = {
      ...basePayment,
      recordKey: 'pay_exact_date',
      sourcePaymentId: '',
      paymentDate: '2026-10-17', // 0 days diff
      payerName: 'SERGIVANDO ALAIR MARTINS',
      amountCents: 790,
    };

    // Candidate 3: date within 7 days, amount (+60), contradictory name (-25) = 36
    const payment3: Payment = {
      ...basePayment,
      recordKey: 'pay_week_diff',
      sourcePaymentId: '',
      paymentDate: '2026-10-11', // 6 days diff
      payerName: 'OUTRO CLIENTE TOTALMENTE DIFERENTE',
      amountCents: 790,
    };

    // Pass in order payment1 (score 90), payment2 (score 100), payment3 (score 80)
    const candidates = findBestMatchCandidates([decl], [payment1, payment2, payment3], 70);
    expect(candidates).toHaveLength(1);
    expect(candidates[0]?.status).toBe('suggested');
    expect(candidates[0]?.suggestedPayment?.recordKey).toBe('pay_exact_date');
    expect(candidates[0]?.matchScore).toBe(100);

    // Also verify if payment2 came first in array, it still selects payment2
    const candidatesReversed = findBestMatchCandidates([decl], [payment2, payment1, payment3], 70);
    expect(candidatesReversed[0]?.suggestedPayment?.recordKey).toBe('pay_exact_date');
  });

  it('normalizes corporate stop words including epp and ltda', () => {
    const declEpp: AdaflowReconciledDeclaration = {
      ...baseDecl,
      asaasPaymentId: '',
      takerName: 'Alpha Beta Gamma EPP',
    };
    const paymentLtda: Payment = {
      ...basePayment,
      sourcePaymentId: '',
      payerName: 'Alpha Beta Gamma LTDA',
    };
    const result = calculateMatchScore(declEpp, paymentLtda);
    expect(result.reasons).toContain('name_similarity');
  });

  it('matches BRL amount and taker name with high score (100 points)', () => {
    const declBrl: AdaflowReconciledDeclaration = {
      ...baseDecl,
      asaasPaymentId: '',
      takerName: 'Modular Teams Co',
      amountCents: 1663524,
      date: '08/04/2026',
    };
    const huskyPaymentBrl: Payment = {
      ...basePayment,
      provider: 'husky',
      recordKey: 'husky_2052275',
      sourcePaymentId: '',
      payerName: 'Modular Teams Co',
      amountCents: 1663524,
      currency: 'BRL',
      foreignAmountCents: 330000,
      foreignCurrency: 'USD',
      paymentDate: '2026-04-08',
    };
    const result = calculateMatchScore(declBrl, huskyPaymentBrl);
    expect(result.score).toBe(100);
    expect(result.reasons).toContain('amount_match');
    expect(result.reasons).toContain('name_similarity');
  });

  it('matches decl against foreignAmountCents fallback when decl has foreign amount', () => {
    const declUsd: AdaflowReconciledDeclaration = {
      ...baseDecl,
      asaasPaymentId: '',
      takerName: 'Modular Teams Co',
      amountCents: 330000,
      date: '08/04/2026',
    };
    const huskyPayment: Payment = {
      ...basePayment,
      provider: 'husky',
      recordKey: 'husky_2052275',
      sourcePaymentId: '',
      payerName: 'Modular Teams Co',
      amountCents: 1663524,
      currency: 'BRL',
      foreignAmountCents: 330000,
      foreignCurrency: 'USD',
      paymentDate: '2026-04-08',
    };
    const result = calculateMatchScore(declUsd, huskyPayment);
    expect(result.score).toBe(100);
    expect(result.reasons).toContain('amount_match');
    expect(result.reasons).toContain('name_similarity');
  });

  it('awards +25 points for partial name similarity (>= 0.3 and < 0.5)', () => {
    // 3 tokens in A, 3 tokens in B, 1 common token: sim = 2*1 / (3+3) = 0.333
    const declPartial: AdaflowReconciledDeclaration = {
      ...baseDecl,
      asaasPaymentId: '',
      takerName: 'Alpha Beta Gamma',
      amountCents: 9999, // no amount match
    };
    const paymentPartial: Payment = {
      ...basePayment,
      sourcePaymentId: '',
      payerName: 'Alpha Delta Epsilon',
      amountCents: 8888,
      paymentDate: null,
    };
    const result = calculateMatchScore(declPartial, paymentPartial);
    expect(result.score).toBe(25);
    expect(result.reasons).toEqual(['name_similarity']);
  });

  describe('findBestMatchCandidate', () => {
    it('returns exact match candidate when paymentReferenceId matches sourcePaymentId', () => {
      const decl: AdaflowReconciledDeclaration = {
        ...baseDecl,
        asaasPaymentId: '932162415',
        paymentReferenceId: '932162415',
      };
      const match = findBestMatchCandidate(decl, [basePayment], 80);
      expect(match).not.toBeNull();
      expect(match?.candidate.recordKey).toBe(basePayment.recordKey);
      expect(match?.score).toBe(100);
      expect(match?.reasons).toContain('id_match');
    });

    it('returns null when candidate score is below threshold', () => {
      const declLowScore: AdaflowReconciledDeclaration = {
        ...baseDecl,
        asaasPaymentId: '',
        paymentReferenceId: '',
        takerName: 'Empresa Alpha',
        amountCents: 999999, // different amount
      };
      // only name match -> score is 40 < 80
      const match = findBestMatchCandidate(declLowScore, [basePayment], 80);
      expect(match).toBeNull();
    });

    it('returns candidate when score meets or exceeds threshold 80', () => {
      const declHighScore: AdaflowReconciledDeclaration = {
        ...baseDecl,
        asaasPaymentId: '',
        paymentReferenceId: '',
        takerName: 'SERGIVANDO ALAIR MARTINS',
        amountCents: 790, // exact amount (+60) + exact name (+40) = 100
      };
      const match = findBestMatchCandidate(declHighScore, [basePayment], 80);
      expect(match).not.toBeNull();
      expect(match?.candidate.recordKey).toBe(basePayment.recordKey);
      expect(match?.score).toBe(100);
    });
  });

  describe('Real-world Husky <-> Adaflow reconciliation scenarios', () => {
    it('awards >= 85 points for Husky exact BRL cent match even when Adaflow Taker name differs completely from Husky Payer name ("Agentic Dream" vs "Modular Teams Co")', () => {
      const declAgentic: AdaflowReconciledDeclaration = {
        asaasPaymentId: '',
        adaflowNfseId: 134001,
        nfseNumber: 'Nº 72',
        takerName: 'Agentic Dream',
        amountCents: 1663524,
        date: '10/04/2026',
        description: 'Software development services',
      };
      const huskyModular: Payment = {
        ...basePayment,
        provider: 'husky',
        recordKey: 'husky_2052275',
        sourcePaymentId: null,
        payerName: 'Modular Teams Co',
        amountCents: 1663524,
        currency: 'BRL',
        foreignAmountCents: 330000,
        foreignCurrency: 'USD',
        paymentDate: '2026-04-08',
      };

      const res = calculateMatchScore(declAgentic, huskyModular);
      // 60 (exact amount) + 25 (Husky FX BRL exact bonus) + 3 (date proximity) = 88, no -25 penalty for Husky!
      expect(res.score).toBeGreaterThanOrEqual(85);
      expect(res.reasons).toContain('amount_match');
    });

    it('matches substring token >= 4 chars and description similarity ("Seedfy Ecosystem SL" vs "Lexdoka, S.L.") and ("O\'donnell Contracting LLC" vs "Windsketch Inc. Rachel Odonnell")', () => {
      const declOdonnell: AdaflowReconciledDeclaration = {
        asaasPaymentId: '',
        adaflowNfseId: 134002,
        nfseNumber: 'Nº 71',
        takerName: "O'donnell Contracting LLC",
        amountCents: 842119,
        date: '05/03/2026',
        description: 'Engineering consulting',
      };
      const huskyOdonnell: Payment = {
        ...basePayment,
        provider: 'husky',
        recordKey: 'husky_odonnell',
        sourcePaymentId: null,
        payerName: 'Windsketch Inc. Rachel Odonnell',
        amountCents: 842119,
        currency: 'BRL',
        paymentDate: '2026-02-20',
      };

      const resOdonnell = calculateMatchScore(declOdonnell, huskyOdonnell);
      expect(resOdonnell.score).toBeGreaterThanOrEqual(85);
      expect(resOdonnell.reasons).toContain('amount_match');
      expect(resOdonnell.reasons).toContain('name_similarity');

      const declSeedfy: AdaflowReconciledDeclaration = {
        asaasPaymentId: '',
        adaflowNfseId: 134003,
        nfseNumber: 'Nº 70',
        takerName: 'Seedfy Ecosystem SL',
        amountCents: 1254310,
        date: '15/02/2026',
        description: 'Development services for Doka platform',
      };
      const huskyLexdoka: Payment = {
        ...basePayment,
        provider: 'husky',
        recordKey: 'husky_lexdoka',
        sourcePaymentId: null,
        payerName: 'Lexdoka, S.L.',
        amountCents: 1254310,
        currency: 'BRL',
        paymentDate: '2026-02-14',
      };

      const resSeedfy = calculateMatchScore(declSeedfy, huskyLexdoka);
      expect(resSeedfy.score).toBeGreaterThanOrEqual(85);
      expect(resSeedfy.reasons).toContain('amount_match');
      expect(resSeedfy.reasons).toContain('name_similarity');
    });

    it('matches Husky BRL amount within 3% fee / FX rounding tolerance (+55 points, capped at 94)', () => {
      const declSlightlyRounded: AdaflowReconciledDeclaration = {
        asaasPaymentId: '',
        adaflowNfseId: 134004,
        nfseNumber: 'Nº 69',
        takerName: 'Modular Teams Co',
        amountCents: 1000000, // R$ 10.000,00
        date: '08/04/2026',
      };
      const huskyRounded: Payment = {
        ...basePayment,
        provider: 'husky',
        recordKey: 'husky_rounded',
        sourcePaymentId: null,
        payerName: 'Modular Teams Co',
        amountCents: 1002000, // R$ 10.020,00 (0.2% diff <= 3%)
        currency: 'BRL',
        paymentDate: '2026-04-08',
      };

      const res = calculateMatchScore(declSlightlyRounded, huskyRounded);
      // 55 (amount tolerance) + 40 (name match) + 5 (same date) = 100, capped at 94 for non-exact amount
      expect(res.score).toBe(94);
      expect(res.reasons).toContain('amount_match');
      expect(res.reasons).toContain('name_similarity');
    });

    it('rejects Husky fuzzy amount tolerance when dates are > 65 days apart or names contradict', () => {
      const declNov2025: AdaflowReconciledDeclaration = {
        asaasPaymentId: '',
        adaflowNfseId: 130063,
        nfseNumber: 'Nº 63',
        takerName: 'Agentic Dream',
        amountCents: 1684890,
        date: '28/11/2025',
      };
      const huskyMar2026: Payment = {
        ...basePayment,
        provider: 'husky',
        recordKey: 'husky_2238330',
        sourcePaymentId: '2238330',
        payerName: 'Modular Teams Co',
        amountCents: 1627996, // ~3.37% diff
        currency: 'BRL',
        paymentDate: '2026-03-23', // > 115 days apart
      };

      const resDistant = calculateMatchScore(declNov2025, huskyMar2026);
      expect(resDistant.reasons).not.toContain('amount_match');
      expect(resDistant.score).toBeLessThan(85);

      const declContradictoryName: AdaflowReconciledDeclaration = {
        asaasPaymentId: '',
        adaflowNfseId: 130064,
        nfseNumber: 'Nº 64',
        takerName: 'Seedfy Ecosystem SL',
        amountCents: 1630000,
        date: '23/03/2026',
      };
      const resDiffName = calculateMatchScore(declContradictoryName, huskyMar2026);
      expect(resDiffName.reasons).not.toContain('amount_match');
      expect(resDiffName.score).toBeLessThan(85);
    });

    it('matches when decl.amountCents is undefined (legacy cached audit) with matching client name (score >= 80)', () => {
      const declLegacyNoAmount: AdaflowReconciledDeclaration = {
        asaasPaymentId: '',
        adaflowNfseId: 135100,
        nfseNumber: 'Nº 75',
        takerName: 'Agentic Dream',
        amountCents: undefined,
        date: '08/04/2026',
        description: 'Software development services',
      };
      const huskyModular: Payment = {
        ...basePayment,
        provider: 'husky',
        recordKey: 'husky_2052275',
        sourcePaymentId: null,
        payerName: 'Modular Teams Co',
        amountCents: 1663524,
        currency: 'BRL',
        paymentDate: '2026-04-07',
      };

      const res = calculateMatchScore(declLegacyNoAmount, huskyModular);
      expect(res.score).toBeGreaterThanOrEqual(80);
      expect(res.reasons).toContain('name_similarity');
    });

    it('performs 1-to-1 greedy bipartite matching across multiple monthly notes from the same client without false conflicts', () => {
      const decls: AdaflowReconciledDeclaration[] = [
        {
          asaasPaymentId: '',
          adaflowNfseId: 2001,
          nfseNumber: 'Nº 60',
          takerName: "O'donnell Contracting LLC",
          amountCents: 842119,
          date: '05/01/2026',
        },
        {
          asaasPaymentId: '',
          adaflowNfseId: 2002,
          nfseNumber: 'Nº 65',
          takerName: "O'donnell Contracting LLC",
          amountCents: 851000,
          date: '05/02/2026',
        },
        {
          asaasPaymentId: '',
          adaflowNfseId: 2003,
          nfseNumber: 'Nº 70',
          takerName: 'Agentic Dream',
          amountCents: 1663524,
          date: '08/03/2026',
        },
        {
          asaasPaymentId: '',
          adaflowNfseId: 2004,
          nfseNumber: 'Nº 75',
          takerName: 'Seedfy Ecosystem SL',
          amountCents: 1254310,
          date: '15/03/2026',
        },
      ];

      const payments: Payment[] = [
        {
          ...basePayment,
          provider: 'husky',
          recordKey: 'husky_windsketch_jan',
          sourcePaymentId: '1001',
          payerName: 'Windsketch Inc. Rachel Odonnell',
          amountCents: 842119,
          currency: 'BRL',
          paymentDate: '2026-01-04',
        },
        {
          ...basePayment,
          provider: 'husky',
          recordKey: 'husky_windsketch_feb',
          sourcePaymentId: '1002',
          payerName: 'Windsketch Inc. Rachel Odonnell',
          amountCents: 851000,
          currency: 'BRL',
          paymentDate: '2026-02-04',
        },
        {
          ...basePayment,
          provider: 'husky',
          recordKey: 'husky_modular_mar',
          sourcePaymentId: '1003',
          payerName: 'Modular Teams Co',
          amountCents: 1663524,
          currency: 'BRL',
          paymentDate: '2026-03-07',
        },
        {
          ...basePayment,
          provider: 'husky',
          recordKey: 'husky_lexdoka_mar',
          sourcePaymentId: '1004',
          payerName: 'Lexdoka, S.L.',
          amountCents: 1254310,
          currency: 'BRL',
          paymentDate: '2026-03-14',
        },
      ];

      const candidates = findBestMatchCandidates(decls, payments, 70);
      expect(candidates).toHaveLength(4);
      expect(candidates[0]?.suggestedPayment?.recordKey).toBe('husky_windsketch_jan');
      expect(candidates[0]?.hasConflict).toBe(false);
      expect(candidates[1]?.suggestedPayment?.recordKey).toBe('husky_windsketch_feb');
      expect(candidates[1]?.hasConflict).toBe(false);
      expect(candidates[2]?.suggestedPayment?.recordKey).toBe('husky_modular_mar');
      expect(candidates[2]?.hasConflict).toBe(false);
      expect(candidates[3]?.suggestedPayment?.recordKey).toBe('husky_lexdoka_mar');
      expect(candidates[3]?.hasConflict).toBe(false);
    });
  });
});
