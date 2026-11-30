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

const CORPORATE_STOP_WORDS = new Set([
  'ltda',
  'eireli',
  'epp',
  'servicos',
  'llc',
  'inc',
  'corp',
  'company',
  'contracting',
  'ecosystem',
]);

function normalizeTokens(str?: string | null): Set<string> {
  if (!str) return new Set();
  const tokens = new Set(
    str
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/['’`]/g, '')
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length > 2 && !CORPORATE_STOP_WORDS.has(t)),
  );

  // Known project / corporate alias expansion
  if (
    tokens.has('agentic') ||
    tokens.has('strata') ||
    tokens.has('cuecoins') ||
    tokens.has('modular')
  ) {
    tokens.add('modular');
    tokens.add('teams');
    tokens.add('agentic');
  }
  if (tokens.has('seedfy') || tokens.has('doka') || tokens.has('lexdoka')) {
    tokens.add('seedfy');
    tokens.add('lexdoka');
  }
  if (tokens.has('odonnell') || tokens.has('windsketch')) {
    tokens.add('odonnell');
    tokens.add('windsketch');
  }

  return tokens;
}

function calculateNameSimilarity(a?: string | null, b?: string | null): number {
  const setA = normalizeTokens(a);
  const setB = normalizeTokens(b);
  if (setA.size === 0 || setB.size === 0) return 0;

  let common = 0;
  for (const tokenA of setA) {
    if (setB.has(tokenA)) {
      common++;
    } else {
      let hasSubstringMatch = false;
      if (tokenA.length >= 4) {
        for (const tokenB of setB) {
          if (
            tokenB.length >= 4 &&
            (tokenA.includes(tokenB) || tokenB.includes(tokenA))
          ) {
            hasSubstringMatch = true;
            break;
          }
        }
      }
      if (hasSubstringMatch) {
        common++;
      }
    }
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
  const declId = (decl.paymentReferenceId || decl.asaasPaymentId)?.trim();
  const paymentId = payment.sourcePaymentId?.trim();

  // 1. Conflicting explicit IDs disqualification:
  // If both are non-empty strings and do not match, return score 0
  if (declId && paymentId && declId !== paymentId) {
    return {
      score: 0,
      isExactMatch: false,
      reasons: [],
    };
  }

  // 1b. Exact ID match
  if (declId && paymentId && declId === paymentId) {
    return {
      score: 100,
      isExactMatch: true,
      reasons: ['id_match'],
    };
  }

  let score = 0;
  const reasons: MatchScoreResult['reasons'] = [];

  const hasKnownDeclAmount = decl.amountCents != null && decl.amountCents > 0;
  const declDate = parseBrDate(decl.date);
  const payDate = payment.paymentDate ? parseBrDate(payment.paymentDate) : null;
  const diffDays =
    declDate && payDate
      ? Math.round(Math.abs(declDate.getTime() - payDate.getTime()) / (1000 * 60 * 60 * 24))
      : null;

  const takerName = decl.takerName?.trim();
  const payerName = payment.payerName?.trim();
  const hasBothNames = Boolean(takerName && payerName);
  const takerSim = calculateNameSimilarity(takerName, payerName);
  const descSim =
    payment.provider === 'husky'
      ? calculateNameSimilarity(decl.description, payerName)
      : 0;
  const sim = Math.max(takerSim, descSim >= 0.2 ? 0.5 : 0);

  // 2. Exact or FX-tolerant amount match
  // Compare decl.amountCents against payment.amountCents (BRL to BRL match!).
  // Also check if payment.foreignAmountCents matches decl.amountCents as a fallback.
  let isExactAmountMatch = false;
  if (hasKnownDeclAmount && payment.amountCents != null) {
    const isPrimaryMatch = decl.amountCents === payment.amountCents;
    const isForeignMatch =
      payment.foreignAmountCents != null &&
      decl.amountCents === payment.foreignAmountCents;

    if (isPrimaryMatch || isForeignMatch) {
      isExactAmountMatch = true;
      score += 60;
      reasons.push('amount_match');
      if (payment.provider === 'husky' && isPrimaryMatch) {
        score += 25;
      }
    } else if (payment.provider === 'husky' && payment.amountCents > 0) {
      const diffRatio =
        Math.abs(decl.amountCents! - payment.amountCents) /
        Math.max(decl.amountCents!, payment.amountCents);
      const isDateWithinTolerance = diffDays === null || diffDays <= 65;
      const isNameCompatible = !hasBothNames || sim > 0;

      if (isDateWithinTolerance && isNameCompatible) {
        if (diffRatio <= 0.03) {
          score += 55;
          reasons.push('amount_match');
        } else if (diffRatio <= 0.08) {
          score += 45;
          reasons.push('amount_match');
        } else if (diffRatio <= 0.15) {
          score += 35;
          reasons.push('amount_match');
        }
      }
    }
  }

  // 3. Document match (+50)
  const declDoc = (decl.takerDocument || (decl as any).document)?.replace(/\D/g, '');
  const payDoc = (payment.payerDocument || (payment as any).document)?.replace(/\D/g, '');
  if (declDoc && payDoc && declDoc.length >= 8 && declDoc === payDoc) {
    score += 50;
    reasons.push('document_match');
  }

  // 4. Name similarity (+40 if sim >= 0.8 or >= 0.5, +25 if sim >= 0.3)
  if (sim >= 0.5) {
    score += 40;
    reasons.push('name_similarity');
    if (!hasKnownDeclAmount) {
      // Note amount missing in legacy cached audit: boost strong client name affinity
      score += 40;
    }
  } else if (sim >= 0.3) {
    score += 25;
    reasons.push('name_similarity');
  } else if (hasBothNames && sim === 0 && payment.provider !== 'husky') {
    // Both names are provided but have zero similarity (contradictory)
    score -= 25;
  }

  // 5. Optional low-priority tie-breaker: date proximity (max +5, no penalty for distant dates)
  if (diffDays !== null) {
    if (diffDays === 0) {
      score += 5;
      reasons.push('date_proximity');
    } else if (diffDays <= 3) {
      score += 4;
      reasons.push('date_proximity');
    } else if (diffDays <= 7) {
      score += 3;
      reasons.push('date_proximity');
    } else if (diffDays <= 20) {
      score += 2;
      reasons.push('date_proximity');
    } else if (diffDays <= 35) {
      score += 1;
      reasons.push('date_proximity');
    }
  }

  const maxAllowedScore =
    hasKnownDeclAmount && payment.amountCents != null && !isExactAmountMatch ? 94 : 100;

  return {
    score: Math.max(0, Math.min(maxAllowedScore, score)),
    isExactMatch: false,
    reasons,
  };
}

export function findBestMatchCandidate(
  declaration: AdaflowReconciledDeclaration,
  unlinkedPayments: Payment[],
  threshold = 80,
): { candidate: Payment; score: number; reasons: MatchScoreResult['reasons'] } | null {
  // Check exact first
  const declId = (declaration.paymentReferenceId || declaration.asaasPaymentId)?.trim();
  if (declId) {
    const exact = unlinkedPayments.find((p) => p.sourcePaymentId?.trim() === declId);
    if (exact) {
      return {
        candidate: exact,
        score: 100,
        reasons: ['id_match'],
      };
    }
  }

  let bestPayment: Payment | null = null;
  let bestScore = 0;
  let bestReasons: MatchScoreResult['reasons'] = [];

  for (const payment of unlinkedPayments) {
    const { score, reasons } = calculateMatchScore(declaration, payment);
    if (score >= threshold && score > bestScore) {
      bestScore = score;
      bestPayment = payment;
      bestReasons = reasons;
    }
  }

  if (bestPayment && bestScore >= threshold) {
    return {
      candidate: bestPayment,
      score: bestScore,
      reasons: bestReasons,
    };
  }

  return null;
}

export function findBestMatchCandidates(
  declarations: AdaflowReconciledDeclaration[],
  unlinkedPayments: Payment[],
  threshold = 70,
): ReconciliationCandidate[] {
  const results: Array<ReconciliationCandidate | null> = new Array(declarations.length).fill(null);
  const assignedDecls = new Set<number>();
  const assignedPayments = new Set<string>();

  // 1. First pass for exact sourcePaymentId matches
  for (let i = 0; i < declarations.length; i++) {
    const decl = declarations[i]!;
    const declId = (decl.paymentReferenceId || decl.asaasPaymentId)?.trim();
    if (declId) {
      const exact =
        unlinkedPayments.find(
          (p) => !assignedPayments.has(p.recordKey) && p.sourcePaymentId?.trim() === declId,
        ) || unlinkedPayments.find((p) => p.sourcePaymentId?.trim() === declId);
      if (exact) {
        results[i] = {
          declaration: decl,
          suggestedPayment: exact,
          matchScore: 100,
          matchReasons: ['id_match'],
          hasConflict: false,
          status: 'exact',
        };
        assignedDecls.add(i);
        assignedPayments.add(exact.recordKey);
      }
    }
  }

  // 2. Compute all qualifying candidate pairs where score >= threshold
  interface CandidatePair {
    declIdx: number;
    payment: Payment;
    score: number;
    reasons: MatchScoreResult['reasons'];
    amountDiff: number;
    diffDays: number;
  }

  const allPairs: CandidatePair[] = [];

  for (let i = 0; i < declarations.length; i++) {
    if (assignedDecls.has(i)) continue;
    const decl = declarations[i]!;
    const declDate = parseBrDate(decl.date);

    for (const payment of unlinkedPayments) {
      const { score, reasons } = calculateMatchScore(decl, payment);
      if (score >= threshold) {
        const amountDiff =
          decl.amountCents && decl.amountCents > 0 && payment.amountCents
            ? Math.abs(decl.amountCents - payment.amountCents)
            : Number.MAX_SAFE_INTEGER;
        const payDate = payment.paymentDate ? parseBrDate(payment.paymentDate) : null;
        const diffDays =
          declDate && payDate
            ? Math.abs(Math.round((declDate.getTime() - payDate.getTime()) / 86400000))
            : Number.MAX_SAFE_INTEGER;

        allPairs.push({
          declIdx: i,
          payment,
          score,
          reasons,
          amountDiff,
          diffDays,
        });
      }
    }
  }

  // 3. Sort all qualifying pairs by exact amount match (when score >= 85), descending score, ascending amountDiff, ascending diffDays
  allPairs.sort((a, b) => {
    const aExactAmt = a.amountDiff === 0 ? 1 : 0;
    const bExactAmt = b.amountDiff === 0 ? 1 : 0;
    if (aExactAmt !== bExactAmt && a.score >= 85 && b.score >= 85) {
      return bExactAmt - aExactAmt;
    }
    if (b.score !== a.score) return b.score - a.score;
    if (a.amountDiff !== b.amountDiff) return a.amountDiff - b.amountDiff;
    return a.diffDays - b.diffDays;
  });

  // 4. Bipartite Pass 1 (1-to-1 conflict-free assignment)
  for (const pair of allPairs) {
    if (!assignedDecls.has(pair.declIdx) && !assignedPayments.has(pair.payment.recordKey)) {
      results[pair.declIdx] = {
        declaration: declarations[pair.declIdx]!,
        suggestedPayment: pair.payment,
        matchScore: pair.score,
        matchReasons: pair.reasons,
        hasConflict: false,
        status: 'suggested',
      };
      assignedDecls.add(pair.declIdx);
      assignedPayments.add(pair.payment.recordKey);
    }
  }

  // 5. Bipartite Pass 2 (conflict fallback when more declarations than available payments exist for a client)
  for (let i = 0; i < declarations.length; i++) {
    if (assignedDecls.has(i)) continue;
    const bestPair = allPairs.find((p) => p.declIdx === i);
    if (bestPair) {
      results[i] = {
        declaration: declarations[i]!,
        suggestedPayment: bestPair.payment,
        matchScore: bestPair.score,
        matchReasons: bestPair.reasons,
        hasConflict: true,
        status: 'suggested',
      };
      assignedDecls.add(i);
    } else {
      results[i] = {
        declaration: declarations[i]!,
        suggestedPayment: null,
        matchScore: 0,
        matchReasons: [],
        hasConflict: false,
        status: 'unmatched',
      };
    }
  }

  const finalResults = results as ReconciliationCandidate[];

  // 6. Flag conflicts when multiple declarations in finalResults point to the same suggestedPayment.recordKey
  const paymentUsageCount = new Map<string, number>();
  for (const item of finalResults) {
    if (item.suggestedPayment) {
      const key = item.suggestedPayment.recordKey;
      paymentUsageCount.set(key, (paymentUsageCount.get(key) || 0) + 1);
    }
  }

  for (const item of finalResults) {
    if (item.suggestedPayment) {
      const count = paymentUsageCount.get(item.suggestedPayment.recordKey) || 0;
      if (count > 1) {
        item.hasConflict = true;
      }
    }
  }

  return finalResults;
}
