require("dotenv").config()

const express = require("express")
const cors = require("cors")
const { connectDB } = require("./config/db")
const authMiddleware = require("./middleware/authMiddleware")
const resultRoutes = require("./routes/resultRoutes")
const voterRoutes = require("./routes/voterRouter")
const { ensureVoterIndexes } = require("./controllers/voterController")

const app = express()
const port = process.env.PORT || 5000

app.use(cors())
app.use(express.json())
app.use(authMiddleware)

app.get("/", (_req, res) => {
  res.json({
    message: "Votte backend is running",
    status: "ok",
  })
})

app.get("/api/health", async (_req, res) => {
  try {
    const database = await connectDB()
    await database.command({ ping: 1 })

    res.json({
      database: "connected",
      message: "MongoDB connection is healthy",
      status: "ok",
    })
  } catch (error) {
    res.status(500).json({
      database: "disconnected",
      message: error instanceof Error ? error.message : "Unknown database error",
      status: "error",
    })
  }
})
app.use("/api/voters", voterRoutes)
app.use("/api/results", resultRoutes)

connectDB()
  .then(() => {
    return ensureVoterIndexes()
  })
  .then(() => {
    app.listen(port, () => {
      console.log(`Server running on port ${port}`)
    })
  })
  .catch((error) => {
    console.error("Startup failed:", error instanceof Error ? error.message : error)
    process.exit(1)
  })
