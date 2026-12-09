"use client";

import { useState, useEffect, useCallback, useMemo, FormEvent } from "react";
import dynamic from "next/dynamic";
import { Button } from "@/components/ui/button";
import { ArrowLeft, CheckCircle2, Sparkles } from "lucide-react";
import Link from "next/link";
import { toast } from "sonner";
import { useCart } from "@/providers/CartProvider";
import { useOptionalSpinWheel } from "@/providers/SpinWheelProvider";
import { ProductCarousel } from "@/components/home/ProductCarousel";
import { nigeriaData } from "@/lib/nigeriaData";

const PaystackPayButton = dynamic(() => import("./PaystackPayButton"), {
    ssr: false,
    loading: () => (
        <Button disabled className="w-full mt-6 bg-green-600/70 text-white py-6 text-lg font-bold">
            Loading Payment...
        </Button>
    ),
});

function createTransactionRef() {
    return `txn_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;
}

export default function CheckoutPage() {
    const [mounted, setMounted] = useState(false);
    useEffect(() => {
        setMounted(true);
        // Preload Paystack button chunk while customer fills Step 1 so Step 2 is instant
        void import("./PaystackPayButton");
    }, []);

    const [step, setStep] = useState(1);
    const [isLoading, setIsLoading] = useState(false);
    const { cartItems, cartTotal, originalCartTotal, spinDiscountTotal, getItemPricing, clearCart } = useCart();
    const spinWheel = useOptionalSpinWheel();

    const [email, setEmail] = useState("");
    const [firstName, setFirstName] = useState("");
    const [lastName, setLastName] = useState("");
    const [address, setAddress] = useState("");
    const [city, setCity] = useState("");
    const [state, setState] = useState("");
    const [phone, setPhone] = useState("");
    const [referralCode, setReferralCode] = useState("");

    const [recommendedProducts, setRecommendedProducts] = useState<any[]>([]);

    const [shippingSettings, setShippingSettings] = useState<any>(null);
    const [shippingMethod, setShippingMethod] = useState("delivery");
    const [shippingCost, setShippingCost] = useState(0);

    useEffect(() => {
        const fetchRecs = async () => {
            try {
                const res = await fetch('/api/products?limit=6');
                const data = await res.json();
                if (data.docs) setRecommendedProducts(data.docs);
            } catch (e) { }
        };
        fetchRecs();

        const fetchShippingSettings = async () => {
            try {
                const res = await fetch('/api/globals/shipping-settings');
                const data = await res.json();
                if (data) setShippingSettings(data);
            } catch (e) {
                console.error("Error fetching shipping settings:", e);
            }
        };
        fetchShippingSettings();
    }, []);

    useEffect(() => {
        if (shippingMethod === 'pickup') {
            setShippingCost(0);
            return;
        }

        if (!shippingSettings) {
            setShippingCost(0);
            return;
        }

        let applicableCost = shippingSettings.defaultShippingPrice || 0;

        if (state && shippingSettings.stateShippingPrices) {
            const stateOverride = shippingSettings.stateShippingPrices.find((s: any) => s.state === state);
            if (stateOverride && typeof stateOverride.price === 'number') {
                applicableCost = stateOverride.price;
            }
        }

        setShippingCost(applicableCost);
    }, [shippingMethod, state, shippingSettings]);

    const [reference, setReference] = useState<string>(createTransactionRef);

    useEffect(() => {
        const rawKey = process.env.NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY;
        const key = rawKey?.trim() || '';

        console.log('[Checkout] Paystack Initialization:', {
            hasKey: !!key,
            keyPrefix: key ? key.substring(0, 7) : 'none',
            keyLength: key.length,
            isLive: key.startsWith('pk_live'),
            isTest: key.startsWith('pk_test')
        });

        if (!key) {
            console.error('[Checkout] Paystack public key is missing from environment variables');
            toast.error('Payment configuration error. Please contact support.');
        } else if (!key.startsWith('pk_test_') && !key.startsWith('pk_live_')) {
            console.error('[Checkout] Invalid Paystack public key format. Must start with pk_test_ or pk_live_');
            toast.error('Payment system misconfigured. Please contact support.');
        }
    }, []);

    const [createdOrderId, setCreatedOrderId] = useState<string | null>(null);
    const [confirmedOrderId, setConfirmedOrderId] = useState<string | null>(null);
    const [isOrderCreating, setIsOrderCreating] = useState(false);

    const serializedCartItems = useMemo(
        () =>
            cartItems.map((item) => ({
                product: item.id,
                quantity: item.quantity,
                price: getItemPricing(item).finalUnitPrice,
            })),
        [cartItems, getItemPricing]
    );

    const spinBonusSummary = useMemo(
        () => (spinDiscountTotal > 0 ? `-₦${spinDiscountTotal.toLocaleString()} (max 5% cap)` : ''),
        [spinDiscountTotal]
    );

    const shippingPayload = useMemo(
        () => ({
            method: shippingMethod,
            name: `${firstName.trim()} ${lastName.trim()}`.trim(),
            street: address.trim(),
            lga: city.trim(),
            state: shippingMethod === 'delivery' ? state : '',
            country: 'Nigeria',
            phone: phone.trim(),
            cost: shippingCost,
        }),
        [shippingMethod, firstName, lastName, address, city, state, phone, shippingCost]
    );

    const paystackConfig = useMemo(() => {
        const customFields = [
            { display_name: "Customer Name", variable_name: "customer_name", value: `${firstName} ${lastName}`.trim() },
            { display_name: "Customer Phone", variable_name: "customer_phone", value: phone.trim() },
        ];
        if (spinBonusSummary) {
            customFields.push({
                display_name: "Spin Wheel Bonus",
                variable_name: "spin_wheel_bonus",
                value: spinBonusSummary,
            });
        }

        return {
            reference,
            email: email.trim(),
            amount: Math.round((cartTotal + shippingCost) * 100),
            publicKey: process.env.NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY?.trim() || '',
            metadata: {
                orderId: createdOrderId || undefined,
                custom_fields: customFields,
                cartData: JSON.stringify(serializedCartItems),
                shippingData: JSON.stringify(shippingPayload),
                referralCode: referralCode.trim(),
                spinBonusSummary,
            },
        };
    }, [
        reference,
        email,
        cartTotal,
        shippingCost,
        firstName,
        lastName,
        phone,
        spinBonusSummary,
        createdOrderId,
        serializedCartItems,
        shippingPayload,
        referralCode,
    ]);

    const onSuccess = useCallback(async (paystackRef: any) => {
        setIsLoading(true);
        const verifiedRef =
            typeof paystackRef === 'string'
                ? paystackRef
                : paystackRef?.reference || paystackRef?.trxref || reference;
        try {
            const res = await fetch(`/api/paystack/verify?reference=${encodeURIComponent(verifiedRef)}`);
            const data = await res.json();

            if (data.success || data.data?.status === 'success') {
                toast.success("Payment successful!");
                setConfirmedOrderId(data.orderId ? String(data.orderId) : createdOrderId);
                spinWheel?.consumeAppliedRewards(cartItems.map((i) => i.id));
                clearCart();
                setStep(3);
            } else {
                toast.error(`Payment verification failed (Ref: ${verifiedRef}). Contact support.`);
            }
        } catch (error) {
            console.error('Paystack verification error:', error);
            toast.error(`Verification failed (Ref: ${verifiedRef}). Please contact support.`);
        } finally {
            setIsLoading(false);
        }
    }, [clearCart, spinWheel, cartItems, reference, createdOrderId]);

    const onClose = useCallback(() => {
        toast.info("Payment cancelled");
        setIsLoading(false);
        // Generate fresh reference so retrying Paystack never fails with duplicate reference
        setReference(createTransactionRef());
    }, []);

    const validateFields = useCallback(() => {
        if (!email.trim() || !email.includes('@') || !firstName.trim() || !lastName.trim() || !phone.trim()) {
            toast.error("Please fill in all contact details");
            setStep(1);
            return false;
        }
        if (shippingMethod === 'delivery' && (!address.trim() || !city.trim() || !state)) {
            toast.error("Please fill in all shipping address details");
            setStep(1);
            return false;
        }
        if (cartItems.length === 0 || cartTotal <= 0) {
            toast.error("Your cart is empty or invalid. Please refresh and try again.");
            return false;
        }
        return true;
    }, [email, firstName, lastName, phone, shippingMethod, address, city, state, cartItems.length, cartTotal]);

    const handleContinueToPayment = async (e: FormEvent) => {
        e.preventDefault();
        if (!validateFields()) return;

        setIsOrderCreating(true);
        try {
            const res = await fetch('/api/checkout/init-order', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    existingOrderId: createdOrderId,
                    reference,
                    email: email.trim(),
                    phone: phone.trim(),
                    items: serializedCartItems,
                    total: cartTotal + shippingCost,
                    shippingData: shippingPayload,
                    referralCode: referralCode.trim(),
                    spinBonusSummary,
                }),
            });
            const data = await res.json();

            if (!res.ok) {
                if (res.status === 400 && data?.error) {
                    toast.error(data.error);
                    return;
                }
                console.warn('[Checkout] init-order returned non-OK, continuing with Paystack metadata fallback:', data);
            } else if (data?.orderId) {
                setCreatedOrderId(String(data.orderId));
            }
        } catch (err) {
            console.warn('[Checkout] init-order failed, continuing with Paystack metadata fallback:', err);
        } finally {
            setIsOrderCreating(false);
        }

        setStep(2);
    };

    if (!mounted) {
        return (
            <div className="min-h-screen bg-[#f5f5f5] pt-24 pb-20 flex items-center justify-center">
                <div className="text-gray-500">Loading checkout...</div>
            </div>
        );
    }

    return (
        <div className="min-h-screen bg-[#f5f5f5] pt-24 pb-20">
            <div className="container mx-auto px-4 max-w-4xl">
                <Link href="/cart" className="flex items-center text-gray-500 hover:text-primary mb-6 transition-colors">
                    <ArrowLeft className="w-4 h-4 mr-2" /> Back to Cart
                </Link>

                <div className="bg-white rounded-xl shadow-lg overflow-hidden flex flex-col md:flex-row">
                    <div className="flex-1 p-6 md:p-10">
                        <div className="flex items-center justify-between mb-8">
                            <h1 className="text-2xl font-bold">Checkout</h1>
                            <div className="flex items-center gap-2 text-sm text-gray-400">
                                <span className={step >= 1 ? "text-primary font-bold" : ""}>Shipping</span>
                                <span>&gt;</span>
                                <span className={step >= 2 ? "text-primary font-bold" : ""}>Payment</span>
                                <span>&gt;</span>
                                <span className={step >= 3 ? "text-primary font-bold" : ""}>Confirm</span>
                            </div>
                        </div>

                        {step === 1 && (
                            <form onSubmit={handleContinueToPayment} noValidate className="space-y-4 animate-in fade-in slide-in-from-right-4 duration-300">
                                <h2 className="font-bold text-lg mb-4">Contact Information</h2>
                                <input type="email" required placeholder="Email Address" value={email} onChange={(e) => setEmail(e.target.value)} className="w-full p-3 border rounded-lg bg-gray-50 focus:bg-white focus:ring-1 focus:ring-primary outline-none mb-4" />
                                <div className="grid grid-cols-2 gap-4 mb-4">
                                    <input type="text" required placeholder="First Name" value={firstName} onChange={(e) => setFirstName(e.target.value)} className="w-full p-3 border rounded-lg bg-gray-50 focus:bg-white focus:ring-1 focus:ring-primary outline-none" />
                                    <input type="text" required placeholder="Last Name" value={lastName} onChange={(e) => setLastName(e.target.value)} className="w-full p-3 border rounded-lg bg-gray-50 focus:bg-white focus:ring-1 focus:ring-primary outline-none" />
                                </div>
                                <input type="tel" required placeholder="Phone Number" value={phone} onChange={(e) => setPhone(e.target.value)} className="w-full p-3 border rounded-lg bg-gray-50 focus:bg-white focus:ring-1 focus:ring-primary outline-none mb-4" />
                                <input type="text" placeholder="Referral Code (Optional)" value={referralCode} onChange={(e) => setReferralCode(e.target.value)} className="w-full p-3 border rounded-lg bg-gray-50 focus:bg-white focus:ring-1 focus:ring-primary outline-none mb-4" />

                                <h2 className="font-bold text-lg pt-4 mb-4">Delivery Method</h2>
                                <div className="grid grid-cols-2 gap-4 mb-4">
                                    <label className={`p-4 border rounded-lg cursor-pointer flex items-center justify-center font-bold transition-all ${shippingMethod === 'delivery' ? 'border-primary bg-primary/5 text-primary ring-2 ring-primary ring-offset-1' : 'bg-gray-50 hover:bg-white text-gray-600'}`}>
                                        <input type="radio" name="method" className="hidden" checked={shippingMethod === 'delivery'} onChange={() => setShippingMethod('delivery')} />
                                        Delivery
                                    </label>
                                    <label className={`p-4 border rounded-lg cursor-pointer flex items-center justify-center font-bold transition-all ${shippingMethod === 'pickup' ? 'border-primary bg-primary/5 text-primary ring-2 ring-primary ring-offset-1' : 'bg-gray-50 hover:bg-white text-gray-600'}`}>
                                        <input type="radio" name="method" className="hidden" checked={shippingMethod === 'pickup'} onChange={() => setShippingMethod('pickup')} />
                                        Local Pickup
                                    </label>
                                </div>

                                {shippingMethod === 'delivery' && (
                                    <div className="space-y-4 animate-in fade-in duration-300">
                                        <h2 className="font-bold text-lg pt-4 mb-4">Shipping Address</h2>
                                        <input type="text" required placeholder="Address" value={address} onChange={(e) => setAddress(e.target.value)} className="w-full p-3 border rounded-lg bg-gray-50 focus:bg-white focus:ring-1 focus:ring-primary outline-none" />
                                        <div className="grid grid-cols-2 gap-4">
                                            <input type="text" required placeholder="City / LGA" value={city} onChange={(e) => setCity(e.target.value)} className="w-full p-3 border rounded-lg bg-gray-50 focus:bg-white focus:ring-1 focus:ring-primary outline-none" />
                                            <select required value={state} onChange={(e) => setState(e.target.value)} className="w-full p-3 border rounded-lg bg-gray-50 focus:bg-white focus:ring-1 focus:ring-primary outline-none">
                                                <option value="" disabled>Select State</option>
                                                {Object.keys(nigeriaData).map((st) => <option key={st} value={st}>{st}</option>)}
                                            </select>
                                        </div>
                                    </div>
                                )}

                                <Button
                                    type="submit"
                                    disabled={isOrderCreating || cartItems.length === 0}
                                    className="w-full mt-6 bg-black text-white py-6 text-lg hover:bg-gray-800"
                                >
                                    {isOrderCreating ? "Saving Details..." : "Continue to Payment"}
                                </Button>
                            </form>
                        )}

                        {step === 2 && (
                            <div className="space-y-6 animate-in fade-in slide-in-from-right-4 duration-300">
                                <div className="border p-4 rounded-lg flex items-center justify-between bg-gray-50">
                                    <div className="flex flex-col"><span className="text-gray-500 text-sm">Contact</span><span className="font-medium">{email}</span></div>
                                    <button type="button" onClick={() => setStep(1)} className="text-primary text-sm font-bold">Change</button>
                                </div>
                                <div className="border p-4 rounded-lg flex items-center justify-between bg-gray-50">
                                    <div className="flex flex-col">
                                        <span className="text-gray-500 text-sm">{shippingMethod === 'delivery' ? 'Ship to' : 'Method'}</span>
                                        <span className="font-medium">{shippingMethod === 'delivery' ? `${address}, ${city}, ${state}` : 'Local Pickup'}</span>
                                    </div>
                                    <button type="button" onClick={() => setStep(1)} className="text-primary text-sm font-bold">Change</button>
                                </div>
                                <div className="space-y-3">
                                    <label className="flex items-center gap-3 p-4 border rounded-lg cursor-pointer hover:border-primary">
                                        <input type="radio" name="payment" defaultChecked className="accent-primary w-5 h-5" />
                                        <span className="font-bold">Paystack (Cards, USSD, Bank Transfer)</span>
                                    </label>
                                </div>

                                <PaystackPayButton
                                    config={paystackConfig}
                                    onValidate={validateFields}
                                    onStartPayment={() => setIsLoading(true)}
                                    onSuccess={onSuccess}
                                    onClose={onClose}
                                    disabled={isLoading || cartItems.length === 0}
                                    isLoading={isLoading}
                                    totalAmount={cartTotal + shippingCost}
                                />
                            </div>
                        )}

                        {step === 3 && (
                            <div className="text-center py-10 animate-in zoom-in duration-300">
                                <div className="w-20 h-20 bg-primary/10 rounded-full flex items-center justify-center mx-auto mb-6">
                                    <CheckCircle2 className="w-10 h-10 text-primary" />
                                </div>
                                <h2 className="text-2xl font-bold mb-2">
                                    Order Confirmed{confirmedOrderId ? ` (#${confirmedOrderId})` : ""}!
                                </h2>
                                <p className="text-gray-500 mb-8">Thank you for your purchase. You will receive an email confirmation shortly.</p>
                                <Link href="/">
                                    <Button className="bg-black text-white px-8 py-3 rounded-full hover:bg-gray-800">Continue Shopping</Button>
                                </Link>
                            </div>
                        )}
                    </div>

                    <div className="bg-gray-50 p-6 md:p-10 border-l border-gray-100 md:w-80 lg:w-96">
                        <h3 className="font-bold text-gray-900 mb-4">Order Summary</h3>
                        <div className="space-y-4 mb-6">
                            {cartItems.map((item) => {
                                const imageUrl = (typeof item.mainImage === 'object' && item.mainImage !== null) ? item.mainImage.url : (item.mainImage || '/images/placeholder.jpg');
                                const itemPricing = getItemPricing(item);
                                return (
                                    <div key={item.id} className="flex gap-3">
                                        <div className="w-16 h-16 bg-white border rounded-md flex items-center justify-center relative overflow-hidden">
                                            <span className="absolute -top-1 -right-1 bg-gray-500 text-white text-[10px] w-4 h-4 rounded-full flex items-center justify-center font-bold z-10">{item.quantity}</span>
                                            <img src={imageUrl} alt={item.title} className="w-full h-full object-contain p-1" />
                                        </div>
                                        <div className="flex-1">
                                            <p className="text-sm font-medium line-clamp-2">{item.title}</p>
                                            <div className="flex items-center gap-2">
                                                <p className="text-sm font-bold text-primary">₦{itemPricing.finalUnitPrice.toLocaleString()}</p>
                                                {itemPricing.hasReward && (
                                                    <span className="text-xs text-gray-400 line-through">₦{item.price.toLocaleString()}</span>
                                                )}
                                            </div>
                                        </div>
                                    </div>
                                )
                            })}
                        </div>
                        <div className="border-t pt-4 space-y-2 text-sm">
                            <div className="flex justify-between"><span className="text-gray-500">Subtotal</span><span className="font-medium">₦{originalCartTotal.toLocaleString()}</span></div>
                            {spinDiscountTotal > 0 && (
                                <div className="flex justify-between text-green-700 font-bold">
                                    <span className="flex items-center gap-1"><Sparkles className="w-3.5 h-3.5" /> Spin Bonus</span>
                                    <span>-₦{spinDiscountTotal.toLocaleString()}</span>
                                </div>
                            )}
                            <div className="flex justify-between">
                                <span className="text-gray-500">Shipping {shippingMethod === 'pickup' && '(Pickup)'}</span>
                                <span className="font-medium">{shippingCost === 0 ? 'Free' : `₦${shippingCost.toLocaleString()}`}</span>
                            </div>
                        </div>
                        <div className="border-t pt-4 mt-4 flex justify-between items-center">
                            <span className="text-lg font-bold">Total</span>
                            <span className="text-2xl font-bold text-primary">₦{(cartTotal + shippingCost).toLocaleString()}</span>
                        </div>
                    </div>
                </div>

                {recommendedProducts.length > 0 && (
                    <div className="mt-16 bg-white p-8 rounded-xl shadow-sm border border-gray-100">
                        <ProductCarousel title="You may also like" products={recommendedProducts} />
                    </div>
                )}
            </div>
        </div>
    );
}
