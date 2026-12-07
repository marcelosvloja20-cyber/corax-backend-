const jwt = require("jsonwebtoken");

// =========================================
// VERIFY TOKEN
// =========================================

const verifyToken = (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;

    // CHECK TOKEN — must be "Bearer <token>"
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({
        success: false,
        message: "No token provided",
      });
    }

    const token = authHeader.split(" ")[1];

    if (!token) {
      return res.status(401).json({
        success: false,
        message: "No token provided",
      });
    }

    // JWT_SECRET must be configured; a missing secret is a server
    // misconfiguration (500), not an invalid user token (401).
    if (!process.env.JWT_SECRET) {
      console.log("JWT_SECRET is not configured");
      return res.status(500).json({
        success: false,
        message: "Server configuration error",
      });
    }

    // VERIFY
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    // SAVE USER
    req.user = decoded;

    next();
  } catch (error) {
    return res.status(401).json({
      success: false,
      message: "Invalid token",
    });
  }
};

module.exports = verifyToken;
