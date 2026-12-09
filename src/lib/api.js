// src/lib/api.js
// Data layer between Supabase and the UI. The mappers convert snake_case DB
// rows into the camelCase shape the React components already expect, so you
// can swap hardcoded arrays for these functions screen by screen.
import { supabase } from './supabase';

// ── MAPPERS ─────────────────────────────────────────────────────────────────
export function mapListing(row) {
  if (!row) return null;
  return {
    id: row.id,
    species: row.species,
    common: row.common,
    title: row.title || "",
    category: row.category,
    traits: row.traits || [],
    price: Number(row.price),
    deposit: row.deposit ? Number(row.deposit) : null,
    sex: row.sex,
    ageMonths: row.age_months,
    birthDate: row.birth_date || null,
    citesListed: !!row.cites_listed,
    weight: row.weight,
    country: row.country || 'IT',
    region: row.region,
    city: row.city,
    breederCode: row.breeder_code || null,
    distanceKm: row.distance_km,
    sire: row.sire,
    dam: row.dam,
    parents: Array.isArray(row.parents) ? row.parents : [],
    badges: Array.isArray(row.badges) ? row.badges : [],
    desc: row.description,
    image: row.image_url,
    images: (row.images && row.images.length) ? row.images : (row.image_url ? [row.image_url] : []),
    shipping: row.shipping,
    shippingCost: row.shipping_cost != null ? Number(row.shipping_cost) : null,
    euShipping: row.eu_shipping,
    localPickup: row.local_pickup,
    expoIds: row.expo_ids || [],
    auction: row.auction || null,
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null,
    seller: row.sellers?.store_name || row.sellers?.name || row.seller_name,
    sellerAvatar: row.sellers?.avatar_url || null,
    sellerInstagram: row.sellers?.instagram || "",
    sellerRealName: row.sellers?.name || row.seller_name,
    sellerId: row.seller_id || row.sellers?.id || null,
    sellerOwnerId: row.sellers?.owner_id || null,
    verified: row.sellers?.verified ?? false,
    sellerType: row.sellers?.seller_type || 'private',
    rating: row.sellers?.rating ?? 0,
    reviews: row.sellers?.review_count ?? 0,
    status: row.status,
    soldAt: row.sold_at || null,
  };
}

// Sold listings stay publicly visible for this many days (as social proof),
// then drop out of browse — but the seller keeps seeing them in My Listings.
export const SOLD_PUBLIC_DAYS = 30;
function soldStillPublic(r) {
  if (r.status !== 'sold') return true;
  if (!r.soldAt) return false;
  return Date.parse(r.soldAt) >= Date.now() - SOLD_PUBLIC_DAYS * 864e5;
}

export function mapSeller(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    storeName: row.store_name || "",
    // Public-facing name: store brand if set, else the real name.
    displayName: row.store_name || row.name,
    country: row.country || 'IT',
    region: row.region,
    city: row.city,
    verified: row.verified,
    sellerType: row.seller_type || 'private',
    memberSince: row.member_since,
    totalSales: row.total_sales,
    rating: Number(row.rating || 0),
    reviewCount: row.review_count,
    specialties: row.specialties || [],
    bio: row.bio_it,
    bioIt: row.bio_it || "",
    bioEn: row.bio_en || "",
    avatarUrl: row.avatar_url || null,
    pro: !!row.pro,
    website: row.website || "",
    instagram: row.instagram || "",
    expoIds: [],   // sellers table has no expo links yet — safe default for the UI
    reviews: [],   // reviews load separately later — safe default for the UI
  };
}

export function mapExpo(row) {
  if (!row) return null;
  return {
    id: row.id, name: row.name, location: row.location, venue: row.venue,
    country: row.country || 'IT', date: row.date_label, dateISO: row.date_iso,
    color: row.color, description: row.description, website: row.website,
  };
}

// ── LISTINGS ────────────────────────────────────────────────────────────────
export async function fetchListings(filter = {}) {
  let q = supabase.from('listings')
    .select('*, sellers(*)')
    // Show sold listings too (as social proof) — they get a "SOLD" stamp in the
    // UI and are sorted after the active ones. Collection statuses (held /
    // breeder) stay private.
    .in('status', ['active', 'sold']);

  if (filter.category)  q = q.eq('category', filter.category);
  if (filter.country)   q = q.eq('country', filter.country);
  if (filter.sex)       q = q.eq('sex', filter.sex);
  if (filter.region)    q = q.eq('region', filter.region);
  if (filter.priceMin)  q = q.gte('price', filter.priceMin);
  if (filter.priceMax)  q = q.lte('price', filter.priceMax);
  if (filter.search)    q = q.or(`species.ilike.%${filter.search}%,common.ilike.%${filter.search}%`);

  const sortMap = {
    newest: ['created_at', false], priceAsc: ['price', true],
    priceDesc: ['price', false], ratingDesc: ['created_at', false],
  };
  const [col, asc] = sortMap[filter.sort] || sortMap.newest;
  q = q.order(col, { ascending: asc });

  const { data, error } = await q;
  if (error) throw error;
  let rows = (data || []).map(mapListing);
  // client-side filters that are awkward in SQL
  if (filter.auctionOnly) rows = rows.filter(r => r.auction);
  if (filter.verifiedOnly) rows = rows.filter(r => r.verified);
  if (filter.expoOnly) rows = rows.filter(r => r.expoIds?.length);
  if (filter.traits?.length) rows = rows.filter(r =>
    filter.traits.every(t => r.traits.some(rt => rt.name === t)));
  // Drop sold listings older than the public window, then put active before the
  // recently-sold ones (sold act as social proof at the tail).
  rows = rows.filter(soldStillPublic);
  rows = [...rows.filter(r => r.status !== 'sold'), ...rows.filter(r => r.status === 'sold')];
  return rows;
}

