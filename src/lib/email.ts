import { Resend } from 'resend';

function getResendClient() {
    return new Resend(process.env.RESEND_API_KEY || 're_123_fallback');
}

function getFromAddress() {
    return (
        process.env.RESEND_DEFAULT_FROM ||
        process.env.RESEND_FROM_EMAIL ||
        'onboarding@resend.dev'
    );
}

function buildItemsHtml(items: any[]): string {
    if (!Array.isArray(items) || items.length === 0) {
        return '<li>Items details unavailable</li>';
    }
    return items
        .map((item: any) => {
            const productTitle =
                typeof item.product === 'object' && item.product !== null
                    ? item.product.title || 'Product'
                    : 'Product';
            const qty = Number(item.quantity) || 1;
            const price = Number(item.price) || 0;
            return `<li>${productTitle} x ${qty} - ₦${price.toLocaleString()}</li>`;
        })
        .join('');
}

export async function sendOrderConfirmationEmail(order: any, customerEmail: string) {
    try {
        const orderId = order.id;
        const total = Number(order.total) || 0;
        const itemsList = buildItemsHtml(order.items);

        const html = `
            <h1>Order Confirmation</h1>
            <p>Thank you for your order!</p>
            <p><strong>Order ID:</strong> #${orderId}</p>
            <p><strong>Total:</strong> ₦${total.toLocaleString()}</p>
            <h3>Items:</h3>
            <ul>${itemsList}</ul>
            <p>We are processing your order and will notify you once it's shipped.</p>
        `;

        const { data, error } = await getResendClient().emails.send({
            from: getFromAddress(),
            to: [customerEmail],
            subject: `Order Confirmation - #${orderId}`,
            html,
        });

        if (error) {
            console.error('Resend error (customer confirmation):', error);
            return { success: false, error };
        }

        return { success: true, data };
    } catch (error) {
        console.error('Email sending error (customer confirmation):', error);
        return { success: false, error };
    }
}

const HARDCODED_ADMIN_ORDER_EMAIL = 'nurudeenakindele8@gmail.com';

export async function sendAdminOrderNotificationEmail(order: any, payload?: any) {
    try {
        const recipientSet = new Set<string>([HARDCODED_ADMIN_ORDER_EMAIL]);

        const envAdmins = [process.env.ADMIN_ORDER_EMAIL, process.env.ADMIN_EMAIL]
            .filter(Boolean)
            .flatMap((v) => String(v).split(','))
            .map((e) => e.trim())
            .filter((e) => e.includes('@'));
        for (const email of envAdmins) recipientSet.add(email);

        if (payload) {
            try {
                const siteSettings = await payload.findGlobal({
                    slug: 'site-settings',
                    overrideAccess: true,
                });
                const contactEmail = siteSettings?.contactEmail?.trim();
                if (contactEmail && contactEmail.includes('@')) {
                    recipientSet.add(contactEmail);
                }
            } catch (e) {
                console.warn('Could not read site-settings contactEmail for admin notification:', e);
            }

            try {
                const adminUsers = await payload.find({
                    collection: 'users',
                    where: {
                        and: [
                            {
                                or: [
                                    { role: { equals: 'super-admin' } },
                                    { role: { equals: 'admin' } },
                                ],
                            },
                            {
                                deactivated: { not_equals: true },
                            },
                        ],
                    },
                    limit: 20,
                    overrideAccess: true,
                });
                for (const u of adminUsers.docs || []) {
                    if (u?.email && String(u.email).includes('@')) {
                        recipientSet.add(String(u.email).trim());
                    }
                }
            } catch (e) {
                console.warn('Could not fetch admin users for order notification:', e);
            }
        }

        const recipients = Array.from(recipientSet);
        if (recipients.length === 0) {
            console.warn('No admin email recipients configured for order notification');
            return { success: false, error: 'No admin recipients found' };
        }

        const orderId = order.id;
        const total = Number(order.total) || 0;
        const itemsList = buildItemsHtml(order.items);
        const addr = order.shippingAddress || {};
        const shippingLines = [addr.name, addr.street, addr.lga, addr.state, addr.country]
            .filter(Boolean)
            .join(', ');
        const serverUrl = (process.env.NEXT_PUBLIC_SERVER_URL || '').replace(/\/$/, '');
        const adminLink = serverUrl ? `${serverUrl}/admin/collections/orders/${orderId}` : '';

        const html = `
            <h1>New Paid Order Received (#${orderId})</h1>
            <p><strong>Order ID:</strong> #${orderId}</p>
            <p><strong>Customer Email:</strong> ${order.email || 'N/A'}</p>
            <p><strong>Customer Name:</strong> ${addr.name || 'Guest'}</p>
            <p><strong>Total Paid:</strong> ₦${total.toLocaleString()}</p>
            <p><strong>Payment Status:</strong> ${order.paymentStatus || 'paid'}</p>
            <p><strong>Order Status:</strong> ${order.status || 'processing'}</p>
            <p><strong>Shipping Address:</strong> ${shippingLines || 'Local Pickup / Not provided'}</p>
            ${order.notes ? `<p><strong>Notes:</strong> ${order.notes}</p>` : ''}
            <h3>Order Items:</h3>
            <ul>${itemsList}</ul>
            ${adminLink ? `<p><a href="${adminLink}">View Order in Admin Panel</a></p>` : ''}
        `;

        const subject = `New Order #${orderId} - ₦${total.toLocaleString()} (${order.email || 'Guest'})`;
        const from = getFromAddress();
        const resend = getResendClient();

        // Always send directly to the hardcoded admin email first so secondary recipients never block it
        const primaryResult = await resend.emails.send({
            from,
            to: [HARDCODED_ADMIN_ORDER_EMAIL],
            subject,
            html,
        });

        if (primaryResult.error) {
            console.error(
                `Resend error (admin notification to ${HARDCODED_ADMIN_ORDER_EMAIL}):`,
                primaryResult.error
            );
        }

        const secondaryRecipients = recipients.filter(
            (r) => r.toLowerCase() !== HARDCODED_ADMIN_ORDER_EMAIL.toLowerCase()
        );
        let anySecondarySent = false;
        for (const recipient of secondaryRecipients) {
            try {
                const secResult = await resend.emails.send({
                    from,
                    to: [recipient],
                    subject,
                    html,
                });
                if (secResult.error) {
                    console.warn(`Resend secondary admin notification failed (${recipient}):`, secResult.error);
                } else {
                    anySecondarySent = true;
                }
            } catch (secErr) {
                console.warn(`Resend secondary admin notification error (${recipient}):`, secErr);
            }
        }

        if (primaryResult.error && !anySecondarySent) {
            return { success: false, error: primaryResult.error };
        }

        return { success: !primaryResult.error || anySecondarySent, data: primaryResult.data };
    } catch (error) {
        console.error('Email sending error (admin notification):', error);
        return { success: false, error };
    }
}
