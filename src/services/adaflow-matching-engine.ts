import type { Payment } from '../domain/payment';
import type { AdaflowReconciledDeclaration } from './adaflow-scraper';

export interface MatchScoreResult {
  score: number;
  isExactMatch: boolean;
  reasons: Array<'id_match' | 'amount_match' | 'date_proximity' | 'name_similarity' | 'document_match'>;
}

export interface ReconciliationCandidate {
  declaration: AdaflowReconciledDeclaration;
  suggestedPayment: Payment | null;
  matchScore: number;
  matchReasons: MatchScoreResult['reasons'];
  hasConflict: boolean;
  status: 'exact' | 'suggested' | 'unmatched';
}

function normalizeTokens(str?: string | null): Set<string> {
  if (!str) return new Set();
  return new Set(
    str
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length > 2 && !['ltda', 'eireli', 'me', 'sa', 's/a', 'servicos'].includes(t)),
  );
}

function calculateNameSimilarity(a?: string | null, b?: string | null): number {
  const setA = normalizeTokens(a);
  const setB = normalizeTokens(b);
  if (setA.size === 0 || setB.size === 0) return 0;

  let common = 0;
  for (const token of setA) {
    if (setB.has(token)) common++;
  }
  return (2 * common) / (setA.size + setB.size);
}

function parseBrDate(dateStr?: string | null): Date | null {
  if (!dateStr) return null;
  if (dateStr.includes('/')) {
    const parts = dateStr.trim().split('/');
    if (parts.length === 3 && parts[0] && parts[1] && parts[2]) {
      const day = parseInt(parts[0], 10);
      const month = parseInt(parts[1], 10) - 1;
      let year = parseInt(parts[2], 10);
      if (year < 100) year += 2000;
      const d = new Date(year, month, day);
      return isNaN(d.getTime()) ? null : d;
    }
  }
  if (dateStr.includes('-')) {
    const cleanDate = dateStr.trim().split('T')[0] ?? '';
    const parts = cleanDate.split('-');
    if (parts.length === 3 && parts[0] && parts[1] && parts[2]) {
      const year = parseInt(parts[0], 10);
      const month = parseInt(parts[1], 10) - 1;
      const day = parseInt(parts[2], 10);
      const d = new Date(year, month, day);
      return isNaN(d.getTime()) ? null : d;
    }
  }
  const iso = new Date(dateStr);
  return isNaN(iso.getTime()) ? null : iso;
}

export function calculateMatchScore(
  decl: AdaflowReconciledDeclaration,
  payment: Payment,
): MatchScoreResult {
  // 1. Exact ID match
  if (decl.asaasPaymentId && payment.sourcePaymentId && decl.asaasPaymentId === payment.sourcePaymentId) {
    return {
      score: 100,
      isExactMatch: true,
      reasons: ['id_match'],
    };
  }

  let score = 0;
  const reasons: MatchScoreResult['reasons'] = [];

  // 2. Amount match (+50)
  if (
    typeof decl.amountCents === 'number' &&
    typeof payment.amountCents === 'number' &&
    decl.amountCents === payment.amountCents &&
    decl.amountCents > 0
  ) {
    score += 50;
    reasons.push('amount_match');
  }

  // 3. Date proximity (+10 to +30)
  const declDate = parseBrDate(decl.date);
  const payDate = parseBrDate(payment.paymentDate || payment.lastObservedAt);
  if (declDate && payDate) {
    const diffMs = Math.abs(declDate.getTime() - payDate.getTime());
    const diffDays = Math.round(diffMs / (1000 * 60 * 60 * 24));
    if (diffDays === 0) {
      score += 30;
      reasons.push('date_proximity');
    } else if (diffDays <= 3) {
      score += 20;
      reasons.push('date_proximity');
    } else if (diffDays <= 7) {
      score += 10;
      reasons.push('date_proximity');
    }
  }

  // 4. Name similarity (+20)
  const sim = calculateNameSimilarity(decl.takerName, payment.payerName);
  if (sim >= 0.5) {
    score += 20;
    reasons.push('name_similarity');
  }

  return {
    score: Math.min(100, score),
    isExactMatch: false,
    reasons,
  };
}

export function findBestMatchCandidates(
  declarations: AdaflowReconciledDeclaration[],
  unlinkedPayments: Payment[],
  threshold = 70,
): ReconciliationCandidate[] {
  const paymentUsageCount = new Map<string, number>();

  const results: ReconciliationCandidate[] = declarations.map((decl) => {
    // Check exact first
    if (decl.asaasPaymentId) {
      const exact = unlinkedPayments.find((p) => p.sourcePaymentId === decl.asaasPaymentId);
      if (exact) {
        paymentUsageCount.set(exact.recordKey, (paymentUsageCount.get(exact.recordKey) || 0) + 1);
        return {
          declaration: decl,
          suggestedPayment: exact,
          matchScore: 100,
          matchReasons: ['id_match'],
          hasConflict: false,
          status: 'exact',
        };
      }
    }

    // Evaluate fuzzy against all unlinked payments
    let bestPayment: Payment | null = null;
    let bestScore = 0;
    let bestReasons: MatchScoreResult['reasons'] = [];

    for (const payment of unlinkedPayments) {
      const { score, reasons } = calculateMatchScore(decl, payment);
      if (score >= threshold && score > bestScore) {
        bestScore = score;
        bestPayment = payment;
        bestReasons = reasons;
      }
    }

    if (bestPayment) {
      const key = bestPayment.recordKey;
      paymentUsageCount.set(key, (paymentUsageCount.get(key) || 0) + 1);
      return {
        declaration: decl,
        suggestedPayment: bestPayment,
        matchScore: bestScore,
        matchReasons: bestReasons,
        hasConflict: false,
        status: 'suggested',
      };
    }

    return {
      declaration: decl,
      suggestedPayment: null,
      matchScore: 0,
      matchReasons: [],
      hasConflict: false,
      status: 'unmatched',
    };
  });

  // Flag conflicts when multiple declarations point to the same suggestedPayment
  for (const item of results) {
    if (item.suggestedPayment) {
      const count = paymentUsageCount.get(item.suggestedPayment.recordKey) || 0;
      if (count > 1) {
        item.hasConflict = true;
      }
    }
  }

  return results;
}
