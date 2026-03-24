const { ObjectId } = require("mongodb")
const { connectDB } = require("../config/db")

const normalizeAddress = (address = "") => address.trim().toUpperCase()
const normalizeEmail = (email = "") => email.trim().toLowerCase()
const normalizeRollNumber = (rollNumber = "") => rollNumber.trim().toUpperCase()
const STUDENT_EMAIL_REGEX = /^(22|23|24|25)wh[a-z0-9]+@bvrithyderabad\.edu\.in$/i
const deriveRollNumberFromEmail = (email = "") => {
  const normalizedEmail = normalizeEmail(email)
  const localPart = normalizedEmail.split("@")[0] || ""
  const yearCode = localPart.slice(0, 2)
  const trailingDigitsMatch = localPart.match(/(\d{4})$/)
  const trailingDigits = trailingDigitsMatch?.[1] || ""

  if (!yearCode || !trailingDigits) {
    throw new Error("Unable to derive roll number from the student email.")
  }

  return normalizeRollNumber(`${yearCode}${trailingDigits}`)
}

async function getVotersCollection() {
  const database = await connectDB()
  return database.collection("voters")
}

async function ensureVoterIndexes() {
  const voters = await getVotersCollection()

  const existingIndexes = await voters.indexes()
  const rollIndex = existingIndexes.find((index) => index.name === "unique_app_roll")

  const needsRollIndexReset =
    rollIndex &&
    (
      rollIndex.sparse ||
      !rollIndex.partialFilterExpression ||
      JSON.stringify(rollIndex.partialFilterExpression) !== JSON.stringify({ rollNumber: { $type: "string" } })
    )

  if (needsRollIndexReset) {
    await voters.dropIndex("unique_app_roll")
  }

  await Promise.all([
    voters.createIndex({ appId: 1, email: 1 }, { unique: true, name: "unique_app_email" }),
    voters.createIndex({ appId: 1, walletAddress: 1 }, { unique: true, name: "unique_app_wallet" }),
    voters.createIndex(
      { appId: 1, rollNumber: 1 },
      {
        unique: true,
        name: "unique_app_roll",
        partialFilterExpression: { rollNumber: { $type: "string" } },
      },
    ),
  ])
}

async function createVoterRequest(req, res) {
  try {
    const email = normalizeEmail(req.body.email)
    const walletAddress = normalizeAddress(req.body.walletAddress)
    const appId = Number(req.body.appId)

    if (!email || !walletAddress || !appId) {
      return res.status(400).json({ message: "email, walletAddress, and appId are required" })
    }

    if (!STUDENT_EMAIL_REGEX.test(email)) {
      return res.status(400).json({
        message: "Use a valid BVRIT Hyderabad student email like 23wh1a6613@bvrithyderabad.edu.in.",
      })
    }

    const voters = await getVotersCollection()
    const now = new Date()

    const existingByEmail = await voters.findOne({ appId, email })
    if (existingByEmail?.isVoted) {
      return res.status(409).json({ message: "This student has already voted." })
    }
    if (existingByEmail && existingByEmail.walletAddress !== walletAddress) {
      return res.status(409).json({ message: "This student email is already linked to another wallet." })
    }

    const existingByWallet = await voters.findOne({ appId, walletAddress })
    if (existingByWallet && existingByWallet.email !== email) {
      return res.status(409).json({ message: "This wallet address is already linked to another student email." })
    }

    const existingForApp = await voters.findOne({ appId, email })
    const nextStatus = existingForApp?.status === "approved" ? "approved" : "pending"

    await voters.updateOne(
      { appId, email },
      {
        $set: {
          appId,
          email,
          walletAddress,
          status: nextStatus,
          updatedAt: now,
        },
        $setOnInsert: {
          createdAt: now,
          isVoted: false,
        },
        $unset: {
          votedOption: "",
        },
      },
      { upsert: true },
    )

    const voter = await voters.findOne({ appId, email })
    return res.json({
      message: voter?.status === "approved" ? "Wallet already approved for this election" : "Voter request submitted successfully",
      voter,
    })
  } catch (error) {
    if (error?.code === 11000) {
      return res.status(409).json({
        message: "This student email or wallet is already registered for the selected election.",
      })
    }

    return res.status(500).json({
      message: error instanceof Error ? error.message : "Unable to create voter request",
    })
  }
}

