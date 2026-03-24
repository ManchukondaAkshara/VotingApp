const express = require("express")
const {
  approveVoterRequest,
  createVoterRequest,
  getVotersByApp,
  markVoterAsVoted,
  validateVoterRecord,
} = require("../controllers/voterController")
const adminMiddleware = require("../middleware/adminMiddleware")

const router = express.Router()

router.post("/request", createVoterRequest)
router.post("/:id/approve", adminMiddleware, approveVoterRequest)
router.post("/validate", validateVoterRecord)
router.post("/mark-voted", markVoterAsVoted)
router.get("/:appId", adminMiddleware, getVotersByApp)

module.exports = router
