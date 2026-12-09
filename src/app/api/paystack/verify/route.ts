export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse } from 'next/server';
import { verifyPaystackTransaction } from '@/lib/paystack';
import { getPayload } from 'payload';
import config from '@/payload.config';
import { finalizePaidPaystackOrder } from '@/lib/finalizePaystackOrder';

export async function GET(req: NextRequest) {
    const { searchParams } = new URL(req.url);
    const reference = searchParams.get('reference');

    if (!reference) {
        return NextResponse.json({ error: 'Reference is required' }, { status: 400 });
    }

    try {
        const payload = await getPayload({ config });
        const result = await verifyPaystackTransaction(reference);

        if (result.status && result.data?.status === 'success') {
            const outcome = await finalizePaidPaystackOrder({
                payload,
                paystackData: result.data,
                reference,
                source: 'verify',
            });

            if (outcome.warning) {
                return NextResponse.json({
                    success: true,
                    data: result.data,
                    warning: outcome.warning,
                });
            }

            return NextResponse.json({
                success: true,
                data: result.data,
                orderId: outcome.orderId,
            });
        }

        return NextResponse.json({
            success: false,
            message: result.message || 'Verification failed',
        });
    } catch (error: any) {
        console.error('Paystack verification error:', error);
        return NextResponse.json(
            { error: error.message || 'Internal server error' },
            { status: 500 }
        );
    }
}
