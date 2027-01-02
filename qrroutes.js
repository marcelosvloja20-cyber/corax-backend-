// CORΛX — rota do QR do lojista. Só cotação + montagem do QR:
// nenhum valor passa pelo servidor, nada é guardado (sem cadastro,
// sem banco). O endereço do lojista vai na resposta e não é salvo.
const express = require("express");
const { getPrices } = require("./swap");
const { buildCharge } = require("./qr");

const router = express.Router();

// Dólar comercial (AwesomeAPI, pública sem chave). Se cair, erro
// honesto — nunca inventar câmbio. Cache curto de 60s.
let dolarCache = { at: 0, data: null };
async function getUsdBrl() {
  if (dolarCache.data && Date.now() - dolarCache.at < 60_000) return dolarCache.data;
  const res = await fetch("https://economia.awesomeapi.com.br/json/last/USD-BRL", {
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`AwesomeAPI HTTP ${res.status}`);
  const body = await res.json();
  const bid = Number(body && body.USDBRL && body.USDBRL.bid);
  if (!(bid > 0)) throw new Error("AwesomeAPI sem cotação do dólar");
  dolarCache = { at: Date.now(), data: { usdBrl: bid, fonteDolar: "AwesomeAPI (dólar comercial)" } };
  return dolarCache.data;
}

// GET /qr/charge?brl=100&coin=USDT&address=0x...&network=polygon
router.get("/charge", async (req, res) => {
  try {
    const coin = String(req.query.coin || "USDT").toUpperCase();
    const [prices, dolar] = await Promise.all([getPrices(), getUsdBrl()]);
    const charge = buildCharge({
      brl: req.query.brl,
      coin,
      network: String(req.query.network || "polygon").toLowerCase(),
      address: String(req.query.address || ""),
      coinPriceUsd: prices.prices[coin],
      usdBrl: dolar.usdBrl,
      fonteDolar: dolar.fonteDolar,
      fetchedAt: prices.fetchedAt,
    });
    if (charge.erro) return res.status(400).json({ success: false, message: charge.erro });
    res.json({ success: true, charge });
  } catch (e) {
    res.status(503).json({ success: false, message: "Cotação indisponível agora. Tente de novo em instantes." });
  }
});

module.exports = router;
