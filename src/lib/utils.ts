import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
    return twMerge(clsx(inputs));
}

export function normalizeSlugToken(input: string): string {
    return input
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");
}

export function getProductHref(product: { id?: string | number; slug?: string | null }): string {
    const trimmedSlug = product?.slug ? String(product.slug).trim() : "";
    const raw = trimmedSlug || String(product?.id ?? "");
    return `/product/${encodeURIComponent(raw)}`;
}
