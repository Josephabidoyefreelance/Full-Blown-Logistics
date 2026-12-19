import {
    JAAD_PLANS,
    planAllowsModule,
    hasFullCrmAccess as canonicalFullCrmAccess,
    type JaadPlanCode,
    type CustomerModule
} from '@/lib/billing/plans';

export type JaadPlanAmount = 5000 | 10000 | 15000 | 20000;
export type JaadModule = Exclude<CustomerModule, 'dashboard'>;

const modules: JaadModule[] = [
    'shipments', 'customers', 'drivers', 'fleet',
    'warehouse', 'finance', 'hr', 'crm',
    'support', 'reports', 'calendar',
    'clock-tracker', 'ai-chat', 'calling'
];

const codes: JaadPlanCode[] = [
    'basic', 'standard', 'business', 'premium'
];

type SubscriptionPlan = {
    name: string;
    amountNaira: JaadPlanAmount;
    description: string;
    modules: JaadModule[];
    crmLevel: 'none' | 'limited' | 'full';
};

export const JAAD_SUBSCRIPTION_PLANS =
    Object.fromEntries(codes.map(code => {
        const plan = JAAD_PLANS[code];

        return [code, {
            name: plan.name,
            amountNaira: plan.priceNaira,
            description: plan.summary,
            modules: modules.filter(
                module => planAllowsModule(code, module)
            ),
            crmLevel: canonicalFullCrmAccess(code)
                ? 'full' : 'limited'
        }];
    })) as Record<JaadPlanCode, SubscriptionPlan>;

export function getJaadPlan(
    amount: string | number | null | undefined
) {
    // Never infer authorization from a payment amount.
    if (
        typeof amount !== 'string' ||
        !Object.prototype.hasOwnProperty.call(
            JAAD_SUBSCRIPTION_PLANS, amount
        )
    ) {
        return null;
    }

    return JAAD_SUBSCRIPTION_PLANS[
        amount as JaadPlanCode
    ] ?? null;
}

export function planIncludesModule(
    amount: string | number | null | undefined,
    module: JaadModule
): boolean {
    return Boolean(
        getJaadPlan(amount)?.modules.includes(module)
    );
}

export function hasFullCrmAccess(
    amount: string | number | null | undefined
): boolean {
    return getJaadPlan(amount)?.crmLevel === 'full';
}