export async function fetchListingsBySeller(sellerName) {
  // Quote the value so names containing spaces/commas/parens don't break the
  // PostgREST .or() filter syntax (which is comma-delimited).
  const safe = `"${String(sellerName).replace(/"/g, '')}"`;
  const { data, error } = await supabase.from('listings')
    .select('*, sellers!inner(*)')
    .or(`name.eq.${safe},store_name.eq.${safe}`, { foreignTable: 'sellers' })
    .in('status', ['active', 'sold']);
  if (error) throw error;
  const rows = (data || []).map(mapListing).filter(soldStillPublic);
  return [...rows.filter(r => r.status !== 'sold'), ...rows.filter(r => r.status === 'sold')];
}

// Fetch a single listing by its id (used for shareable deep links: ?l=<id>).
export async function fetchListingById(id) {
  const { data, error } = await supabase.from('listings')
    .select('*, sellers(*)').eq('id', id).maybeSingle();
  if (error) throw error;
  return data ? mapListing(data) : null;
}

export async function createListing(listing, sellerId) {
  const { data, error } = await supabase.from('listings').insert({
    seller_id: sellerId,
    species: listing.species, common: listing.common, title: listing.title || null, category: listing.category,
    traits: listing.traits || [], price: listing.price, deposit: listing.deposit,
    sex: listing.sex, age_months: listing.ageMonths, weight: listing.weight,
    birth_date: listing.birthDate || null, cites_listed: !!listing.citesListed,
    country: listing.country, region: listing.region, city: listing.city,
    breeder_code: listing.breederCode || null,
    sire: listing.sire, dam: listing.dam, parents: listing.parents || [], badges: listing.badges || [], description: listing.desc,
    image_url: listing.image, images: listing.images || (listing.image ? [listing.image] : []),
    shipping: !!listing.shipping,
    shipping_cost: listing.shippingCost != null ? listing.shippingCost : null,
    eu_shipping: !!listing.euShipping, local_pickup: listing.localPickup !== false,
    expo_ids: listing.expoIds || [], auction: listing.auction || null,
    status: listing.status || 'active',
  }).select().single();
  if (error) throw error;
  return mapListing(data);
}

// Downscale + re-encode a photo in the browser before upload, so listings stay
// sharp but don't burn storage/egress. Good quality (max 1600px, ~82% JPEG):
// a 4–5 MB phone photo becomes a few hundred KB. Falls back to the original on
// any error so an upload is never blocked.
async function compressImage(file, maxDim = 1600, quality = 0.82) {
  try {
    if (!file || !file.type || !file.type.startsWith('image/') || file.type === 'image/gif') return file;
    const dataUrl = await new Promise((res, rej) => {
      const fr = new FileReader();
      fr.onload = () => res(fr.result);
      fr.onerror = rej;
      fr.readAsDataURL(file);
    });
    const img = await new Promise((res, rej) => {
      const im = new Image();
      im.onload = () => res(im);
      im.onerror = rej;
      im.src = dataUrl;
    });
    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
    // Already small and modest file size → leave it as-is.
    if (scale >= 1 && file.size < 600 * 1024) return file;
    const w = Math.round(img.naturalWidth * scale);
    const h = Math.round(img.naturalHeight * scale);
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, w, h);
    const blob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', quality));
    if (!blob || blob.size >= file.size) return file; // didn't help → keep original
    return new File([blob], (file.name || 'photo').replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' });
  } catch (e) {
    return file; // never block an upload on a compression hiccup
  }
}

// Upload listing photos to the public "listing-photos" bucket. Returns public URLs.
// Each photo is compressed first (keeps quality, cuts size ~10x) and served with
// a long browser cache so repeat views don't re-download (less egress).
export async function uploadListingPhotos(files, userId) {
  const urls = [];
  for (let i = 0; i < files.length; i++) {
    const file = await compressImage(files[i]);
    const ext = file.type === 'image/jpeg' ? 'jpg' : (file.name?.split('.').pop() || 'jpg').toLowerCase();
    const path = `${userId}/${Date.now()}-${i}.${ext}`;
    const { error } = await supabase.storage.from('listing-photos')
      .upload(path, file, { cacheControl: '2592000', upsert: false, contentType: file.type || 'image/jpeg' });
    if (error) throw error;
    const { data } = supabase.storage.from('listing-photos').getPublicUrl(path);
    urls.push(data.publicUrl);
  }
  return urls;
}

// ── MY LISTINGS (owner management) ──────────────────────────────────────────
// All three rely on the existing RLS owner policies: only the seller whose
// owner_id matches the logged-in user can update or delete their rows.

export async function fetchMyListings(userId) {
  const { data: seller } = await supabase.from('sellers')
    .select('id').eq('owner_id', userId).maybeSingle();
  if (!seller) return [];
  const { data, error } = await supabase.from('listings')
    .select('*, sellers(*)').eq('seller_id', seller.id)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return (data || []).map(mapListing);
}

