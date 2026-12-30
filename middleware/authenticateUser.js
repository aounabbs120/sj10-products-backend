const jwt = require("jsonwebtoken");

const authenticateUser = (req, res, next) => {
  try {
    const authHeader = req.headers["authorization"];
    const token = authHeader && authHeader.split(" ")[1];

    if (!token || token === "null" || token === "undefined") {
      return res.status(401).json({ message: "Access denied.", code: "NO_TOKEN" });
    }

    jwt.verify(token, process.env.JWT_SECRET, (err, decoded) => {
      if (err) {
        if (err.name === "TokenExpiredError") {
          return res.status(401).json({ message: "Session expired.", code: "TOKEN_EXPIRED" });
        }
        return res.status(401).json({ message: "Invalid token.", code: "INVALID_TOKEN" });
      }
      req.user = { id: decoded.id, email: decoded.email, role: decoded.role };
      next();
    });
  } catch (err) {
    res.status(500).json({ message: "Auth Error" });
  }
};

module.exports = authenticateUser;
