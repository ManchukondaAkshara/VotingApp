const { MongoClient } = require("mongodb")

const uri = process.env.MONGODB_URI
const dbName = process.env.MONGODB_DB_NAME || "votte"

let client
let database

async function connectDB() {
  if (!uri) {
    throw new Error("MONGODB_URI is missing in .env")
  }

  if (database) {
    return database
  }

  client = new MongoClient(uri)
  await client.connect()
  database = client.db(dbName)

  console.log(`MongoDB connected successfully to database: ${dbName}`)
  return database
}

function getDB() {
  if (!database) {
    throw new Error("Database not initialized. Call connectDB() first.")
  }

  return database
}

async function closeDB() {
  if (client) {
    await client.close()
    client = undefined
    database = undefined
  }
}

module.exports = {
  closeDB,
  connectDB,
  getDB,
}
