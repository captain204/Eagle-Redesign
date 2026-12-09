export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { getPayload } from 'payload';
import config from '@/payload.config';
import { finalizePaidPaystackOrder } from '@/lib/finalizePaystackOrder';

const PAYSTACK_SECRET_KEY = process.env.PAYSTACK_SECRET_KEY;

export async function POST(req: NextRequest) {
    if (!PAYSTACK_SECRET_KEY) {
        return NextResponse.json({ error: 'PAYSTACK_SECRET_KEY is not defined' }, { status: 500 });
    }

    const payloadText = await req.text();
    const signature = req.headers.get('x-paystack-signature');

    if (!signature) {
        return NextResponse.json({ error: 'No signature' }, { status: 400 });
    }

    const hash = crypto.createHmac('sha512', PAYSTACK_SECRET_KEY).update(payloadText).digest('hex');
    if (hash !== signature) {
        return NextResponse.json({ error: 'Invalid signature' }, { status: 400 });
    }

    const event = JSON.parse(payloadText);

    if (event.event === 'charge.success') {
        try {
            const payload = await getPayload({ config });
            const reference = event.data?.reference;

            if (!reference) {
                return NextResponse.json({ status: 'ok', warning: 'Missing reference' });
            }

            const outcome = await finalizePaidPaystackOrder({
                payload,
                paystackData: event.data,
                reference,
                source: 'webhook',
            });

            if (outcome.warning) {
                return NextResponse.json({ status: 'ok', warning: outcome.warning });
            }
        } catch (error) {
            console.error('Error processing Paystack webhook:', error);
            return NextResponse.json({ error: 'Error processing webhook' }, { status: 500 });
        }
    }

    return NextResponse.json({ status: 'ok' });
}
