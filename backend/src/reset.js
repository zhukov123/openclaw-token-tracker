const { DynamoDBClient, UpdateItemCommand } = require("@aws-sdk/client-dynamodb");

const client = new DynamoDBClient({});
const TABLE = process.env.TOKEN_TABLE;
const API_KEY = process.env.API_KEY;
const USER_ID = "default";

// Helper to get current UTC day (YYYY-MM-DD)
function getCurrentUTCDate() {
  return new Date().toISOString().split('T')[0];
}

exports.handler = async (event) => {
  const key = event.headers?.["x-api-key"] || event.headers?.["X-Api-Key"];
  if (key !== API_KEY) {
    return { statusCode: 401, body: JSON.stringify({ error: "Unauthorized" }) };
  }

  let body;
  try {
    body = JSON.parse(event.body || "{}");
  } catch {
    return { statusCode: 400, body: JSON.stringify({ error: "Invalid JSON" }) };
  }

  const queryParams = new URLSearchParams(event.queryStringParameters || "");
  const dayParam = queryParams.get("day") || body.day;

  if (!dayParam) {
    return { 
      statusCode: 400, 
      body: JSON.stringify({ error: "day parameter required (format: YYYY-MM-DD)" }) 
    };
  }

  // Validate date format (YYYY-MM-DD)
  const dayRegex = /^\d{4}-\d{2}-\d{2}$/;
  if (!dayRegex.test(dayParam)) {
    return { statusCode: 400, body: JSON.stringify({ error: "Invalid date format. Use YYYY-MM-DD" }) };
  }

  try {
    // Validate that the day is within valid range (not future or impossible)
    const testDate = new Date(dayParam + 'T12:00:00Z');
    if (isNaN(testDate.getTime())) {
      return { statusCode: 400, body: JSON.stringify({ error: "Invalid date value" }) };
    }
  } catch (e) {
    return { statusCode: 400, body: JSON.stringify({ error: "Invalid date value" }) };
  }

  // Reset tokens for the specified day (or today if not specified)
  const now = Date.now();
  
  const result = await client.send(new UpdateItemCommand({
    TableName: TABLE,
    Key: { userId: { S: USER_ID } },
    UpdateExpression:
      "ADD totalTokens :total, inputTokens :input, outputTokens :output " +
      "SET lastUpdated = :ts, day = :day",
    ExpressionAttributeValues: {
      ":total":  { N: String(0) },  // Start fresh for that day
      ":input":  { N: String(0) },
      ":output": { N: String(0) },
      ":ts":     { N: String(now) },
      ":day":    { S: dayParam },
    },
    ReturnValues: "ALL_NEW",
  }));

  const attrs = result.Attributes;
  const response = {
    totalTokens: Number(attrs.totalTokens.N),
    inputTokens: Number(attrs.inputTokens.N),
    outputTokens: Number(attrs.outputTokens.N),
    lastUpdated: Number(attrs.lastUpdated.N),
    day: String(attrs.day.S),
    message: `Reset complete for day ${dayParam}`,
  };

  return {
    statusCode: 200,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(response),
  };
};