async function approveVoterRequest(req, res) {
  try {
    const voterId = req.params.id
    if (!voterId) {
      return res.status(400).json({ message: "voter id is required" })
    }

    const voters = await getVotersCollection()
    const voter = await voters.findOne({ _id: new ObjectId(voterId) })

    if (!voter) {
      return res.status(404).json({ message: "Voter request not found" })
    }

    const rollNumber = deriveRollNumberFromEmail(voter.email)

    const existingRoll = await voters.findOne({
      appId: voter.appId,
      rollNumber,
      _id: { $ne: voter._id },
    })

    if (existingRoll) {
      return res.status(409).json({ message: "This roll number is already assigned in the selected election." })
    }

    await voters.updateOne(
      { _id: voter._id },
      {
        $set: {
          rollNumber,
          status: "approved",
          approvedAt: new Date(),
          updatedAt: new Date(),
        },
      },
    )

    const updatedVoter = await voters.findOne({ _id: voter._id })
    return res.json({
      message: "Voter request approved successfully",
      voter: updatedVoter,
    })
  } catch (error) {
    return res.status(500).json({
      message: error instanceof Error ? error.message : "Unable to approve voter request",
    })
  }
}

async function validateVoterRecord(req, res) {
  try {
    const email = normalizeEmail(req.body.email)
    const walletAddress = normalizeAddress(req.body.walletAddress)
    const rollNumber = normalizeRollNumber(req.body.rollNumber)
    const appId = Number(req.body.appId)

    if (!email || !walletAddress || !rollNumber || !appId) {
      return res.status(400).json({ message: "email, walletAddress, rollNumber, and appId are required" })
    }

    const voters = await getVotersCollection()
    const voter = await voters.findOne({ appId, email })

    if (!voter) {
      return res.status(404).json({ message: "No voter record found for this email in the selected election." })
    }

    if (voter.status !== "approved") {
      return res.status(403).json({ message: "This voter request is still pending admin approval." })
    }

    if (voter.walletAddress !== walletAddress) {
      return res.status(403).json({ message: "This wallet does not match the wallet registered for the signed-in email." })
    }

    if (voter.rollNumber !== rollNumber) {
      return res.status(403).json({ message: "The entered roll number does not match the approved voter record." })
    }

    if (voter.isVoted) {
      return res.status(409).json({ message: "This voter has already cast a ballot." })
    }

    return res.json({
      message: "Voter record validated",
      voter: {
        email: voter.email,
        isVoted: voter.isVoted,
        rollNumber: voter.rollNumber,
        status: voter.status,
        walletAddress: voter.walletAddress,
      },
    })
  } catch (error) {
    return res.status(500).json({
      message: error instanceof Error ? error.message : "Unable to validate voter",
    })
  }
}

async function markVoterAsVoted(req, res) {
  try {
    const email = normalizeEmail(req.body.email)
    const walletAddress = normalizeAddress(req.body.walletAddress)
    const rollNumber = normalizeRollNumber(req.body.rollNumber)
    const appId = Number(req.body.appId)
    const votedOption = Number(req.body.votedOption || 0)

    if (!email || !walletAddress || !rollNumber || !appId) {
      return res.status(400).json({ message: "email, walletAddress, rollNumber, and appId are required" })
    }

    const voters = await getVotersCollection()
    const voter = await voters.findOne({ appId, email })

    if (!voter) {
      return res.status(404).json({ message: "No voter record found for this email in the selected election." })
    }

    if (voter.status !== "approved") {
      return res.status(403).json({ message: "This voter request is still pending admin approval." })
    }

    if (voter.walletAddress !== walletAddress || voter.rollNumber !== rollNumber) {
      return res.status(403).json({ message: "The voter details do not match the saved approval record." })
    }

    await voters.updateOne(
      { _id: voter._id },
      {
        $set: {
          isVoted: true,
          updatedAt: new Date(),
          votedAt: new Date(),
          votedOption,
        },
      },
    )

    return res.json({ message: "Voter marked as voted" })
  } catch (error) {
    return res.status(500).json({
      message: error instanceof Error ? error.message : "Unable to update vote status",
    })
  }
}

async function getVotersByApp(req, res) {
  try {
    const appId = Number(req.params.appId)
    const status = typeof req.query.status === "string" ? req.query.status.toLowerCase() : ""

    if (!appId) {
      return res.status(400).json({ message: "Valid appId is required" })
    }

    const voters = await getVotersCollection()
    const query = status ? { appId, status } : { appId }
    const results = await voters.find(query).sort({ createdAt: -1 }).toArray()
    return res.json({ voters: results })
  } catch (error) {
    return res.status(500).json({
      message: error instanceof Error ? error.message : "Unable to fetch voters",
    })
  }
}

module.exports = {
  approveVoterRequest,
  createVoterRequest,
  deriveRollNumberFromEmail,
  ensureVoterIndexes,
  getVotersByApp,
  markVoterAsVoted,
  validateVoterRecord,
}