export async function updateListing(id, fields) {
  const patch = { updated_at: new Date().toISOString() };
  if (fields.price !== undefined) patch.price = fields.price;
  if (fields.desc != null) patch.description = fields.desc;
  if (fields.common != null) patch.common = fields.common;
  if (fields.parents != null) patch.parents = fields.parents;
  if (fields.title !== undefined) patch.title = fields.title || null;
  if (fields.deposit !== undefined) patch.deposit = fields.deposit;
  if (fields.status != null) patch.status = fields.status;
  if (fields.expoIds != null) patch.expo_ids = fields.expoIds;
  if (fields.shipping != null) patch.shipping = fields.shipping;
  if (fields.shippingCost !== undefined) patch.shipping_cost = fields.shippingCost != null ? fields.shippingCost : null;
  if (fields.euShipping != null) patch.eu_shipping = fields.euShipping;
  if (fields.localPickup != null) patch.local_pickup = fields.localPickup;
  if (fields.auction !== undefined) patch.auction = fields.auction;
  // Full-form edit also updates the animal's own details:
  if (fields.species != null) patch.species = fields.species;
  if (fields.common != null) patch.common = fields.common;
  if (fields.parents != null) patch.parents = fields.parents;
  if (fields.category != null) patch.category = fields.category;
  if (fields.traits != null) patch.traits = fields.traits;
  if (fields.sex != null) patch.sex = fields.sex;
  if (fields.ageMonths !== undefined) patch.age_months = fields.ageMonths;
  if (fields.birthDate !== undefined) patch.birth_date = fields.birthDate || null;
  if (fields.weight !== undefined) patch.weight = fields.weight || null;
  if (fields.citesListed != null) patch.cites_listed = fields.citesListed;
  if (fields.country != null) patch.country = fields.country;
  if (fields.region != null) patch.region = fields.region;
  if (fields.breederCode !== undefined) patch.breeder_code = fields.breederCode || null;
  if (fields.image !== undefined) patch.image_url = fields.image;
  if (fields.images != null) patch.images = fields.images;
  if (fields.badges != null) patch.badges = fields.badges;
  const { data, error } = await supabase.from('listings')
    .update(patch).eq('id', id).select('*, sellers(*)').single();
  if (error) throw error;
  return mapListing(data);
}

export async function deleteListing(id) {
  const { error } = await supabase.from('listings').delete().eq('id', id);
  if (error) throw error;
}

// Move an animal between collection statuses: active | sold | held | breeder.
// Used when removing a listing from sale (→ held/breeder) without deleting it.
export async function updateListingStatus(id, status) {
  // Stamp the sale time when moving to "sold" (drives the public 30-day window);
  // clear it when the animal goes back to any other status (e.g. relisted).
  const patch = { status, updated_at: new Date().toISOString(), sold_at: status === 'sold' ? new Date().toISOString() : null };
  const { data, error } = await supabase.from('listings')
    .update(patch)
    .eq('id', id).select('*, sellers(*)').single();
  if (error) throw error;
  return mapListing(data);
}

// ── MY STORE (seller profile editing) ───────────────────────────────────────
export async function fetchMySeller(userId) {
  const { data, error } = await supabase.from('sellers')
    .select('*').eq('owner_id', userId).maybeSingle();
  if (error) throw error;
  return data ? mapSeller(data) : null;
}

// ── MARK AS SOLD (seller-initiated cash / expo sales) ───────────────────────
// Buyer details for a sold listing, pulled from its completed transaction —
// so the CITES document shows the real buyer, not whoever is viewing it.
export async function fetchListingSaleInfo(listingId) {
  const { data, error } = await supabase.from('transactions')
    .select('buyer_name, buyer_address, buyer_country, buyer:buyer_id(display_name), created_at, state')
    .eq('listing_id', listingId)
    .in('state', ['completed', 'paid', 'approved'])
    .order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return {
    buyerName: data.buyer_name || data.buyer?.display_name || null,
    buyerAddress: data.buyer_address || null,
    buyerCountry: data.buyer_country || null,
  };
}

// Records a completed transaction and flips the listing to 'sold'.
export async function markListingSold(opts) {
  const row = {
    listing_id: opts.listingId,
    seller_id: opts.sellerId,
    buyer_id: opts.buyerId || null,
    buyer_name: opts.buyerName || null,
    buyer_address: opts.buyerAddress || null,
    sale_channel: opts.channel || 'cash_expo',
    state: 'completed',
    amount: opts.amount ?? null,
    buyer_country: opts.buyerCountry || null,
    seller_country: opts.sellerCountry || null,
    cross_border: !!(opts.buyerCountry && opts.sellerCountry && opts.buyerCountry !== opts.sellerCountry),
    seller_handover: true,
    buyer_handover: true,
    sold_at: new Date().toISOString(),
  };
  const { data: tx, error } = await supabase.from('transactions').insert(row).select().single();
  if (error) throw error;
  // Take it off the market.
  const { error: updErr } = await supabase.from('listings').update({ status: 'sold', sold_at: new Date().toISOString() }).eq('id', opts.listingId);
  if (updErr) throw updErr;
  return tx;
}

// People who messaged the seller about a listing — candidates for "sold to user".
export async function fetchListingInquirers(listingId) {
  // Read the buyer's name straight off the thread (captured at creation). We
  // cannot join profiles here: RLS only lets a user read their OWN profile, so
  // the buyer's display_name comes back null and we'd fall back to a raw id.
  const { data, error } = await supabase.from('threads')
    .select('buyer_id, buyer_name')
    .eq('listing_id', listingId);
  if (error) throw error;
  // de-dup by buyer
  const seen = {};
  (data || []).forEach(t => { if (t.buyer_id && !seen[t.buyer_id]) seen[t.buyer_id] = t.buyer_name || 'HerpMarket user'; });
  return Object.entries(seen).map(([id, name]) => ({ id, name }));
}

// ── REVIEWS ─────────────────────────────────────────────────────────────────
// Reviews are public-read; a buyer may insert one only for their own completed
// transaction (enforced by RLS + a unique(transaction_id) constraint).

