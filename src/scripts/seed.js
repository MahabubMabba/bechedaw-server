/**
 * Seed Bechedaw.com with starter data.
 *
 *   npm run seed              -> upsert the default categories only
 *   npm run seed -- --demo    -> categories + realistic demo users, listings, orders and reviews
 *   npm run seed:demo         -> same as above (add --force to wipe and recreate the demo data)
 *
 * Demo accounts created by --demo all use the password: Demo@1234
 * (buyer@bechedaw.test, seller@bechedaw.test, seller2@bechedaw.test, pending@bechedaw.test)
 * The admin account is created separately with `npm run seed:admin` so that admin
 * credentials are never hard-coded in this repository.
 */
import "dotenv/config";
import { ObjectId } from "mongodb";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { connectDB, getDB, closeDB } from "../config/db.js";

const scryptAsync = promisify(crypto.scrypt);
const DEMO_PASSWORD = "Demo@1234";
const DEMO_EMAILS = ["buyer@bechedaw.test", "seller@bechedaw.test", "seller2@bechedaw.test", "pending@bechedaw.test"];

const unsplash = (id) => `https://images.unsplash.com/photo-${id}?auto=format&fit=crop&w=1200&q=80`;

/* ---------------------------------- Categories ---------------------------------- */

const CATEGORIES = [
  { name: "Electronics", description: "Phones, laptops, cameras, audio gear and other gadgets.", image: unsplash("1498049794561-7780e7231661") },
  { name: "Furniture", description: "Sofas, chairs, desks and home furniture with character.", image: unsplash("1555041469-a586c61ea9bc") },
  { name: "Vehicles", description: "Bicycles, motorcycles and other ways to get around.", image: unsplash("1503376780353-7e6692767b70") },
  { name: "Books", description: "Novels, textbooks, comics and collectible reads.", image: unsplash("1512820790803-83ca734da794") },
  { name: "Fashion", description: "Jackets, shoes, watches and accessories.", image: unsplash("1483985988355-763728e1935b") },
  { name: "Home Appliances", description: "Kitchen and household appliances in good working order.", image: unsplash("1556911220-bff31c812dba") },
  { name: "Sports & Outdoors", description: "Fitness, camping and outdoor equipment.", image: unsplash("1517649763962-0c623066013b") },
  { name: "Musical Instruments", description: "Guitars, keyboards and gear for music lovers.", image: unsplash("1510915361894-db8b60106cb1") },
];

/* ------------------------------------ Demo data ------------------------------------ */

const DEMO_USERS = [
  {
    key: "buyer",
    name: "Arif Chowdhury",
    email: "buyer@bechedaw.test",
    role: "user",
    sellerStatus: null,
    phone: "+880 1711 000001",
    address: "House 12, Road 5, Dhanmondi, Dhaka 1205",
    image: unsplash("1507003211169-0a1dd7228f2d"),
  },
  {
    key: "seller",
    name: "Rafiq Hasan",
    email: "seller@bechedaw.test",
    role: "seller",
    sellerStatus: "approved",
    businessName: "Nakshi Trading Co.",
    businessDescription: "A small family-run shop in Dhanmondi specialising in pre-owned electronics, furniture and vehicles. Every item is checked and described honestly.",
    phone: "+880 1711 000002",
    address: "Shop 4, Mirpur Road, Dhanmondi, Dhaka 1209",
    image: unsplash("1500648767791-00dcc994a43e"),
  },
  {
    key: "seller2",
    name: "Nusrat Jahan",
    email: "seller2@bechedaw.test",
    role: "seller",
    sellerStatus: "approved",
    businessName: "Book Nook BD",
    businessDescription: "Curated second-hand books and wardrobe finds from a smoke-free home in Uttara.",
    phone: "+880 1711 000003",
    address: "Sector 7, Uttara, Dhaka 1230",
    image: unsplash("1494790108377-be9c29b29330"),
  },
  {
    key: "pending",
    name: "Tania Akter",
    email: "pending@bechedaw.test",
    role: "seller",
    sellerStatus: "pending",
    businessName: "Tania's Handmade Corner",
    businessDescription: "Handmade crafts, pre-loved decor and vintage home accessories.",
    phone: "+880 1711 000004",
    address: "Halishahar, Chattogram 4216",
    image: null,
  },
];

