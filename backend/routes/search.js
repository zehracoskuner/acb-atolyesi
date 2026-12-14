import readerAccess from "../middlewares/readerAccess.js";
// backend/routes/search.js
import { Router } from "express";
import User from "../models/User.js";
import CharacterProfile from "../models/CharacterProfile.js";
import { CHARACTER_ACCOUNT, humanAccounts } from "../config/accountTypes.js";
import { characterWorkPopulation, publicCharacter } from "../services/publicCharacter.js";

import { discoverWorks, searchText, turkishSearchRegex, listPage, writerCard } from "../services/discovery.js";

const router = Router();
router.use(readerAccess);

async function searchPeople(filter, page, limit, viewerId) {
  const [users, total] = await Promise.all([
    User.find(filter).select("_id kullaniciAdi avatarUrl bio followers")
      .sort({ kullaniciAdi: 1, _id: 1 }).skip((page - 1) * limit).limit(limit).lean(),
    User.countDocuments(filter),
  ]);
  return { items: users.map(user => writerCard(user, viewerId)),
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
}

async function searchCharacters(term, regex, page, limit, viewer) {
  const usernameRegex = term.startsWith("@") ? turkishSearchRegex(term.slice(1)) : regex;
  const [result] = await CharacterProfile.aggregate([
    { $match: { status: { $ne: "archived" }, user: { $nin: viewer?.blockedCharacters || [] } } },
    { $lookup: { from: User.collection.name, localField: "user", foreignField: "_id", as: "account",
      pipeline: [
        { $match: { accountType: CHARACTER_ACCOUNT } },
        { $project: { kullaniciAdi: 1, avatarUrl: 1, bio: 1, followers: 1 } },
      ] } },
    { $unwind: "$account" },
    { $match: { $or: [{ characterName: regex }, { displayName: regex }, { "account.kullaniciAdi": usernameRegex }] } },
    { $facet: {
      items: [
        { $sort: { "account.kullaniciAdi": 1, _id: 1 } }, { $skip: (page - 1) * limit }, { $limit: limit },
        { $project: { account: 1, displayName: 1, characterName: 1, work: 1 } },
      ],
      count: [{ $count: "total" }],
    } },
  ]);
  const profiles = await CharacterProfile.populate(result.items, { ...characterWorkPopulation, options: { lean: true } });
  const total = result.count[0]?.total || 0;
  return { items: profiles.map(profile => ({
    ...writerCard(profile.account, viewer?.id),
    fictionalCharacter: publicCharacter(profile, profile.account.kullaniciAdi),
  })), pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
}

/* ═══════════════════════════════════════════
   GET /api/search/works?q=...&genre=...
═══════════════════════════════════════════ */
router.get("/works", async (req, res) => {
  try {
    if (searchText(req.query.q).length < 2) return res.json({ items: [], pagination: { page: 1, total: 0, totalPages: 0 } });
    return res.json(await discoverWorks(req.query));
  } catch (err) {
    console.error("GET /search/works hatası:", err);
    return res.status(500).json({ message: "Arama başarısız." });
  }
});

/* ═══════════════════════════════════════════
   GET /api/search/users?q=...
═══════════════════════════════════════════ */
router.get("/users", async (req, res) => {
  try {
    if (req.query.mentions === "1") {
      const query = req.query.q ?? "";
      if (typeof query !== "string" || !/^[A-Za-z0-9_]{0,30}$/.test(query))
        return res.status(400).json({ message: "Geçersiz kullanıcı araması." });
      const items = await User.find({ ...humanAccounts, kullaniciAdi: { $regex: `^${query}[A-Za-z0-9_]*$`, $options: "i" } })
        .select("_id kullaniciAdi avatarUrl").sort({ kullaniciAdi: 1 }).limit(5).lean();
      return res.json({ items });
    }
    const term = searchText(req.query.q);
    if (term.length < 2) return res.json({ items: [], pagination: { page: 1, total: 0, totalPages: 0 } });
    const { page, limit } = listPage(req.query, 15);
    const regex = turkishSearchRegex(term);
    const filter = { ...humanAccounts, $or: [{ kullaniciAdi: regex }, { bio: regex }] };
    if (req.query.scope === "characters") return res.json(await searchCharacters(term, regex, page, limit, req.user));
    if (req.query.scope === "all") {
      const [people, characters] = await Promise.all([
        searchPeople(filter, page, limit, req.user?.id),
        searchCharacters(term, regex, page, limit, req.user),
      ]);
      return res.json({ ...people, characters: characters.items, characterPagination: characters.pagination });
    }
    return res.json(await searchPeople(filter, page, limit, req.user?.id));
  } catch (err) {
    console.error("GET /search/users hatası:", err);
    return res.status(500).json({ message: "Arama başarısız." });
  }
});

export default router;