// All reviews received by a seller (by seller row id), newest first.
export async function fetchSellerReviews(sellerId) {
  const { data, error } = await supabase.from('reviews')
    .select('*, buyer:buyer_id(display_name)')
    .eq('seller_id', sellerId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return (data || []).map(r => ({
    rating: r.rating, text: r.comment || "",
    buyer: r.buyer?.display_name || "—",
    date: new Date(r.created_at).toLocaleDateString(),
  }));
}

// Reviews received by the logged-in seller (resolves their seller row first).
export async function fetchMyReviews(userId) {
  const { data: seller } = await supabase.from('sellers')
    .select('id').eq('owner_id', userId).maybeSingle();
  if (!seller) return [];
  return fetchSellerReviews(seller.id);
}

// Completed purchases by this buyer that don't yet have a review — these are
// the sales the buyer can still review. Returns listing + seller info for the UI.
export async function fetchReviewableSales(userId) {
  const { data, error } = await supabase.from('transactions')
    .select('id, seller_id, listing:listing_id(common, species, image_url), seller:seller_id(name), reviews(id)')
    .eq('buyer_id', userId).eq('state', 'completed');
  if (error) throw error;
  return (data || [])
    .filter(tx => !tx.reviews || tx.reviews.length === 0)   // not yet reviewed
    .map(tx => ({
      transactionId: tx.id, sellerId: tx.seller_id,
      sellerName: tx.seller?.name || "—",
      listingCommon: tx.listing?.common || "",
      listingImage: tx.listing?.image_url || null,
    }));
}

// Completed sales BY this user (as the seller) — the transfer records they'll
// need when filling out official CITES / origin documentation. All data is
// already captured at mark-as-sold time; this just reads it back.
export async function fetchMyTransferRecords(userId) {
  const { data: seller } = await supabase.from('sellers')
    .select('id').eq('owner_id', userId).maybeSingle();
  if (!seller) return [];
  const { data, error } = await supabase.from('transactions')
    .select('id, sold_at, amount, buyer_name, buyer_address, buyer_country, seller_country, cross_border, sale_channel, listing:listing_id(common, species, title, image_url, cites_listed, birth_date, sex)')
    .eq('seller_id', seller.id).eq('state', 'completed')
    .order('sold_at', { ascending: false });
  if (error) throw error;
  return (data || []).map(tx => ({
    id: tx.id,
    soldAt: tx.sold_at,
    amount: tx.amount,
    buyerName: tx.buyer_name || null,
    buyerAddress: tx.buyer_address || null,
    buyerCountry: tx.buyer_country || null,
    sellerCountry: tx.seller_country || null,
    crossBorder: !!tx.cross_border,
    channel: tx.sale_channel || null,
    species: tx.listing?.species || "",
    common: tx.listing?.common || "",
    title: tx.listing?.title || "",
    image: tx.listing?.image_url || null,
    citesListed: !!tx.listing?.cites_listed,
    birthDate: tx.listing?.birth_date || null,
    sex: tx.listing?.sex || null,
  }));
}

export async function submitReview({ sellerId, buyerId, transactionId, rating, comment }) {
  const { error } = await supabase.from('reviews').insert({
    seller_id: sellerId, buyer_id: buyerId, transaction_id: transactionId,
    rating, comment: comment || null,
  });
  if (error) throw error;
  // Refresh the seller's denormalised rating + count (best-effort).
  try {
    const { data: rows } = await supabase.from('reviews').select('rating').eq('seller_id', sellerId);
    if (rows && rows.length) {
      const avg = rows.reduce((s, r) => s + r.rating, 0) / rows.length;
      await supabase.from('sellers').update({ rating: Math.round(avg * 10) / 10, review_count: rows.length }).eq('id', sellerId);
    }
  } catch (e) { /* non-fatal */ }
  return true;
}

// ── KYC / VERIFICATION (seller side) ────────────────────────────────────────
// Upload a verification document to the PRIVATE kyc-docs bucket, under a folder
// named after the user id (the storage policy enforces this). Returns the path.
export async function uploadKycDoc(userId, kind, file) {
  const ext = (file.name.split('.').pop() || 'bin').toLowerCase();
  const path = `${userId}/${kind}-${Date.now()}.${ext}`;
  const { error } = await supabase.storage.from('kyc-docs').upload(path, file, { upsert: true });
  if (error) throw error;
  return path;
}

// Save doc paths + ASL number and move the seller to 'pending' review.
export async function submitKyc(userId, { visuraPath, docPath, asl }) {
  const { data: seller } = await supabase.from('sellers')
    .select('id, name, store_name').eq('owner_id', userId).maybeSingle();
  if (!seller) throw new Error('No seller profile yet');
  const patch = { kyc_status: 'pending', kyc_submitted_at: new Date().toISOString() };
  if (visuraPath) patch.kyc_visura_path = visuraPath;
  if (docPath) patch.kyc_doc_path = docPath;
  if (asl) patch.kyc_asl = asl;
  const { error } = await supabase.from('sellers').update(patch).eq('id', seller.id);
  if (error) throw error;

  // Notify you (via the same email pipeline as plan/report requests) so you
  // know a verification request is waiting. Failure here must NOT break the
  // submission itself — the status is already saved above.
  try {
    let email = null, name = seller.store_name || seller.name || null;
    const { data: { user } } = await supabase.auth.getUser();
    if (user) email = user.email || null;
    await supabase.from('signup_requests').insert({
      kind: 'verification',
      plan: 'Breeder verification request',
      user_id: userId, email, name,
      message: `Seller "${seller.store_name || seller.name || '—'}" requested verification. Review documents in the sellers table (kyc_status = pending) and set verified = true to approve.`,
    });
  } catch (e) { /* non-fatal: submission already succeeded */ }
  return true;
}

// Read my current verification status for the Settings screen.
export async function fetchMyKyc(userId) {
  const { data, error } = await supabase.from('sellers')
    .select('verified, kyc_status').eq('owner_id', userId).maybeSingle();
  if (error) throw error;
  return data || { verified: false, kyc_status: 'unverified' };
}

// Count a seller's current listings — used for the free-tier cap (5).
export async function countMyListings(userId) {
  const { data: seller } = await supabase.from('sellers')
    .select('id').eq('owner_id', userId).maybeSingle();
  if (!seller) return 0;
  // Only ACTIVE listings count toward the free-plan cap. Sold, held-back and
  // breeder animals don't occupy a slot (selling something frees it up again).
  const { count, error } = await supabase.from('listings')
    .select('id', { count: 'exact', head: true })
    .eq('seller_id', seller.id)
    .eq('status', 'active');
  if (error) throw error;
  return count || 0;
}

export async function updateMySeller(sellerId, fields) {
  const patch = {};
  if (fields.name != null) patch.name = fields.name;
  if (fields.storeName !== undefined) patch.store_name = fields.storeName ? fields.storeName : null;
  if (fields.city != null) patch.city = fields.city;
  if (fields.region !== undefined) patch.region = fields.region || null;
  if (fields.country != null) patch.country = fields.country;
  if (fields.bio != null) { patch.bio_it = fields.bio; patch.bio_en = fields.bio; }
  if (fields.specialties != null) patch.specialties = fields.specialties;
  if (fields.avatarUrl != null) patch.avatar_url = fields.avatarUrl;
  if (fields.website != null) patch.website = fields.website;
  if (fields.instagram != null) patch.instagram = fields.instagram;
  if (fields.sellerType != null && (fields.sellerType === 'professional' || fields.sellerType === 'private')) {
    patch.seller_type = fields.sellerType;
  }
  const { data, error } = await supabase.from('sellers')
    .update(patch).eq('id', sellerId).select().single();
  if (error) throw error;
  return mapSeller(data);
}

// Move all of a seller's listings to a new region/country. Used when a seller
// corrects their store region and wants their existing animals to follow.
// RLS already limits this to the owner's own listings.
export async function updateMyListingsRegion(sellerId, region, country) {
  const patch = { region: region || null };
  if (country) patch.country = country;
  const { error } = await supabase.from('listings').update(patch).eq('seller_id', sellerId);
  if (error) throw error;
}

// ── CHAT (real threads + messages) ──────────────────────────────────────────
// A thread links one listing + one buyer + one seller. RLS guarantees only
// those two parties can read or write it.

// Open (or reuse) the thread between the logged-in buyer and a listing's seller.
export async function getOrCreateThread(listingId, sellerId, buyerId) {
  const { data: existing } = await supabase.from('threads')
    .select('*').eq('listing_id', listingId).eq('buyer_id', buyerId).maybeSingle();
  if (existing) return existing;
  const { data, error } = await supabase.from('threads')
    .insert({ listing_id: listingId, seller_id: sellerId, buyer_id: buyerId })
    .select().single();
  if (error) throw error;
  return data;
}

// List all threads the current user is part of (as buyer or as seller-owner),
// newest activity first, with the listing + last message for the preview row.
export async function fetchMyThreads(userId) {
  // seller rows owned by me (to catch threads where I'm the seller)
  const { data: mySellers } = await supabase.from('sellers').select('id').eq('owner_id', userId);
  const sellerIds = (mySellers || []).map(s => s.id);
  let q = supabase.from('threads')
    .select('*, listings(*, sellers(*)), messages(body, created_at, sender_id, read_at), buyer:buyer_id(id, display_name)')
    .order('created_at', { ascending: false });
  // buyer_id = me OR seller_id in my seller ids
  const orParts = [`buyer_id.eq.${userId}`];
  if (sellerIds.length) orParts.push(`seller_id.in.(${sellerIds.join(',')})`);
  q = q.or(orParts.join(','));
  const { data, error } = await q;
  if (error) throw error;
  return (data || []).map(thr => {
    const msgs = (thr.messages || []).slice().sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
    const last = msgs[msgs.length - 1];
    return {
      id: thr.id,
      listingId: thr.listing_id,
      sellerId: thr.seller_id,
      buyerId: thr.buyer_id,
      iAmSeller: sellerIds.includes(thr.seller_id),
      buyerName: thr.buyer_name || thr.buyer?.display_name || null,
      listing: thr.listings ? mapListing(thr.listings) : null,
      lastMsg: last ? last.body : "",
      lastAt: last ? last.created_at : thr.created_at,
      unread: msgs.filter(m => m.sender_id !== userId && !m.read_at).length,
    };
  }).sort((a, b) => new Date(b.lastAt) - new Date(a.lastAt));
}

export async function fetchMessages(threadId) {
  const { data, error } = await supabase.from('messages')
    .select('*').eq('thread_id', threadId).order('created_at', { ascending: true });
  if (error) throw error;
  return data || [];
}

// Mark every message in a thread that was sent by the OTHER party as read
// (sets read_at = now where it's still null). Called when you open a thread.
export async function markThreadRead(threadId, userId) {
  if (!threadId || !userId) return;
  const { error } = await supabase.from('messages')
    .update({ read_at: new Date().toISOString() })
    .eq('thread_id', threadId)
    .neq('sender_id', userId)
    .is('read_at', null);
  if (error) throw error;
}

// Total number of unread messages across all my threads (for the nav badge):
// messages sent by someone else, in a thread I'm part of, with no read_at.
export async function fetchUnreadCount(userId) {
  if (!userId) return 0;
  // Threads where I'm the buyer, or where I own the seller profile.
  const { data: sellerRows } = await supabase.from('sellers').select('id').eq('owner_id', userId);
  const sellerIds = (sellerRows || []).map(s => s.id);
  let orParts = [`buyer_id.eq.${userId}`];
  if (sellerIds.length) orParts.push(`seller_id.in.(${sellerIds.join(',')})`);
  const { data: threads } = await supabase.from('threads').select('id').or(orParts.join(','));
  const threadIds = (threads || []).map(t => t.id);
  if (!threadIds.length) return 0;
  const { count, error } = await supabase.from('messages')
    .select('id', { count: 'exact', head: true })
    .in('thread_id', threadIds)
    .neq('sender_id', userId)
    .is('read_at', null);
  if (error) return 0;
  return count || 0;
}

export async function sendMessage(threadId, senderId, body, imageUrl = null) {
  const { data, error } = await supabase.from('messages')
    .insert({ thread_id: threadId, sender_id: senderId, body: body || '', image_url: imageUrl || null })
    .select().single();
  if (error) throw error;
  return data;
}

// Live updates: call onNew for every new message in this thread. Returns an
// unsubscribe function. (Requires Realtime enabled on the messages table.)
export function subscribeMessages(threadId, onNew) {
  const channel = supabase
    .channel(`messages:${threadId}`)
    .on('postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'messages', filter: `thread_id=eq.${threadId}` },
        payload => onNew(payload.new))
    .subscribe();
  return () => supabase.removeChannel(channel);
}

// Find the seller row for this user, or create one on first listing.
export async function getOrCreateSeller(user) {
  const { data: existing } = await supabase.from('sellers')
    .select('*').eq('owner_id', user.id).maybeSingle();
  if (existing) return existing;
  const baseName = user.name || (user.email ? user.email.split('@')[0] : 'Breeder');
  const row = {
    owner_id: user.id, name: baseName, country: user.country || 'IT',
    region: user.region || null, member_since: new Date().getFullYear().toString(),
  };
  let { data: created, error } = await supabase.from('sellers').insert(row).select().single();
  if (error && error.code === '23505') { // name already taken → add a short suffix
    row.name = `${baseName} ${user.id.slice(0, 4)}`;
    ({ data: created, error } = await supabase.from('sellers').insert(row).select().single());
  }
  if (error) throw error;
  return created;
}

// ── SELLERS ─────────────────────────────────────────────────────────────────
export async function fetchSeller(name) {
  // Quote so names with spaces/commas/parens don't break the .or() syntax.
  const safe = `"${String(name).replace(/"/g, '')}"`;
  const { data, error } = await supabase.from('sellers').select('*')
    .or(`name.eq.${safe},store_name.eq.${safe}`).limit(1).maybeSingle();
  if (error) throw error;
  return mapSeller(data);
}

// Fetch a seller by its unique id (used for clean, collision-proof store
// share links: ?s=<id>). A plain id avoids the special characters (spaces, |)
// that break a store-name link in places like Instagram's story link sticker.
export async function fetchSellerById(id) {
  const { data, error } = await supabase.from('sellers').select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  return mapSeller(data);
}

// ── EXPOS ───────────────────────────────────────────────────────────────────
export async function fetchExpos() {
  const { data, error } = await supabase.from('expos').select('*').order('date_iso');
  if (error) throw error;
  return (data || []).map(mapExpo);
}

// ── WISHLIST ────────────────────────────────────────────────────────────────
export async function fetchWishlist(userId) {
  const { data, error } = await supabase.from('wishlists')
    .select('listing_id').eq('user_id', userId);
  if (error) throw error;
  return (data || []).map(r => r.listing_id);
}
export async function addToWishlist(userId, listingId) {
  // Idempotent: a double-tap or re-save shouldn't error on the unique key.
  return supabase.from('wishlists')
    .upsert({ user_id: userId, listing_id: listingId }, { onConflict: 'user_id,listing_id', ignoreDuplicates: true });
}
export async function removeFromWishlist(userId, listingId) {
  return supabase.from('wishlists').delete().eq('user_id', userId).eq('listing_id', listingId);
}
// How many people have saved each of the caller's own listings. Returns a map
// { [listingId]: count }. Counts only — never who saved.
export async function fetchMyWishlistCounts() {
  const { data, error } = await supabase.rpc('my_wishlist_counts');
  if (error) throw error;
  const map = {};
  (data || []).forEach(r => { map[r.listing_id] = Number(r.cnt) || 0; });
  return map;
}

// ── TRANSACTIONS ────────────────────────────────────────────────────────────
export async function requestPurchase(tx) {
  const { data, error } = await supabase.from('transactions').insert({
    listing_id: tx.listingId, buyer_id: tx.buyerId, seller_id: tx.sellerId,
    delivery_mode: tx.deliveryMode, expo_id: tx.expoId || null,
    is_expo_flow: tx.deliveryMode === 'expo', amount: tx.amount,
    buyer_country: tx.buyerCountry, seller_country: tx.sellerCountry,
    cross_border: tx.buyerCountry !== tx.sellerCountry, state: 'requested',
  }).select().single();
  if (error) throw error;
  return data;
}
export async function updateTransactionState(txId, patch) {
  const { data, error } = await supabase.from('transactions')
    .update(patch).eq('id', txId).select().single();
  if (error) throw error;
  return data;
}

// ── BIDS ────────────────────────────────────────────────────────────────────
// Latest auction figures for one listing (used to refresh after a failed bid).
export async function fetchAuction(listingId) {
  const { data, error } = await supabase.from('listings')
    .select('auction').eq('id', listingId).single();
  if (error) throw error;
  return data?.auction || null;
}

export async function placeBid(listingId, bidderId, amount) {
  // Re-read the current auction to guard against a higher bid landing first.
  const { data: l, error: readErr } = await supabase.from('listings')
    .select('auction').eq('id', listingId).single();
  if (readErr) throw readErr;
  const cur = l?.auction || {};
  if (amount <= (cur.currentBid || cur.startPrice || 0)) {
    const e = new Error('bid_too_low'); e.code = 'bid_too_low'; e.currentBid = cur.currentBid; throw e;
  }
  const { error: bidErr } = await supabase.from('bids')
    .insert({ listing_id: listingId, bidder_id: bidderId, amount });
  if (bidErr) throw bidErr;
  const a = { ...cur, currentBid: amount, bidCount: (cur.bidCount || 0) + 1, highBidder: bidderId };
  const { error: updErr } = await supabase.from('listings').update({ auction: a }).eq('id', listingId);
  if (updErr) throw updErr;
  return a;
  // NOTE: race-safe enough for beta. For high volume, move to a Postgres RPC
  // that does the compare-and-set atomically in one transaction.
}

// Live auction updates: fires onUpdate(auctionObject) whenever this listing's
// row changes (i.e. a new bid bumped currentBid). Returns an unsubscribe fn.
export function subscribeAuction(listingId, onUpdate) {
  const channel = supabase
    .channel(`auction:${listingId}`)
    .on('postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'listings', filter: `id=eq.${listingId}` },
        payload => { if (payload.new?.auction) onUpdate(payload.new.auction); })
    .subscribe();
  return () => supabase.removeChannel(channel);
}

// ── AUTH ────────────────────────────────────────────────────────────────────
export async function signUp(email, password, displayName, consents = {}, region = null, country = 'IT') {
  const { data, error } = await supabase.auth.signUp({
    email, password, options: { data: { display_name: displayName } },
  });
  if (error) throw error;
  if (data.user) {
    await supabase.from('profiles').update({
      display_name: displayName || null,
      consent_tos_version: '1.0', consent_tos_at: new Date().toISOString(),
      consent_privacy_version: '1.0', consent_privacy_at: new Date().toISOString(),
      consent_marketing: !!consents.marketing,
      consent_marketing_at: consents.marketing ? new Date().toISOString() : null,
    }).eq('id', data.user.id);
    // Location is optional + its columns may not exist on older DBs, so save it
    // separately and ignore any error (keeps signup working pre-migration).
    try { await supabase.from('profiles').update({ region: region || null, country: country || 'IT' }).eq('id', data.user.id); } catch (e) {}
  }
  return data;
}
export async function signIn(email, password) {
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return data;
}
export async function signOut() { return supabase.auth.signOut(); }
export async function getCurrentUser() {
  const { data } = await supabase.auth.getUser();
  return data?.user || null;
}
export async function getSession() {
  const { data } = await supabase.auth.getSession();
  return data?.session || null;
}
// Subscribe to login/logout changes. Returns an unsubscribe function.
export function onAuthChange(cb) {
  const { data } = supabase.auth.onAuthStateChange((event, session) => cb(event, session));
  return () => data?.subscription?.unsubscribe();
}
// Send a password-reset email. The link returns the user to the app, where the
// PASSWORD_RECOVERY auth event triggers the "set new password" screen.
export async function resetPasswordForEmail(email) {
  const redirectTo = window.location.origin;
  const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo });
  if (error) throw error;
  return true;
}
// Set a new password (used on the reset page, while in the recovery session).
export async function updatePassword(newPassword) {
  const { error } = await supabase.auth.updateUser({ password: newPassword });
  if (error) throw error;
  return true;
}

