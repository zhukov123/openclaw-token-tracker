const { DynamoDBClient, UpdateItemCommand } = require("@aws-sdk/client-dynamodb");

const client = new DynamoDBClient({});
const TABLE = process.env.TOKEN_TABLE;
const API_KEY = process.env.API_KEY;
const USER_ID = "default";

exports.handler = async (event) => {
  // Auth check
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

  const inputTokens = Number(body.inputTokens) || 0;
  const outputTokens = Number(body.outputTokens) || 0;
  const total = inputTokens + outputTokens;

  if (total <= 0) {
    return { statusCode: 400, body: JSON.stringify({ error: "inputTokens or outputTokens must be > 0" }) };
  }

  const MAX_TOKENS_PER_REQUEST = 1_000_000;
  if (inputTokens > MAX_TOKENS_PER_REQUEST || outputTokens > MAX_TOKENS_PER_REQUEST) {
    return { statusCode: 400, body: JSON.stringify({ error: "Token count exceeds maximum per request (1,000,000)" }) };
  }

  // Get current UTC day (YYYY-MM-DD) for automatic daily reset
  const today = new Date().toISOString().split('T')[0];

  // Fetch current item state to check if we need to reset for a new day
  let currentItem;
  try {
    const { GetItemCommand } = require("@aws-sdk/client-dynamodb");
    const result = await client.send(new GetItemCommand({
      TableName: TABLE,
      Key: { userId: { S: USER_ID } },
    }));
    currentItem = result.Item;
  } catch (error) {
    // Item doesn't exist yet (first request), treat as new day initialization
    currentItem = null;
  }

  const needsReset = currentItem ? currentItem.day !== today : true;

  if (needsReset) {
    // New day: initialize counters to 0, then ADD incoming tokens
    const result = await client.send(new UpdateItemCommand({
      TableName: TABLE,
      Key: { userId: { S: USER_ID } },
      UpdateExpression:
        "ADD totalTokens :total, inputTokens :input, outputTokens :output " +
        "SET lastUpdated = :ts, day = :day",
      ExpressionAttributeValues: {
        ":total":  { N: String(total) },  // Starts at 0 since item is new/resetting
        ":input":  { N: String(inputTokens) },
        ":output": { N: String(outputTokens) },
        ":ts":     { N: String(Date.now()) },
        ":day":    { S: today },
      },
      ReturnValues: "ALL_NEW",
    }));

    const attrs = result.Attributes;
    return {
      statusCode: 200,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        totalTokens:  Number(attrs.totalTokens.N),
        inputTokens:  Number(attrs.inputTokens.N),
        outputTokens: Number(attrs.outputTokens.N),
        lastUpdated:  Number(attrs.lastUpdated.N),
        day:          String(attrs.day.S),
      }),
    };
  }

  // Same day: just ADD tokens (no reset)
  const result = await client.send(new UpdateItemCommand({
    TableName: TABLE,
    Key: { userId: { S: USER_ID } },
    UpdateExpression:
      "ADD totalTokens :total, inputTokens :input, outputTokens :output " +
      "SET lastUpdated = :ts",
    ExpressionAttributeValues: {
      ":total":  { N: String(total) },
      ":input":  { N: String(inputTokens) },
      ":output": { N: String(outputTokens) },
      ":ts":     { N: String(Date.now()) },
    },
    ReturnValues: "ALL_NEW",
  }));

  const attrs = result.Attributes;
  const response = {
    totalTokens:  Number(attrs.totalTokens.N),
    inputTokens:  Number(attrs.inputTokens.N),
    outputTokens: Number(attrs.outputTokens.N),
    lastUpdated:  Number(attrs.lastUpdated.N),
    day:          String(attrs.day.S),
  };

  return {
    statusCode: 200,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(response),
  };
};
