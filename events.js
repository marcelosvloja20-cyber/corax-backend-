// Contador anonimo CORAX: somente contagem agregada por dia/evento/UTM.
// Nunca grava seed, endereco, saldo ou IP. Mongo e usado so para o contador,
// fora do fluxo principal: sem conexao, responde 503 e o restante segue normal.
const express = require("express");
const mongoose = require("mongoose");

const router = express.Router();
const ALLOWED_EVENTS = new Set(["wallet_created", "quote_requested", "landing_view"]);

// Conexao preguicosa, so para o contador: nao bloqueia o servidor,
// nao chama process.exit; se faltar URI ou falhar, as rotas respondem 503.
function ensureMongo() {
  const uri = process.env.MONGO_URI || process.env.MONGODB_URI;
  if (!uri) return;
  if (mongoose.connection.readyState !== 0) return;
  try {
    mongoose.connect(uri).catch(() => {});
  } catch (e) {}
}
ensureMongo();

function cleanUtm(v) {
  if (typeof v !== "string") return "direto";
  const c = v.toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 40);
  return c || "direto";
}

const s = new mongoose.Schema({
  day: { type: String, required: true },
  event: { type: String, required: true },
  source: { type: String, required: true },
  campaign: { type: String, required: true },
  count: { type: Number, default: 0 },
});
s.index({ day: 1, event: 1, source: 1, campaign: 1 }, { unique: true });
const EventCounter = mongoose.models.EventCounter || mongoose.model("EventCounter", s);

router.post("/", async (req, res) => {
  const { event, utm_source, utm_campaign } = req.body || {};
  if (!ALLOWED_EVENTS.has(event)) {
    return res.status(400).json({ success: false, message: "Evento nao permitido" });
  }
  ensureMongo();
  if (mongoose.connection.readyState !== 1) {
    return res.status(503).json({ success: false, message: "Contador indisponivel (banco desconectado)" });
  }
  try {
    const day = new Date().toISOString().slice(0, 10);
    await EventCounter.updateOne(
      { day, event, source: cleanUtm(utm_source), campaign: cleanUtm(utm_campaign) },
      { $inc: { count: 1 } },
      { upsert: true }
    );
    return res.status(202).json({ success: true });
  } catch (e) {
    return res.status(503).json({ success: false, message: "Contador indisponivel (banco desconectado)" });
  }
});

router.get("/summary", async (req, res) => {
  const t = process.env.EVENTS_ADMIN_TOKEN;
  if (!t || req.get("x-admin-token") !== t) {
    return res.status(401).json({ success: false, message: "Nao autorizado" });
  }
  ensureMongo();
  if (mongoose.connection.readyState !== 1) {
    return res.status(503).json({ success: false, message: "Contador indisponivel (banco desconectado)" });
  }
  try {
    const rows = await EventCounter.find({}).sort({ day: 1 }).lean();
    return res.json({ success: true, rows });
  } catch (e) {
    return res.status(503).json({ success: false, message: "Contador indisponivel (banco desconectado)" });
  }
});

module.exports = router;
