import express from "express";
import ensureAuth from "../middlewares/ensureAuth.js";
import Note from "../models/Note.js";
import Work from "../models/Work.js";
import mongoose from "mongoose";
import { lockActiveAccount } from "../services/accountWrites.js";

const router = express.Router();
const noteSummary = note => ({
  _id: note._id,
  title: note.title,
  content: note.content,
  workId: note.workId || null,
  revision: note.__v ?? 0,
  createdAt: note.createdAt,
  updatedAt: note.updatedAt,
});
const noteReceipt = note => ({ ...note._doc, ...noteSummary(note) });

// 1. TÜM NOTLARI GETİR
router.get("/", ensureAuth, async (req, res) => {
  try {
    const userId = req.user?.id || req.userId;
    const notes = await Note.find({ user: userId }).sort({ updatedAt: -1 });

    res.json({ items: notes.map(noteSummary) });
  } catch (err) {
    res.status(500).json({ message: "Notlar alınamadı." });
  }
});

// 2. YENİ NOT OLUŞTUR
router.post("/", ensureAuth, async (req, res) => {
  try {
    const userId = req.user?.id || req.userId;
    const { title, content, workId } = req.body;
    if (workId && (!mongoose.isValidObjectId(workId) || !await Work.exists({ _id: workId, user: userId }))) {
      return res.status(403).json({ message: "Bu esere not bağlayamazsın." });
    }

    const note = await mongoose.connection.transaction(async session => {
      await lockActiveAccount(userId, session);
      const [saved] = await Note.create([{
        title: title || "(Başlıksız)",
        content: content || "",
        user: userId,
        workId: workId || null,
      }], { session });
      return saved;
    });

    res.status(201).json({ item: noteReceipt(note) });
  } catch (err) {
    res.status(err.status || 500).json({ message: err.status ? err.message : "Not oluşturulamadı." });
  }
});

router.patch("/:id", ensureAuth, async (req, res) => {
  try {
    const userId = req.user?.id || req.userId;
    const { title, content, workId, expectedRevision } = req.body;
    if (expectedRevision !== undefined && (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0)) {
      return res.status(400).json({ message: "Geçersiz not sürümü." });
    }
    if (workId && (!mongoose.isValidObjectId(workId) || !await Work.exists({ _id: workId, user: userId }))) {
      return res.status(403).json({ message: "Bu esere not bağlayamazsın." });
    }

    const owner = { _id: req.params.id, user: userId };
    const patch = {
      ...(title !== undefined && { title: typeof title === "string" ? title.trim() : title }),
      ...(content !== undefined && { content }),
      ...(workId !== undefined && { workId: workId || null }),
    };
    const revision = expectedRevision === undefined ? {}
      : expectedRevision === 0 ? { $or: [{ __v: 0 }, { __v: { $exists: false } }] } : { __v: expectedRevision };
    const note = Object.keys(patch).length
      ? await Note.findOneAndUpdate({ ...owner, ...revision }, { $set: patch, $inc: { __v: 1 } }, { new: true })
      : await Note.findOne(owner);
    if (note) return res.json({ item: noteReceipt(note) });

    const current = expectedRevision === undefined ? null : await Note.findOne(owner);
    if (!current) return res.status(404).json({ message: "Not bulunamadı." });
    const alreadySaved = Object.entries(patch).every(([key, value]) =>
      key === "workId" ? String(current.workId || "") === String(value || "") : current[key] === value);
    if (alreadySaved) return res.json({ item: noteReceipt(current) });
    return res.status(409).json({ message: "Not başka bir cihazda güncellendi.", current: noteSummary(current) });
  } catch (err) {
    res.status(500).json({ message: "Güncelleme başarısız." });
  }
});

// 4. SİL (İşte eksik olan buydu!)
router.delete("/:id", ensureAuth, async (req, res) => {
  try {
    const userId = req.user?.id || req.userId;
    const note = await Note.findOneAndDelete({ _id: req.params.id, user: userId });

    if (!note) return res.status(404).json({ message: "Not bulunamadı veya yetkiniz yok." });
    res.json({ message: "Not başarıyla silindi." });
  } catch (err) {
    res.status(500).json({ message: "Silme işlemi sırasında hata oluştu." });
  }
});

export default router;
