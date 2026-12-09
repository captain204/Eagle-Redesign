export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { getPayload } from "payload";
import config from "@/payload.config";
import { canManageAllOrders } from "@/collections/Orders";
import { finalizePaidPaystackOrder } from "@/lib/finalizePaystackOrder";

export async function POST(req: NextRequest) {
    try {
        const payload = await getPayload({ config });
        const { user } = await payload.auth({ headers: req.headers });

        if (!canManageAllOrders(user)) {
            return NextResponse.json(
                { success: false, error: "Admin authentication required" },
                { status: 403 }
            );
        }

        const secretKey = (process.env.PAYSTACK_SECRET_KEY || "").trim();
        if (!secretKey) {
            return NextResponse.json(
                { success: false, error: "PAYSTACK_SECRET_KEY is not configured" },
                { status: 500 }
            );
        }

        const body = await req.json().catch(() => ({}));
        const days = Math.min(365, Math.max(1, Number(body?.days) || 90));
        const fromDate = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

        let page = 1;
        let hasMore = true;
        let scanned = 0;
        let created = 0;
        let alreadyExists = 0;
        let skipped = 0;
        const errors: string[] = [];

        while (hasMore && page <= 10) {
            const url = new URL("https://api.paystack.co/transaction");
            url.searchParams.set("status", "success");
            url.searchParams.set("perPage", "50");
            url.searchParams.set("page", String(page));
            url.searchParams.set("from", fromDate);

            const res = await fetch(url.toString(), {
                headers: {
                    Authorization: `Bearer ${secretKey}`,
                    "Content-Type": "application/json",
                },
            });

            const json = await res.json();
            if (!res.ok || !json?.status || !Array.isArray(json?.data)) {
                return NextResponse.json(
                    {
                        success: false,
                        error: json?.message || `Paystack API returned ${res.status}`,
                    },
                    { status: 502 }
                );
            }

            const txs = json.data;
            if (txs.length === 0) break;

            for (const tx of txs) {
                scanned++;
                const reference = tx?.reference;
                if (!reference) {
                    skipped++;
                    continue;
                }
                try {
                    const outcome = await finalizePaidPaystackOrder({
                        payload,
                        paystackData: tx,
                        reference,
                        source: "sync",
                        suppressEmails: true,
                    });
                    if (outcome.created) {
                        created++;
                    } else if (outcome.warning) {
                        skipped++;
                    } else {
                        alreadyExists++;
                    }
                } catch (err: any) {
                    skipped++;
                    errors.push(`${reference}: ${err?.message || String(err)}`);
                }
            }

            const pageCount = Number(json?.meta?.pageCount || 1);
            hasMore = page < pageCount && txs.length > 0;
            page++;
        }

        return NextResponse.json({
            success: true,
            days,
            scanned,
            created,
            alreadyExists,
            skipped,
            errors: errors.slice(0, 10),
        });
    } catch (error: any) {
        console.error("[Paystack Sync] Failed:", error);
        return NextResponse.json(
            { success: false, error: error?.message || "Sync failed" },
            { status: 500 }
        );
    }
}

