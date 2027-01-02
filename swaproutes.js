const express = require("express");
const { tokenList, getPrices, getQuote, normalizeSymbol } = require("./swap");
const oneinch = require("./oneinch");
const { totalCost } = require("./cost");

const router = express.Router();

// Status do swap: o que é cotação real, o que é execução e o que
// ainda exige bridge. CRX não está aqui — decisão do dono (2026-12-06):
// o CRX será criado em outro momento.
router.get("/", (req, res) => {
  res.json({
    success: true,
    available: true,
    status: "quote_only",
    message:
      "CORΛX Swap: cotação real disponível. A execução ainda exige assinatura na carteira do usuário e, para EVM, chave de agregador — ver POST /swap/execute.",
    supported: ["USDC", "USDT", "BTC", "ETH", "SOL", "KDA", "POL"],
    quoteOnly: ["ETH <-> USDC", "ETH <-> USDT", "USDC <-> USDT", "SOL <-> USDC (Solana)", "SOL <-> USDT (Solana)", "POL <-> USDC (Polygon)", "POL <-> USDT (Polygon)"],
    bridgeRequired: ["BTC <-> *", "KDA <-> *", "SOL <-> ETH/USDC (Ethereum)", "POL <-> ETH"],
    oneinch: {
      aggregator: "1inch (Swap API v6, Ethereum mainnet + Polygon chain 137)",
      configured: oneinch.isConfigured(),
      note: oneinch.isConfigured()
        ? "Cotações EVM vêm da 1inch."
        : "Sem ONEINCH_API_KEY, as cotações EVM usam a estimativa por preço (CoinGecko).",
    },
    crx: "coming_later",
  });
});

// Moedas suportadas, com rede e status.
router.get("/tokens", (req, res) => {
  res.json({ success: true, tokens: tokenList() });
});

// Preços USD ao vivo (CoinGecko, cache de 60 s).
router.get("/prices", async (req, res) => {
  try {
    const data = await getPrices();
    res.json({ success: true, ...data });
  } catch (e) {
    res.status(502).json({
      success: false,
      message: "Não foi possível buscar os preços agora.",
    });
  }
});

// Cotação real: GET /swap/quote?from=ETH&to=USDC&amount=0.1
router.get("/quote", async (req, res) => {
  try {
    const from = normalizeSymbol(req.query.from || "");
    const to = normalizeSymbol(req.query.to || "");
    const amount = Number(req.query.amount);
    const quote = await getQuote(from, to, amount);
    res.json({ success: true, quote, custoTotal: totalCost(quote) });
  } catch (e) {
    res.status(e.status || 502).json({
      success: false,
      message: "Não foi possível obter a cotação agora.",
    });
  }
});

// Execução: NÃO disponível nesta sessão, de propósito.
// Um swap real move fundos e exige assinatura na carteira do
// usuário (o servidor nunca guarda chave privada) e, para EVM,
// chave de agregador. Responder 501 é honesto; fingir execução
// seria enganar o usuário. Nunca envie chave privada a este endpoint.
router.post("/execute", (req, res) => {
  res.status(501).json({
    success: false,
    available: false,
    status: "not_available",
    message:
      "Execução de swap ainda não habilitada: exige assinatura na carteira do usuário e, para pares EVM, chave de API da 1inch (ONEINCH_API_KEY — ver .env.example). Use GET /swap/quote para cotação real. O servidor nunca recebe chave privada.",
  });
});

module.exports = router;