// Handle a password-reset / magic-link redirect that comes back as ?code=...
// (PKCE flow). Exchanges the code for a session and reports whether this was a
// password-recovery link, so the app can show the "set new password" screen.
// Returns { recovery: boolean } or null if there was no code to handle.
export async function handleAuthRedirect() {
  try {
    const url = new URL(window.location.href);
    const code = url.searchParams.get('code');
    const isRecovery = url.searchParams.get('type') === 'recovery'
      || /type=recovery/.test(url.hash || '');
    if (!code) {
      // Older fragment style (#access_token=...&type=recovery) — detectSessionInUrl
      // usually handles it, but flag recovery if present.
      return { recovery: /type=recovery/.test(url.hash || '') };
    }
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) throw error;
    // Clean the code out of the URL so a refresh doesn't re-run it.
    url.searchParams.delete('code');
    url.searchParams.delete('type');
    window.history.replaceState({}, '', url.pathname + url.search + url.hash);
    return { recovery: isRecovery };
  } catch (e) {
    console.warn('[HerpMarket] auth redirect handling failed:', e);
    return null;
  }
}
// Load the profile row for the logged-in user (display name, consents, role, etc.)
export async function fetchProfile(userId) {
  const { data, error } = await supabase.from('profiles').select('*').eq('id', userId).single();
  if (error) return null;
  return data;
}
// Update the logged-in user's own profile (display name, region, country).
export async function updateProfile(userId, fields) {
  const patch = {};
  if (fields.displayName != null) patch.display_name = fields.displayName;
  if (fields.region !== undefined) patch.region = fields.region || null;
  if (fields.country != null) patch.country = fields.country;
  const { error } = await supabase.from('profiles').update(patch).eq('id', userId);
  if (error) throw error;
  return true;
}

