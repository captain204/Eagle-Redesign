import { getPayload } from "payload";
import configPromise from "@/payload.config";
import ProductDetailClient from "./ProductDetailClient";
import { notFound, redirect } from "next/navigation";
import { Metadata } from "next";
import { getProductHref, normalizeSlugToken } from "@/lib/utils";

export const dynamic = "force-dynamic";

type Props = {
    params: Promise<{ slug: string[] }> | { slug: string[] };
};

function safeDecode(value: string): string {
    try {
        return decodeURIComponent(value);
    } catch {
        return value;
    }
}

function getDecodedSlug(slugSegments: string[] | string | undefined): string {
    if (Array.isArray(slugSegments)) {
        return slugSegments.map(safeDecode).join("/");
    }
    return safeDecode(String(slugSegments || ""));
}

async function findProductBySlugOrId(
    payload: Awaited<ReturnType<typeof getPayload>>,
    slugSegments: string[] | string | undefined,
    depth: number
) {
    const decodedSlug = getDecodedSlug(slugSegments);
    const trimmedSlug = decodedSlug.trim();

    if (!trimmedSlug && !decodedSlug) {
        return null;
    }

    // 1. Exact slug match
    try {
        const exactRes = await payload.find({
            collection: "products",
            where: { slug: { equals: decodedSlug } },
            limit: 1,
            depth,
        });
        if (exactRes.docs[0]) return exactRes.docs[0];
    } catch (e) {
        console.error("Error querying product by exact slug:", e);
    }

    // 2. Trimmed exact match
    if (trimmedSlug && trimmedSlug !== decodedSlug) {
        try {
            const trimmedRes = await payload.find({
                collection: "products",
                where: { slug: { equals: trimmedSlug } },
                limit: 1,
                depth,
            });
            if (trimmedRes.docs[0]) return trimmedRes.docs[0];
        } catch (e) {
            console.error("Error querying product by trimmed slug:", e);
        }
    }

    // 3. Contains + trimmed case-insensitive match (handles trailing spaces or casing stored in DB)
    if (trimmedSlug) {
        try {
            const containsRes = await payload.find({
                collection: "products",
                where: { slug: { contains: trimmedSlug } },
                limit: 20,
                depth,
            });
            const targetLower = trimmedSlug.toLowerCase();
            const matched = containsRes.docs.find(
                (doc: any) => String(doc?.slug || "").trim().toLowerCase() === targetLower
            );
            if (matched) return matched;
        } catch (e) {
            console.error("Error querying product by contains slug:", e);
        }
    }

    // 4. Numeric ID fallback (Backwards Compatibility)
    if (trimmedSlug !== "" && !isNaN(Number(trimmedSlug))) {
        try {
            const byId = await payload.findByID({
                collection: "products",
                id: Number(trimmedSlug),
                depth,
            });
            if (byId) return byId;
        } catch {
            // Fall through to normalized lookup
        }
    }

    // 5. Normalized slug/title fallback (handles spaces, punctuation, slashes, or title URLs)
    const targetNorm = normalizeSlugToken(trimmedSlug);
    if (targetNorm) {
        try {
            const allRes = await payload.find({
                collection: "products",
                limit: 1000,
                depth: 0,
            });
            const matched = allRes.docs.find((doc: any) => {
                const slugNorm = normalizeSlugToken(String(doc?.slug || ""));
                const titleNorm = normalizeSlugToken(String(doc?.title || ""));
                return slugNorm === targetNorm || titleNorm === targetNorm;
            });
            if (matched) {
                if (depth === 0) return matched;
                return await payload.findByID({
                    collection: "products",
                    id: matched.id,
                    depth,
                });
            }
        } catch (e) {
            console.error("Error querying product by normalized token:", e);
        }
    }

    return null;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
    const resolvedParams = await params;

    try {
        const payload = await getPayload({ config: configPromise });
        const product = await findProductBySlugOrId(payload, resolvedParams.slug, 0);

        if (!product) {
            return { title: "Product Not Found" };
        }

        return {
            title: `${product.title} | 1st𝓔agle`,
            description: (product.shortDescription as string) || "Product details",
        };
    } catch {
        return { title: "Product Not Found" };
    }
}

export default async function ProductDetailPage({ params }: Props) {
    const resolvedParams = await params;
    const trimmedParam = getDecodedSlug(resolvedParams.slug).trim();

    const payload = await getPayload({ config: configPromise });
    const product = await findProductBySlugOrId(payload, resolvedParams.slug, 1);

    if (!product) {
        return notFound();
    }

    // Redirect to canonical slug URL when accessed strictly via numeric ID
    if (product.slug && String(product.id) === trimmedParam) {
        redirect(getProductHref(product));
    }

    const id = product.id;

    // Fetch related products based on categories
    const categoryIds = product.categories?.map((c: any) => (typeof c === "object" ? c.id : c)) || [];
    let relatedProducts: any[] = [];

    if (categoryIds.length > 0) {
        const relatedRes = await payload.find({
            collection: "products",
            where: {
                and: [
                    { id: { not_equals: id } },
                    { categories: { in: categoryIds } },
                ],
            },
            limit: 6,
            depth: 1,
        });
        relatedProducts = relatedRes.docs;
    } else {
        // Fallback to recent products if no categories
        const recentRes = await payload.find({
            collection: "products",
            where: {
                id: { not_equals: id },
            },
            sort: "-createdAt",
            limit: 6,
            depth: 1,
        });
        relatedProducts = recentRes.docs;
    }

    return <ProductDetailClient product={product} relatedProducts={relatedProducts} />;
}

