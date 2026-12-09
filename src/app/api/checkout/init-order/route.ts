export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { getPayload } from "payload";
import config from "@/payload.config";
import {
    findExistingOrder,
    normalizeCartItems,
    sanitizeShippingAddress,
} from "@/lib/orderHelpers";

export async function POST(req: NextRequest) {
    try {
        const body = await req.json();
        const {
            existingOrderId,
            reference,
            email,
            phone,
            items,
            total,
            shippingData,
            referralCode,
            spinBonusSummary,
        } = body || {};

        if (!email || typeof email !== "string" || !email.includes("@")) {
            return NextResponse.json(
                { success: false, error: "Valid email address is required" },
                { status: 400 }
            );
        }

        if (!reference || typeof reference !== "string") {
            return NextResponse.json(
                { success: false, error: "Transaction reference is required" },
                { status: 400 }
            );
        }

        const normalizedItems = normalizeCartItems(items);
        if (normalizedItems.length === 0) {
            return NextResponse.json(
                { success: false, error: "Your cart is empty" },
                { status: 400 }
            );
        }

        const payload = await getPayload({ config });

        // Verify all product IDs exist before charging the customer
        const productIds = Array.from(new Set(normalizedItems.map((i) => i.product)));
        const existingProducts = await payload.find({
            collection: "products",
            where: {
                id: { in: productIds },
            },
            limit: productIds.length,
            depth: 0,
            overrideAccess: true,
        });
        const validProductIds = new Set(existingProducts.docs.map((d: any) => String(d.id)));
        const invalidItem = normalizedItems.find((i) => !validProductIds.has(String(i.product)));
        if (invalidItem) {
            return NextResponse.json(
                {
                    success: false,
                    error: "An item in your cart is no longer available. Please clear or update your cart and try again.",
                },
                { status: 400 }
            );
        }

        const shippingAddress = sanitizeShippingAddress(shippingData);
        const methodNote = shippingData?.method === "pickup" ? " | Method: Local Pickup" : "";
        const phoneNote = phone ? ` | Phone: ${String(phone).trim()}` : "";
        const spinNote = spinBonusSummary ? ` | Spin Wheel Bonus: ${spinBonusSummary}` : "";
        const notes = `Pending Paystack payment. Reference: ${reference}${phoneNote}${methodNote}${spinNote}`;

        const orderPayloadData: any = {
            email: email.trim(),
            items: normalizedItems,
            total: Math.max(0, Number(total) || 0),
            status: "pending",
            paymentStatus: "unpaid",
            shippingAddress,
            notes,
            emailSent: false,
            appliedReferralCode: typeof referralCode === "string" ? referralCode.trim() : "",
        };

        if (existingOrderId) {
            const existing = await findExistingOrder(payload, reference, existingOrderId);
            if (existing && existing.paymentStatus !== "paid") {
                const updated = await payload.update({
                    collection: "orders",
                    id: existing.id,
                    data: orderPayloadData,
                    overrideAccess: true,
                });
                return NextResponse.json({ success: true, orderId: updated.id });
            }
        }

        const created = await payload.create({
            collection: "orders",
            data: orderPayloadData,
            overrideAccess: true,
        });

        return NextResponse.json({ success: true, orderId: created.id });
    } catch (error: any) {
        console.error("[Checkout Init Order] Error:", error);
        return NextResponse.json(
            {
                success: false,
                error: error?.message || "Could not initialize order",
            },
            { status: 500 }
        );
    }
}

