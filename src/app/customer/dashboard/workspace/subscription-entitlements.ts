
export type JaadPlanAmount = 5000 | 10000 | 15000 | 20000;

export type JaadModule =
    | "shipments" | "customers" | "drivers" | "fleet"
    | "warehouse" | "finance" | "hr" | "crm"
    | "support" | "reports" | "calendar"
    | "clock-tracker" | "ai-chat";

const basic: JaadModule[] = [
    "shipments", "customers", "drivers",
    "fleet", "crm", "support"
];

const standard: JaadModule[] = [
    ...basic, "calendar", "clock-tracker", "ai-chat"
];

const business: JaadModule[] = [
    ...standard, "warehouse", "finance", "hr", "reports"
];

export const JAAD_SUBSCRIPTION_PLANS: Record<JaadPlanAmount, {
    name: string;
    amountNaira: JaadPlanAmount;
    description: string;
    modules: JaadModule[];
    crmLevel: "none" | "limited" | "full";
}> = {
    5000: {
        name: "Basic",
        amountNaira: 5000,
        description: "Core logistics operations.",
        modules: basic,
        crmLevel: "limited"
    },
    10000: {
        name: "Standard",
        amountNaira: 10000,
        description: "Operations and productivity tools.",
        modules: standard,
        crmLevel: "limited"
    },
    15000: {
        name: "Business",
        amountNaira: 15000,
        description: "Expanded business operations.",
        modules: business,
        crmLevel: "limited"
    },
    20000: {
        name: "Premium",
        amountNaira: 20000,
        description: "Full workspace and CRM access.",
        modules: [...business],
        crmLevel: "full"
    }
};

export function getJaadPlan(amount: number | null | undefined) {
    if (amount == null || !Number.isFinite(amount)) return null;
    return JAAD_SUBSCRIPTION_PLANS[amount as JaadPlanAmount] ?? null;
}

export function planIncludesModule(
    amount: number | null | undefined,
    module: JaadModule
): boolean {
    return Boolean(getJaadPlan(amount)?.modules.includes(module));
}

export function hasFullCrmAccess(
    amount: number | null | undefined
): boolean {
    return getJaadPlan(amount)?.crmLevel === "full";
}
