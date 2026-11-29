import { z } from 'zod';

export type PaymentProvider = 'asaas' | 'husky';
export type PaymentState = 'aguardando_recebimento' | 'recebido' | 'revertido_ou_cancelado' | 'desconhecido';
export type DeclarationState =
  | 'nao_declarado'
  | 'marcado_localmente'
  | 'emissao_solicitada'
  | 'emitida_adaflow'
  | 'falha_adaflow'
  | 'cancelada_adaflow';

export type ReconciliationMethod = 'exact_id' | 'user_approved_suggestion' | 'manual_link';

export interface Payment {
  provider: PaymentProvider;
  recordKey: string;
  sourcePaymentId: string | null;
  identityConfidence: 'high' | 'low';
  ambiguousIdentity: boolean;
  identityFingerprint: string | null;
  payerName: string | null;
  payerDocument?: string | null;
  amountCents: number | null;
  currency: string | null;
  foreignAmountCents?: number | null;
  foreignCurrency?: string | null;
  paymentDate: string | null;
  sourceStatus: string;
  paymentState: PaymentState;
  declarationState: DeclarationState;
  lastObservedAt: string;
  manualDeclaredAt: string | null;
  reversalFlaggedForReview?: boolean;
  linkedNfseOperationId?: string | null;
  linkedNfseNumber?: string;
  linkedAdaflowId?: number;
  reconciliationMethod?: ReconciliationMethod;
  reconciledAt?: string;
  matchScore?: number;
}

export const paymentProviderSchema = z.enum(['asaas', 'husky']);

export const paymentStateSchema = z.enum([
  'aguardando_recebimento',
  'recebido',
  'revertido_ou_cancelado',
  'desconhecido',
]);

export const declarationStateSchema = z.enum([
  'nao_declarado',
  'marcado_localmente',
  'emissao_solicitada',
  'emitida_adaflow',
  'falha_adaflow',
  'cancelada_adaflow',
]);

export const reconciliationMethodSchema = z.enum([
  'exact_id',
  'user_approved_suggestion',
  'manual_link',
]);

export const paymentSchema = z.object({
  provider: paymentProviderSchema,
  recordKey: z.string().min(1),
  sourcePaymentId: z.string().nullable(),
  identityConfidence: z.enum(['high', 'low']),
  ambiguousIdentity: z.boolean(),
  identityFingerprint: z.string().nullable(),
  payerName: z.string().nullable(),
  payerDocument: z.string().nullable().optional(),
  amountCents: z.number().int().nullable(),
  currency: z.string().nullable(),
  foreignAmountCents: z.number().int().nullable().optional(),
  foreignCurrency: z.string().nullable().optional(),
  paymentDate: z.string().nullable(),
  sourceStatus: z.string(),
  paymentState: paymentStateSchema,
  declarationState: declarationStateSchema,
  lastObservedAt: z.string(),
  manualDeclaredAt: z.string().nullable(),
  reversalFlaggedForReview: z.boolean().optional(),
  linkedNfseOperationId: z.string().nullable().optional(),
  linkedNfseNumber: z.string().optional(),
  linkedAdaflowId: z.number().optional(),
  reconciliationMethod: reconciliationMethodSchema.optional(),
  reconciledAt: z.string().optional(),
  matchScore: z.number().optional(),
});