// [title, category, condition, price, location, seller, status, images, options]
const DEMO_LISTINGS = [
  ["MacBook Air M1 (2020) — 8GB / 256GB", "Electronics", "like-new", 620, "Dhanmondi, Dhaka", "seller", "approved", ["1517336714731-489689fd1ca8", "1496181133206-80ce9b88a853"], { isFeatured: true, views: 412, monthsAgo: 2, description: "Barely used MacBook Air M1 in Space Grey. Battery health 91%, comes with the original 30W charger and box. No dents or scratches; ideal for students and remote workers." }],
  ["Sony WH-1000XM4 Wireless Headphones", "Electronics", "used", 185, "Gulshan, Dhaka", "seller", "sold", ["1505740420928-5e560c06d30e", "1546435770-a3e426bf472b"], { isFeatured: true, views: 356, monthsAgo: 4, description: "Industry-leading noise cancelling headphones with about 22 hours of battery life. Ear cups were replaced last year. Includes the hard travel case and audio cable." }],
  ["Canon EOS 700D DSLR with 18-55mm Lens", "Electronics", "used", 275, "Uttara, Dhaka", "seller", "approved", ["1516035069371-29a1b244cc32", "1502920917128-1aa500764cbd", "1510127034890-ba27508e9f1c"], { views: 289, monthsAgo: 1, description: "Well-maintained DSLR that has been my travel companion for three years. Shutter count under 18k. Comes with two batteries, charger, strap and a 32GB SD card." }],
  ["iPhone 12 128GB — Blue", "Electronics", "used", 410, "Banani, Dhaka", "seller", "approved", ["1592750475338-74b7b21085ab", "1511707171634-5f897ff02aa9"], { views: 501, monthsAgo: 0, description: "Unlocked iPhone 12 in blue. Battery health 86%, screen is flawless with a tempered glass protector applied since day one. Face ID and all cameras work perfectly." }],
  ['Samsung 24" IPS Monitor (S24R350)', "Electronics", "like-new", 95, "Mirpur, Dhaka", "seller", "approved", ["1527443224154-c4a3942d3acf"], { views: 133, monthsAgo: 0, description: "75Hz IPS monitor with slim bezels, used for about six months at a home desk. No dead pixels or backlight bleed. HDMI cable and stand included." }],
  ["Keychron K2 Mechanical Keyboard", "Electronics", "used", 68, "Mohammadpur, Dhaka", "seller", "pending", ["1587829741301-dc798b83add3"], { views: 12, monthsAgo: 0, description: "Compact 75% wireless mechanical keyboard with brown switches and white backlight. Works with Mac and Windows; ships with the original keycaps and cable." }],
  ["DJI Mini 2 Drone — Fly More Combo", "Electronics", "used", 340, "Khulshi, Chattogram", "seller", "approved", ["1473968512647-3e447244af8f"], { isFeatured: true, views: 267, monthsAgo: 1, description: "Ultra-light 249g drone that shoots 4K video. Includes three batteries, charging hub, carrying bag and spare propellers. Never crashed or flown in rain." }],
  ["Sony SRS-XB33 Bluetooth Speaker", "Electronics", "used", 55, "Zindabazar, Sylhet", "seller", "sold", ["1608043152269-423dbba4e7e1", "1545454675-3531b543be5d"], { views: 174, monthsAgo: 5, description: "Punchy, waterproof portable speaker with extra bass. Holds a charge for around 20 hours. Minor cosmetic scuffs on the rubber base, sound is perfect." }],
  ["Mid-Century 3-Seater Fabric Sofa", "Furniture", "used", 430, "Bashundhara, Dhaka", "seller", "approved", ["1555041469-a586c61ea9bc", "1493663284031-b7e3aefcae8e"], { isFeatured: true, views: 322, monthsAgo: 3, description: "Comfortable three-seater sofa in olive-grey woven fabric with solid wood legs. Professionally cleaned last month; a small fading patch on the left armrest." }],
  ["Ergonomic Mesh Office Chair", "Furniture", "like-new", 110, "Tejgaon, Dhaka", "seller", "sold", ["1592078615290-033ee584e267", "1567538096630-e0c55bd6374c"], { views: 208, monthsAgo: 2, description: "Adjustable lumbar support, 3D armrests and a breathable mesh back. Bought during lockdown and barely used after returning to the office." }],
  ["Solid Sheesham Wood Study Desk", "Furniture", "used", 145, "Uttara, Dhaka", "seller", "approved", ["1518455027359-f3f8164ba6bd", "1533090481720-856c6e3c1fdc"], { views: 97, monthsAgo: 1, description: "Sturdy 120cm study desk with two drawers and a cable cut-out. Warm honey finish with normal signs of use on the top surface." }],
  ["Queen Size Bed with Under-Storage", "Furniture", "used", 260, "Sonadanga, Khulna", "seller", "rejected", ["1505693416388-ac5ce068fe85"], { views: 8, monthsAgo: 0, rejectionReason: "Please upload clearer photos showing the full frame and any visible wear before resubmitting.", description: "Queen bed frame with hydraulic storage lift. Mattress is not included. The frame is solid with a few scratches near the headboard." }],
  ["Trek FX 3 Hybrid Bicycle", "Vehicles", "used", 310, "Gulshan, Dhaka", "seller", "approved", ["1485965120184-e220f721d03e", "1507035895480-2b3156c31fc8"], { isFeatured: true, views: 388, monthsAgo: 2, description: "Lightweight alloy hybrid bike, size M/L, ideal for city commuting. Recently serviced with new brake pads and chain. Includes bottle cage and rear rack." }],
  ["Honda CBR 150R (2019) — Single Owner", "Vehicles", "used", 1750, "Panchlaish, Chattogram", "seller", "approved", ["1503376780353-7e6692767b70", "1494976388531-d1058494cdd8"], { isFeatured: true, views: 455, monthsAgo: 1, description: "Single-owner CBR 150R with 14,200 km on the clock. All servicing done at the authorised dealer; papers are clean and up to date. Tyres have plenty of tread left." }],
  ["Classic Literature Bundle (12 Books)", "Books", "used", 32, "Nilkhet, Dhaka", "seller2", "sold", ["1512820790803-83ca734da794", "1544947950-fa07a98d237f", "1495446815901-a7297e633e8d"], { views: 121, monthsAgo: 3, description: "Twelve classics including Austen, Orwell, and the Brontës. Some yellowing on the page edges, but no missing pages or heavy annotations." }],
  ["Atomic Habits & Deep Work — Hardcover Set", "Books", "like-new", 18, "Dhanmondi, Dhaka", "seller2", "approved", ["1544947950-fa07a98d237f"], { views: 86, monthsAgo: 0, description: "Two modern non-fiction favourites in hardcover. Read once each; spines are tight and there are no highlights or notes inside." }],
  ["Levi's Type III Trucker Jacket — M", "Fashion", "used", 48, "Banani, Dhaka", "seller2", "approved", ["1551028719-00167b16eac5", "1591047139829-d91aecb6caea"], { views: 142, monthsAgo: 1, description: "Classic medium-wash denim trucker jacket in size M. Honest fading on the elbows and cuffs that gives it a great worn-in look. No rips or missing buttons." }],
  ["Nike Air Force 1 '07 — UK 9", "Fashion", "like-new", 72, "Gulshan, Dhaka", "seller2", "sold", ["1542291026-7eec264c27ff", "1600185365483-26d7a4cc7519"], { views: 233, monthsAgo: 0, description: "Worn only three times indoors. Crisp white leather with no creasing on the toe box. Original box and extra laces are included." }],
  ["Ray-Ban Aviator Sunglasses", "Fashion", "used", 60, "Zindabazar, Sylhet", "seller2", "approved", ["1572635196237-14b3f281503f"], { views: 74, monthsAgo: 2, description: "Genuine aviators with green G-15 lenses. Light hairline scratches on the frame, lenses are clear. Comes with a soft pouch." }],
  ["Fossil Minimalist Leather Watch", "Fashion", "used", 70, "Dhanmondi, Dhaka", "seller2", "approved", ["1524805444758-089113d48a6d", "1523275335684-37898b6baf30"], { views: 65, monthsAgo: 1, description: "Slim 42mm watch with a fresh brown leather strap and working battery. Keeps accurate time; minor desk-diving marks on the buckle." }],
  ["Philips 1.5L Electric Kettle", "Home Appliances", "like-new", 22, "Mirpur, Dhaka", "seller2", "approved", ["1495474472287-4d71bcdd2085"], { views: 58, monthsAgo: 0, description: "Fast-boiling stainless steel kettle with auto shut-off. Descaled and tested; works like new. Original box included." }],
  ["Panasonic 340L Two-Door Refrigerator", "Home Appliances", "used", 300, "Uttara, Dhaka", "seller2", "approved", ["1571175443880-49e1d25b2bc5"], { views: 119, monthsAgo: 2, description: "Reliable two-door fridge with toughened glass shelves and a large vegetable crisper. Cooling is excellent; a few magnets marks on the door." }],
  ["Samsung 25L Convection Microwave", "Home Appliances", "used", 95, "Banani, Dhaka", "seller2", "approved", ["1574269909862-7e1d70bb8078"], { views: 83, monthsAgo: 1, description: "Convection microwave with grill and slim-fry basket. Interior is clean and the turntable works smoothly. Ideal for a small family." }],
  ["Personal Blender with Two Jars", "Home Appliances", "like-new", 30, "Dhanmondi, Dhaka", "seller2", "approved", ["1570222094114-d054a817e56b"], { views: 41, monthsAgo: 0, description: "Compact 400W blender for smoothies and chutneys. Both jars and lids are included; blades are sharp and the motor runs quietly." }],
  ["Wilson Pro Staff Tennis Racket", "Sports & Outdoors", "used", 65, "Band Road, Barishal", "seller2", "approved", ["1517649763962-0c623066013b"], { views: 52, monthsAgo: 3, description: "Lightweight control-oriented racket, grip size 3. Fresh overgrip and new strings; comes with a full-length cover." }],
  ["4-Person Dome Camping Tent", "Sports & Outdoors", "used", 58, "Kolatoli, Cox's Bazar", "seller2", "approved", ["1504280390367-361c6d9f38f4"], { views: 67, monthsAgo: 1, description: "Easy-pitch dome tent with rainfly and carry bag. Used on two trips; all poles and pegs are present and the zips run smoothly." }],
  ['Penny Board 22" Skateboard', "Sports & Outdoors", "used", 34, "Shaheb Bazar, Rajshahi", "seller2", "approved", ["1547447134-cd3f5c716030"], { views: 49, monthsAgo: 2, description: "Fun little cruiser with a bright deck and smooth PU wheels. Bearings were cleaned recently. Some scuffs on the tail from stopping." }],
  ["Yamaha F310 Acoustic Guitar", "Musical Instruments", "used", 85, "Dhanmondi, Dhaka", "seller2", "approved", ["1510915361894-db8b60106cb1"], { views: 156, monthsAgo: 1, description: "Full-size dreadnought acoustic, warm tone and easy action. New strings fitted last week. Includes a padded gig bag and three picks." }],
];