// Account deletion. Full erasure of the auth login + data purge happens in a
// server-side Edge Function (added with the GDPR functions). For now this marks
// the account for deletion and signs the user out.
export async function requestAccountDeletion(userId) {
  await supabase.from('profiles')
    .update({ deletion_requested_at: new Date().toISOString() })
    .eq('id', userId);
  await supabase.auth.signOut();
  return true;
}

// Submit a plan / Founding Breeder request. Inserts a row into signup_requests
// (RLS allows insert-only for everyone) so the request reaches the operator
// WITHOUT opening the user's email app. Returns true on success.
// `kind`: 'founding' | 'pro' | 'premium'. Extra fields are best-effort.
export async function submitSignupRequest({ kind, plan = null, billing = null, message = null } = {}) {
  // Capture who's asking, if logged in.
  let user_id = null, email = null, name = null;
  try {
    const { data: { user } } = await supabase.auth.getUser();
    if (user) {
      user_id = user.id;
      email = user.email || null;
      // Best-effort display name from profile.
      const { data: prof } = await supabase.from('profiles')
        .select('display_name').eq('id', user.id).maybeSingle();
      name = prof?.display_name || null;
    }
  } catch { /* logged-out visitor — that's fine, insert anyway */ }

  const { error } = await supabase.from('signup_requests').insert({
    kind, plan, billing, user_id, email, name, message,
  });
  if (error) throw error;
  return true;
}

