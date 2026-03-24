const { connectDB } = require("../config/db")

async function getVotersCollection() {
  const database = await connectDB()
  return database.collection("voters")
}

async function getResults(req, res) {
  try {
    const appId = Number(req.params.appId)
    if (!appId) {
      return res.status(400).json({ message: "Valid appId is required" })
    }

    const voters = await getVotersCollection()
    const registeredVoters = await voters.countDocuments({ appId })
    const votedVoters = await voters.countDocuments({ appId, isVoted: true })
    const optionBreakdown = await voters
      .aggregate([
        { $match: { appId, isVoted: true } },
        { $group: { _id: "$votedOption", votes: { $sum: 1 } } },
        { $sort: { _id: 1 } },
      ])
      .toArray()

    return res.json({
      appId,
      optionBreakdown,
      registeredVoters,
      votedVoters,
    })
  } catch (error) {
    return res.status(500).json({
      message: error instanceof Error ? error.message : "Unable to fetch results",
    })
  }
}

async function getTurnout(req, res) {
  try {
    const appId = Number(req.params.appId)
    if (!appId) {
      return res.status(400).json({ message: "Valid appId is required" })
    }

    const voters = await getVotersCollection()
    const registeredVoters = await voters.countDocuments({ appId })
    const votedVoters = await voters.countDocuments({ appId, isVoted: true })
    const turnoutPercent = registeredVoters > 0 ? Number(((votedVoters / registeredVoters) * 100).toFixed(2)) : 0

    return res.json({
      appId,
      registeredVoters,
      turnoutPercent,
      votedVoters,
    })
  } catch (error) {
    return res.status(500).json({
      message: error instanceof Error ? error.message : "Unable to fetch turnout",
    })
  }
}

module.exports = {
  getResults,
  getTurnout,
}