const daysAgo = (days) => new Date(Date.now() - days * 24 * 60 * 60 * 1000);

/* ------------------------------------ Helpers ------------------------------------ */

async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const key = await scryptAsync(password.normalize("NFKC"), salt, 64, {
    N: 16384,
    r: 16,
    p: 1,
    maxmem: 128 * 16384 * 16 * 2,
  });
  return `${salt}:${key.toString("hex")}`;
}

async function upsertCategories(db) {
  const now = new Date();
  let created = 0;
  for (const category of CATEGORIES) {
    const nameKey = category.name.toLowerCase();
    const result = await db.collection("categories").updateOne(
      { nameKey },
      {
        $set: { name: category.name, description: category.description, image: category.image, updatedAt: now },
        $setOnInsert: { nameKey, isActive: true, createdAt: now },
      },
      { upsert: true }
    );
    if (result.upsertedCount) created += 1;
  }
  return { created, total: CATEGORIES.length };
}

async function removeDemoData(db) {
  const users = await db.collection("users").find({ email: { $in: DEMO_EMAILS } }, { projection: { _id: 1 } }).toArray();
  const userIds = users.map((user) => user._id);
  const orders = await db.collection("orders").find({ $or: [{ buyerId: { $in: userIds } }, { sellerId: { $in: userIds } }] }, { projection: { _id: 1, listingId: 1 } }).toArray();
  const orderIds = orders.map((order) => order._id);
  const listingIds = [...new Set(orders.map((order) => order.listingId?.toString()).filter(Boolean))].map((id) => crypto.createHash("md5").update(id).digest("hex")); // placeholder, replaced below

  const sellerListings = await db.collection("listings").find({ sellerId: { $in: userIds } }, { projection: { _id: 1 } }).toArray();
  const allListingIds = sellerListings.map((listing) => listing._id);

  await Promise.all([
    db.collection("reviews").deleteMany({ $or: [{ reviewerId: { $in: userIds } }, { sellerId: { $in: userIds } }, { orderId: { $in: orderIds } }] }),
    db.collection("payments").deleteMany({ $or: [{ orderId: { $in: orderIds } }, { buyerId: { $in: userIds } }, { sellerId: { $in: userIds } }] }),
    db.collection("orders").deleteMany({ _id: { $in: orderIds } }),
    db.collection("notifications").deleteMany({ userId: { $in: userIds } }),
    db.collection("sellerApplications").deleteMany({ userId: { $in: userIds } }),
    db.collection("listings").deleteMany({ sellerId: { $in: userIds } }),
    db.collection("sessions").deleteMany({ userId: { $in: userIds } }),
    db.collection("accounts").deleteMany({ userId: { $in: userIds } }),
    db.collection("users").deleteMany({ _id: { $in: userIds } }),
  ]);
  void listingIds;
  void allListingIds;
}

