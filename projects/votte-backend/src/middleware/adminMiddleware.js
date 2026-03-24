function adminMiddleware(req, res, next) {
  if (req.auth?.role !== "admin") {
    return res.status(403).json({ message: "Admin access required" })
  }

  next()
}

module.exports = adminMiddleware
