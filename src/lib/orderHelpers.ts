import { nigeriaData } from "@/lib/nigeriaData";

const VALID_NIGERIAN_STATES = new Set(Object.keys(nigeriaData));

export interface RawCartItem {
    product: string | number;
    quantity: number;
    price: number;
}

export interface RawShippingData {
    method?: string;
    name?: string;
    street?: string;
    lga?: string;
    state?: string;
    country?: string;
    phone?: string;
    cost?: number;
}

export function normalizeProductId(productId: string | number): string | number {
    if (typeof productId === "number") return productId;
    const trimmed = String(productId).trim();
    const asNum = Number(trimmed);
    if (trimmed !== "" && Number.isInteger(asNum) && asNum > 0) {
        return asNum;
    }
    return trimmed;
}

export function normalizeCartItems(items: RawCartItem[]) {
    if (!Array.isArray(items)) return [];
    return items
        .filter((item) => item && item.product !== undefined && item.product !== null)
        .map((item) => ({
            product: normalizeProductId(item.product),
            quantity: Math.max(1, Math.round(Number(item.quantity) || 1)),
            price: Math.max(0, Number(item.price) || 0),
        }));
}

export function sanitizeShippingAddress(shippingData: RawShippingData = {}) {
    const rawState = typeof shippingData.state === "string" ? shippingData.state.trim() : "";
    const address: Record<string, string> = {
        name: (shippingData.name || "").trim(),
        street: (shippingData.street || "").trim(),
        lga: (shippingData.lga || "").trim(),
        country: (shippingData.country || "Nigeria").trim() || "Nigeria",
    };

    // Payload select field rejects "" (empty string); only include state when it matches a valid option
    if (rawState && VALID_NIGERIAN_STATES.has(rawState)) {
        address.state = rawState;
    }

    return address;
}

export async function findExistingOrder(
    payload: any,
    reference: string,
    orderId?: string | number | null
) {
    if (orderId) {
        try {
            const numericId = Number(orderId);
            const lookupId = Number.isInteger(numericId) && numericId > 0 ? numericId : orderId;
            const byId = await payload.findByID({
                collection: "orders",
                id: lookupId,
                overrideAccess: true,
            });
            if (byId) return byId;
        } catch {
            // Fall through to reference lookup
        }
    }

    if (reference) {
        const byRef = await payload.find({
            collection: "orders",
            where: {
                notes: { contains: reference },
            },
            limit: 1,
            overrideAccess: true,
        });
        if (byRef.totalDocs > 0) {
            return byRef.docs[0];
        }
    }

    return null;
}