async function seedDemo(db) {
  const now = new Date();
  const passwordHash = await hashPassword(DEMO_PASSWORD);
  const userDocs = {};

  for (const seedUser of DEMO_USERS) {
    const userId = new ObjectId();
    const doc = {
      _id: userId,
      name: seedUser.name,
      email: seedUser.email,
      emailVerified: true,
      image: seedUser.image || null,
      role: seedUser.role,
      sellerStatus: seedUser.sellerStatus,
      phone: seedUser.phone || "",
      address: seedUser.address || "",
      businessName: seedUser.businessName || "",
      businessDescription: seedUser.businessDescription || "",
      isBanned: false,
      wishlist: [],
      createdAt: daysAgo(70),
      updatedAt: now,
    };
    await db.collection("users").insertOne(doc);
    await db.collection("accounts").insertOne({
      userId,
      accountId: userId.toString(),
      providerId: "credential",
      password: passwordHash,
      createdAt: daysAgo(70),
      updatedAt: now,
    });
    userDocs[seedUser.key] = doc;
  }

  const categories = await db.collection("categories").find({}).toArray();
  const categoryByName = new Map(categories.map((category) => [category.name, category]));
  const listingDocs = {};

  for (const [title, categoryName, condition, price, location, sellerKey, status, imageIds, options = {}] of DEMO_LISTINGS) {
    const category = categoryByName.get(categoryName);
    if (!category) throw new Error(`Category "${categoryName}" is missing. Run the category seed first.`);
    const seller = userDocs[sellerKey];
    const createdAt = daysAgo((options.monthsAgo ?? 0) * 30 + 4);
    const doc = {
      _id: new ObjectId(),
      title,
      description: options.description,
      price,
      categoryId: category._id,
      condition,
      location,
      images: imageIds.map(unsplash),
      sellerId: seller._id,
      status,
      isActive: status === "approved",
      isFeatured: Boolean(options.isFeatured) && status === "approved",
      views: options.views || 0,
      rejectionReason: options.rejectionReason || "",
      moderationNote: "",
      createdAt,
      updatedAt: createdAt,
    };
    await db.collection("listings").insertOne(doc);
    listingDocs[title] = doc;
  }

  /* ---------------------------- Seller applications ---------------------------- */
  const appBase = { reviewNote: "", reviewedAt: null, createdAt: daysAgo(65), updatedAt: daysAgo(60) };
  await db.collection("sellerApplications").insertMany([
    {
      ...appBase,
      userId: userDocs.seller._id,
      origin: "signup",
      businessName: userDocs.seller.businessName,
      businessDescription: userDocs.seller.businessDescription,
      nidOrDocument: unsplash("1518455027359-f3f8164ba6bd"),
      status: "approved",
      reviewNote: "Documents verified.",
      reviewedAt: daysAgo(60),
    },
    {
      ...appBase,
      userId: userDocs.seller2._id,
      origin: "signup",
      businessName: userDocs.seller2.businessName,
      businessDescription: userDocs.seller2.businessDescription,
      nidOrDocument: unsplash("1518455027359-f3f8164ba6bd"),
      status: "approved",
      reviewNote: "Looks good, welcome aboard.",
      reviewedAt: daysAgo(58),
    },
    {
      ...appBase,
      userId: userDocs.pending._id,
      origin: "signup",
      businessName: userDocs.pending.businessName,
      businessDescription: userDocs.pending.businessDescription,
      nidOrDocument: unsplash("1518455027359-f3f8164ba6bd"),
      status: "pending",
      createdAt: daysAgo(2),
      updatedAt: daysAgo(2),
    },
  ]);

  /* ----------------------------------- Orders ----------------------------------- */
  const buyer = userDocs.buyer;
  const seller = userDocs.seller;
  const seller2 = userDocs.seller2;
  const shippingAddress = {
    fullName: "Arif Chowdhury",
    phone: "+880 1711 000001",
    address: "House 12, Road 5, Dhanmondi",
    city: "Dhaka",
    postalCode: "1205",
    notes: "Please call before delivery.",
  };

  // [listingTitle, status, paymentStatus, daysAgoPaid, daysAgoShipped, daysAgoDelivered, review?]
  const orderPlan = [
    { title: "Sony SRS-XB33 Bluetooth Speaker", status: "delivered", paymentStatus: "paid", paid: 68, shipped: 67, delivered: 64, review: { rating: 5, comment: "Speaker arrived well packed and sounds even better than expected. Rafiq bhai was very responsive." } },
    { title: "Sony WH-1000XM4 Wireless Headphones", status: "delivered", paymentStatus: "paid", paid: 33, shipped: 32, delivered: 29, review: { rating: 4, comment: "Exactly as described. The ear cups really were new. One star off only because delivery took a day longer." } },
    { title: "Nike Air Force 1 '07 — UK 9", status: "shipped", paymentStatus: "paid", paid: 3, shipped: 2 },
    { title: "Ergonomic Mesh Office Chair", status: "confirmed", paymentStatus: "paid", paid: 1 },
    { title: "Classic Literature Bundle (12 Books)", status: "pending", paymentStatus: "unpaid" },
    { title: "Yamaha F310 Acoustic Guitar", status: "cancelled", paymentStatus: "failed", failed: 9 },
  ];

  let counter = 0;
  for (const plan of orderPlan) {
    counter += 1;
    const listing = listingDocs[plan.title];
    const orderId = new ObjectId();
    const createdAt = daysAgo(plan.paid ?? plan.failed ?? 1);
    const paidAt = plan.paid ? daysAgo(plan.paid) : null;
    const order = {
      _id: orderId,
      buyerId: buyer._id,
      sellerId: listing.sellerId,
      listingId: listing._id,
      listingSnapshot: {
        title: listing.title,
        image: listing.images[0],
        price: listing.price,
        condition: listing.condition,
        categoryName: categoryByName.get(DEMO_LISTINGS.find((item) => item[0] === plan.title)[1])?.name || "",
        location: listing.location,
      },
      amount: listing.price,
      currency: "usd",
      status: plan.status,
      paymentStatus: plan.paymentStatus,
      shippingAddress,
      stripeSessionId: plan.paymentStatus === "failed" ? `demo_cs_failed_${counter}` : `demo_cs_${counter}`,
      stripePaymentIntentId: plan.paymentStatus === "paid" ? `demo_pi_${counter}` : null,
      paidAt,
      shippedAt: plan.shipped ? daysAgo(plan.shipped) : null,
      deliveredAt: plan.delivered ? daysAgo(plan.delivered) : null,
      cancelledAt: plan.status === "cancelled" ? daysAgo(9) : null,
      refundedAt: null,
      createdAt,
      updatedAt: plan.delivered ? daysAgo(plan.delivered) : createdAt,
    };
    await db.collection("orders").insertOne(order);

    const paymentStatus = plan.paymentStatus === "unpaid" ? "pending" : plan.paymentStatus === "failed" ? "failed" : "paid";
    await db.collection("payments").insertOne({
      _id: new ObjectId(),
      orderId,
      transactionId: `demo_txn_${counter}`,
      paymentIntentId: plan.paymentStatus === "paid" ? `demo_pi_${counter}` : null,
      amount: listing.price,
      currency: "usd",
      method: "stripe",
      status: paymentStatus,
      buyerId: buyer._id,
      sellerId: listing.sellerId,
      gatewayResponse: { seeded: true, note: "Demo payment record created by seed script" },
      createdAt,
      updatedAt: createdAt,
    });

    if (plan.status === "delivered") {
      await db.collection("listings").updateOne(
        { _id: listing._id },
        { $set: { status: "sold", isActive: false, isFeatured: false, soldOrderId: orderId, soldTo: buyer._id, soldAt: paidAt, updatedAt: paidAt } }
      );
    }
    if (plan.status === "shipped" || plan.status === "confirmed") {
      await db.collection("listings").updateOne(
        { _id: listing._id },
        { $set: { status: "sold", isActive: false, isFeatured: false, soldOrderId: orderId, soldTo: buyer._id, soldAt: paidAt, updatedAt: paidAt } }
      );
    }

    if (plan.review) {
      await db.collection("reviews").insertOne({
        _id: new ObjectId(),
        orderId,
        reviewerId: buyer._id,
        sellerId: listing.sellerId,
        listingId: listing._id,
        listingTitle: listing.title,
        rating: plan.review.rating,
        comment: plan.review.comment,
        createdAt: daysAgo(plan.delivered),
        updatedAt: daysAgo(plan.delivered),
      });
    }
  }

  /* --------------------------------- Wishlist ---------------------------------- */
  const wishlistTitles = ["MacBook Air M1 (2020) — 8GB / 256GB", "Trek FX 3 Hybrid Bicycle", "Yamaha F310 Acoustic Guitar"];
  await db.collection("users").updateOne(
    { _id: buyer._id },
    { $set: { wishlist: wishlistTitles.map((title) => listingDocs[title]._id) } }
  );

  /* ------------------------------- Notifications ------------------------------- */
  const notifications = [
    { userId: buyer._id, type: "payment_confirmed", title: "Payment confirmed", message: 'Your payment for "Ergonomic Mesh Office Chair" was successful. Order is confirmed.', link: "/dashboard/user/orders", isRead: false, createdAt: daysAgo(1) },
    { userId: buyer._id, type: "order_shipped", title: "Your order has been shipped", message: '"Nike Air Force 1 \'07 — UK 9" is on its way. Confirm delivery from your order page once you receive it.', link: "/dashboard/user/orders", isRead: false, createdAt: daysAgo(2) },
    { userId: buyer._id, type: "payment_confirmed", title: "Payment confirmed", message: 'Your payment for "Sony WH-1000XM4 Wireless Headphones" was successful.', link: "/dashboard/user/orders", isRead: true, readAt: daysAgo(32), createdAt: daysAgo(33) },
    { userId: seller._id, type: "order_created", title: "New paid order received", message: 'A buyer paid for "Ergonomic Mesh Office Chair". It is ready to ship.', link: "/dashboard/seller/sales", isRead: false, createdAt: daysAgo(1) },
    { userId: seller._id, type: "order_delivered", title: "Buyer confirmed delivery", message: 'The buyer confirmed delivery for "Sony WH-1000XM4 Wireless Headphones".', link: "/dashboard/seller/sales", isRead: true, readAt: daysAgo(28), createdAt: daysAgo(29) },
    { userId: seller2._id, type: "order_created", title: "New paid order received", message: 'A buyer paid for "Nike Air Force 1 \'07 — UK 9". It is ready to ship.', link: "/dashboard/seller/sales", isRead: false, createdAt: daysAgo(3) },
    { userId: seller2._id, type: "review_received", title: "New 5-star review", message: 'Arif Chowdhury left a review for "Classic Literature Bundle (12 Books)".', link: "/dashboard/seller", isRead: true, readAt: daysAgo(63), createdAt: daysAgo(64) },
  ];
  await db.collection("notifications").insertMany(
    notifications.map((item) => ({
      _id: new ObjectId(),
      metadata: {},
      ...item,
    }))
  );

  /* ------------------------ Admin notifications for review ---------------------- */
  const admins = await db.collection("users").find({ role: "admin" }, { projection: { _id: 1 } }).toArray();
  if (admins.length) {
    const pendingListing = listingDocs["Keychron K2 Mechanical Keyboard"];
    const rejectedListing = listingDocs["Queen Size Bed with Under-Storage"];
    const adminNotifications = [
      {
        type: "seller_application_submitted",
        title: "New seller application",
        message: `${userDocs.pending.name} (${userDocs.pending.email}) applied to become a seller.`,
        link: "/dashboard/admin/sellers",
        metadata: {},
        createdAt: daysAgo(2),
      },
      {
        type: "listing_submitted",
        title: "New listing awaiting review",
        message: `${seller.businessName} submitted "Keychron K2 Mechanical Keyboard" for approval.`,
        link: "/dashboard/admin/listings",
        metadata: { listingId: pendingListing._id.toString() },
        createdAt: daysAgo(4),
      },
      {
        type: "listing_submitted",
        title: "Listing edited — needs re-approval",
        message: `${seller.businessName} updated "Queen Size Bed with Under-Storage". It is pending review again.`,
        link: "/dashboard/admin/listings",
        metadata: { listingId: rejectedListing._id.toString() },
        createdAt: daysAgo(4),
      },
    ];
    await db.collection("notifications").insertMany(
      admins.flatMap((admin) =>
        adminNotifications.map((item) => ({ _id: new ObjectId(), userId: admin._id, isRead: false, ...item }))
      )
    );
  }

  return { users: DEMO_USERS.length, listings: DEMO_LISTINGS.length, orders: orderPlan.length, reviews: 2 };
}

