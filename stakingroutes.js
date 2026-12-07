const express = require("express");

const router = express.Router();

// Honest stub: staking is NOT implemented yet. This endpoint exists
// so the API surface is visible, but it never locks funds or pays
// rewards. Real implementation requires staking contracts and
// Web3 keys — a product decision still pending with the owner.
router.get("/", (req, res) => {
  res.json({
    success: true,
    available: false,
    status: "coming_soon",
    message: "CORΛX Staking is not available yet — coming soon.",
  });
});

module.exports = router;
