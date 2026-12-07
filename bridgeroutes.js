const express = require("express");

const router = express.Router();

// Honest stub: bridge is NOT implemented yet. This endpoint exists so
// the API surface is visible, but it never moves funds cross-chain.
// Decisão do dono (2026-12-06): o foco são USDC, USDT, BTC, ETH, SOL
// e KDA — e BTC/KDA exigem bridge para trocar por moedas de outra
// rede. O bridge real exige contratos de bridge e assinatura na
// carteira do usuário; /swap/quote já classifica esses pares como
// "bridge_required" e devolve só uma estimativa por preço em USD.
router.get("/", (req, res) => {
  res.json({
    success: true,
    available: false,
    status: "coming_soon",
    message: "CORΛX Bridge is not available yet — coming soon.",
  });
});

module.exports = router;