/* ------------------------------------- Runner ------------------------------------- */

export async function runSeed({ demo = false, force = false } = {}) {
  await connectDB();
  const db = getDB();
  const categoryResult = await upsertCategories(db);
  console.log(`Categories ready: ${categoryResult.total} total (${categoryResult.created} newly created).`);

  if (!demo) return { categories: categoryResult };

  const existingDemo = await db.collection("users").countDocuments({ email: { $in: DEMO_EMAILS } });
  if (existingDemo > 0) {
    if (!force) {
      console.log("Demo data already exists. Run with --force to wipe and recreate it.");
      return { categories: categoryResult, demo: "skipped" };
    }
    await removeDemoData(db);
    console.log("Previous demo data removed.");
  }

  const demoResult = await seedDemo(db);
  console.log(`Demo data created: ${demoResult.users} users, ${demoResult.listings} listings, ${demoResult.orders} orders, ${demoResult.reviews} reviews.`);
  console.log(`Demo accounts (password: ${DEMO_PASSWORD}): ${DEMO_EMAILS.join(", ")}`);
  return { categories: categoryResult, demo: demoResult };
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  const args = process.argv.slice(2);
  runSeed({ demo: args.includes("--demo"), force: args.includes("--force") })
    .catch((error) => {
      console.error("Seeding failed:", error.message);
      process.exitCode = 1;
    })
    .finally(async () => {
      await closeDB().catch(() => {});
    });
}
