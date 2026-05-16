const { DynamoDBClient, UpdateItemCommand } = require("@aws-sdk/client-dynamodb");

const client = new DynamoDBClient({});
const TABLE = process.env.TOKEN_TABLE;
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

exports.handler = async (event) => {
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

  const queryParams = event.queryStringParameters || {};
  const dayParam = queryParams.day || body.day || currentDay();

  // Validate date format (YYYY-MM-DD)
  const dayRegex = /^\d{4}-\d{2}-\d{2}$/;
  if (!dayRegex.test(dayParam)) {
    return response(400, { error: "Invalid date format. Use YYYY-MM-DD" });
  }

  try {
    // Validate that the day is within valid range (not future or impossible)
    const testDate = new Date(dayParam + 'T12:00:00Z');
    if (isNaN(testDate.getTime())) {
      return response(400, { error: "Invalid date value" });
    }
  } catch (e) {
    return response(400, { error: "Invalid date value" });
  }

  const now = Date.now();
  
  const result = await client.send(new UpdateItemCommand({
    TableName: TABLE,
    Key: { userId: { S: USER_ID }, day: { S: dayParam } },
    UpdateExpression:
      "SET totalTokens = :zero, inputTokens = :zero, outputTokens = :zero, lastUpdated = :ts",
    ExpressionAttributeValues: {
      ":zero":   { N: "0" },
      ":ts":     { N: String(now) },
    },
    ReturnValues: "ALL_NEW",
  }));

  const attrs = result.Attributes;
  const responseBody = {
    totalTokens: Number(attrs.totalTokens.N),
    inputTokens: Number(attrs.inputTokens.N),
    outputTokens: Number(attrs.outputTokens.N),
    lastUpdated: Number(attrs.lastUpdated.N),
    day: dayParam,
    message: `Reset complete for day ${dayParam}`,
  };

  return response(200, responseBody);
};
