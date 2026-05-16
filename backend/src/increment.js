const {
  DynamoDBClient,
  GetItemCommand,
  TransactWriteItemsCommand,
} = require("@aws-sdk/client-dynamodb");

const client = new DynamoDBClient({});
const TABLE = process.env.TOKEN_TABLE;
const EVENTS_TABLE = process.env.TOKEN_EVENTS_TABLE;
const API_KEY = process.env.API_KEY;
const DAY_TIME_ZONE = process.env.DAY_TIME_ZONE || "UTC";
const USER_ID = "default";

function currentDay() {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: DAY_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());

  const byType = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${byType.year}-${byType.month}-${byType.day}`;
}

function response(statusCode, body) {
  return {
    statusCode,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

async function getDailyCount(day, duplicate = false) {
  const result = await client.send(new GetItemCommand({
    TableName: TABLE,
    Key: { userId: { S: USER_ID }, day: { S: day } },
  }));

  const attrs = result.Item || {};
  return response(200, {
    totalTokens: Number(attrs.totalTokens?.N || 0),
    inputTokens: Number(attrs.inputTokens?.N || 0),
    outputTokens: Number(attrs.outputTokens?.N || 0),
    lastUpdated: attrs.lastUpdated ? Number(attrs.lastUpdated.N) : null,
    day,
    duplicate,
  });
}

exports.handler = async (event) => {
  // Auth check
  const key = event.headers?.["x-api-key"] || event.headers?.["X-Api-Key"];
  if (key !== API_KEY) {
    return response(401, { error: "Unauthorized" });
  }

  let body;
  try {
    body = JSON.parse(event.body || "{}");
  } catch {
    return response(400, { error: "Invalid JSON" });
  }

  const inputTokens = Number(body.inputTokens) || 0;
  const outputTokens = Number(body.outputTokens) || 0;
  const total = inputTokens + outputTokens;
  const idempotencyKey =
    body.idempotencyKey ||
    event.headers?.["idempotency-key"] ||
    event.headers?.["Idempotency-Key"];

  if (total <= 0) {
    return response(400, { error: "inputTokens or outputTokens must be > 0" });
  }

  if (!idempotencyKey || typeof idempotencyKey !== "string" || idempotencyKey.length > 200) {
    return response(400, { error: "idempotencyKey is required and must be <= 200 characters" });
  }

  const MAX_TOKENS_PER_REQUEST = 1_000_000;
  if (inputTokens > MAX_TOKENS_PER_REQUEST || outputTokens > MAX_TOKENS_PER_REQUEST) {
    return response(400, { error: "Token count exceeds maximum per request (1,000,000)" });
  }

  const day = currentDay();
  const now = Date.now();
  const ttl = Math.floor(now / 1000) + 60 * 60 * 24 * 35;
  const eventId = `${USER_ID}#${day}#${idempotencyKey}`;

  try {
    await client.send(new TransactWriteItemsCommand({
      TransactItems: [
        {
          Put: {
            TableName: EVENTS_TABLE,
            Item: {
              eventId: { S: eventId },
              userId: { S: USER_ID },
              day: { S: day },
              idempotencyKey: { S: idempotencyKey },
              inputTokens: { N: String(inputTokens) },
              outputTokens: { N: String(outputTokens) },
              createdAt: { N: String(now) },
              ttl: { N: String(ttl) },
            },
            ConditionExpression: "attribute_not_exists(eventId)",
          },
        },
        {
          Update: {
            TableName: TABLE,
            Key: { userId: { S: USER_ID }, day: { S: day } },
            UpdateExpression:
              "SET #totalTokens = if_not_exists(#totalTokens, :zero) + :total, " +
              "#inputTokens = if_not_exists(#inputTokens, :zero) + :input, " +
              "#outputTokens = if_not_exists(#outputTokens, :zero) + :output, " +
              "#lastUpdated = :ts",
            ExpressionAttributeNames: {
              "#totalTokens": "totalTokens",
              "#inputTokens": "inputTokens",
              "#outputTokens": "outputTokens",
              "#lastUpdated": "lastUpdated",
            },
            ExpressionAttributeValues: {
              ":zero": { N: "0" },
              ":total": { N: String(total) },
              ":input": { N: String(inputTokens) },
              ":output": { N: String(outputTokens) },
              ":ts": { N: String(now) },
            },
          },
        },
      ],
    }));
  } catch (error) {
    if (error.name === "TransactionCanceledException") {
      return getDailyCount(day, true);
    }
    throw error;
  }

  return getDailyCount(day);
};
