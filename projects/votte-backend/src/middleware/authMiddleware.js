function authMiddleware(req, _res, next) {
  req.auth = {
    role: req.header("x-user-role") || "user",
  }

  next()
}

module.exports = authMiddleware
