const express = require("express")
const { getResults, getTurnout } = require("../controllers/resultController")

const router = express.Router()

router.get("/:appId", getResults)
router.get("/:appId/turnout", getTurnout)

module.exports = router