// Report a listing (or a general problem) — reuses the signup_requests table
// and the same email-notify Edge Function. This is the DSA "notice" mechanism.
//   reason   — short category, e.g. "Prohibited species", "Scam/fraud"
//   listing  — optional { id, title, species } of the reported listing
//   note     — optional free-text detail from the reporter
export async function submitReport({ reason, listing = null, note = "", contactEmail = null } = {}) {
  let user_id = null, email = null, name = null;
  try {
    const { data: { user } } = await supabase.auth.getUser();
    if (user) {
      user_id = user.id;
      email = user.email || null;
      const { data: prof } = await supabase.from('profiles')
        .select('display_name').eq('id', user.id).maybeSingle();
      name = prof?.display_name || null;
    }
  } catch { /* logged-out reporter — still accept the report */ }

  // For logged-out reporters, use the optional email they typed (if any).
  if (!email && contactEmail) email = contactEmail;

  const ref = listing
    ? `Listing: ${listing.title || listing.common || listing.species || "—"} (id ${listing.id})`
    : "General report (no specific listing)";
  const contactLine = (!user_id && contactEmail) ? `Reporter email (not logged in): ${contactEmail}` : null;
  const message = [ref, note && `Note: ${note}`, contactLine].filter(Boolean).join("\n");

  const { error } = await supabase.from('signup_requests').insert({
    kind: "report", plan: reason || "Report", billing: null,
    user_id, email, name, message,
  });
  if (error) throw error;
  return true;
}

