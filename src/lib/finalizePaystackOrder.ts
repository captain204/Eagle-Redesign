import {
    findExistingOrder,
    normalizeCartItems,
    RawCartItem,
    RawShippingData,
    sanitizeShippingAddress,
} from "@/lib/orderHelpers";
import {
    sendAdminOrderNotificationEmail,
    sendOrderConfirmationEmail,
} from "@/lib/email";

interface FinalizeParams {
    payload: any;
    paystackData: any;
    reference: string;
    source: "verify" | "webhook";
}

export async function finalizePaidPaystackOrder({
    payload,
    paystackData,
    reference,
    source,
}: FinalizeParams) {
    const metadata = paystackData?.metadata || {};
    const customerEmail =
        paystackData?.customer?.email ||
        metadata.custom_fields?.find((f: any) => f.variable_name === "customer_email")?.value ||
        "";
    const amountPaid = (Number(paystackData?.amount) || 0) / 100;

    const existingOrder = await findExistingOrder(payload, reference, metadata.orderId);

    if (existingOrder) {
        let updatedOrder = existingOrder;

        if (existingOrder.paymentStatus !== "paid") {
            const existingNotes = existingOrder.notes ? `${existingOrder.notes} | ` : "";
            const verifiedTag =
                source === "webhook"
                    ? `Paid via Paystack (Webhook). Reference: ${reference}`
                    : `Paid via Paystack. Reference: ${reference}`;

            updatedOrder = await payload.update({
                collection: "orders",
                id: existingOrder.id,
                data: {
                    paymentStatus: "paid",
                    status: "processing",
                    total: amountPaid > 0 ? amountPaid : existingOrder.total,
                    notes: existingOrder.notes?.includes("Paid via Paystack")
                        ? existingOrder.notes
                        : `${existingNotes}${verifiedTag}`,
                },
                overrideAccess: true,
            });
        }

        if (!updatedOrder.emailSent) {
            await sendOrderEmailsAndMarkSent(payload, updatedOrder);
        }

        return { orderId: updatedOrder.id, created: false };
    }

    let rawCartItems: RawCartItem[] = [];
    let shippingData: RawShippingData = {};

    try {
        if (metadata.cartData) {
            rawCartItems =
                typeof metadata.cartData === "string"
                    ? JSON.parse(metadata.cartData)
                    : metadata.cartData;
        }
    } catch (e) {
        console.error(`[${source}] Failed to parse cartData from metadata:`, e);
    }

    try {
        if (metadata.shippingData) {
            shippingData =
                typeof metadata.shippingData === "string"
                    ? JSON.parse(metadata.shippingData)
                    : metadata.shippingData;
        }
    } catch (e) {
        console.error(`[${source}] Failed to parse shippingData from metadata:`, e);
    }

    const cartItems = normalizeCartItems(rawCartItems);
    if (cartItems.length === 0) {
        console.error(`[${source}] No cart items found in Paystack metadata for reference:`, reference);
        return {
            orderId: null,
            created: false,
            warning: "Payment verified but no cart data found to create order. Contact support.",
        };
    }

    const phoneFromFields =
        metadata.custom_fields?.find((f: any) => f.variable_name === "customer_phone")?.value ||
        shippingData.phone ||
        "";
    const phoneNote = phoneFromFields ? ` | Phone: ${phoneFromFields}` : "";
    const methodNote = shippingData.method === "pickup" ? " | Method: Local Pickup" : "";
    const spinNote = metadata.spinBonusSummary
        ? ` | Spin Wheel Bonus: ${metadata.spinBonusSummary}`
        : "";
    const prefix = source === "webhook" ? "Paid via Paystack (Webhook)" : "Paid via Paystack";

    const orderData: any = {
        email: customerEmail || "unknown@customer.com",
        items: cartItems,
        total: amountPaid,
        status: "processing",
        paymentStatus: "paid",
        shippingAddress: sanitizeShippingAddress(shippingData),
        notes: `${prefix}. Reference: ${reference}${phoneNote}${methodNote}${spinNote}`,
        emailSent: false,
        appliedReferralCode: metadata.referralCode || "",
    };

    const newOrder = await payload.create({
        collection: "orders",
        data: orderData,
        overrideAccess: true,
    });

    console.log(`[${source}] Order ${newOrder.id} created after payment. Reference: ${reference}`);
    await sendOrderEmailsAndMarkSent(payload, newOrder);

    return { orderId: newOrder.id, created: true };
}

const inFlightOrderEmails = new Set<string>();

async function sendOrderEmailsAndMarkSent(payload: any, order: any) {
    const key = String(order.id);
    if (inFlightOrderEmails.has(key)) return;
    inFlightOrderEmails.add(key);

    try {
        const populatedOrder = await payload.findByID({
            collection: "orders",
            id: order.id,
            depth: 1,
            overrideAccess: true,
        });

        const recipientEmail =
            (typeof populatedOrder.customer === "object" && populatedOrder.customer !== null
                ? populatedOrder.customer.email
                : null) || populatedOrder.email;

        let anySent = false;

        if (recipientEmail && recipientEmail !== "unknown@customer.com") {
            const customerRes = await sendOrderConfirmationEmail(populatedOrder, recipientEmail);
            if (customerRes.success) {
                anySent = true;
            }
        }

        const adminRes = await sendAdminOrderNotificationEmail(populatedOrder, payload);
        if (adminRes.success) {
            anySent = true;
        }

        if (anySent) {
            await payload.update({
                collection: "orders",
                id: order.id,
                data: { emailSent: true },
                overrideAccess: true,
            });
        }
    } catch (emailError) {
        console.error(`Order email notification error for order ${order.id}:`, emailError);
    } finally {
        inFlightOrderEmails.delete(key);
    }
}