// ── WANTED / "Cerco" board (community requests) ─────────────────────────────
export function mapWanted(row) {
  if (!row) return null;
  return {
    id: row.id, userId: row.user_id, requester: row.requester_name || null,
    title: row.title, species: row.species || "", category: row.category || null,
    budgetMax: row.budget_max, country: row.country || "IT", region: row.region || "",
    description: row.description || "", status: row.status || "open", createdAt: row.created_at,
    instagram: row.instagram || null,
  };
}
export async function fetchWanted({ limit = 80 } = {}) {
  const { data, error } = await supabase.from('wanted')
    .select('*').eq('status', 'open').order('created_at', { ascending: false }).limit(limit);
  if (error) throw error;
  return (data || []).map(mapWanted);
}
export async function fetchMyWanted(userId) {
  const { data, error } = await supabase.from('wanted')
    .select('*').eq('user_id', userId).order('created_at', { ascending: false });
  if (error) throw error;
  return (data || []).map(mapWanted);
}
export async function createWanted(fields, userId) {
  const { data, error } = await supabase.from('wanted').insert({
    user_id: userId, requester_name: fields.requesterName || null,
    title: fields.title, species: fields.species || null, category: fields.category || null,
    budget_max: fields.budgetMax ?? null, country: fields.country || null,
    region: fields.region || null, description: fields.description || null,
    instagram: fields.instagram || null,
  }).select('*').single();
  if (error) throw error;
  return mapWanted(data);
}
export async function updateWantedStatus(id, status) {
  const { error } = await supabase.from('wanted').update({ status }).eq('id', id);
  if (error) throw error;
}
export async function deleteWanted(id) {
  const { error } = await supabase.from('wanted').delete().eq('id', id);
  if (error) throw error;
}

// ── TRANSLATION ─────────────────────────────────────────────────────────────
// Calls the `translate` edge function (DeepL, cached server-side). Returns an
// array of translated strings in the SAME order as `texts`. On ANY failure it
// returns the original texts, so the UI silently falls back to the source
// language and a missing key / network blip never breaks a page.
export async function translateTexts(texts, target, source) {
  const arr = Array.isArray(texts) ? texts : [texts];
  if (!arr.length || !target) return arr;
  try {
    const { data, error } = await supabase.functions.invoke('translate', {
      body: { q: arr, target, source: source || null },
    });
    if (error) throw error;
    const out = data && data.translations;
    return (Array.isArray(out) && out.length === arr.length) ? out : arr;
  } catch (e) {
    console.warn('[translate] falling back to original:', e?.message || e);
    return arr;
  }
}
